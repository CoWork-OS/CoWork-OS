import * as fs from "node:fs/promises";
import * as path from "node:path";
import { ipcMain, type IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import {
  CODE_EDITOR_CHANNELS as C,
  splitFilePosition,
  type CodeEditorTarget,
} from "../../shared/code-editors";
import type { AgentDaemon } from "../agent/daemon";
import type { CodeEditors } from "../code-editors/CodeEditors";
import type { EditorPlace } from "../code-editors/editor-catalog";
import { assertWorkspaceFilesystemAccess } from "../security/access-profile-paths";
import { resolveTerminalCheckout } from "../terminal/terminal-checkout";
import { isPathInside, isPathStrictlyInside } from "../utils/path-containment";
import { RATE_LIMIT_CONFIGS, rateLimiter } from "../utils/rate-limiter";
import { UUIDSchema, validateInput } from "../utils/validation";

const position = {
  path: z.string().min(1).max(4096).optional(),
  line: z.number().int().min(1).max(9_999_999).optional(),
  editor: z.string().min(1).max(60).optional(),
};
const targetSchema = z.union([
  z.object({ taskId: UUIDSchema, ...position }).strict(),
  z.object({ workspacePath: z.string().min(1).max(4096), ...position }).strict(),
]);
const chooseSchema = z.object({ id: z.string().min(1).max(60).nullable() }).strict();

export interface CodeEditorHandlerDeps {
  agentDaemon: AgentDaemon;
  editors: Pick<CodeEditors, "state" | "choose" | "open">;
  isOwner(event: IpcMainInvokeEvent): boolean;
  authorizeTask(event: IpcMainInvokeEvent, taskId: string, capability: "view"): Promise<unknown>;
  /** The registered project's folder; undefined for a folder CoWork doesn't know. */
  projectRoot(workspacePath: string): Promise<string | undefined>;
  /** The same checks as opening a file with its default app. Null when it doesn't exist. */
  resolveFile(filePath: string, workspacePath: string): Promise<string | null>;
}

const MISSING = "That file isn't there any more.";

async function taskPlace(
  deps: CodeEditorHandlerDeps,
  event: IpcMainInvokeEvent,
  target: Extract<CodeEditorTarget, { taskId: string }>,
): Promise<EditorPlace> {
  await deps.authorizeTask(event, target.taskId, "view");
  const task = await deps.agentDaemon.getTaskById(target.taskId);
  const workspace = task && deps.agentDaemon.getWorkspaceById(task.workspaceId);
  if (!task || !workspace) throw new Error("This session's project is unavailable.");
  // After a merge the files are in the project folder.
  const owner = task.worktreeStatus === "merged" ? undefined : task;
  const { checkout } = await resolveTerminalCheckout(deps.agentDaemon, workspace, owner);
  if (!target.path) return { root: checkout.root };
  const file = await fs
    .realpath(path.resolve(checkout.root, target.path))
    .catch(() => Promise.reject(new Error(MISSING)));
  if (!isPathInside(checkout.root, file)) throw new Error("That file is outside the project.");
  const effective = owner ? deps.agentDaemon.getEffectiveWorkspaceForTask(task.id) : workspace;
  assertWorkspaceFilesystemAccess(effective ?? workspace, file, "read", "file");
  return { root: checkout.root, file, line: target.line };
}

async function projectPlace(
  deps: CodeEditorHandlerDeps,
  target: Extract<CodeEditorTarget, { workspacePath: string }>,
): Promise<EditorPlace> {
  const root = await deps.projectRoot(target.workspacePath);
  if (!root) throw new Error("CoWork OS doesn't know this project folder.");
  if (!target.path) return { root };
  const find = (file: string) => deps.resolveFile(file, target.workspacePath);
  // A link such as "src/app.ts:42" names a line, unless a file really has that name.
  const split = splitFilePosition(target.path);
  const exact = split.line ? await find(target.path).catch(() => null) : null;
  const file = exact ?? (await find(split.path));
  if (!file) throw new Error(MISSING);
  // A file of a session's checkout opens with that checkout, not with the main project.
  const checkouts = path.join(root, ".cowork-worktrees");
  const checkout = isPathStrictlyInside(checkouts, file)
    ? path.join(checkouts, path.relative(checkouts, file).split(path.sep)[0])
    : undefined;
  return {
    root: checkout ?? (isPathInside(root, file) ? root : path.dirname(file)),
    file,
    line: target.line ?? (exact ? undefined : split.line),
    column: exact || target.line ? undefined : split.column,
  };
}

/** "Open in VS Code": starts a program on this computer, so only the owner's window may ask. */
export function setupCodeEditorHandlers(deps: CodeEditorHandlerDeps): void {
  function handle(channel: string, perform: (event: IpcMainInvokeEvent, raw: unknown) => unknown) {
    rateLimiter.configure(
      channel,
      channel === C.LIST ? RATE_LIMIT_CONFIGS.frequent : RATE_LIMIT_CONFIGS.standard,
    );
    ipcMain.handle(channel, async (event, raw: unknown) => {
      if (!deps.isOwner(event)) throw new Error("Open this in the owner's desktop app.");
      if (!rateLimiter.check(channel)) throw new Error("Wait a moment, then try again.");
      return perform(event, raw);
    });
  }
  handle(C.LIST, () => deps.editors.state());
  handle(C.CHOOSE, (_event, raw) =>
    deps.editors.choose(validateInput(chooseSchema, raw, "code editor").id),
  );
  handle(C.OPEN, async (event, raw) => {
    const target = validateInput(targetSchema, raw, "code editor target");
    const place =
      "taskId" in target ? await taskPlace(deps, event, target) : await projectPlace(deps, target);
    // A link can name a folder: the editor then shows that folder.
    const folder = place.file && (await fs.stat(place.file)).isDirectory();
    await deps.editors.open(folder && place.file ? { root: place.file } : place, target.editor);
  });
}
