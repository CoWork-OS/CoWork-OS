import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RELATED_BRANCH_CHANNELS as names } from "../../../shared/related-branches";
import { setupRelatedBranchHandlers } from "../related-branch-handlers";

const { handlers, check, list, link, access, owner } = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, data: unknown) => unknown>(),
  check: vi.fn(),
  list: vi.fn(),
  link: vi.fn(),
  access: vi.fn(),
  owner: vi.fn(),
}));
vi.mock("electron", () => ({
  ipcMain: {
    handle: (name: string, handler: (event: unknown, data: unknown) => unknown) =>
      handlers.set(name, handler),
  },
}));
vi.mock("../../git/related-branches", () => ({
  RelatedBranchService: class {
    list = list;
    link = link;
    check = check;
  },
}));

describe("repository link IPC", () => {
  const taskId = randomUUID(),
    relatedTaskId = randomUUID();
  const valid = { taskId, relatedTaskId, binding: "1".repeat(64), approved: true };
  const event = { sender: { id: 5 } };
  const send = (name: string, data: unknown) => handlers.get(name)!(event, data);
  beforeEach(() => {
    vi.clearAllMocks();
    owner.mockReturnValue(true);
    setupRelatedBranchHandlers({
      agentDaemon: {} as never,
      previews: {} as never,
      settings: {} as never,
      isOwner: owner,
      authorizeTask: access,
    });
  });
  it("only accepts host-derived check plans and an explicit choice", async () => {
    for (const input of [
      { approved: false },
      { command: "test" },
      { cwd: "/other" },
      { url: "https://example.invalid" },
      { env: {} },
      { binding: "changed" },
      { relatedTaskId: "unknown" },
    ]) {
      expect(() => send(names.CHECK, { ...valid, ...input })).toThrow();
    }
    expect(check).not.toHaveBeenCalled();
    send(names.CHECK, valid);
    expect(check).toHaveBeenCalledWith(taskId, relatedTaskId, valid.binding, expect.any(Function));
    await check.mock.calls[0][3](relatedTaskId, "manage");
    expect(access).toHaveBeenCalledWith(event, relatedTaskId, "manage");
  });
  it("blocks non-owner requests even for branch metadata", () => {
    owner.mockReturnValue(false);
    expect(() => send(names.LIST, { taskId })).toThrow("desktop app");
    expect(() => send(names.LINK, { taskId, relatedTaskId, revision: valid.binding })).toThrow(
      "desktop app",
    );
    expect(() => send(names.CHECK, valid)).toThrow("desktop app");
    expect(list).not.toHaveBeenCalled();
    expect(link).not.toHaveBeenCalled();
    expect(check).not.toHaveBeenCalled();
  });
});
