import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { Worker } from "node:worker_threads";
import type { AgentUsageReport, AgentUsageState } from "../../shared/agent-usage";
import type { HistoryAgent } from "../../shared/onboarding";
import { createLogger } from "../utils/logger";
import type { AgentUsageReadOptions, OwnConversation } from "./AgentUsageReader";

const log = createLogger("AgentUsage");
/** The worker stops by itself after a minute and says what is missing. This is for a stuck one. */
const ANSWER_LIMIT_MS = 90_000;
/** What was read is kept this long for the next report. */
const IDLE_MS = 5 * 60_000;
const MAX_WORKER_MEMORY_MB = 768;

export interface AgentUsageDeps {
  loadEnabled(): boolean;
  saveEnabled(enabled: boolean): void;
  /** The conversations that CoWork's own sessions hold. */
  ownSessions(): Promise<OwnConversation[]>;
  env?: NodeJS.ProcessEnv;
  home?: string;
  startWorker?(): Worker;
}

export interface AgentUsagePeriod {
  startMs: number;
  endMs: number;
  folders?: readonly string[];
}

const startReader = () =>
  new Worker(path.join(__dirname, "agent-usage-worker.js"), {
    resourceLimits: { maxOldGenerationSizeMb: MAX_WORKER_MEMORY_MB },
  });

/** Claude Code's and Codex's use on this computer. Reads nothing until the person turns it on. */
export class AgentUsage {
  private worker: Worker | undefined;
  private idle: ReturnType<typeof setTimeout> | undefined;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: AgentUsageDeps) {}

  private folders(): Record<HistoryAgent, string> {
    const env = this.deps.env ?? process.env;
    const home = this.deps.home ?? os.homedir();
    return {
      claude: env.CLAUDE_CONFIG_DIR || path.join(home, ".claude"),
      codex: env.CODEX_HOME || path.join(home, ".codex"),
    };
  }

  private async found(): Promise<HistoryAgent[]> {
    const { claude, codex } = this.folders();
    const exists = (folder: string) =>
      fs.stat(folder).then(
        (stat) => stat.isDirectory(),
        () => false,
      );
    const [hasClaude, hasCodex] = await Promise.all([
      exists(path.join(claude, "projects")),
      exists(path.join(codex, "sessions")),
    ]);
    return [...(hasClaude ? (["claude"] as const) : []), ...(hasCodex ? (["codex"] as const) : [])];
  }

  async state(): Promise<AgentUsageState> {
    return { agents: await this.found(), enabled: this.deps.loadEnabled() };
  }

  async enable(enabled: boolean): Promise<AgentUsageState> {
    this.deps.saveEnabled(enabled);
    if (!enabled) this.stop();
    return this.state();
  }

  /** One at a time: they share what was read. */
  read(period: AgentUsagePeriod): Promise<AgentUsageReport> {
    const answer = this.queue.then(() => this.readNow(period));
    this.queue = answer.catch(() => undefined);
    return answer;
  }

  private async readNow(period: AgentUsagePeriod): Promise<AgentUsageReport> {
    const agents = await this.found();
    const ownSessions = await this.deps.ownSessions();
    // Last, so turning it off while this was being prepared still counts.
    if (!this.deps.loadEnabled()) throw new Error("Usage outside CoWork OS is turned off.");
    const folders = this.folders();
    const report = await this.ask({
      ...period,
      ...(agents.includes("claude") ? { claudeDir: folders.claude } : {}),
      ...(agents.includes("codex") ? { codexHome: folders.codex } : {}),
      ownSessions,
    });
    if (report.unreadFiles) log.warn(`${report.unreadFiles} session files could not be read.`);
    return report;
  }

  private ask(options: AgentUsageReadOptions): Promise<AgentUsageReport> {
    clearTimeout(this.idle);
    const worker = (this.worker ??= (this.deps.startWorker ?? startReader)());
    // Reading must not keep the app from quitting.
    worker.unref();
    return new Promise((resolve, reject) => {
      const settle = (finish: () => void, broken = false) => {
        clearTimeout(timer);
        worker.off("message", onMessage);
        worker.off("error", onError);
        worker.off("exit", onExit);
        if (broken) this.stop();
        else if (this.worker === worker) {
          this.idle = setTimeout(() => this.stop(), IDLE_MS);
          this.idle.unref?.();
        }
        finish();
      };
      const fail = (message: string, broken = true) =>
        settle(() => reject(new Error(message)), broken);
      const onMessage = (answer: { report?: AgentUsageReport; error?: string }) =>
        answer.report
          ? settle(() => resolve(answer.report!))
          : fail(answer.error || "The session records could not be read.", false);
      const onError = (error: Error) => {
        log.error("Reading session records failed:", error);
        fail("The session records could not be read.");
      };
      const onExit = () => fail("Reading was stopped.");
      const timer = setTimeout(
        () => fail("Reading the session records took too long."),
        ANSWER_LIMIT_MS,
      );
      worker.on("message", onMessage);
      worker.on("error", onError);
      worker.on("exit", onExit);
      worker.postMessage(options);
    });
  }

  stop(): void {
    clearTimeout(this.idle);
    const { worker } = this;
    this.worker = undefined;
    void worker?.terminate();
  }
}
