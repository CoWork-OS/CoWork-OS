import { dialog, ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import { RELEASE_CHANNELS as C } from "../../shared/release-review";
import type { AgentDaemon } from "../agent/daemon";
import type { SecureSettingsRepository } from "../database/SecureSettingsRepository";
import type { ArtifactRepository, TaskEventReplayRepository } from "../database/repository-facades";
import type { TaskPullRequestIndex } from "../git/task-pull-requests";
import { RelatedBranchService } from "../git/related-branches";
import type { LocalPreviewProcessService } from "../preview/LocalPreviewProcessService";
import { VisualCheckStore } from "../preview/visual-checks";
import { ReleaseReviewService, type Access } from "../release-review/service";
import { ReleaseFiles } from "../release-review/files";
import { redactSecrets } from "../memory/sensitive-content";
import { rateLimiter, RATE_LIMIT_CONFIGS } from "../utils/rate-limiter";
import { validateInput, UUIDSchema } from "../utils/validation";

const line = (max: number, min = 1) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .regex(/^[^\p{Cc}]*$/u)
    .refine((text) => !redactSecrets(text).count, "Remove private credentials before saving.");
const text = z
  .string()
  .trim()
  .max(2000)
  .refine((t) => !redactSecrets(t).count, "Remove private credentials before saving.");
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const base = z.object({ taskId: UUIDSchema }).strict();
const versioned = base.extend({ version: hash });
const hunks = z.array(hash).max(240);
export const releaseActionSchema = versioned.extend({
  action: z.discriminatedUnion("kind", [
    z
      .object({
        kind: z.literal("configure"),
        draft: z
          .object({
            recipeId: UUIDSchema.optional(),
            inputId: UUIDSchema.optional(),
            outputId: UUIDSchema.optional(),
            destination: line(250, 0),
            note: text,
            pullRequest: line(300).optional(),
            criteria: z
              .object({
                keyColumn: line(100),
                amountColumn: line(100),
                currency: z.enum(["USD", "EUR", "GBP", "none"]),
                ordered: z.boolean(),
                includeReview: z.boolean(),
                remote: z.enum(["local", "checks", "merged"]),
                requiredChecks: z.array(line(80)).max(30),
              })
              .strict(),
          })
          .strict(),
      })
      .strict(),
    z.object({ kind: z.literal("check") }).strict(),
    z.object({ kind: z.literal("approve") }).strict(),
    z.object({ kind: z.literal("withdraw") }).strict(),
    z.object({ kind: z.literal("accept"), hunks, response: text.optional() }).strict(),
    z.object({ kind: z.literal("refresh-remote") }).strict(),
    z.object({ kind: z.literal("save-recipe"), name: line(100) }).strict(),
    z
      .object({
        kind: z.literal("reply"),
        invitationId: UUIDSchema,
        binding: hash,
        text: text.refine((t) => !!t),
      })
      .strict(),
    z.object({ kind: z.literal("revoke"), invitationId: UUIDSchema }).strict(),
  ]),
});
const share = versioned.extend({
  scope: z.enum(["patch", "evidence", "note"]),
  by: line(120),
  hunks,
  issue: z.boolean(),
});

export function setupReleaseReviewHandlers(deps: {
  agentDaemon: AgentDaemon;
  settings: SecureSettingsRepository;
  artifacts: ArtifactRepository;
  previews: LocalPreviewProcessService;
  pullRequests: TaskPullRequestIndex;
  events: TaskEventReplayRepository;
  getMainWindow: () => BrowserWindow | null;
  ownerLabel: () => string;
  isOwner(event: IpcMainInvokeEvent): boolean;
  authorizeTask(
    event: IpcMainInvokeEvent,
    taskId: string,
    capability: "view" | "manage",
  ): Promise<unknown>;
}) {
  const { agentDaemon: host, settings, previews, artifacts, pullRequests, events } = deps;
  const files = new ReleaseFiles(host, artifacts);
  const service = new ReleaseReviewService({
    host,
    settings,
    events,
    pullRequests,
    files,
    branches: new RelatedBranchService(host, settings, previews),
    visual: new VisualCheckStore(settings),
  });
  function handle(channel: string, perform: (input: unknown, access: Access) => Promise<unknown>) {
    rateLimiter.configure(
      channel,
      channel === C.READ ? RATE_LIMIT_CONFIGS.frequent : RATE_LIMIT_CONFIGS.standard,
    );
    ipcMain.handle(channel, async (event, raw: unknown) => {
      if (!deps.isOwner(event)) throw new Error("Open this review in the owner's desktop app.");
      if (!rateLimiter.check(channel))
        throw new Error("Wait a moment before another review action.");
      return perform(raw, {
        authorize: (id, mode) => deps.authorizeTask(event, id, mode),
        by: deps.ownerLabel() || "Local owner",
      });
    });
  }
  handle(C.READ, (raw, access) => service.get(validateInput(base, raw, "review").taskId, access));
  handle(C.ATTENTION, (raw, access) =>
    service.attention(
      validateInput(
        z.object({ taskIds: z.array(UUIDSchema).max(20) }).strict(),
        raw,
        "review attention",
      ).taskIds,
      access,
    ),
  );
  handle(C.FILES, async (raw, access) => {
    const data = validateInput(
      base.extend({ search: line(150, 0).optional() }),
      raw,
      "review files",
    );
    await access.authorize(data.taskId, "manage");
    return files.find(access.authorize, data.search);
  });
  handle(C.PICK, async (raw, access) => {
    const { taskId } = validateInput(base, raw, "review file");
    await access.authorize(taskId, "manage");
    const parent = deps.getMainWindow();
    const workspace = host.getEffectiveWorkspaceForTask(taskId);
    if (!parent || !workspace) throw new Error("Open the working folder first.");
    const selection = await dialog.showOpenDialog(parent, {
      title: "Add a CSV from this task to Library",
      defaultPath: workspace.path,
      filters: [{ name: "CSV", extensions: ["csv"] }],
      properties: ["openFile"],
    });
    if (selection.canceled || !selection.filePaths[0]) return undefined;
    await access.authorize(taskId, "manage");
    return files.add(taskId, selection.filePaths[0]);
  });
  handle(C.APPLY, (raw, access) =>
    service.apply(validateInput(releaseActionSchema, raw, "release decision"), access),
  );
  handle(C.SHARE, (raw, access) =>
    service.share(validateInput(share, raw, "review packet"), access),
  );
  handle(C.EXPORT_CSV, (raw, access) =>
    service.exportCopy(validateInput(versioned, raw, "approved CSV"), access),
  );
  handle(C.ARTIFACT, (raw, access) =>
    service.artifact(
      validateInput(versioned.extend({ workspaceId: UUIDSchema }), raw, "release output"),
      access,
    ),
  );
  return service;
}
