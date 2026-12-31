import { dialog, ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import { SessionHandoffManifestSchema } from "../../shared/managed-session-schemas";
import { SESSION_HANDOFF_RECEIVE } from "../../shared/session-handoff-receive";
import type { DesktopHandoffReceiver } from "../managed/session-handoff-receiver";
import type { PrincipalCapabilityMiddleware } from "../security/PrincipalCapabilityMiddleware";
import { StringIdSchema, validateInput } from "../utils/validation";

const receiveSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("receipt"), taskId: StringIdSchema }).strict(),
  z.object({ action: z.literal("inbox"), environmentId: StringIdSchema }).strict(),
  z
    .object({
      action: z.literal("review"),
      environmentId: StringIdSchema,
      agentId: StringIdSchema,
      packageId: SessionHandoffManifestSchema.shape.packageId,
    })
    .strict(),
  z
    .object({
      action: z.literal("accept"),
      reviewId: z.string().uuid(),
      reviewDigest: z.string().regex(/^[a-f0-9]{64}$/),
      approved: z.literal(true),
    })
    .strict(),
]);

export function setupSessionHandoffReceive(deps: {
  receiver: Pick<DesktopHandoffReceiver, "receive">;
  getMainWindow: () => BrowserWindow | null;
  principals: Pick<PrincipalCapabilityMiddleware, "principalForClient" | "authorizeGlobalManage">;
  checkRateLimit: (channel: string) => void;
}) {
  const trusted = (event: IpcMainInvokeEvent) => {
    const win = deps.getMainWindow();
    if (
      !win ||
      win.isDestroyed() ||
      win.webContents !== event.sender ||
      event.senderFrame !== win.webContents.mainFrame
    )
      throw new Error("Receive handoffs from the main desktop window.");
    deps.principals.authorizeGlobalManage(
      deps.principals.principalForClient(event.sender.id),
      "receive handoffs",
    );
    return win;
  };

  ipcMain.handle(SESSION_HANDOFF_RECEIVE, async (event, raw: unknown) => {
    trusted(event);
    deps.checkRateLimit(SESSION_HANDOFF_RECEIVE);
    const input = validateInput(receiveSchema, raw, "local handoff");
    return deps.receiver.receive(event.sender.id, input, async (scope) => {
      const { review, workspacePath, agentName, environmentName } = scope;
      const edits = review.checkout?.files.length ?? 0;
      const copies = review.files.filter((file) => !file.alreadyPresent).length;
      const answer = await dialog.showMessageBox(trusted(event), {
        type: "warning",
        buttons: ["Cancel", "Receive and start"],
        cancelId: 0,
        defaultId: 0,
        message: "Receive this handoff and start a local session?",
        detail: [
          review.checkout
            ? `Edit ${edits} file(s) on ${review.checkout.targetBranch}.`
            : `Restore ${copies} new text document(s).`,
          workspacePath,
          `Start ${agentName} v${review.destination.agentVersion} in ${environmentName} using its configured model. Access · ${scope.accessLabel}`,
          "The source is unverified. Only continue if you trust this package and compared its checksum.",
          `SHA-256  ${review.manifestChecksum}`,
        ].join("\n\n"),
      });
      trusted(event);
      return answer.response === 1;
    });
  });
}
