import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LocalModelStep } from "../../../shared/local-models";
import type { LocalModelEntry } from "../catalogue";
import type { DownloadFetch } from "../download";
import type { LocalModelEngine } from "../engine";
import type { Hardware } from "../hardware";
import { LocalModels, type LocalModelsDeps } from "../service";

const GIB = 1024 ** 3;
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const archive = "archive of the engine";
const build = {
  url: "https://example.com/engine.tar.gz",
  sizeBytes: archive.length,
  sha256: sha256(archive),
  program: "bin/server",
};

function entry(id: string, memoryGib: number): LocalModelEntry {
  const weights = `weights of ${id}`;
  return {
    id,
    name: `Model ${id}`,
    maker: "Maker",
    summary: "Good for tests",
    licence: { name: "Apache-2.0", url: "https://example.com/licence" },
    sourceUrl: `https://example.com/${id}`,
    url: `https://example.com/${id}.gguf`,
    sizeBytes: weights.length,
    sha256: sha256(weights),
    maxContextTokens: 32_768,
    bytesPerContextToken: 0,
    overheadBytes: memoryGib * GIB,
    engineArgs: ["--temp", "0.6"],
    test: {
      engine: "b1",
      sha256: sha256(weights),
      date: "2026-12-31",
      computer: "Test",
      passed: 12,
      total: 12,
      isPass: true,
      cases: {},
      memoryBesidesWeights: {},
    },
  };
}
const [large, small] = [entry("large", 20), entry("small", 5)];
const mac: Hardware = {
  platform: "darwin",
  arch: "arm64",
  chip: "Apple M9",
  memoryBytes: 16 * GIB,
  modelMemoryBytes: 10 * GIB,
};

