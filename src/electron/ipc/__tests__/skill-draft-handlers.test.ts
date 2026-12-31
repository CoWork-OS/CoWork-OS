import { beforeEach, describe, expect, it, vi } from "vitest";
import { IPC_CHANNELS } from "../../../shared/types";

const { registered } = vi.hoisted(() => ({
  registered: new Map<string, (event: unknown, raw?: unknown) => Promise<unknown>>(),
}));
vi.mock("electron", () => ({
  ipcMain: { handle: vi.fn((channel, handler) => registered.set(channel, handler)) },
}));

import { GUEST_IPC_ALLOWLIST } from "../../security/guest-ipc-allowlist";
import { rateLimiter } from "../../utils/rate-limiter";
import { setupSkillDraftHandlers } from "../skill-draft-handlers";

const TASK = "11111111-1111-4111-8111-111111111111";
const HASH = "a".repeat(64);
const event = { sender: { id: 1 } };
const authorizeTask = vi.fn(async (): Promise<unknown> => ({}));
const service = {
  list: vi.fn(async () => []),
  save: vi.fn(async () => ({ ok: false as const, error: "x" })),
  decline: vi.fn(async () => ({ ok: false as const, error: "x" })),
};
const call = (channel: string, raw: unknown) => registered.get(channel)!(event, raw);

const save = { taskId: TASK, draftId: "sp_1_ab", contentHash: HASH };
const edits = { name: "Name", whenToUse: "Weekly", instructions: "Do it" };
const GOOD: [string, object, "view" | "manage", keyof typeof service, unknown][] = [
  [IPC_CHANNELS.SKILL_DRAFT_LIST, { taskId: TASK }, "view", "list", TASK],
  [IPC_CHANNELS.SKILL_DRAFT_SAVE, { ...save, edits }, "manage", "save", { ...save, edits }],
  [
    IPC_CHANNELS.SKILL_DRAFT_DECLINE,
    { taskId: TASK, draftId: "sp_1_ab" },
    "manage",
    "decline",
    { taskId: TASK, draftId: "sp_1_ab" },
  ],
];

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(rateLimiter, "check").mockReturnValue(true);
  setupSkillDraftHandlers({ authorizeTask, service });
});

describe("skill draft handlers", () => {
  it.each(GOOD)("%s checks the person's right first", async (channel, raw, right, method, arg) => {
    await call(channel, raw);
    expect(authorizeTask).toHaveBeenCalledWith(event, TASK, right);
    expect(service[method]).toHaveBeenCalledExactlyOnceWith(arg);

    authorizeTask.mockRejectedValueOnce(new Error("Not allowed."));
    await expect(call(channel, raw)).rejects.toThrow("Not allowed.");
    expect(service[method]).toHaveBeenCalledTimes(1);
  });

  it.each(GOOD)("%s is limited and closed to guests", async (channel, raw, _right, method) => {
    vi.spyOn(rateLimiter, "check").mockReturnValue(false);
    await expect(call(channel, raw)).rejects.toThrow("Rate limit");
    expect(service[method]).not.toHaveBeenCalled();
    expect(GUEST_IPC_ALLOWLIST.has(channel)).toBe(false);
  });

  it.each([
    ["no hash", { taskId: TASK, draftId: "sp_1" }],
    ["a bad hash", { ...save, contentHash: "abc" }],
    ["a path as id", { ...save, draftId: "../../x" }],
    ["another task format", { ...save, taskId: "task" }],
    ["an extra field", { ...save, skillId: "mine" }],
    ["an empty name", { ...save, edits: { ...edits, name: "  " } }],
    ["a long name", { ...save, edits: { ...edits, name: "n".repeat(101) } }],
    ["a long use", { ...save, edits: { ...edits, whenToUse: "n".repeat(401) } }],
    ["long instructions", { ...save, edits: { ...edits, instructions: "n".repeat(20_001) } }],
    ["a missing field", { ...save, edits: { name: "n" } }],
  ])("refuses to save with %s", async (_what, raw) => {
    await expect(call(IPC_CHANNELS.SKILL_DRAFT_SAVE, raw)).rejects.toThrow();
    expect(authorizeTask).not.toHaveBeenCalled();
    expect(service.save).not.toHaveBeenCalled();
  });
});
