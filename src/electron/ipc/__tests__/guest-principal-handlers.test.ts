import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { registered } = vi.hoisted(() => ({
  registered: new Map<string, (event: unknown, ...args: unknown[]) => Promise<unknown>>(),
}));

vi.mock("electron", () => ({
  app: undefined,
  ipcMain: {
    handle: vi.fn((channel: string, handler: never) => registered.set(channel, handler)),
  },
}));

import { IPC_CHANNELS, type ManagedSession } from "../../../shared/types";
import { ArtifactRepository, InputRequestRepository } from "../../database/repository-facades";
import { TaskStore } from "../../database/repositories";
import { DatabaseManager } from "../../database/schema";
import { ManagedSessionStore } from "../../managed/repositories";
import { PrincipalCapabilityMiddleware } from "../../security/PrincipalCapabilityMiddleware";
import {
  SessionMembershipService,
  WorkContextService,
} from "../../workspaces/workspaces-repository-facades";
import { setupApprovalControlHandlers } from "../approval-control-handlers";
import { setupManagedSessionHandlers } from "../managed-session-handlers";

const sqliteAvailable = (() => {
  try {
    new Database(":memory:").close();
    return true;
  } catch {
    return false;
  }
})();
const describeWithSqlite = sqliteAvailable ? describe : describe.skip;

const OWNER = 1;
const VIEWER = 7;
const CONTRIBUTOR = 8;
const NOT_MEMBER = /not a member/;
const OWNER_ONLY = /Only the local owner/;
const UNBOUND = /not bound to a governed work context/;

/** Calls a registered handler as the window with this webContents id. */
const call = (channel: string, windowId: number, ...args: unknown[]) =>
  registered.get(channel)!({ sender: { id: windowId } }, ...args);

