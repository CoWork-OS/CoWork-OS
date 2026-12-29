import { beforeEach, describe, expect, it, vi } from "vitest";
import { MESSAGE_RERUN_CHANNELS as names } from "../../../shared/message-rerun";
import { ForkSendError } from "../../agent/message-rerun";
import { GUEST_IPC_ALLOWLIST } from "../../security/guest-ipc-allowlist";
import { setupMessageRerunHandlers } from "../message-rerun-handlers";

const { handlers, mainWindow } = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, data?: unknown) => Promise<unknown>>(),
  mainWindow: vi.fn(),
}));
vi.mock("electron", () => ({
  ipcMain: {
    handle: (name: string, handler: (event: unknown, data?: unknown) => Promise<unknown>) =>
      handlers.set(name, handler),
  },
}));
vi.mock("../claude-code-handlers", () => ({ isMainWindowSender: mainWindow }));

const taskId = "3f2b8c1e-7a54-4d1b-9c55-0d8f6f1f2a01";
const send = (name: string, data?: unknown) => handlers.get(name)!({ sender: { id: 5 } }, data);
const inputs: [string, unknown][] = [
  [names.PREVIEW, { taskId, messageId: "e2" }],
  [names.RUN, { taskId, messageId: "e2", shownText: "Old", text: "New" }],
  [names.VERSIONS, taskId],
];

describe("edited message IPC", () => {
  const service = { preview: vi.fn(), run: vi.fn(), versions: vi.fn() };
  const isOwner = vi.fn();
  const authorizeTask = vi.fn();
  const onCreated = vi.fn();
  const discard = vi.fn();
  const untouched = () => {
    for (const call of Object.values(service)) expect(call).not.toHaveBeenCalled();
  };

  beforeEach(() => {
    vi.resetAllMocks();
    isOwner.mockReturnValue(true);
    mainWindow.mockReturnValue(true);
    setupMessageRerunHandlers({
      getMainWindow: () => null,
      isOwner,
      authorizeTask,
      service: () => service,
      onCreated,
      discard,
    });
  });

  it("answers only the owner's main window, for a session it may manage", async () => {
    for (const [name, input] of inputs) {
      expect(GUEST_IPC_ALLOWLIST.has(name)).toBe(false);
      isOwner.mockReturnValueOnce(false);
      await expect(send(name, input)).rejects.toThrow("owner's main window");
      mainWindow.mockReturnValueOnce(false);
      await expect(send(name, input)).rejects.toThrow("owner's main window");
      authorizeTask.mockRejectedValueOnce(new Error("not yours"));
      await expect(send(name, input)).rejects.toThrow("not yours");
    }
    untouched();
  });

  it("refuses input that isn't an edited message", async () => {
    const run = inputs[1]![1] as object;
    for (const input of [undefined, { ...run, taskId: "../x" }, { ...run, text: "  " }])
      await expect(send(names.RUN, input)).rejects.toThrow();
    await expect(send(names.RUN, { ...run, agentConfig: {} })).rejects.toThrow();
    await expect(send(names.PREVIEW, { taskId })).rejects.toThrow();
    await expect(send(names.VERSIONS, { taskId })).rejects.toThrow();
    untouched();
  });

  it("registers the new session, and removes it when its message was refused", async () => {
    const task = { id: "new" };
    service.run.mockResolvedValueOnce({ task, sourceTaskId: taskId });
    await expect(send(names.RUN, inputs[1]![1])).resolves.toBe(task);
    expect(service.run.mock.calls[0]![1]).toEqual({ fromMainWindow: true });
    expect(onCreated).toHaveBeenCalledWith(task, taskId);
    expect(discard).not.toHaveBeenCalled();

    service.run.mockRejectedValueOnce(new ForkSendError("new", new Error("No plan left")));
    await expect(send(names.RUN, inputs[1]![1])).rejects.toThrow("No plan left");
    expect(discard).toHaveBeenCalledWith("new");

    discard.mockClear();
    service.run.mockRejectedValueOnce(new Error("Nothing was made"));
    await expect(send(names.RUN, inputs[1]![1])).rejects.toThrow("Nothing was made");
    expect(discard).not.toHaveBeenCalled();
  });
});
