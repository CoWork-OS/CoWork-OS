import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, raw?: unknown) => Promise<unknown>>(),
  detect: vi.fn(),
  resetDocker: vi.fn(),
  runtime: { allowUnsandboxedShell: true, requireSandboxForShell: false },
}));

vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, raw?: unknown) => Promise<unknown>) =>
      mocks.handlers.set(channel, handler),
  },
}));
vi.mock("../../admin/policies", () => ({ loadPolicies: () => ({ runtime: mocks.runtime }) }));
vi.mock("../../agent/sandbox/sandbox-factory", () => ({
  detectAvailableSandbox: mocks.detect,
  resetDockerCache: mocks.resetDocker,
}));

import { IPC_CHANNELS } from "../../../shared/types";
import { setupCommandSandboxHandlers } from "../command-sandbox-handlers";

const assertTrustedSender = vi.fn();
const ask = (raw?: unknown) => mocks.handlers.get(IPC_CHANNELS.COMMAND_SANDBOX_STATUS)!({}, raw);

describe("command sandbox status", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    assertTrustedSender.mockReset();
    mocks.runtime = { allowUnsandboxedShell: true, requireSandboxForShell: false };
    mocks.detect.mockResolvedValue("none");
    setupCommandSandboxHandlers({ assertTrustedSender });
  });

  it("reports a computer without a sandbox and looks for Docker again only when asked", async () => {
    await expect(ask()).resolves.toEqual({ type: "none", unsandboxedAllowed: true });
    expect(mocks.resetDocker).not.toHaveBeenCalled();

    mocks.detect.mockResolvedValue("docker");
    await expect(ask({ recheck: true })).resolves.toEqual({
      type: "docker",
      unsandboxedAllowed: true,
    });
    expect(mocks.resetDocker).toHaveBeenCalledOnce();
  });

  it("says when administrator policy refuses commands without a sandbox", async () => {
    mocks.runtime = { allowUnsandboxedShell: true, requireSandboxForShell: true };
    await expect(ask()).resolves.toMatchObject({ unsandboxedAllowed: false });
  });

  it("refuses an untrusted window and unknown arguments", async () => {
    await expect(ask({ recheck: "yes" })).rejects.toThrow();
    assertTrustedSender.mockImplementation(() => {
      throw new Error("untrusted");
    });
    await expect(ask()).rejects.toThrow("untrusted");
    expect(mocks.detect).not.toHaveBeenCalled();
  });
});
