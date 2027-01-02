import type { Comparison, CoverageFact } from "./coverage-facts";
import type { TriggerEvidence } from "./incident-trigger";
import { createLogger } from "../utils/logger";
import {
  receiptLookup,
  type BoundCall,
  type PendingCall,
  type RecordSet,
  type ManifestContents,
} from "./affected-records";
import type { IncidentQuery, IncidentAction } from "../../shared/incident-recovery";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { MessageChannel, receiveMessageOnPort, Worker } from "node:worker_threads";
import type { Call, IncidentSnapshot, JournalRequest } from "./connector-pause-worker";
import type {
  ConnectorPauseRequest,
  ConnectorPauseStatus,
  ConnectorResumeRequest,
} from "../../shared/connector-pause";
import { getUserDataDir } from "../utils/user-data-dir";
import type { MCPServerConfig } from "./types";
import { mcpReadReviewRoute } from "./configuration-authority";

const changed =
  "External writes paused or authorization changed. Check outstanding calls and request fresh approval after resume. Do not retry automatically.";

type Snapshot = Pick<ConnectorPauseStatus, "pauses" | "calls">;
// How long a caller waits for a reply. Waiting for another process to release the
// journal may use half of it; the rest is for the transaction and the disk.
const handoffTimeout = 500;
const requestTimeout = 5000;
// One worker serves both kinds of caller, so an asynchronous request gives up the
// worker after each short attempt. A long wait there would make a handoff time out.
const attemptWait = 100;
const retryDelay = 50;
// How many times a closed journal may be reopened for a later call before giving up.
const maxRestarts = 3;

const clock = () => Number(process.hrtime.bigint() / 1_000_000n);

type Reply = { value?: unknown; error?: string; busy?: boolean };
function unpack<T>(reply: Reply): T {
  if (reply.error !== undefined) throw new Error(reply.error);
  return reply.value as T;
}

/** The journal gave no answer in time, so the caller cannot tell whether the request was handled. */
export class PauseJournalTimeoutError extends Error {
  constructor() {
    super("Pause journal timed out. Check outstanding calls before retrying.");
    this.name = "PauseJournalTimeoutError";
  }
}

export class ConnectorPauseStore {
  private worker!: Worker;
  private closed = false;
  private shutDown = false;
  private restarts = 0;
  private timer?: ReturnType<typeof setInterval>;
  private pauseServers: () => MCPServerConfig[] = () => [];
  constructor(private readonly file: string) {
    this.open();
  }

  private open() {
    const extension = __filename.endsWith(".ts") ? "ts" : "js";
    const worker = new Worker(join(__dirname, "connector-pause-worker." + extension), {
      workerData: { kind: "connector-pause", file: this.file, changed },
      execArgv: [],
    });
    this.worker = worker;
    // A replaced worker reports its exit later. That must not close the journal that took over.
    const ended = () => {
      if (this.worker === worker) this.closed = true;
    };
    worker.on("error", ended);
    worker.on("exit", ended);
    worker.unref();
    this.closed = false;
    try {
      this.sync({ op: "open" }, requestTimeout);
    } catch (error) {
      this.stop();
      throw error;
    }
  }

  /**
   * A busy machine can make one handoff miss its deadline, which closes the journal. The call that
   * missed stays unknown and is never retried, but later calls get a fresh worker instead of the
   * task losing every tool that records an intent.
   */
  private ensureOpen() {
    if (!this.closed) return;
    if (this.shutDown || this.restarts >= maxRestarts) throw new Error("Pause journal closed.");
    this.restarts += 1;
    createLogger("ConnectorPause").warn("Reopening the pause journal after it closed", {
      attempt: this.restarts,
    });
    this.open();
  }

