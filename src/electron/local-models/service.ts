/**
 * "Run a model on this computer": one call gets the engine and a reviewed model, checks both,
 * starts the model once to know that it runs here, and selects it. Everything it downloads is
 * named in catalogue.ts; callers only give a catalogue id.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import type { LocalModelsState, LocalModelStep, LocalModelView } from "../../shared/local-models";
import { createLogger } from "../utils/logger";
import type { EngineBuild, LocalModelEntry } from "./catalogue";
import { downloadPinnedFile, partOf, sizeOf, type DownloadFetch } from "./download";
import { LocalModelEngine, type EngineConnection, type EngineModel } from "./engine";
import { engineProgram, hasEngine, installEngine, type Extract } from "./engine-install";
import { contextThatFits, memoryNeeded, MIN_CONTEXT_TOKENS, recommend } from "./fit";
import type { Hardware } from "./hardware";

const logger = createLogger("LocalModels");

const GIB = 1024 ** 3;
/** Left free on the disk after a download, for the unpacked engine and everything else. */
const DISK_MARGIN_BYTES = 2 * GIB;
const PROGRESS_EVERY_MS = 250;

export interface LocalModelsDeps {
  /** The folder for the engine and the models. */
  root: () => string;
  models: readonly LocalModelEntry[];
  engineBuild: (hardware: Hardware) => EngineBuild | null;
  detectHardware: () => Promise<Hardware>;
  /** The saved model settings: `add` also selects, `remove` is for one that is no longer here. */
  selection: {
    get: () => string | null;
    add: (model: LocalModelEntry) => void;
    remove: (id: string) => void;
  };
  fetch?: DownloadFetch;
  extract?: Extract;
  freeDiskBytes?: (folder: string) => Promise<number | null>;
  engine?: (program: () => string, onChange: () => void) => LocalModelEngine;
}

interface Job {
  id: string;
  step: Exclude<LocalModelStep, "absent" | "paused" | "ready">;
  downloadedBytes: number;
  abort: AbortController;
  /** Settles when the job no longer touches any file. Never rejects. */
  done: Promise<void>;
}

async function freeBytes(folder: string): Promise<number | null> {
  // The folder may not exist before the first download.
  for (let at = folder; ; at = path.dirname(at)) {
    try {
      const stat = await fs.promises.statfs(at);
      return stat.bavail * stat.bsize;
    } catch {
      if (path.dirname(at) === at) return null;
    }
  }
}

const gigabytes = (bytes: number) => `${(bytes / 1e9).toFixed(1)} GB`;

export class LocalModels {
  private readonly engine: LocalModelEngine;
  private readonly listeners = new Set<() => void>();
  private readonly errors = new Map<string, string>();
  private hardware: Promise<Hardware> | null = null;
  private known: Hardware | null = null;
  private job: Job | null = null;
  private lastProgress = 0;
  private setUps = 0;

  /** Set before the engine is used for the first time. */
  private build: EngineBuild | null = null;

