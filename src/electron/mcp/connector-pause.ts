import type { TriggerEvidence } from "./incident-trigger";
import { collectRecords, type BoundCall } from "./affected-records";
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
type Reply = { value?: unknown; error?: string };
function unpack<T>(reply: Reply): T {
  if (reply.error !== undefined) throw new Error(reply.error);
  return reply.value as T;
}

export class ConnectorPauseStore {
  private readonly worker: Worker;
  private closed = false;
  constructor(file: string) {
    const extension = __filename.endsWith(".ts") ? "ts" : "js";
    this.worker = new Worker(join(__dirname, "connector-pause-worker." + extension), {
      workerData: { kind: "connector-pause", file, changed },
      execArgv: [],
    });
    this.worker.on("error", () => {
      this.closed = true;
    });
    this.worker.on("exit", () => {
      this.closed = true;
    });
    this.worker.unref();
    try {
      this.sync({ op: "open" }, 5000);
    } catch (error) {
      this.stop();
      throw error;
    }
  }

  private stop() {
    this.closed = true;
    void this.worker.terminate();
  }

  // Existing transport callbacks hand bytes to the OS synchronously. A separate
  // reply port per request prevents a stale response from authorizing another call.
  // Never run SQL locally or retry when the journal cannot confirm the handoff.
  private sync<T = void>(request: JournalRequest, timeout = 500): T {
    if (this.closed) throw new Error("Pause journal closed.");
    const { port1, port2 } = new MessageChannel();
    const signal = new Int32Array(new SharedArrayBuffer(4));
    try {
      this.worker.postMessage({ request, reply: port2, signal }, [port2]);
      Atomics.wait(signal, 0, 0, timeout);
      const reply = receiveMessageOnPort(port1);
      if (!reply) {
        this.stop();
        throw new Error("Pause journal timed out. Check outstanding calls before retrying.");
      }
      return unpack<T>(reply.message);
    } finally {
      port1.close();
    }
  }

  // Desktop polling and operator decisions yield to the event loop while the
  // journal is busy. A callback can never interleave with a synchronous handoff.
  private async request<T>(request: JournalRequest): Promise<T> {
    if (this.closed) throw new Error("Pause journal closed.");
    const { port1, port2 } = new MessageChannel();
    const reply = await new Promise<Reply>((resolve, reject) => {
      const timer = setTimeout(() => {
        port1.close();
        reject(new Error("Pause journal unavailable. Refresh before continuing."));
      }, 5000);
      port1.once("message", (value: Reply) => {
        clearTimeout(timer);
        resolve(value);
        port1.close();
      });
      port1.once("close", () => {
        clearTimeout(timer);
        reject(new Error("Pause journal disconnected."));
      });
      this.worker.postMessage({ request, reply: port2 }, [port2]);
    });
    return unpack<T>(reply);
  }

  close() {
    if (!this.closed) {
      try {
        this.sync({ op: "close" });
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
    this.sync({ op: "resume", request, actor });
  }
  resumeAsync(request: ConnectorResumeRequest, actor: string) {
    return this.request<void>({ op: "resume", request, actor });
  }
  status(workspaceId: string) {
    return this.sync<Snapshot>({ op: "status", workspaceId });
  }
  statusAsync(workspaceId: string) {
    return this.request<Snapshot>({ op: "status", workspaceId });
  }
  affectedRecords(workspaceId: string, ids: string[]) {
    return collectRecords(workspaceId, ids, (id, receipt) =>
      this.request<BoundCall | undefined>({ op: "record", workspaceId, id, receipt }),
    );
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
    const id = randomUUID();
    let sent = false;
    let dispatchedAt: number | undefined;
    let closed = false;
    const assertCurrent = () => this.check(call, revision, review());
    assertCurrent();
    return {
      assertCurrent,
      get dispatchedAt() {
        return dispatchedAt;
      },
      dispatch: <T>(send: () => T): T => {
        if (closed) throw new Error("Connector call has ended.");
        const route = review();

        return this.handoff(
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
        );
      },
      finish: (returned: boolean, trigger?: TriggerEvidence, servers: MCPServerConfig[] = []) => {
        if (closed) return;
        closed = true;
        if (sent)
          this.sync({
            op: "finish",
            id,
            returned,
            preview: call.preview,
            trigger,
            reviews: trigger ? this.triggerReviews(servers) : undefined,
          });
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
