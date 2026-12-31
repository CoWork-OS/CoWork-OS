import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAX_REVIEW_TEXT,
  PULL_REQUEST_REVIEW_CHANNELS as C,
} from "../../../shared/pull-request-review";
import { GUEST_IPC_ALLOWLIST } from "../../security/guest-ipc-allowlist";
import { setupPullRequestReviewHandlers } from "../pull-request-review-handlers";

const { handlers, service } = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, data?: unknown) => Promise<unknown>>(),
  service: {
    read: vi.fn(async () => "page"),
    files: vi.fn(),
    submit: vi.fn(),
    reply: vi.fn(),
    resolve: vi.fn(),
    headBranch: vi.fn(() => "widgets"),
  },
}));
vi.mock("electron", () => ({
  ipcMain: {
    handle: (name: string, handler: (event: unknown, data?: unknown) => Promise<unknown>) =>
      handlers.set(name, handler),
  },
}));
vi.mock("../../git/pull-request-review", () => ({
  PullRequestReviewService: class {
    constructor() {
      return service;
    }
  },
}));
const gitLab = vi.hoisted(() => ({
  read: vi.fn(async () => "merge request"),
  resolve: vi.fn(),
  headBranch: vi.fn(() => "widgets"),
}));
vi.mock("../../git/gitlab-review", () => ({
  GitLabReviewService: class {
    constructor() {
      return gitLab;
    }
  },
}));
vi.mock("../../utils/rate-limiter", () => ({
  RATE_LIMIT_CONFIGS: {},
  rateLimiter: { configure: vi.fn(), check: () => true },
}));

const url = "https://github.com/Acme/widgets/pull/7";
const elsewhere = "https://github.com/other/thing/pull/7";
const headSha = "a".repeat(40);
const taskId = "3f0e8f7a-1d8c-4c6b-9a34-6f1f6d1d2c11";
const opener = "0b1d6c3e-52a7-4f0e-8d57-9f5a7c1e2b22";
const deps = {
  projects: vi.fn(async (): Promise<{ host?: "gitlab"; owner: string; repo: string }[]> => [
    { owner: "acme", repo: "Widgets" },
  ]),
  opened: vi.fn(async (_id: string, _pr: unknown) => false),
  sessionsOn: vi.fn(async (): Promise<string[]> => []),
  merge: vi.fn(async () => ({ merged: true as const })),
  isOwner: vi.fn(() => true),
  authorizeTask: vi.fn(async (): Promise<unknown> => undefined),
};
const send = (name: string, data?: unknown) => handlers.get(name)!({ sender: { id: 5 } }, data);
const comment = { path: "a.ts", line: 1, side: "RIGHT", body: "Hm" };
const account = "sam";
const review = { url, headSha, account, event: "COMMENT", body: "", comments: [comment] };
const touched = () => Object.values(service).some((method) => method.mock.calls.length > 0);

