import type Database from "better-sqlite3";
import {
  answerFitsQuestion,
  REMOTE_SESSION_CHANNELS,
  requestsToAnswerRemotely,
  type PairedComputer,
  type RemoteSessionAnswer,
  type RemoteSessionRef,
  type RemoteSessionRequests,
  type RemoteSessionsChange,
} from "../../shared/remote-sessions";
import type {
  ApprovalRequest,
  InputRequest,
  InputRequestAnswer,
  ManagedDevice,
  RemoteGatewayStatus,
  TaskEvent,
} from "../../shared/types";
import { createLogger } from "../utils/logger";
import { Methods } from "./protocol";
import {
  RemoteSessionSync,
  type RemoteComputer,
  type WaitingRemoteSession,
} from "./remote-session-sync";

const log = createLogger("RemoteSessions");

/** The most requests of one session that are looked at. */
const MAX_REQUESTS = 50;

export interface RemoteSessionsDeps {
  getDatabase(): Database.Database | null;
  listDevices(): ManagedDevice[];
  nodeAliases(device: ManagedDevice): Promise<string[]>;
  getStatus(deviceId: string): RemoteGatewayStatus | undefined;
  request(deviceId: string, method: string, params?: unknown, timeoutMs?: number): Promise<unknown>;
  /** To the owner's main window. */
  send(channel: string, payload: unknown): void;
  /** What waits for the person changed. */
  onAttentionChanged(): void;
  onWaiting(session: WaitingRemoteSession): void;
  onSettled(taskId: string): void;
}

export const remoteNodeId = (device: Pick<ManagedDevice, "id" | "taskNodeId">): string =>
  device.taskNodeId || `remote-gateway:${device.id}`;

/** The paired computers, their sessions in this computer's list, and answers to what they ask. */
export class RemoteSessions {
  readonly sync: RemoteSessionSync;
  private lastComputers = "[]";
  /** The node ids of the paired computers, to notice one that was removed. */
  private known = new Map<string, string>();
  private readonly online = new Set<string>();

  constructor(private readonly deps: RemoteSessionsDeps) {
    this.sync = new RemoteSessionSync({
      getDatabase: deps.getDatabase,
      findComputer: (deviceId) => this.findComputer(deviceId),
      isConnected: (deviceId) => this.isConnected(deviceId),
      request: deps.request,
      onChanged: (change) => {
        this.send(change);
        deps.onAttentionChanged();
      },
      onWaiting: deps.onWaiting,
      onSettled: deps.onSettled,
    });
    this.showComputers();
  }

  computers(): PairedComputer[] {
    return this.deps.listDevices().map((device) => ({
      id: device.id,
      name: device.name,
      nodeId: remoteNodeId(device),
      online: this.isConnected(device.id),
    }));
  }

  /** A connection opened, ended or is being tried. */
  onConnectionChanged(deviceId: string): void {
    this.showComputers();
    const online = this.isConnected(deviceId);
    if (this.online.has(deviceId) === online) return;
    if (online) {
      this.online.add(deviceId);
      void this.sync.start(deviceId);
    } else {
      this.online.delete(deviceId);
      this.sync.stop(deviceId);
    }
    // What waits on a computer that is off can't be answered from here, so it isn't counted.
    this.deps.onAttentionChanged();
  }

  /** The saved computers changed: sessions of one that is no longer paired leave the list. */
  async onDevicesChanged(): Promise<void> {
    const before = this.known;
    this.known = new Map();
    this.showComputers();
    for (const [deviceId, nodeId] of before) {
      if (this.known.has(deviceId)) continue;
      this.online.delete(deviceId);
      await this.sync
        .forget({ id: deviceId, nodeId })
        .catch((error) => log.warn(`Could not clear the sessions of ${deviceId}:`, error));
    }
  }

  async onTaskEvent(deviceId: string, payload: unknown): Promise<void> {
    try {
      const event = await this.sync.readEvent(deviceId, payload as TaskEvent);
      if (event) this.deps.send(REMOTE_SESSION_CHANNELS.EVENT, { ...event, deviceId });
    } catch (error) {
      log.error("Failed to refresh a remote session:", error);
    }
  }

  stop(): void {
    this.sync.stopAll();
  }

