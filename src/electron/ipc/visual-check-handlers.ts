import { ipcMain, type IpcMainInvokeEvent, type WebContents } from "electron";
import { z } from "zod";
import {
  VISUAL_CHECK_CHANNELS,
  type VisualCheckPage,
  type VisualCheckScreen,
  type VisualCheckSource,
} from "../../shared/visual-checks";
import type { AgentDaemon } from "../agent/daemon";
import { getBrowserSessionManager } from "../browser/browser-session-manager";
import { getBrowserWorkbenchService } from "../browser/browser-workbench-service";
import { passwordRecentlyFilled } from "../browser/credentials/autofill";
import { privateCaptureGuard } from "../browser/credentials/private-capture-guard";
import type { SecureSettingsRepository } from "../database/SecureSettingsRepository";
import { redactSecrets } from "../memory/sensitive-content";
import type { LocalPreviewProcessService } from "../preview/LocalPreviewProcessService";
import {
  describePreviewSource,
  previewContentKey,
  resolvePreviewCheckout,
} from "../preview/preview-checkout";
import {
  summarizeVisualCheck,
  visualCheckDetail,
  VisualCheckStore,
} from "../preview/visual-checks";
import { UUIDSchema, validateInput } from "../utils/validation";

const taskSchema = z.object({ taskId: UUIDSchema }).strict();
const itemSchema = taskSchema.extend({ id: UUIDSchema });
const pageSchema = taskSchema.extend({
  sessionId: z.string().trim().min(1).max(200),
  tabId: z.string().trim().min(1).max(200),
});
const instruction = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !redactSecrets(value).count, "Remove private credentials from the check.");
const saveSchema = pageSchema.extend({
  gesture: instruction(300),
  expected: instruction(500),
  revision: z.string().max(512),
  binding: z.string().length(64),
});
const reviewSchema = pageSchema.extend({
  id: UUIDSchema,
  verdict: z.enum(["passed", "failed"]),
});

type Deps = {
  agentDaemon: AgentDaemon;
  settings: SecureSettingsRepository;
  previews: Pick<LocalPreviewProcessService, "list">;
  isOwner(event: IpcMainInvokeEvent): boolean;
  authorizeTask(
    event: IpcMainInvokeEvent,
    taskId: string,
    capability: "view" | "manage",
  ): Promise<unknown>;
};

function assertPublicInput({ taskId, sessionId }: VisualCheckPage) {
  if (passwordRecentlyFilled(taskId, sessionId)) {
    throw new Error("Wait until private input is no longer visible before capturing the page.");
  }
}

async function capture(contents: WebContents): Promise<VisualCheckScreen> {
  const page = await contents.capturePage();
  if (page.isEmpty()) throw new Error("The browser is not visible. Reopen this page.");
  const { width, height } = page.getSize();
  const scale = Math.min(1, 1080 / width, 1080 / height);
  const image = scale < 1 ? page.resize({ width: Math.max(1, Math.round(width * scale)) }) : page;
  const jpeg = image.toJPEG(72);
  if (!jpeg.length || jpeg.length > 400_000) {
    throw new Error("The screen is too large to save. Try a smaller browser pane.");
  }
  return { width, height, dataUrl: "data:image/jpeg;base64," + jpeg.toString("base64") };
}

