import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import * as path from "node:path";
import { z } from "zod";
import {
  MAX_FOUND_PROJECTS,
  ONBOARDING_IPC_CHANNELS,
  type CodexSignIn,
  type FoundProject,
  type FoundProjects,
} from "../../shared/onboarding";
import {
  DEFAULT_WORKSPACE_PERMISSIONS,
  type ExternalRuntimeAgent,
  type Workspace,
  type WorkspacePermissions,
} from "../../shared/types";
import { checkCodexSignIn } from "../onboarding/codex-sign-in";
import { listInstalledAgents } from "../onboarding/installed-agents";
import { findProjects, type FindProjectsOptions } from "../onboarding/project-history";
import { RATE_LIMIT_CONFIGS, rateLimiter } from "../utils/rate-limiter";
import { validateInput } from "../utils/validation";
import { isMainWindowSender } from "./claude-code-handlers";

const FindProjectsSchema = z.object({ includeUsage: z.boolean() }).strict();
const AddProjectsSchema = z
  .object({ paths: z.array(z.string().min(1).max(4096)).min(1).max(MAX_FOUND_PROJECTS) })
  .strict();

export interface OnboardingHandlerDeps {
  getMainWindow: () => BrowserWindow | null;
  workspaces: {
    findAll: () => Promise<Workspace[]>;
    create: (name: string, path: string, permissions: WorkspacePermissions) => Promise<Workspace>;
  };
  checkCodex?: () => Promise<CodexSignIn>;
  listAgents?: () => Promise<ExternalRuntimeAgent[]>;
  find?: (options: FindProjectsOptions) => Promise<FoundProjects>;
}

export function setupOnboardingHandlers(deps: OnboardingHandlerDeps): void {
  /** What the last search found. Only these folders can be added here. */
  let offered = new Map<string, FoundProject>();
  let searching: Promise<FoundProjects> | null = null;

  const handle = <T>(channel: string, run: (raw: unknown) => Promise<T>) => {
    rateLimiter.configure(channel, RATE_LIMIT_CONFIGS.standard);
    ipcMain.handle(channel, async (event: IpcMainInvokeEvent, raw: unknown) => {
      if (!isMainWindowSender(event, deps.getMainWindow())) {
        throw new Error("This check is only available in the main window.");
      }
      if (!rateLimiter.check(channel)) throw new Error("Rate limit exceeded. Try again shortly.");
      return run(raw);
    });
  };

  // These two take no arguments, so there is nothing from the window to validate.
  handle(ONBOARDING_IPC_CHANNELS.CHECK_CODEX_SIGN_IN, () =>
    (deps.checkCodex ?? checkCodexSignIn)(),
  );
  handle(ONBOARDING_IPC_CHANNELS.LIST_INSTALLED_AGENTS, () =>
    (deps.listAgents ?? listInstalledAgents)(),
  );

  handle(ONBOARDING_IPC_CHANNELS.FIND_PROJECTS, async (raw) => {
    const { includeUsage } = validateInput(FindProjectsSchema, raw, "project search");
    // A second click waits for the search that is running.
    searching ??= (async () => {
      const known = (await deps.workspaces.findAll()).map((workspace) => workspace.path);
      const found = await (deps.find ?? findProjects)({ includeUsage, known });
      offered = new Map(found.projects.map((project) => [project.path, project]));
      return found;
    })().finally(() => {
      searching = null;
    });
    return searching;
  });

  handle(ONBOARDING_IPC_CHANNELS.ADD_PROJECTS, async (raw): Promise<string[]> => {
    const { paths } = validateInput(AddProjectsSchema, raw, "projects");
    const chosen = [...new Set(paths)].map((folder) => {
      const project = offered.get(folder);
      if (!project) throw new Error("Search for your projects again, then choose from the list.");
      return project;
    });
    // Trying again after a failure must not stop at the ones that were added the first time.
    const existing = new Map(
      (await deps.workspaces.findAll()).map((workspace) => [
        path.resolve(workspace.path),
        workspace,
      ]),
    );
    const ids: string[] = [];
    for (const { name, path: folder } of chosen) {
      const workspace =
        existing.get(folder) ??
        (await deps.workspaces.create(name, folder, { ...DEFAULT_WORKSPACE_PERMISSIONS }));
      ids.push(workspace.id);
    }
    return ids;
  });
}