describeWithSqlite("IPC handlers called from a window that accepted a session invite", () => {
  let manager: DatabaseManager;
  let directory: string;
  let previousUserDataDir: string | undefined;
  let memberships: SessionMembershipService;
  let contextId: string;
  let shared: { taskId: string; inputId: string; sessionId: string };
  let hidden: { taskId: string; inputId: string; sessionId: string };
  let daemon: Record<
    | "listInputRequests"
    | "respondToInputRequest"
    | "setSessionAutoApproveAll"
    | "getSessionAutoApproveAll",
    ReturnType<typeof vi.fn>
  >;
  let recurring: Record<"list" | "revoke", ReturnType<typeof vi.fn>>;
  let sessions: Record<string, ReturnType<typeof vi.fn>>;

  beforeEach(async () => {
    registered.clear();
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-guest-ipc-"));
    previousUserDataDir = process.env.COWORK_USER_DATA_DIR;
    process.env.COWORK_USER_DATA_DIR = directory;
    manager = new DatabaseManager();
    const db = manager.getDatabase();
    // Managed agents and environments are irrelevant here, so their rows are left out.
    db.pragma("foreign_keys = OFF");
    db.prepare(
      "INSERT INTO workspaces (id, name, path, created_at, permissions) VALUES (?, ?, ?, ?, ?)",
    ).run("workspace-1", "Workspace", directory, Date.now(), "{}");

    memberships = new SessionMembershipService(db);
    const contexts = new WorkContextService(db);
    const inputs = new InputRequestRepository(db);
    const tasks = new TaskStore(db);
    const sessionStore = new ManagedSessionStore(db);
    contextId = (await contexts.create({ workspaceId: "workspace-1", name: "Shared" })).id;

    const seed = async (title: string) => {
      const task = tasks.create({
        title,
        prompt: title,
        status: "pending",
        workspaceId: "workspace-1",
      });
      const input = await inputs.create({
        taskId: task.id,
        questions: [],
        status: "pending",
        requestedAt: Date.now(),
      });
      const session = sessionStore.create({
        id: randomUUID(),
        agentId: "agent-1",
        agentVersion: 1,
        environmentId: "environment-1",
        title,
        status: "running",
        workspaceId: "workspace-1",
        backingTaskId: task.id,
      } as Omit<ManagedSession, "createdAt" | "updatedAt">);
      return { taskId: task.id, inputId: input.id, sessionId: session.id };
    };
    shared = await seed("Shared");
    // Deliberately has no work context: sessions made before contexts existed look like this.
    hidden = await seed("Private");
    await contexts.addMember({ contextId, taskId: shared.taskId });
    await contexts.addMember({ contextId, managedSessionId: shared.sessionId });
    await memberships.ensureOwner(contextId);

    for (const [windowId, role] of [
      [VIEWER, "viewer"],
      [CONTRIBUTOR, "contributor"],
    ] as const) {
      const invite = await memberships.createInvite({ contextId, role });
      const accepted = await memberships.acceptInvite({ token: invite.token, displayName: role });
      memberships.registerClientPrincipal(windowId, accepted.principal.principalId);
    }

    daemon = {
      listInputRequests: vi.fn((params) => inputs.list(params)),
      respondToInputRequest: vi.fn(async ({ requestId }) => ({ status: "handled", requestId })),
      setSessionAutoApproveAll: vi.fn(),
      getSessionAutoApproveAll: vi.fn(() => true),
    };
    recurring = {
      list: vi.fn(async () => [{ id: "rule-1" }]),
      revoke: vi.fn(async () => ({ id: "rule-1" })),
    };
    sessions = {
      listSessions: vi.fn(async (params) => sessionStore.list(params)),
      getSession: vi.fn(async (id) => sessionStore.findById(id)),
      createSession: vi.fn(async () => ({ id: "created" })),
      sendUserMessage: vi.fn(async (id) => ({ id })),
      sendEvent: vi.fn(async (id) => ({ id })),
      resumeSession: vi.fn(async () => ({ resumed: true })),
      cancelSession: vi.fn(async (id) => ({ id })),
      exportHandoff: vi.fn(async () => ({ packagePath: "/handoff" })),
      previewHandoffCheckout: vi.fn(),
      listSessionEvents: vi.fn(async () => []),
      getSessionWorkpaper: vi.fn(async () => ({ summary: "work" })),
    };
    const principals = new PrincipalCapabilityMiddleware(db, memberships);
    setupApprovalControlHandlers({
      agentDaemon: daemon as never,
      recurringApprovals: recurring as never,
      principals,
    });
    setupManagedSessionHandlers({
      getMainWindow: () => null,
      managedSessionService: sessions as never,
      principals,
      checkRateLimit: vi.fn(),
    });
  });

  afterEach(() => {
    manager?.close();
    fs.rmSync(directory, { recursive: true, force: true });
    if (previousUserDataDir === undefined) delete process.env.COWORK_USER_DATA_DIR;
    else process.env.COWORK_USER_DATA_DIR = previousUserDataDir;
  });

  const ids = (rows: unknown) => (rows as { id: string }[]).map((row) => row.id).sort();

  describe("input requests", () => {
    it("lists every request for the owner and only shared tasks' requests for a guest", async () => {
      const owner = await call(IPC_CHANNELS.INPUT_REQUEST_LIST, OWNER, { status: "pending" });
      expect(ids(owner)).toEqual([shared.inputId, hidden.inputId].sort());
      const guest = await call(IPC_CHANNELS.INPUT_REQUEST_LIST, VIEWER, { status: "pending" });
      expect(ids(guest)).toEqual([shared.inputId]);
    });

    it("pages a guest's list after filtering, so a hidden request leaves no gap", async () => {
      const first = await call(IPC_CHANNELS.INPUT_REQUEST_LIST, VIEWER, { limit: 1, offset: 0 });
      expect(ids(first)).toEqual([shared.inputId]);
      const second = await call(IPC_CHANNELS.INPUT_REQUEST_LIST, VIEWER, { limit: 1, offset: 1 });
      expect(second).toEqual([]);
    });

    it("refuses a guest asking for another task's requests", async () => {
      await expect(
        call(IPC_CHANNELS.INPUT_REQUEST_LIST, VIEWER, { taskId: hidden.taskId }),
      ).rejects.toThrow(NOT_MEMBER);
      expect(daemon.listInputRequests).not.toHaveBeenCalled();
      expect(
        ids(await call(IPC_CHANNELS.INPUT_REQUEST_LIST, VIEWER, { taskId: shared.taskId })),
      ).toEqual([shared.inputId]);
      expect(
        ids(await call(IPC_CHANNELS.INPUT_REQUEST_LIST, OWNER, { taskId: hidden.taskId })),
      ).toEqual([hidden.inputId]);
    });

    it("lets only a member who may approve answer a request", async () => {
      const answer = (requestId: string) => ({ requestId, status: "dismissed" });
      const respond = IPC_CHANNELS.INPUT_REQUEST_RESPOND;
      await expect(call(respond, CONTRIBUTOR, answer(hidden.inputId))).rejects.toThrow(NOT_MEMBER);
      await expect(call(respond, VIEWER, answer(shared.inputId))).rejects.toThrow(/cannot approve/);
      await expect(call(respond, CONTRIBUTOR, answer(randomUUID()))).rejects.toThrow(/not found/);
      expect(daemon.respondToInputRequest).not.toHaveBeenCalled();

      await call(respond, CONTRIBUTOR, answer(shared.inputId));
      await call(respond, OWNER, answer(hidden.inputId));
      expect(daemon.respondToInputRequest.mock.calls.map(([request]) => request)).toEqual([
        { ...answer(shared.inputId), origin: "desktop" },
        { ...answer(hidden.inputId), origin: "desktop" },
      ]);
    });
  });

  describe("owner-only controls", () => {
    it.each([
      ["turning on auto-approve", IPC_CHANNELS.APPROVAL_SESSION_AUTO_APPROVE_SET, true],
      ["reading auto-approve", IPC_CHANNELS.APPROVAL_SESSION_AUTO_APPROVE_GET, undefined],
      ["listing recurring approvals", IPC_CHANNELS.RECURRING_APPROVAL_LIST, undefined],
      ["revoking a recurring approval", IPC_CHANNELS.RECURRING_APPROVAL_REVOKE, "rule-1"],
      ["creating a managed session", IPC_CHANNELS.MANAGED_SESSION_CREATE_IPC, { title: "x" }],
    ])("refuses a guest %s", async (_label, channel, payload) => {
      for (const guest of [VIEWER, CONTRIBUTOR]) {
        await expect(call(channel, guest, payload)).rejects.toThrow(OWNER_ONLY);
      }
      for (const effect of [
        daemon.setSessionAutoApproveAll,
        daemon.getSessionAutoApproveAll,
        recurring.list,
        recurring.revoke,
        sessions.createSession,
      ]) {
        expect(effect).not.toHaveBeenCalled();
      }
    });

    it("still work for the local owner", async () => {
      await call(IPC_CHANNELS.APPROVAL_SESSION_AUTO_APPROVE_SET, OWNER, true);
      expect(daemon.setSessionAutoApproveAll).toHaveBeenCalledWith(true);
      expect(await call(IPC_CHANNELS.APPROVAL_SESSION_AUTO_APPROVE_GET, OWNER)).toBe(true);
      expect(await call(IPC_CHANNELS.RECURRING_APPROVAL_LIST, OWNER)).toEqual([{ id: "rule-1" }]);
      await call(IPC_CHANNELS.RECURRING_APPROVAL_REVOKE, OWNER, "rule-1");
      expect(recurring.revoke).toHaveBeenCalledWith("rule-1");
      expect(await call(IPC_CHANNELS.MANAGED_SESSION_CREATE_IPC, OWNER, { title: "x" })).toEqual({
        id: "created",
      });
    });
  });

  describe("managed sessions", () => {
    const correction = (sessionId: string) => ({
      sessionId,
      event: {
        type: "requirement.corrected",
        requirementId: "requirement-1",
        statement: "Use EUR",
        criterion: { type: "unsupported" },
        idempotencyKey: "correction-1",
      },
    });
    /** channel, service method, payload for a session, capability the caller needs */
    const actions = [
      [IPC_CHANNELS.MANAGED_SESSION_GET_IPC, "getSession", (id: string) => id, "view"],
      [
        IPC_CHANNELS.MANAGED_SESSION_EVENTS_LIST_IPC,
        "listSessionEvents",
        (sessionId: string) => ({ sessionId }),
        "view",
      ],
      [
        IPC_CHANNELS.MANAGED_SESSION_WORKPAPER_GET_IPC,
        "getSessionWorkpaper",
        (id: string) => id,
        "view",
      ],
      [
        IPC_CHANNELS.MANAGED_SESSION_SEND_USER_MESSAGE_IPC,
        "sendUserMessage",
        (sessionId: string) => ({ sessionId, content: [] }),
        "contribute",
      ],
      [IPC_CHANNELS.MANAGED_SESSION_CORRECT_REQUIREMENT_IPC, "sendEvent", correction, "contribute"],
      [IPC_CHANNELS.MANAGED_SESSION_RESUME_IPC, "resumeSession", (id: string) => id, "manage"],
      [IPC_CHANNELS.MANAGED_SESSION_CANCEL_IPC, "cancelSession", (id: string) => id, "manage"],
      [
        IPC_CHANNELS.SESSION_HANDOFF_EXPORT_IPC,
        "exportHandoff",
        (sessionId: string) => ({ sessionId }),
        "manage",
      ],
    ] as const;

    it.each(actions)("%s checks the calling principal", async (channel, method, payload, need) => {
      for (const guest of [VIEWER, CONTRIBUTOR]) {
        await expect(call(channel, guest, payload(hidden.sessionId))).rejects.toThrow(UNBOUND);
      }
      if (need !== "view") {
        await expect(call(channel, VIEWER, payload(shared.sessionId))).rejects.toThrow(
          `cannot ${need}`,
        );
      }
      if (need === "manage") {
        await expect(call(channel, CONTRIBUTOR, payload(shared.sessionId))).rejects.toThrow(
          "cannot manage",
        );
      }
      expect(sessions[method]).not.toHaveBeenCalled();

      if (need !== "manage") {
        await call(channel, need === "view" ? VIEWER : CONTRIBUTOR, payload(shared.sessionId));
        expect(sessions[method]).toHaveBeenCalledTimes(1);
      }
      sessions[method].mockClear();
      // The owner keeps access to a session that has no work context.
      await call(channel, OWNER, payload(hidden.sessionId));
      await call(channel, OWNER, payload(shared.sessionId));
      expect(sessions[method]).toHaveBeenCalledTimes(2);
    });

    it("lets a guest attach only artifacts from tasks shared with them", async () => {
      const artifacts = new ArtifactRepository(manager.getDatabase());
      const add = (taskId: string) =>
        artifacts.create({
          taskId,
          path: path.join(directory, `${taskId}.txt`),
          mimeType: "text/plain",
          sha256: "0".repeat(64),
          size: 1,
          createdAt: Date.now(),
        });
      const send = (windowId: number, artifactId: string) =>
        call(IPC_CHANNELS.MANAGED_SESSION_SEND_USER_MESSAGE_IPC, windowId, {
          sessionId: shared.sessionId,
          content: [{ type: "file", artifactId }],
        });
      const hiddenArtifact = await add(hidden.taskId);
      await expect(send(CONTRIBUTOR, hiddenArtifact.id)).rejects.toThrow(NOT_MEMBER);
      expect(sessions.sendUserMessage).not.toHaveBeenCalled();
      await send(CONTRIBUTOR, (await add(shared.taskId)).id);
      await send(OWNER, hiddenArtifact.id);
      expect(sessions.sendUserMessage).toHaveBeenCalledTimes(2);
    });

    it("lists only shared sessions for a guest and passes the owner's request through", async () => {
      const list = IPC_CHANNELS.MANAGED_SESSION_LIST_IPC;
      expect(ids(await call(list, VIEWER, { limit: 1 }))).toEqual([shared.sessionId]);
      expect(ids(await call(list, VIEWER))).toEqual([shared.sessionId]);
      sessions.listSessions.mockClear();
      expect(ids(await call(list, OWNER))).toEqual([shared.sessionId, hidden.sessionId].sort());
      const params = { limit: 40, surface: "runtime" };
      await call(list, OWNER, params);
      expect(sessions.listSessions).toHaveBeenLastCalledWith(params);
    });

    it("allows only the local owner to inspect or export a checkout selection", async () => {
      const paths = ["src/index.ts"];
      const taskId = shared.taskId;
      const checkoutSelection = { paths, revision: "c".repeat(64) };
      const preview = IPC_CHANNELS.SESSION_HANDOFF_CHECKOUT_PREVIEW;
      const save = IPC_CHANNELS.SESSION_HANDOFF_EXPORT_IPC;
      await expect(call(preview, CONTRIBUTOR, { taskId, paths })).rejects.toThrow(/local owner/);
      await expect(call(save, CONTRIBUTOR, { taskId, checkoutSelection })).rejects.toThrow(
        /local owner/,
      );
      await expect(call(preview, OWNER, { taskId, paths, root: "/" })).rejects.toThrow();
      await expect(call(save, OWNER, { taskId, checkoutSelection: { paths } })).rejects.toThrow();
      expect(sessions.previewHandoffCheckout).not.toHaveBeenCalled();
      expect(sessions.exportHandoff).not.toHaveBeenCalled();
      await call(preview, OWNER, { taskId, paths });
      expect(sessions.previewHandoffCheckout).toHaveBeenCalledWith(taskId, paths);
      await call(save, OWNER, { taskId, checkoutSelection });
      expect(sessions.exportHandoff).toHaveBeenCalledWith({ taskId }, checkoutSelection);
    });

    it("applies the task's membership to a handoff exported by task", async () => {
      const channel = IPC_CHANNELS.SESSION_HANDOFF_EXPORT_IPC;
      await expect(call(channel, CONTRIBUTOR, { taskId: hidden.taskId })).rejects.toThrow(
        NOT_MEMBER,
      );
      await expect(call(channel, CONTRIBUTOR, { taskId: shared.taskId })).rejects.toThrow(
        "cannot manage",
      );
      expect(sessions.exportHandoff).not.toHaveBeenCalled();
      await call(channel, OWNER, { taskId: hidden.taskId });
      expect(sessions.exportHandoff).toHaveBeenCalledTimes(1);
    });

    it("stops serving a guest whose membership was revoked", async () => {
      const { members } = await memberships.getSnapshot(contextId);
      const viewer = members.find((member) => member.role === "viewer")!;
      await memberships.updateMember({ contextId, memberId: viewer.id, revoke: true });
      await expect(
        call(IPC_CHANNELS.MANAGED_SESSION_GET_IPC, VIEWER, shared.sessionId),
      ).rejects.toThrow(/revoked/);
      expect(await call(IPC_CHANNELS.MANAGED_SESSION_LIST_IPC, VIEWER)).toEqual([]);
      expect(await call(IPC_CHANNELS.INPUT_REQUEST_LIST, VIEWER)).toEqual([]);
    });
  });
});
