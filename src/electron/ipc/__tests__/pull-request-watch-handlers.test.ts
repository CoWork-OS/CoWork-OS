import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PULL_REQUEST_WATCH_CHANNELS as names } from "../../../shared/pull-request-watch";
import { setupPullRequestWatchHandlers } from "../pull-request-watch-handlers";

const { handlers, access, owner, service, checkouts, opened } = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, data?: unknown) => Promise<unknown>>(),
  access: vi.fn(),
  owner: vi.fn(),
  service: { start: vi.fn(), list: vi.fn(), watch: vi.fn(), unwatch: vi.fn(), merge: vi.fn() },
  checkouts: { settle: vi.fn(), answer: vi.fn() },
  opened: { status: vi.fn() },
}));
vi.mock("electron", () => ({
  ipcMain: {
    handle: (name: string, handler: (event: unknown, data?: unknown) => Promise<unknown>) =>
      handlers.set(name, handler),
  },
}));
vi.mock("../../git/pull-request-watch-service", () => ({
  PullRequestWatchService: class {
    constructor() {
      return service;
    }
  },
}));

const { gitHubAccount, gitLabAccount } = vi.hoisted(() => ({
  gitHubAccount: vi.fn(async () => ({ account: "sam" })),
  gitLabAccount: vi.fn(async () => "sam-on-gitlab"),
}));
vi.mock("../../git/pull-request-status", () => ({ activeAccount: gitHubAccount, runGh: vi.fn() }));
vi.mock("../../git/gitlab", () => ({ gitLabAccount, runGlab: vi.fn() }));

const taskId = randomUUID();
const url = "https://github.com/acme/widgets/pull/42";
const headSha = "a".repeat(40);
const removal = "b".repeat(64);
const account = "sam";
const event = { sender: { id: 5 } };
const send = (name: string, data?: unknown) => handlers.get(name)!(event, data);

describe("pull request watch IPC", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    owner.mockReturnValue(true);
    access.mockResolvedValue(undefined);
    setupPullRequestWatchHandlers({
      agentDaemon: {} as never,
      settings: {} as never,
      reader: {} as never,
      pullRequests: opened as never,
      checkouts,
      getNotifications: () => null,
      getMainWindow: () => null,
      isOwner: owner,
      authorizeTask: access,
    });
  });

  it("refuses everyone but the owner's own window", async () => {
    owner.mockReturnValue(false);
    await expect(send(names.LIST)).rejects.toThrow("desktop app");
    await expect(send(names.ACCOUNT)).rejects.toThrow("desktop app");
    await expect(send(names.START, { taskId, url })).rejects.toThrow("desktop app");
    await expect(send(names.STOP, { taskId, url })).rejects.toThrow("desktop app");
    await expect(send(names.MERGE, { taskId, url, headSha, account })).rejects.toThrow(
      "desktop app",
    );
    await expect(send(names.REMOVE_CHECKOUT, { taskId, url, removal })).rejects.toThrow(
      "desktop app",
    );
    expect(service.list).not.toHaveBeenCalled();
    expect(service.merge).not.toHaveBeenCalled();
    expect(checkouts.answer).not.toHaveBeenCalled();
  });

  it("asks for manage access before it starts, stops or merges", async () => {
    access.mockRejectedValue(new Error("No access"));
    await expect(send(names.START, { taskId, url })).rejects.toThrow("No access");
    await expect(send(names.STOP, { taskId, url })).rejects.toThrow("No access");
    await expect(send(names.MERGE, { taskId, url, headSha, account })).rejects.toThrow("No access");
    expect(access).toHaveBeenCalledWith(event, taskId, "manage");
    expect(service.watch).not.toHaveBeenCalled();
    expect(service.unwatch).not.toHaveBeenCalled();
    expect(service.merge).not.toHaveBeenCalled();
  });

  it("names the account of the host the pull request is on, and asks no other host", async () => {
    expect(await send(names.ACCOUNT, { url })).toBe("sam");
    expect(gitLabAccount).not.toHaveBeenCalled();
    const onGitLab = "https://gitlab.com/acme/widgets/-/merge_requests/42";
    expect(await send(names.ACCOUNT, { url: onGitLab })).toBe("sam-on-gitlab");
    expect(gitHubAccount).toHaveBeenCalledTimes(1);
    for (const input of [
      undefined,
      {},
      { url: "https://gitlab.example.com/a/b/-/merge_requests/1" },
    ])
      await expect(send(names.ACCOUNT, input)).rejects.toThrow();
    gitLabAccount.mockResolvedValueOnce("");
    await expect(send(names.ACCOUNT, { url: onGitLab })).rejects.toThrow("GitLab account");
    expect(gitLabAccount).toHaveBeenCalledTimes(2);
  });

  it("takes no merge without the exact commit, and nothing it doesn't know", async () => {
    for (const input of [
      { headSha: undefined },
      { headSha: "main" },
      { account: undefined },
      { taskId: "task" },
      { admin: true },
      { method: "rebase" },
    ])
      await expect(
        send(names.MERGE, { taskId, url, headSha, account, ...input }),
      ).rejects.toThrow();
    expect(service.merge).not.toHaveBeenCalled();
    await send(names.MERGE, { taskId, url, headSha, account });
    expect(service.merge).toHaveBeenCalledWith(taskId, url, headSha, account);
  });

  it("removes a checkout only for its manager, the files shown and the session's own merge", async () => {
    const ask = (input = {}) => send(names.REMOVE_CHECKOUT, { taskId, url, removal, ...input });
    for (const input of [{ removal: undefined }, { removal: "yes" }, { path: "/tmp/a" }])
      await expect(ask(input)).rejects.toThrow();
    access.mockRejectedValueOnce(new Error("No access"));
    await expect(ask()).rejects.toThrow("No access");
    expect(access).toHaveBeenCalledWith(event, taskId, "manage");
    expect(opened.status).not.toHaveBeenCalled();
    opened.status.mockResolvedValueOnce({ ok: false, message: "GitHub didn't answer" });
    await expect(ask()).rejects.toThrow("GitHub didn't answer");
    expect(checkouts.answer).not.toHaveBeenCalled();

    const status = { state: "merged" };
    opened.status.mockResolvedValueOnce({ ok: true, status });
    await ask();
    expect(opened.status).toHaveBeenLastCalledWith(taskId, url, true);
    expect(checkouts.answer).toHaveBeenCalledWith(taskId, status, removal);
  });
});
