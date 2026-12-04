import { describe, expect, it, vi } from "vitest";
import {
  PROTECTED_CREDENTIAL_QUESTION_ID,
  readProtectedCredentialTarget,
  type ProtectedCredentialCardTarget,
} from "../../../shared/protected-credential-card";

const { AgentDaemon } = await import("../daemon");

function createRepo() {
  const store = new Map<string, Any>();
  let next = 0;
  return {
    create: vi.fn(async (request: Any) => {
      const created = { id: `req-${++next}`, ...request };
      store.set(created.id, created);
      return created;
    }),
    findPendingByTaskId: vi.fn(async (taskId: string) =>
      [...store.values()].filter((item) => item.taskId === taskId && item.status === "pending"),
    ),
    findAllPending: vi.fn(async () =>
      [...store.values()].filter((item) => item.status === "pending"),
    ),
    findById: vi.fn(async (id: string) => store.get(id)),
    resolve: vi.fn(async (id: string, status: "submitted" | "dismissed", answers?: Any) => {
      const existing = store.get(id);
      if (!existing || existing.status !== "pending") return false;
      store.set(id, { ...existing, status, answers });
      return true;
    }),
    __store: store,
  };
}

const target: ProtectedCredentialCardTarget = {
  requestId: "cred-req-1",
  name: "GitHub token",
  destinations: ["api.github.com"],
};

function daemonLike(task: Any = { id: "task-1", status: "executing", source: "manual" }) {
  const daemon = {
    inputRequestRepo: createRepo(),
    taskRepo: { findById: vi.fn(() => task) },
    liveCredentialCardWaits: new Map(),
    pendingInputRequests: new Map(),
    updateTask: vi.fn(),
    logEvent: vi.fn(),
    denyProtectedCredentialRequest: vi.fn(),
  } as Any;
  for (const name of [
    "settleProtectedCredentialCard",
    "settleProtectedCredentialCardForRequest",
    "requestProtectedCredentialCard",
  ]) {
    daemon[name] = (AgentDaemon.prototype as Any)[name].bind(daemon);
  }
  return daemon;
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const pendingId = async (daemon: Any) =>
  (await daemon.inputRequestRepo.findPendingByTaskId("task-1"))[0]?.id as string;

describe("the add-a-secret card", () => {
  it("pauses the task on a card naming the secret and its hosts, and continues once saved", async () => {
    const daemon = daemonLike();
    const outcome = daemon.requestProtectedCredentialCard("task-1", target);
    await flush();
    const id = await pendingId(daemon);
    const request = daemon.inputRequestRepo.__store.get(id);
    expect(readProtectedCredentialTarget(request)).toEqual(target);
    expect(daemon.updateTask).toHaveBeenCalledWith(
      "task-1",
      expect.objectContaining({ status: "paused" }),
    );

    // Another credential request being saved doesn't answer it.
    await daemon.settleProtectedCredentialCardForRequest("task-1", "other-request", true);
    expect(daemon.inputRequestRepo.__store.get(id).status).toBe("pending");

    await daemon.settleProtectedCredentialCardForRequest("task-1", "cred-req-1", true);
    await expect(outcome).resolves.toBe("saved");
    expect(daemon.updateTask).toHaveBeenLastCalledWith(
      "task-1",
      expect.objectContaining({ status: "executing" }),
    );
  });

  it("never takes a submitted answer from the renderer as saved, but lets the person decline", async () => {
    const daemon = daemonLike();
    const outcome = daemon.requestProtectedCredentialCard("task-1", target);
    await flush();
    const id = await pendingId(daemon);
    const submitted = await AgentDaemon.prototype.respondToInputRequest.call(daemon, {
      requestId: id,
      status: "submitted",
      answers: { [PROTECTED_CREDENTIAL_QUESTION_ID]: { optionLabel: "Saved" } },
    });
    expect(submitted.status).toBe("in_progress");
    expect(daemon.inputRequestRepo.__store.get(id).status).toBe("pending");

    const dismissed = await AgentDaemon.prototype.respondToInputRequest.call(daemon, {
      requestId: id,
      status: "dismissed",
    });
    expect(dismissed.status).toBe("handled");
    await expect(outcome).resolves.toBe("declined");
    // Nothing is left open to fulfil later.
    expect(daemon.denyProtectedCredentialRequest).toHaveBeenCalledWith("cred-req-1");
  });

  it("declines when the tool call ends", async () => {
    const daemon = daemonLike();
    const controller = new AbortController();
    const outcome = daemon.requestProtectedCredentialCard("task-1", target, controller.signal);
    await flush();
    controller.abort();
    await expect(outcome).resolves.toBe("declined");
  });

  it("shows no card where no one can answer it, or while another question is open", async () => {
    const automated = daemonLike({ id: "task-1", status: "executing", source: "cron" });
    await expect(automated.requestProtectedCredentialCard("task-1", target)).resolves.toBe(
      "unavailable",
    );
    const sub = daemonLike({ id: "task-1", source: "manual", parentTaskId: "parent" });
    await expect(sub.requestProtectedCredentialCard("task-1", target)).resolves.toBe("unavailable");

    const busy = daemonLike();
    await busy.inputRequestRepo.create({ taskId: "task-1", status: "pending", questions: [] });
    await expect(busy.requestProtectedCredentialCard("task-1", target)).resolves.toBe(
      "unavailable",
    );
  });

  it("closes cards left open by a restart", async () => {
    const daemon = daemonLike();
    void daemon.requestProtectedCredentialCard("task-1", target);
    await flush();
    const id = await pendingId(daemon);
    await (AgentDaemon.prototype as Any).retireCredentialCardWaitsOnStartup.call(daemon);
    expect(daemon.inputRequestRepo.__store.get(id).status).toBe("dismissed");
    expect(daemon.denyProtectedCredentialRequest).toHaveBeenCalledWith("cred-req-1");
  });
});