describe("pull request review IPC", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    deps.isOwner.mockReturnValue(true);
    deps.opened.mockResolvedValue(false);
    deps.sessionsOn.mockResolvedValue([]);
    setupPullRequestReviewHandlers(deps);
  });

  it("answers only the owner's own window", async () => {
    deps.isOwner.mockReturnValue(false);
    for (const name of Object.values(C)) {
      await expect(send(name, { url })).rejects.toThrow("desktop app");
      expect(GUEST_IPC_ALLOWLIST.has(name)).toBe(false);
    }
    expect(touched()).toBe(false);
  });

  it("knows only pull requests of the person's projects, and those their sessions opened", async () => {
    await send(C.READ, { url });
    expect(service.read).toHaveBeenCalledTimes(1);
    await expect(send(C.READ, { url: elsewhere })).rejects.toThrow("isn't in one of your projects");
    await expect(send(C.READ, { url: elsewhere, taskId })).rejects.toThrow("one of your projects");
    deps.opened.mockResolvedValue(true);
    await send(C.READ, { url: elsewhere, taskId });
    expect(service.read).toHaveBeenCalledTimes(2);
    expect(deps.authorizeTask).toHaveBeenCalledWith(expect.anything(), taskId, "manage");
    deps.authorizeTask.mockRejectedValueOnce(new Error("Not yours"));
    await expect(send(C.READ, { url: elsewhere, taskId })).rejects.toThrow("Not yours");
    expect(service.read).toHaveBeenCalledTimes(2);
  });

  it("asks GitLab only about projects that are on GitLab", async () => {
    const url = "https://gitlab.com/acme/widgets/-/merge_requests/7";
    // The person's project of the same name is on GitHub.
    await expect(send(C.READ, { url })).rejects.toThrow("isn't in one of your projects");
    deps.projects.mockResolvedValue([{ host: "gitlab", owner: "acme", repo: "Widgets" }]);
    expect(await send(C.READ, { url })).toBe("merge request");
    await send(C.RESOLVE, {
      url,
      threadId: "6a9c1750b37d513a43987b574953fceb50b03ce7",
      resolved: true,
    });
    expect(gitLab.resolve).toHaveBeenCalledTimes(1);
    await expect(send(C.READ, { url: "https://github.com/acme/widgets/pull/7" })).rejects.toThrow(
      "isn't in one of your projects",
    );
    expect(touched()).toBe(false);
    deps.projects.mockResolvedValue([{ owner: "acme", repo: "Widgets" }]);
  });

  it("takes no ids, commands or folders from the window, and nothing too long", async () => {
    const wrong: Array<[string, unknown]> = [
      [C.READ, undefined],
      [C.READ, { url: "https://github.com.evil.example/a/b/pull/1" }],
      [C.READ, { url, path: "/tmp" }],
      [C.FILES, { url, headSha: "main" }],
      [C.SUBMIT, { ...review, pullRequestId: "PR_1" }],
      [C.SUBMIT, { ...review, event: "DISMISS" }],
      [C.SUBMIT, { ...review, body: "x".repeat(MAX_REVIEW_TEXT + 1) }],
      [C.SUBMIT, { ...review, comments: Array(101).fill(comment) }],
      [C.SUBMIT, { ...review, comments: [{ ...comment, side: "BOTH" }] }],
      [C.SUBMIT, { ...review, comments: [{ ...comment, line: 0 }] }],
      [C.SUBMIT, { ...review, comments: [{ ...comment, body: " \n" }] }],
      [C.REPLY, { url, threadId: "T1", body: " ", account }],
      [C.REPLY, { url, threadId: "T1 --flag", body: "Hi", account }],
      [C.RESOLVE, { url, threadId: "T1", resolved: "yes" }],
      [C.MERGE, { url, headSha, account, method: "admin" }],
      // Without the account the window showed, nothing says who sends it.
      [C.SUBMIT, { ...review, account: undefined }],
      [C.REPLY, { url, threadId: "T1", body: "Hi" }],
      [C.MERGE, { url, headSha }],
    ];
    for (const [name, input] of wrong) await expect(send(name, input)).rejects.toThrow();
    expect(touched()).toBe(false);
    expect(deps.merge).not.toHaveBeenCalled();
    await send(C.SUBMIT, review);
    expect(service.submit).toHaveBeenCalledWith(
      expect.objectContaining({ number: 7 }),
      {
        headSha,
        event: "COMMENT",
        body: "",
        comments: [comment],
      },
      account,
    );
  });

  it("merges with the session that opened it, whoever asks", async () => {
    await send(C.MERGE, { url, headSha, account });
    expect(deps.merge).toHaveBeenLastCalledWith(null, url, headSha, account);
    deps.sessionsOn.mockResolvedValue(["unrelated", opener]);
    deps.opened.mockImplementation(async (id) => id === opener);
    await send(C.MERGE, { url, headSha, taskId, account });
    expect(deps.merge).toHaveBeenLastCalledWith(opener, url, headSha, account);
    expect(deps.sessionsOn).toHaveBeenLastCalledWith(expect.anything(), "widgets");
  });
});