  private stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    this.closed = true;
    void this.worker.terminate();
  }

  // Existing transport callbacks hand bytes to the OS synchronously. A separate
  // reply port per request prevents a stale response from authorizing another call.
  // Never run SQL locally or retry when the journal cannot confirm the handoff.
  private sync<T = void>(request: JournalRequest, timeout = handoffTimeout): T {
    if (request.op !== "open") this.ensureOpen();
    if (this.closed) throw new Error("Pause journal closed.");
    const { port1, port2 } = new MessageChannel();
    const signal = new Int32Array(new SharedArrayBuffer(4));
    try {
      const lockDeadline = clock() + timeout / 2;
      this.worker.postMessage({ request, lockDeadline, reply: port2, signal }, [port2]);
      Atomics.wait(signal, 0, 0, timeout);
      const reply = receiveMessageOnPort(port1);
      if (!reply) {
        this.stop();
        throw new PauseJournalTimeoutError();
      }
      return unpack<T>(reply.message);
    } finally {
      port1.close();
    }
  }

  // Desktop polling and operator decisions yield to the event loop while the
  // journal is busy. A callback can never interleave with a synchronous handoff.
  private async request<T>(request: JournalRequest): Promise<T> {
    const started = clock();
    for (;;) {
      const reply = await this.attempt(request, requestTimeout - (clock() - started));
      // Safe to repeat: a busy journal rolled the attempt back, and recording a
      // receipt that is already saved changes nothing. A missing reply is never retried.
      if (!reply.busy || clock() - started >= requestTimeout / 2) return unpack<T>(reply);
      await new Promise((resolve) => setTimeout(resolve, retryDelay));
    }
  }

  private async attempt(request: JournalRequest, timeout: number): Promise<Reply> {
    this.ensureOpen();
    const { port1, port2 } = new MessageChannel();
    return new Promise<Reply>((resolve, reject) => {
      const timer = setTimeout(() => {
        port1.close();
        reject(new Error("Pause journal unavailable. Refresh before continuing."));
      }, timeout);
      port1.once("message", (value: Reply) => {
        clearTimeout(timer);
        resolve(value);
        port1.close();
      });
      port1.once("close", () => {
        clearTimeout(timer);
        reject(new Error("Pause journal disconnected."));
      });
      const lockDeadline = clock() + attemptWait;
      this.worker.postMessage({ request, lockDeadline, reply: port2 }, [port2]);
    });
  }

  close() {
    this.shutDown = true;
    if (!this.closed) {
      try {
        // The last process to close writes the log back into the file, which waits for the disk.
        this.sync({ op: "close" }, requestTimeout);
      } finally {
        this.stop();
      }
    }
  }

  private pauseRequest(
    request: ConnectorPauseRequest,
    actor: string,
    servers: MCPServerConfig[],
  ): JournalRequest {
    return { op: "pause", request, actor, reviews: this.reviews(servers, request.serverId) };
  }
  private reviews(servers: MCPServerConfig[], serverId?: string) {
    return servers
      .filter(
        (s) =>
          s.enabled &&
          s.reviewedReadOnlyRoute === mcpReadReviewRoute(s) &&
          (!serverId || serverId === s.id),
      )
      .map((s) => ({
        id: s.id,
        route: s.reviewedReadOnlyRoute!,
        tools: s.reviewedReadOnlyTools ?? [],
      }));
  }

  private triggerReviews(servers: MCPServerConfig[]) {
    try {
      return this.reviews(servers);
    } catch {
      // Invalid settings must never prevent an automatic pause.
      return [];
    }
  }

  pause(request: ConnectorPauseRequest, actor: string, servers: MCPServerConfig[]) {
    this.sync(this.pauseRequest(request, actor, servers));
  }
  pauseAsync(request: ConnectorPauseRequest, actor: string, servers: MCPServerConfig[]) {
    return this.request<void>(this.pauseRequest(request, actor, servers));
  }
  resume(request: ConnectorResumeRequest, actor: string) {
    this.reconcileRecords(request.workspaceId);
    this.sync({ op: "resume", request, actor });
  }
  resumeAsync(request: ConnectorResumeRequest, actor: string) {
    this.reconcileRecords(request.workspaceId);
    return this.request<void>({ op: "resume", request, actor });
  }
  status(workspaceId: string) {
    return this.sync<Snapshot>({ op: "status", workspaceId });
  }
  statusAsync(workspaceId: string) {
    return this.request<Snapshot>({ op: "status", workspaceId });
  }
  coverageFacts(workspaceId: string, since: number, until: number) {
    return this.request<CoverageFact[]>({ op: "coverage", workspaceId, since, until });
  }
  startRecordMonitor(servers: () => MCPServerConfig[]) {
    this.pauseServers = servers;
    if (!process.env.COWORK_RECORD_AUDIT || this.timer || this.closed) return;
    this.reconcileRecords();
    this.timer = setInterval(() => {
      try {
        this.reconcileRecords();
      } catch {
        createLogger("ConnectorPause").warn(
          "Could not reconcile destination receipts. Will retry.",
        );
      }
    }, 1000);
    this.timer.unref();
  }

  private accepted(workspaceId: string, id: string, found: RecordSet): JournalRequest {
    let reviews: ReturnType<ConnectorPauseStore["reviews"]> = [];
    if (found.findings?.length) {
      try {
        reviews = this.triggerReviews(this.pauseServers());
      } catch {
        // Fail closed without read exceptions if the settings store is unavailable.
      }
    }
    return {
      op: "record",
      workspaceId,
      id,
      receipt: { actionId: found.actionId!, found, reviews },
    };
  }

  private reconcileRecords(workspaceId?: string) {
    if (!process.env.COWORK_RECORD_AUDIT) return;
    const lookup = receiptLookup();
    const groups = new Map<
      string,
      Map<string, { row: PendingCall; receipt: NonNullable<ReturnType<typeof lookup>> }>
    >();
    for (const row of this.sync<PendingCall[]>({
      op: "pending",
      workspaceId: workspaceId || undefined,
    })) {
      const receipt = lookup(row.workspaceId, row);
      if (!receipt) continue;
      let group = groups.get(receipt.directory);
      if (!group) groups.set(receipt.directory, (group = new Map()));
      group.set(row.actionId, { row, receipt });
    }
    for (const [directory, group] of groups) {
      const published = this.sync<string[]>({
        op: "published",
        directory,
        actions: [...group.keys()],
      });
      for (const action of published) {
        const { row, receipt } = group.get(action)!;
        const found = receipt.verify(
          this.sync<ManifestContents>({ op: "manifest", file: receipt.file }),
        );
        if (found.status === "confirmed")
          this.sync(this.accepted(row.workspaceId, row.callId, found));
      }
    }
  }

  async affectedRecords(workspaceId: string, ids: string[]) {
    const lookup = receiptLookup();
    const out = new Map<string, RecordSet>();
    for (const id of ids) {
      const row = await this.request<BoundCall | undefined>({ op: "record", workspaceId, id });
      if (!row) continue;
      let saved: RecordSet | undefined = row.result ? JSON.parse(row.result) : undefined;
      const receipt = lookup(workspaceId, row);
      if (saved?.status !== "conflict" && receipt) {
        const found = receipt.verify(
          await this.request<ManifestContents>({ op: "manifest", file: receipt.file }),
        );
        if (found.status === "confirmed") {
          const current = await this.request<BoundCall | undefined>(
            this.accepted(workspaceId, id, found),
          );
          if (current?.result) saved = JSON.parse(current.result);
        } else if (!saved) saved = found;
      }
      out.set(id, saved ?? { status: "waiting", keys: [] });
    }
    return out;
  }
  incident(query: IncidentQuery) {
    return this.request<IncidentSnapshot>({ op: "incident", query });
  }
  review(
    request: IncidentAction,
    actor: string,
    evidence: string,
    lastReview: number,
    state: string,
  ) {
    return this.request<void>({ op: "review", request, actor, evidence, lastReview, state });
  }
  revision() {
    return this.sync<number>({ op: "revision" });
  }
  check(call: Call, revision: number, route?: string) {
    this.sync({ op: "check", call, revision, route });
  }

  private handoff<T>(
    call: Call,
    revision: number,
    send: () => T,
    route?: string,
    reserve?: string,
  ): T {
    this.reconcileRecords(call.workspaceId);
    this.sync({ op: "acquire", call, revision, route, reserve });
    try {
      return send();
    } finally {
      this.sync({ op: "release" });
    }
  }
  authorize<T>(call: Call, revision: number, send: () => T): T {
    return this.handoff(call, revision, send);
  }
  // Commit an outstanding record before handing bytes to the OS, even if this process
  // dies during the send. Recheck under the same writer lock used for pause and resume.
  track(call: Call, revision: number, review: () => string | undefined) {
    this.reconcileRecords(call.workspaceId);
    const id = randomUUID();
    let sent = false;
    let dispatchedAt: number | undefined;
    let closed = false;
    let missed: PauseJournalTimeoutError | undefined;
    // The journal reopens for later calls. This call may already have been sent, so a fallback
    // inside its tool must not send it a second time.
    const once = <T>(run: () => T): T => {
      if (missed) throw missed;
      try {
        return run();
      } catch (error) {
        if (error instanceof PauseJournalTimeoutError) missed = error;
        throw error;
      }
    };
    const assertCurrent = () => once(() => this.check(call, revision, review()));
    assertCurrent();
    return {
      assertCurrent,
      /** Stops this call after a call nested in it missed its deadline. */
      block: (error: PauseJournalTimeoutError) => {
        missed ??= error;
      },
      get dispatchedAt() {
        return dispatchedAt;
      },
      dispatch: <T>(send: () => T): T => {
        if (closed) throw new Error("Connector call has ended.");
        const route = review();

        return once(() =>
          this.handoff(
            call,
            revision,
            () => {
              if (!route) {
                sent = true;
                dispatchedAt ??= Date.now();
              }
              return send();
            },
            route,
            !sent && !route ? id : undefined,
          ),
        );
      },
      finish: (
        returned: boolean,
        trigger?: TriggerEvidence,
        servers: MCPServerConfig[] = [],
        comparison?: Comparison,
      ) => {
        if (closed) return;
        closed = true;
        if (
          sent &&
          !this.sync<boolean>({
            op: "finish",
            comparison,
            id,
            returned,
            preview: call.preview,
            trigger,
            reviews: trigger ? this.triggerReviews(servers) : undefined,
          })
        )
          createLogger("ConnectorPause").warn("Comparison unavailable for the coverage report.");
        if (sent && call.audit && call.workspaceId) this.reconcileRecords(call.workspaceId);
      },
    };
  }
}
let profileStore: ConnectorPauseStore | undefined;
export function connectorPauseStore() {
  if (!profileStore) {
    const dir = getUserDataDir();
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    profileStore = new ConnectorPauseStore(join(dir, "connector-pause.sqlite"));
  }
  return profileStore;
}