  constructor(private readonly deps: LocalModelsDeps) {
    const program = () => {
      if (!this.build) throw new Error("CoWork OS can't run models on this computer.");
      return engineProgram(deps.root(), this.build);
    };
    const changed = () => this.changed();
    this.engine =
      deps.engine?.(program, changed) ?? new LocalModelEngine({ program, onChange: changed });
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async state(): Promise<LocalModelsState> {
    const hardware = await this.computer();
    const supported = this.deps.engineBuild(hardware) !== null;
    const models = await Promise.all(this.deps.models.map((model) => this.view(model, hardware)));
    const selected = this.deps.selection.get();
    const build = this.deps.engineBuild(hardware);
    return {
      unsupported: supported ? null : unsupportedReason(hardware),
      computer: {
        chip: hardware.chip,
        memoryBytes: hardware.memoryBytes,
        freeDiskBytes: await this.freeDisk(),
      },
      models,
      recommendedId: supported ? (recommend(this.deps.models, hardware)?.id ?? null) : null,
      selectedId: this.deps.models.some((model) => model.id === selected) ? selected : null,
      loadedId: this.engine.loadedId,
      needsEngine: build !== null && !hasEngine(this.deps.root(), build),
      setUps: this.setUps,
      oldModelsBytes: (await this.oldFiles()).reduce((sum, { bytes }) => sum + bytes, 0),
    };
  }

  /**
   * Starts or resumes what is missing until the model runs and is selected. Returns once the
   * checks passed and the work has begun; its progress is in the state.
   */
  async setUp(id: string): Promise<void> {
    const model = this.model(id);
    if (this.job) {
      if (this.job.id === id) return;
      throw new Error(
        `${this.model(this.job.id).name} is still being set up. Pause or cancel it first.`,
      );
    }
    const hardware = await this.computer();
    const { build, contextTokens } = this.requirements(model, hardware);

    const missing = (await this.has(model))
      ? 0
      : model.sizeBytes - (await sizeOf(this.part(model)));
    const free = missing > 0 ? await this.freeDisk() : null;
    if (free !== null && free < missing + DISK_MARGIN_BYTES) {
      throw new Error(
        `${model.name} needs ${gigabytes(missing + DISK_MARGIN_BYTES)} of free disk space, and ${gigabytes(free)} is free. Free some space, then try again.`,
      );
    }
    // Another call may have begun while the disk was read.
    if (this.job) return this.setUp(id);

    this.errors.delete(id);
    this.engine.forgive();
    const job: Job = {
      id,
      step: missing > 0 ? "downloading" : "starting",
      downloadedBytes: model.sizeBytes - missing,
      abort: new AbortController(),
      done: Promise.resolve(),
    };
    this.job = job;
    job.done = this.work(job, model, build, contextTokens)
      .catch((error: unknown) => {
        if (job.abort.signal.aborted) return;
        const message = error instanceof Error ? error.message : String(error);
        logger.warn(`Setting up ${id} failed:`, message);
        this.errors.set(id, message);
      })
      .finally(() => {
        if (this.job === job) this.job = null;
        this.changed();
      });
    this.changed();
  }

  /** Stops the work and keeps what has arrived. */
  async pause(id: string): Promise<void> {
    if (this.job?.id !== id) return;
    const { abort, done } = this.job;
    abort.abort(new Error("Paused"));
    await done;
  }

  /** Stops the work and deletes the unfinished file. */
  async cancel(id: string): Promise<void> {
    const model = this.model(id);
    await this.pause(id);
    this.errors.delete(id);
    await fs.promises.rm(this.part(model), { force: true });
    this.changed();
  }

  /** Deletes the model, and the engine with the last one. */
  async remove(id: string): Promise<void> {
    const model = this.model(id);
    await this.cancel(id);
    if (this.engine.currentId === id) await this.engine.stop();
    await fs.promises.rm(this.file(model), { force: true });
    this.deps.selection.remove(id);
    const left = await Promise.all(
      this.deps.models.map(async (entry) => (await this.has(entry)) || this.job?.id === entry.id),
    );
    if (!left.some(Boolean)) {
      await this.engine.stop();
      await fs.promises.rm(path.join(this.deps.root(), "engine"), { recursive: true, force: true });
    }
    this.changed();
  }

  /** Deletes the files of models that an update of CoWork no longer offers. */
  async removeOld(): Promise<void> {
    for (const { file, id } of await this.oldFiles()) {
      await fs.promises.rm(file, { force: true });
      this.deps.selection.remove(id);
    }
    this.changed();
  }

  unload(): Promise<void> {
    return this.engine.stop();
  }

  /** For the model provider: the running server, started if needed. */
  async use(id: string, signal?: AbortSignal): Promise<EngineConnection> {
    const model = this.deps.models.find((entry) => entry.id === id);
    if (!model) {
      throw new Error(
        "This version of CoWork OS doesn't offer this model. Choose another one in Settings > AI & Models.",
      );
    }
    if (!(await this.has(model))) {
      throw new Error(
        `${model.name} is not on this computer. Download it in Settings > AI & Models > On this computer, or choose another model.`,
      );
    }
    const hardware = await this.computer();
    const { build, contextTokens } = this.requirements(model, hardware);
    // A newer CoWork may bring a newer engine. Only a click starts a download, never a task.
    if (!hasEngine(this.deps.root(), build)) {
      throw new Error(
        `${model.name} needs a small update before it can run. Press Update in Settings > AI & Models > On this computer.`,
      );
    }
    return this.engine.use(this.engineModel(model, contextTokens, hardware), signal);
  }

  /**
   * How much context the model gets here, for the task's own bookkeeping. The shortest one until
   * this computer has been looked at, so a task never counts on more than there is.
   */
  contextTokens(id: string): number {
    if (!this.known) void this.computer().catch(() => undefined);
    const model = this.deps.models.find((entry) => entry.id === id);
    return (model && this.known && contextThatFits(model, this.known)) || MIN_CONTEXT_TOKENS;
  }

  /** For quitting: keeps an unfinished download and ends the server. */
  async close(): Promise<void> {
    this.job?.abort.abort(new Error("Closing"));
    await this.engine.close();
    await this.job?.done;
  }

  private async work(
    job: Job,
    model: LocalModelEntry,
    build: EngineBuild,
    contextTokens: number,
  ): Promise<void> {
    const { signal } = job.abort;
    const shared = { signal, fetch: this.deps.fetch };
    await installEngine(this.deps.root(), build, { ...shared, extract: this.deps.extract });
    if (!(await this.has(model))) {
      await downloadPinnedFile(model, this.file(model), {
        ...shared,
        onProgress: (bytes) => {
          job.downloadedBytes = bytes;
          if (Date.now() - this.lastProgress < PROGRESS_EVERY_MS) return;
          this.lastProgress = Date.now();
          this.changed();
        },
        onChecking: () => {
          job.step = "checking";
          this.changed();
        },
      });
    }
    signal.throwIfAborted();
    job.step = "starting";
    this.changed();
    const hardware = await this.computer();
    const connection = await this.engine.use(
      this.engineModel(model, contextTokens, hardware),
      signal,
    );
    connection.release();
    signal.throwIfAborted();
    this.deps.selection.add(model);
    this.setUps += 1;
  }

  private async view(model: LocalModelEntry, hardware: Hardware): Promise<LocalModelView> {
    const job = this.job?.id === model.id ? this.job : null;
    const here = await this.has(model);
    const part = here || job ? 0 : await sizeOf(this.part(model));
    const contextTokens = contextThatFits(model, hardware);
    const error = this.errors.get(model.id);
    return {
      id: model.id,
      name: model.name,
      maker: model.maker,
      summary: model.summary,
      licence: model.licence,
      sourceUrl: model.sourceUrl,
      sizeBytes: model.sizeBytes,
      memoryBytes: memoryNeeded(model, contextTokens ?? MIN_CONTEXT_TOKENS),
      contextTokens,
      test: { passed: model.test.passed, total: model.test.total, date: model.test.date },
      step: job?.step ?? (here ? "ready" : part > 0 ? "paused" : "absent"),
      downloadedBytes: job?.downloadedBytes ?? (here ? model.sizeBytes : part),
      ...(error ? { error } : {}),
    };
  }

  private requirements(model: LocalModelEntry, hardware: Hardware) {
    const build = this.deps.engineBuild(hardware);
    if (!build) throw new Error(unsupportedReason(hardware));
    this.build = build;
    const contextTokens = contextThatFits(model, hardware);
    if (contextTokens === null) {
      throw new Error(`${model.name} needs more memory than this computer has for it.`);
    }
    return { build, contextTokens };
  }

  private engineModel(
    model: LocalModelEntry,
    contextTokens: number,
    hardware: Hardware,
  ): EngineModel {
    return {
      id: model.id,
      file: this.file(model),
      contextTokens,
      // Outside the memory a model may take, so it stays small on a small computer.
      promptCacheMb: Math.min(4_096, Math.floor(hardware.memoryBytes / 16 / 1024 ** 2)),
      args: model.engineArgs,
    };
  }

  private model(id: string): LocalModelEntry {
    const model = this.deps.models.find((entry) => entry.id === id);
    if (!model) throw new Error("CoWork OS does not know this model.");
    return model;
  }

  private file(model: LocalModelEntry): string {
    return path.join(this.deps.root(), "models", `${model.id}.gguf`);
  }

  private part(model: LocalModelEntry): string {
    return partOf(this.file(model));
  }

  /** Models and unfinished downloads of models that are not in the catalogue. */
  private async oldFiles(): Promise<Array<{ file: string; id: string; bytes: number }>> {
    const folder = path.join(this.deps.root(), "models");
    const names = await fs.promises.readdir(folder).catch(() => [] as string[]);
    const old = names.flatMap((name) => {
      const id = /^(.+)\.gguf(\.part)?$/.exec(name)?.[1];
      return id && !this.deps.models.some((model) => model.id === id) ? [{ name, id }] : [];
    });
    return Promise.all(
      old.map(async ({ name, id }) => {
        const file = path.join(folder, name);
        return { file, id, bytes: await sizeOf(file) };
      }),
    );
  }

  /** The file only gets its name after its checksum was right, so its size is enough here. */
  private async has(model: LocalModelEntry): Promise<boolean> {
    return (await sizeOf(this.file(model))) === model.sizeBytes;
  }

  private freeDisk(): Promise<number | null> {
    return (this.deps.freeDiskBytes ?? freeBytes)(this.deps.root());
  }

  private computer(): Promise<Hardware> {
    this.hardware ??= this.deps.detectHardware().then((found) => (this.known = found));
    return this.hardware;
  }

  private changed(): void {
    for (const listener of this.listeners) listener();
  }
}

function unsupportedReason(hardware: Hardware): string {
  if (hardware.platform === "darwin") {
    return "Running a model from CoWork OS needs a Mac with Apple silicon.";
  }
  return "Running a model from CoWork OS works on Macs with Apple silicon for now. Ollama and LM Studio also run models on this computer, and CoWork OS can use them.";
}
