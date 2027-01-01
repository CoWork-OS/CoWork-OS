/** The Studio with the app around it: its database, windows, workspaces and machines. */
import * as os from "node:os";
import * as path from "node:path";
import type Database from "better-sqlite3";
import { nativeImage, powerMonitor, type BrowserWindow } from "electron";
import { STUDIO_LIMITS } from "../../shared/studio";
import { isTerminalTaskStatus } from "../../shared/task-status";
import {
  DEFAULT_WORKSPACE_PERMISSIONS,
  isTempWorkspaceId,
  type Workspace,
} from "../../shared/types";
import type { AgentDaemon } from "../agent/daemon";
import { WorkspaceRepository } from "../database/repository-facades";
import { GpuMachineSettingsManager } from "../gpu-machines/settings";
import { runRemote, scanMachineHostKey } from "../gpu-machines/ssh";
import { assertAgentAccess } from "../outside-chats/agent-access";
import { findWorkspaceOf } from "../outside-chats/OutsideChats";
import { isProtectedWorkspaceRoot } from "../utils/workspace-roots";
import { sendToSessionViews } from "../windows/session-windows";
import { findProgram } from "./films/find-program";
import { PROJECTS_FOLDER_NAME } from "./projects/new-folder";
import { runSshKeygen } from "./rentals/machine-key";
import { SecureProviderKeyStore } from "./rentals/provider-keys";
import { createStudioStore } from "./store/studio-store";
import { StudioService, type StudioWorkspaces } from "./studio-service";

export { StudioService } from "./studio-service";

const PICTURE_QUALITY = 85;

export interface StudioOptions {
  db: Database.Database;
  daemon: AgentDaemon;
  /** `<user data>/studio`. */
  dataDir: string;
  getMainWindow: () => BrowserWindow | null;
  notify?: (notification: { title: string; message: string; taskId: string }) => void;
}

/** The workspaces a person sees in the sidebar; temporary ones are cleaned up by the app. */
function personWorkspaces(repository: WorkspaceRepository): StudioWorkspaces {
  const isOwn = ({ id, isTemp }: Workspace) => !isTemp && !isTempWorkspaceId(id);
  const all = async () => (await repository.findAll()).filter(isOwn);
  const check = (folder: string) => {
    if (isProtectedWorkspaceRoot(path.resolve(folder))) {
      throw new Error("This folder belongs to the system. Choose a folder of your own.");
    }
  };
  const create = async (folder: string) => {
    const wanted = path.resolve(folder);
    check(wanted);
    return (
      (await findWorkspaceOf(wanted, await all())) ??
      (await repository.create(path.basename(wanted).slice(0, STUDIO_LIMITS.name), wanted, {
        ...DEFAULT_WORKSPACE_PERMISSIONS,
      }))
    );
  };
  return {
    get: async (id) => {
      const workspace = await repository.findById(id);
      return workspace && isOwn(workspace) ? workspace : null;
    },
    list: all,
    check,
    create,
  };
}

/** Made by the system, on macOS and Windows; elsewhere the Studio uses ffmpeg. */
async function imageThumbnail(file: string, width: number): Promise<Buffer | null> {
  if (process.platform !== "darwin" && process.platform !== "win32") return null;
  const image = await nativeImage.createThumbnailFromPath(file, { width, height: width });
  return image.isEmpty() ? null : image.toJPEG(PICTURE_QUALITY);
}

export function createStudio(options: StudioOptions): StudioService {
  const repository = new WorkspaceRepository(options.db);
  return new StudioService({
    store: createStudioStore(options.db),
    dataDir: options.dataDir,
    projectsFolder: path.join(os.homedir(), PROJECTS_FOLDER_NAME),
    send: (channel, change) => sendToSessionViews(options.getMainWindow(), channel, change),
    workspaces: personWorkspaces(repository),
    daemon: options.daemon,
    assertAgentAccess: async (workspaceId, config, name) => {
      const workspace = await repository.findById(workspaceId);
      if (!workspace) throw new Error("The workspace of this project is not there anymore.");
      assertAgentAccess(workspace, config, name);
    },
    run: runRemote,
    scanHostKey: scanMachineHostKey,
    machineSettings: GpuMachineSettingsManager,
    fetch: (url, init) => fetch(url, init),
    keyStore: new SecureProviderKeyStore(),
    runKeygen: runSshKeygen,
    onResume: (listener) => {
      powerMonitor.on("resume", listener);
      return () => powerMonitor.off("resume", listener);
    },
    taskOver: async (taskId) => {
      const task = await options.daemon.getTaskById(taskId);
      if (!task) return true;
      // A follow-up puts a finished session to work again.
      return (
        isTerminalTaskStatus(task.status) &&
        !options.daemon.getWatchdogTaskRuntime(taskId).executorRunning
      );
    },
    tellPerson: (taskId, { title, detail }) => options.notify?.({ title, message: detail, taskId }),
    imageThumbnail,
    findProgram: (name) => findProgram(name),
  });
}