describe("models on this computer", () => {
  let root: string;
  let service: LocalModels;
  let selected: string | null;
  let hardware: Hardware;
  let free: number;
  /** Set to hold a model's download open. */
  let hold: Promise<void> | null;
  const engine = {
    loadedId: null as string | null,
    currentId: null as string | null,
    use: vi.fn(),
    stop: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
    forgive: vi.fn(),
  };
  const release = vi.fn();
  const extract = vi.fn(async (_archive: string, folder: string) => {
    fs.mkdirSync(path.join(folder, "bin"));
    fs.writeFileSync(path.join(folder, "bin", "server"), "");
  });
  const fetchFile = vi.fn<DownloadFetch>();
  const weights = (id: string) => path.join(root, "models", `${id}.gguf`);
  const view = async (id: string) =>
    (await service.state()).models.find((model) => model.id === id)!;
  const reaches = (id: string, step: LocalModelStep) =>
    vi.waitFor(async () => expect((await view(id)).step).toBe(step));
  const make = (more: Partial<LocalModelsDeps> = {}) =>
    new LocalModels({
      root: () => root,
      models: [large, small],
      engineBuild: ({ platform }) => (platform === "darwin" ? build : null),
      detectHardware: async () => hardware,
      selection: {
        get: () => selected,
        add: (model) => (selected = model.id),
        remove: (id) => selected === id && (selected = null),
      },
      fetch: fetchFile,
      extract,
      freeDiskBytes: async () => free,
      engine: () => engine as unknown as LocalModelEngine,
      ...more,
    });

  beforeEach(() => {
    vi.clearAllMocks();
    root = fs.mkdtempSync(path.join(os.tmpdir(), "local-models-"));
    selected = null;
    hardware = mac;
    free = 100 * GIB;
    hold = null;
    engine.loadedId = null;
    engine.currentId = null;
    engine.use.mockImplementation(async () => ({ release }));
    fetchFile.mockImplementation(async (url, { headers, signal }) => {
      if (url === build.url) return new Response(archive);
      const text = `weights of ${path.basename(url, ".gguf")}`;
      const from = Number(/\d+/.exec(headers.Range ?? "")?.[0] ?? 0);
      const waiting = hold;
      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(Buffer.from(text.slice(from, from + 4)));
          signal.addEventListener("abort", () => controller.error(signal.reason));
          await waiting;
          if (signal.aborted) return;
          controller.enqueue(Buffer.from(text.slice(from + 4)));
          controller.close();
        },
      });
      return new Response(stream, {
        status: from ? 206 : 200,
        headers: from ? { "content-range": `bytes ${from}-/*` } : {},
      });
    });
    service = make();
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it("gets the engine and the model, starts it once and selects it", async () => {
    const changed = vi.fn();
    service.onChange(changed);
    await service.setUp("small");
    await reaches("small", "ready");
    expect(fs.readFileSync(weights("small"), "utf8")).toBe("weights of small");
    expect(engine.use).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "small",
        file: weights("small"),
        contextTokens: 32_768,
        promptCacheMb: 1_024,
        args: ["--temp", "0.6"],
      }),
      expect.anything(),
    );
    expect(release).toHaveBeenCalledOnce();
    expect(changed).toHaveBeenCalled();
    expect((await service.state()).selectedId).toBe("small");
  });

  it("recommends the best model that fits, and says how it stands with each", async () => {
    const state = await service.state();
    expect(state).toMatchObject({ unsupported: null, recommendedId: "small", selectedId: null });
    expect(state.models.map(({ id, contextTokens, step }) => [id, contextTokens, step])).toEqual([
      ["large", null, "absent"],
      ["small", 32_768, "absent"],
    ]);
  });

  it("recommends nothing when nothing fits", async () => {
    hardware = { ...mac, modelMemoryBytes: 4 * GIB };
    expect((await service.state()).recommendedId).toBeNull();
    await expect(service.setUp("small")).rejects.toThrow("needs more memory");
    expect(fetchFile).not.toHaveBeenCalled();
  });

  it("says so on a computer without a tested engine", async () => {
    hardware = { ...mac, platform: "linux" };
    const state = await service.state();
    expect(state.unsupported).toContain("Ollama");
    expect(state.recommendedId).toBeNull();
    await expect(service.setUp("small")).rejects.toThrow("Apple silicon");
  });

  it("checks the free disk space first", async () => {
    free = GIB;
    await expect(service.setUp("small")).rejects.toThrow("free disk space");
    expect(fetchFile).not.toHaveBeenCalled();
  });

  it("pauses, shows how far it is, and goes on from there", async () => {
    hold = new Promise(() => undefined);
    await service.setUp("small");
    await vi.waitFor(async () => expect((await view("small")).downloadedBytes).toBe(4));
    await service.pause("small");
    expect(await view("small")).toMatchObject({ step: "paused", downloadedBytes: 4 });
    expect((await view("small")).error).toBeUndefined();

    hold = null;
    await service.setUp("small");
    await reaches("small", "ready");
    expect(fetchFile.mock.calls.at(-1)?.[1].headers).toEqual({ Range: "bytes=4-" });
  });

  it("sets up one model at a time", async () => {
    service = make({ models: [entry("other", 5), small] });
    hold = new Promise(() => undefined);
    await service.setUp("small");
    await expect(service.setUp("other")).rejects.toThrow("still being set up");
    await service.setUp("small");
    await service.cancel("small");
  });

  it("deletes the unfinished file when it is cancelled", async () => {
    hold = new Promise(() => undefined);
    await service.setUp("small");
    await vi.waitFor(async () => expect((await view("small")).downloadedBytes).toBe(4));
    await service.cancel("small");
    expect((await view("small")).step).toBe("absent");
    expect(fs.readdirSync(path.join(root, "models"))).toEqual([]);
  });

  it("shows why it failed, and does not select a model that can't start", async () => {
    engine.use.mockRejectedValueOnce(new Error("could not start"));
    await service.setUp("small");
    await vi.waitFor(async () => expect((await view("small")).error).toBe("could not start"));
    expect(selected).toBeNull();
    // It is all here, so the next try only starts it.
    const downloads = fetchFile.mock.calls.length;
    await service.setUp("small");
    await vi.waitFor(() => expect(selected).toBe("small"));
    expect(fetchFile).toHaveBeenCalledTimes(downloads);
    expect((await view("small")).error).toBeUndefined();
  });

  it("counts each click that made a model run, also when it was in memory already", async () => {
    engine.use.mockRejectedValueOnce(new Error("could not start"));
    for (const setUps of [0, 1, 2]) {
      await service.setUp("small");
      await reaches("small", "ready");
      expect((await service.state()).setUps).toBe(setUps);
    }
  });

  it("removes the model, and the engine with the last one", async () => {
    await service.setUp("small");
    await vi.waitFor(() => expect(selected).toBe("small"));
    await reaches("small", "ready");
    engine.loadedId = "small";
    await service.remove("small");
    expect(engine.stop).toHaveBeenCalled();
    expect((await view("small")).step).toBe("absent");
    expect(selected).toBeNull();
    expect(fs.existsSync(path.join(root, "engine"))).toBe(false);
  });

  it("stops a model that is still loading before it is removed", async () => {
    service = make({ models: [entry("other", 5), small] });
    for (const id of ["other", "small"]) {
      await service.setUp(id);
      await vi.waitFor(() => expect(selected).toBe(id));
      await reaches(id, "ready");
    }
    engine.currentId = "small";
    await service.remove("small");
    expect(engine.stop).toHaveBeenCalledOnce();
    expect(fs.existsSync(path.join(root, "engine"))).toBe(true);
  });

  it("downloads a newer engine on a click, never for a task", async () => {
    await service.setUp("small");
    await vi.waitFor(() => expect(selected).toBe("small"));
    await reaches("small", "ready");
    expect((await service.state()).needsEngine).toBe(false);
    fs.rmSync(path.join(root, "engine"), { recursive: true });
    fetchFile.mockClear();
    engine.use.mockClear();
    expect((await service.state()).needsEngine).toBe(true);
    await expect(service.use("small")).rejects.toThrow("Press Update");
    expect(fetchFile).not.toHaveBeenCalled();
    await service.setUp("small");
    await vi.waitFor(() => expect(engine.use).toHaveBeenCalledOnce());
    expect(fetchFile.mock.calls.map(([url]) => url)).toEqual([build.url]);
  });

  it("removes models that are no longer offered", async () => {
    fs.mkdirSync(path.join(root, "models"));
    fs.writeFileSync(weights("old"), "12345");
    fs.writeFileSync(`${weights("older")}.part`, "123");
    fs.writeFileSync(`${weights("small")}.part`, "1");
    selected = "old";
    expect((await service.state()).oldModelsBytes).toBe(8);
    await expect(service.use("old")).rejects.toThrow("doesn't offer this model");
    await service.removeOld();
    expect(fs.readdirSync(path.join(root, "models"))).toEqual(["small.gguf.part"]);
    expect(selected).toBeNull();
    expect((await service.state()).oldModelsBytes).toBe(0);
  });

  it("starts only a model that is here", async () => {
    await expect(service.use("small")).rejects.toThrow("is not on this computer");
    await expect(service.use("../../etc/passwd")).rejects.toThrow("doesn't offer this model");
    expect(fetchFile).not.toHaveBeenCalled();
    expect(engine.use).not.toHaveBeenCalled();
  });

  it("counts on the shortest context until it knows the computer", async () => {
    service = make({ models: [{ ...small, maxContextTokens: 65_536 }] });
    expect(service.contextTokens("small")).toBe(32_768);
    await service.state();
    expect(service.contextTokens("small")).toBe(65_536);
    expect(service.contextTokens("unknown")).toBe(32_768);
  });

  it("keeps an unfinished download when CoWork closes", async () => {
    hold = new Promise(() => undefined);
    await service.setUp("small");
    await vi.waitFor(async () => expect((await view("small")).downloadedBytes).toBe(4));
    await service.close();
    expect(engine.close).toHaveBeenCalled();
    expect(fs.statSync(`${weights("small")}.part`).size).toBe(4);
  });
});