  /** What the session, or a sub-agent working for it, waits for, as that computer has it now. */
  async requests({ deviceId, taskId }: RemoteSessionRef): Promise<RemoteSessionRequests> {
    const nothing = { approvals: [], inputRequests: [], elsewhere: false };
    if (!this.isConnected(deviceId)) return nothing;
    const taskIds = [taskId, ...this.sync.waitingSubAgents(deviceId, taskId)];
    // Reading and answering requests is what an administrator of that computer may do.
    if (!this.deps.getStatus(deviceId)?.scopes?.includes("admin"))
      return { ...nothing, elsewhere: this.sync.isWaiting(deviceId, taskId) };
    const found = await Promise.all(
      taskIds.map(async (id) => {
        const [approvals, questions] = await Promise.all([
          this.deps.request(deviceId, Methods.APPROVAL_LIST, {
            taskId: id,
            limit: MAX_REQUESTS,
            offset: 0,
          }),
          this.deps.request(deviceId, Methods.INPUT_REQUEST_LIST, {
            taskId: id,
            status: "pending",
            limit: MAX_REQUESTS,
            offset: 0,
          }),
        ]);
        return requestsToAnswerRemotely(
          own((approvals as { approvals?: ApprovalRequest[] })?.approvals, id),
          own((questions as { inputRequests?: InputRequest[] })?.inputRequests, id),
        );
      }),
    );
    return {
      approvals: found.flatMap((requests) => requests.approvals),
      inputRequests: found.flatMap((requests) => requests.inputRequests),
      elsewhere: found.some((requests) => requests.elsewhere),
    };
  }

  /**
   * Send one answer. The request is read again first, so only one that is still open and was
   * shown in full is answered, and only with a one-time answer. That computer decides the rest.
   */
  async answer(ref: RemoteSessionRef, answer: RemoteSessionAnswer): Promise<{ status: string }> {
    if (!this.isConnected(ref.deviceId)) throw new Error("This computer can't be reached now.");
    const open = await this.requests(ref);
    const response = (await (answer.kind === "approval"
      ? this.answerApproval(ref, open, answer)
      : this.answerQuestion(ref, open, answer))) as { status?: string } | undefined;
    void this.sync.refresh(ref.deviceId, ref.taskId);
    return { status: response?.status ?? "not_found" };
  }

  private async answerApproval(
    { deviceId }: RemoteSessionRef,
    open: RemoteSessionRequests,
    answer: Extract<RemoteSessionAnswer, { kind: "approval" }>,
  ): Promise<unknown> {
    const approval = open.approvals.find((entry) => entry.id === answer.approvalId);
    if (!approval) return { status: "not_found" };
    // Answers the request the person read; one that changed since is refused over there.
    if (approval.revisionHash !== answer.revisionHash)
      throw new Error("This request changed. Look at it again before you answer.");
    return this.deps.request(deviceId, Methods.APPROVAL_RESPOND, {
      approvalId: approval.id,
      approved: answer.approved,
      expectedRevisionHash: approval.revisionHash,
    });
  }

  private async answerQuestion(
    { deviceId }: RemoteSessionRef,
    open: RemoteSessionRequests,
    answer: Extract<RemoteSessionAnswer, { kind: "question" }>,
  ): Promise<unknown> {
    const request = open.inputRequests.find((entry) => entry.id === answer.requestId);
    if (!request) return { status: "not_found" };
    if (answer.status === "submitted" && !answerFitsQuestion(request, answer.answers))
      throw new Error("Choose one of the answers shown.");
    const answers: Record<string, InputRequestAnswer> = {};
    for (const { id } of request.questions)
      if (answer.answers?.[id]) answers[id] = answer.answers[id];
    return this.deps.request(deviceId, Methods.INPUT_REQUEST_RESPOND, {
      requestId: request.id,
      status: answer.status,
      ...(answer.status === "submitted" ? { answers } : {}),
    });
  }

  private isConnected(deviceId: string): boolean {
    return this.deps.getStatus(deviceId)?.state === "connected";
  }

  private async findComputer(deviceId: string): Promise<RemoteComputer | null> {
    const device = this.deps.listDevices().find((entry) => entry.id === deviceId);
    if (!device) return null;
    return {
      id: device.id,
      name: device.name,
      nodeId: remoteNodeId(device),
      aliases: await this.deps.nodeAliases(device),
    };
  }

  /** Tell the window about the computers when anything it shows of them changed. */
  private showComputers(): void {
    const computers = this.computers();
    for (const { id, nodeId } of computers) this.known.set(id, nodeId);
    const next = JSON.stringify(computers);
    if (next === this.lastComputers) return;
    this.lastComputers = next;
    this.send({ computers });
  }

  private send(change: RemoteSessionsChange): void {
    this.deps.send(REMOTE_SESSION_CHANNELS.CHANGED, change);
  }
}

/** The requests that name the session they were asked for. */
function own<T extends { taskId: string }>(requests: T[] | undefined, taskId: string): T[] {
  return Array.isArray(requests) ? requests.filter((entry) => entry?.taskId === taskId) : [];
}

/** The notice for a session that waits, worded like the ones for sessions here. */
export function waitingSessionNotice({ computer, title, kind }: WaitingRemoteSession): {
  title: string;
  message: string;
} {
  const need = kind === "approval" ? "Approval needed" : "Input needed";
  return { title: title ? `${need} · ${title}` : need, message: `Waiting on ${computer.name}.` };
}
