/**
 * Tells Settings which sandbox shell commands get on this computer, so a computer without one
 * says so before a task runs into it.
 */
import { ipcMain, type IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import { IPC_CHANNELS, type CommandSandboxStatus } from "../../shared/types";
import { loadPolicies } from "../admin/policies";
import { detectAvailableSandbox, resetDockerCache } from "../agent/sandbox/sandbox-factory";
import { validateInput } from "../utils/validation";

const RequestSchema = z.object({ recheck: z.boolean().optional() }).strict();

export async function readCommandSandboxStatus(recheck = false): Promise<CommandSandboxStatus> {
  // Docker is looked for once per run; it may have been installed or started since.
  if (recheck) resetDockerCache();
  const { runtime } = loadPolicies();
  const type = await detectAvailableSandbox();
  return {
    type: type === "macos" || type === "docker" ? type : "none",
    unsandboxedAllowed: runtime.allowUnsandboxedShell === true && !runtime.requireSandboxForShell,
  };
}

export function setupCommandSandboxHandlers(deps: {
  assertTrustedSender: (event: IpcMainInvokeEvent) => void;
}): void {
  ipcMain.handle(IPC_CHANNELS.COMMAND_SANDBOX_STATUS, async (event, raw: unknown) => {
    deps.assertTrustedSender(event);
    const { recheck } = validateInput(RequestSchema, raw ?? {}, "command sandbox request");
    return readCommandSandboxStatus(recheck);
  });
}
