import * as fs from "fs/promises";
import * as path from "path";
import {
  ATIF_EVENT_TYPES,
  AtifTrajectoryBuilder,
  type AtifAgentInfo,
  type AtifEventType,
  type AtifTrajectory,
} from "./atif-trajectory";

/** Rewriting a long trajectory after every event would cost more than the run itself. */
const WRITE_INTERVAL_MS = 1_000;

interface TrajectoryEventSource {
  on(event: string, listener: (payload: unknown) => void): unknown;
  getTaskById(taskId: string): Promise<{ parentTaskId?: string } | undefined>;
}

function temporaryPath(filePath: string): string {
  return `${filePath}.${process.pid}.tmp`;
}

/** Fails before the task exists when `--trajectory` names a file that can't be written. */
export async function assertTrajectoryWritable(filePath: string): Promise<void> {
  try {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    if ((await fs.stat(filePath).catch(() => null))?.isDirectory()) {
      throw new Error("it is a folder");
    }
    await fs.writeFile(temporaryPath(filePath), "");
    await fs.rm(temporaryPath(filePath), { force: true });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Can't write the trajectory to ${filePath}: ${reason}`);
  }
}

/**
 * Keeps `cowork run --trajectory <file>` up to date while the task runs. Every write replaces
 * the whole file at once, so a run that is killed leaves the last complete document.
 */
export class TrajectoryFile {
  private readonly builders = new Map<string, AtifTrajectoryBuilder>();
  private readonly parents = new Map<string, string | undefined>();
  private readonly lookups = new Map<string, Promise<void>>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private writing: Promise<void> = Promise.resolve();
  private finished = false;

  constructor(
    private readonly options: {
      filePath: string;
      task: { id: string; prompt: string };
      agent: AtifAgentInfo;
      source: TrajectoryEventSource;
      onError: (message: string) => void;
    },
  ) {
    const { task, agent, source } = options;
    this.builders.set(task.id, new AtifTrajectoryBuilder(task.id, agent, task.prompt));
    for (const type of ATIF_EVENT_TYPES) {
      source.on(type, (payload) => this.onEvent(type, payload));
    }
  }

  /** Writes the final document. Later events are ignored. */
  async finish(): Promise<void> {
    if (this.finished) return this.writing;
    this.finished = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    await Promise.all(this.lookups.values());
    await this.write();
  }

  snapshot(): AtifTrajectory {
    const build = (taskId: string, builder: AtifTrajectoryBuilder): AtifTrajectory => {
      const children = [...this.builders]
        .filter(([id, child]) => this.parents.get(id) === taskId && !child.isEmpty)
        .map(([id, child]) => build(id, child));
      return builder.build(this.options.task.id, children);
    };
    const rootId = this.options.task.id;
    return build(rootId, this.builders.get(rootId)!);
  }

  private onEvent(type: AtifEventType, raw: unknown): void {
    if (this.finished || !raw || typeof raw !== "object") return;
    const payload = raw as Record<string, unknown>;
    const taskId = payload.taskId;
    if (typeof taskId !== "string") return;
    let builder = this.builders.get(taskId);
    if (!builder) {
      builder = new AtifTrajectoryBuilder(taskId, { version: this.options.agent.version });
      this.builders.set(taskId, builder);
      this.lookups.set(taskId, this.lookUpParent(taskId));
    }
    builder.add(type, payload);
    this.timer ??= setTimeout(() => {
      this.timer = null;
      void this.write();
    }, WRITE_INTERVAL_MS).unref();
  }

  /** A task that isn't below this run's task stays out of the document. */
  private async lookUpParent(taskId: string): Promise<void> {
    try {
      this.parents.set(taskId, (await this.options.source.getTaskById(taskId))?.parentTaskId);
    } catch {
      this.parents.set(taskId, undefined);
    }
  }

  private write(): Promise<void> {
    this.writing = this.writing.then(async () => {
      const { filePath, onError } = this.options;
      try {
        await fs.writeFile(
          temporaryPath(filePath),
          `${JSON.stringify(this.snapshot(), null, 2)}\n`,
        );
        await fs.rename(temporaryPath(filePath), filePath);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        onError(`Can't write the trajectory to ${filePath}: ${reason}`);
      }
    });
    return this.writing;
  }
}