export function setupVisualCheckHandlers({
  agentDaemon,
  settings,
  previews,
  isOwner,
  authorizeTask,
}: Deps) {
  const store = new VisualCheckStore(settings);
  async function authorize(event: IpcMainInvokeEvent, taskId: string, action: "view" | "manage") {
    if (!isOwner(event)) throw new Error("Open visual checks in the desktop app.");
    await authorizeTask(event, taskId, action);
    const task = await agentDaemon.getTaskById(taskId);
    if (!task || task.id !== taskId) throw new Error("This task is unavailable.");
    const workspace = agentDaemon.getWorkspaceById(task.workspaceId);
    if (!workspace || workspace.id !== task.workspaceId)
      throw new Error("This workspace is unavailable.");
    return { task, workspace };
  }

  async function inspect(
    event: IpcMainInvokeEvent,
    page: VisualCheckPage,
    action: "view" | "manage",
  ) {
    const { task, workspace } = await authorize(event, page.taskId, action);
    const { taskId, sessionId, tabId } = page;
    const workbench = getBrowserWorkbenchService();
    const checkout = await resolvePreviewCheckout(agentDaemon, workspace, task);
    const contents: WebContents | null = await workbench.getTabContents(taskId, sessionId);
    const session = workbench.getSession(taskId, sessionId);
    const owner = contents && getBrowserSessionManager().findTabOwner(contents.id);
    if (
      !session ||
      session.tabId !== tabId ||
      session.sessionId !== sessionId ||
      !contents ||
      contents.isDestroyed() ||
      contents.id !== session.webContentsId ||
      !owner ||
      owner.taskId !== taskId ||
      owner.tabId !== tabId ||
      owner.sessionId !== sessionId ||
      contents.isLoadingMainFrame()
    ) {
      throw new Error("Wait for this browser tab to finish loading, then refresh the check.");
    }
    const url = new URL(contents.getURL());
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
      throw new Error("Open a browser page or a local preview to save a screen.");
    }
    const running = previews
      .list()
      .filter((p) => p.status === "ready" && new URL(p.url).origin === url.origin);
    const description = describePreviewSource(checkout, url, running);
    const launch = running[0];
    const sourceId =
      description.state === "confirmed" && launch
        ? previewContentKey([taskId, sessionId, tabId, launch.id, launch.workingDirectory])
        : "";
    const source: VisualCheckSource = {
      ...description,
      binding: previewContentKey([
        taskId,
        sessionId,
        tabId,
        String(contents.id),
        url.href,
        sourceId,
        description.state,
        checkout.contentKey,
        checkout.revision,
      ]),
    };
    return { contents, checkout, source, sourceId };
  }

  async function snapshot(
    event: IpcMainInvokeEvent,
    page: VisualCheckPage,
    before: Awaited<ReturnType<typeof inspect>>,
  ) {
    if (before.source.state === "mismatch" || before.source.state === "stale") {
      throw new Error(before.source.message);
    }
    assertPublicInput(page);
    const assertCaptureAllowed = privateCaptureGuard();
    const screen = await capture(before.contents);
    assertCaptureAllowed();
    const after = await inspect(event, page, "manage");
    assertCaptureAllowed();
    assertPublicInput(page);
    if (before.source.binding !== after.source.binding || before.contents !== after.contents) {
      throw new Error(
        "The page or checkout changed during capture. Refresh the check and try again.",
      );
    }
    return screen;
  }

  // Historical records remain readable after a checkout disappears. They never
  // count as evidence for a new checkout or for an unavailable revision.
  ipcMain.handle(VISUAL_CHECK_CHANNELS.LIST, async (event, raw: unknown) => {
    const { taskId } = validateInput(taskSchema, raw, "visual checks");
    const { workspace, task } = await authorize(event, taskId, "view");
    const entries = store.history(taskId);
    if (!entries.length) return { checks: [] };
    const checkout = await resolvePreviewCheckout(agentDaemon, workspace, task).catch(
      () => undefined,
    );
    return { checks: entries.map((entry) => summarizeVisualCheck(entry, checkout)) };
  });
  ipcMain.handle(VISUAL_CHECK_CHANNELS.READ, async (event, raw: unknown) => {
    const { taskId, id } = validateInput(itemSchema, raw, "visual check");
    const { workspace, task } = await authorize(event, taskId, "view");
    const entry = store.get(taskId, id);
    const checkout = await resolvePreviewCheckout(agentDaemon, workspace, task).catch(
      () => undefined,
    );
    return visualCheckDetail(entry, checkout);
  });
  ipcMain.handle(VISUAL_CHECK_CHANNELS.PAGE, async (event, raw: unknown) => {
    const page = validateInput(pageSchema, raw, "visual check page");
    return (await inspect(event, page, "view")).source;
  });
  ipcMain.handle(VISUAL_CHECK_CHANNELS.SAVE, async (event, raw: unknown) => {
    const page = validateInput(saveSchema, raw, "save visual check");
    const before = await inspect(event, page, "manage");
    const { source, sourceId, checkout } = before;
    if (page.binding !== source.binding || page.revision !== source.revision) {
      throw new Error("The page or checkout changed. Refresh the check before saving.");
    }
    const start = await snapshot(event, page, before);
    const entry = store.save({
      taskId: page.taskId,
      gesture: page.gesture,
      expected: page.expected,
      route: source.route,
      branch: source.branch,
      head: source.head,
      revision: source.revision,
      sourceId,
      contentKey: sourceId ? checkout.contentKey : "",
      start,
    });
    return visualCheckDetail(entry, checkout);
  });
  ipcMain.handle(VISUAL_CHECK_CHANNELS.REVIEW, async (event, raw: unknown) => {
    const page = validateInput(reviewSchema, raw, "review visual check");
    const before = await inspect(event, page, "manage");
    const { checkout, sourceId } = before;
    const entry = store.get(page.taskId, page.id);
    if (
      !sourceId ||
      entry.sourceId !== sourceId ||
      summarizeVisualCheck(entry, checkout).status !== "pending"
    ) {
      throw new Error("Return to the original preview tab or repeat the check on this one.");
    }
    const result = await snapshot(event, page, before);
    return visualCheckDetail(
      store.review(page.taskId, page.id, page.verdict, result, checkout, sourceId),
      checkout,
    );
  });
  ipcMain.handle(VISUAL_CHECK_CHANNELS.REMOVE, async (event, raw: unknown) => {
    const { taskId, id } = validateInput(itemSchema, raw, "remove visual check");
    await authorize(event, taskId, "manage");
    store.remove(taskId, id);
  });
}
