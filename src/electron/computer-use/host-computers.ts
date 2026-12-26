import { environmentControlKey } from "../../shared/execution-environment";
import type { ComputerViewState } from "../../shared/computer-view";
import type { TaskComputerCapacity, TaughtTask } from "../../shared/bot-computer";
import type { AgentDaemon } from "../agent/daemon";
import { ExecutionEnvironmentController } from "../environments/ExecutionEnvironmentController";
import { BotDesktopManager } from "./bot-desktop-manager";
import { BotTaskRecordings, normalizeTaughtTaskName, parseRecording } from "./bot-task-recordings";
import { ComputerViewService } from "./computer-view-service";

export type HostComputersDaemon = Pick<
  AgentDaemon,
  | "getTask"
  | "getTaskById"
  | "getAgentRoleById"
  | "getEffectiveWorkspaceForTask"
  | "updateTask"
  | "logEvent"
  | "getChildTasks"
>;

/** A task's live screen, ready to be shown. */
export interface HostComputerScreen {
  name: string;
  /** What a window showing it is kept under: the bot, or the task for a task computer. */
  viewerId: string;
  /** The screen it shows; see `BotDesktopManager.screenKey`. */
  desktopKey: string;
  viewOnly: boolean;
  /** The viewer page on this computer's loopback; empty when another app on it shows it. */
  url: string;
}

/**
 * A task's computer as a person uses it: watch, take over, hand back, open its screen. Shared by
 * the desktop app's windows and the browser app.
 */
export class HostComputers {
  constructor(private readonly daemon: HostComputersDaemon) {}

  private get view(): ComputerViewService {
    return ComputerViewService.getInstance();
  }

  private get desktops(): BotDesktopManager {
    return BotDesktopManager.getInstance();
  }

  /** Whether this machine can give tasks computers of their own, and how many at once. */
  capacity(): Promise<TaskComputerCapacity> {
    return this.desktops.taskComputerCapacity();
  }

  /** Ties the task to the computer it already has, so its state shows who has control. */
  syncEnvironment(taskId: string): void {
    const binding = this.daemon.getTask(taskId)?.agentConfig?.executionEnvironmentBinding;
    if (!binding) return;
    this.view.bindEnvironment(taskId, environmentControlKey(binding));
    const shown = this.view.getState(taskId).environment;
    if (
      shown?.id === binding.id &&
      shown.state === binding.state &&
      shown.error === binding.error
    ) {
      return;
    }
    this.view.publishEnvironment(taskId, {
      id: binding.id,
      backend: binding.selection.backend,
      lifetime: binding.selection.lifetime,
      state: binding.state,
      error: binding.error,
    });
  }

  /** A still of the task's computer for its panel, if it is running. */
  async capture(taskId: string): Promise<{ png: Buffer; label: string } | null> {
    const task = this.daemon.getTask(taskId);
    if (task?.agentConfig?.executionEnvironmentBinding) {
      const workspace = this.daemon.getEffectiveWorkspaceForTask(taskId);
      if (!workspace) return null;
      const computer = new ExecutionEnvironmentController(workspace, this.daemon, taskId);
      try {
        const png = await computer.capture();
        return png ? { png, label: "Task computer" } : null;
      } finally {
        await computer.close();
      }
    }
    const botId = task?.assignedAgentRoleId;
    const png = botId ? await this.desktops.captureIfRunning(botId) : null;
    return png ? { png, label: "Its own desktop" } : null;
  }

  async takeOver(taskId: string): Promise<ComputerViewState> {
    if (!(await this.daemon.getTaskById(taskId))) throw new Error("Task not found");
    const binding = this.daemon.getTask(taskId)?.agentConfig?.executionEnvironmentBinding;
    if (binding) this.view.bindEnvironment(taskId, environmentControlKey(binding));
    const state = this.view.takeOver(taskId);
    if (binding) await ExecutionEnvironmentController.quiesce(environmentControlKey(binding));
    return state;
  }

  handBack(taskId: string): ComputerViewState {
    return this.view.handBack(taskId);
  }

  async environmentAction(taskId: string, action: unknown): Promise<unknown> {
    if (!["status", "reconcile", "finish"].includes(String(action)))
      throw new Error("Unsupported computer action");
    const computer = await this.taskComputer(taskId);
    if (!computer) throw new Error("This task has no isolated computer");
    try {
      return await computer.execute("computer_environment", { action });
    } finally {
      await computer.close();
    }
  }

  /**
   * The task's screen, starting its computer if needed. It can type and click only while the
   * person has control. `inPage` is for viewers that cannot use another app on this computer.
   */
  async openScreen(
    taskId: string,
    options: { inPage?: boolean } = {},
  ): Promise<HostComputerScreen> {
    const computer = await this.taskComputer(taskId);
    try {
      if (computer && options.inPage && computer.selection()?.backend === "cua") {
        throw new Error("Open this computer in the Cua app on the host to see its screen.");
      }
      const { botId: viewerId, name } = computer
        ? { botId: taskId, name: "Task computer" }
        : await this.desktopBot(taskId);
      // Establish the current generation's resource mapping before checking viewer authority.
      const binding = await computer?.ensure();
      const viewOnly = !this.view.ownsControl(taskId);
      const url = computer
        ? await computer.viewer(viewOnly)
        : await this.desktops.viewerUrl(viewerId, { viewOnly });
      // A hand-back may have happened while the backend prepared its viewer URL.
      if (!viewOnly && !this.view.ownsControl(taskId)) {
        throw new Error("Computer control changed while opening the desktop. Open it again.");
      }
      const desktopKey =
        binding?.selection.backend === "cua"
          ? binding.resourceId
          : this.desktops.screenKey(binding?.resourceId ?? viewerId);
      return { name, viewerId, desktopKey, viewOnly, url };
    } finally {
      await computer?.close();
    }
  }

  async stop(taskId: string): Promise<void> {
    const computer = await this.taskComputer(taskId);
    if (computer) {
      try {
        await computer.finish();
      } finally {
        await computer.close();
      }
      return;
    }
    const { botId } = await this.desktopBot(taskId);
    await this.desktops.stop(botId);
    this.view.noteReleased(taskId, "own_desktop");
  }

  async listFiles(taskId: string) {
    const { botId } = await this.desktopBot(taskId);
    return this.desktops.listFiles(botId, 20);
  }

  /** Resolved inside the bot's own work folder only (no "..", no links out of it). */
  async localFilePath(taskId: string, filePath: unknown): Promise<string> {
    const { botId } = await this.desktopBot(taskId);
    return this.desktops.localFilePath(botId, filePath);
  }

  // Teach a task: after taking over, the person records doing a task once on the bot's own
  // desktop, and the bot can replay it. Recordings live in CoWork's app data, never on the
  // desktop, encrypted with the OS keychain when it is available.

  async startRecording(taskId: string): Promise<void> {
    const { botId } = await this.desktopBot(taskId);
    // You teach by doing the task yourself, so the bot must be handed off first.
    if (!this.view.isHeldByPerson(taskId)) {
      throw new Error("Take over first, then record the task on the bot's desktop.");
    }
    await this.desktops.startRecording(botId);
  }

  /** Saves the recording under the name, or drops it when the name is null. */
  async finishRecording(taskId: string, name: unknown): Promise<TaughtTask | null> {
    const { botId } = await this.desktopBot(taskId);
    if (name === null) {
      await this.desktops.finishRecording(botId, false);
      return null;
    }
    // Checked before stopping, so a bad name doesn't lose the recording.
    const taskName = normalizeTaughtTaskName(name);
    const events = parseRecording(await this.desktops.finishRecording(botId, true));
    return BotTaskRecordings.getInstance().save(botId, taskName, events);
  }

  async listTaughtTasks(taskId: string): Promise<TaughtTask[]> {
    const { botId } = await this.desktopBot(taskId);
    return BotTaskRecordings.getInstance().list(botId);
  }

  async deleteTaughtTask(taskId: string, taughtTaskId: string): Promise<boolean> {
    const { botId } = await this.desktopBot(taskId);
    return BotTaskRecordings.getInstance().delete(botId, taughtTaskId);
  }

  private async taskComputer(taskId: string): Promise<ExecutionEnvironmentController | null> {
    const task = await this.daemon.getTaskById(taskId);
    if (!task) throw new Error("Task not found");
    const role = task.assignedAgentRoleId
      ? this.daemon.getAgentRoleById(task.assignedAgentRoleId)
      : undefined;
    if (
      !task.agentConfig?.executionEnvironment &&
      !task.agentConfig?.executionEnvironmentBinding &&
      !role?.executionEnvironment
    )
      return null;
    const workspace = this.daemon.getEffectiveWorkspaceForTask(task.id);
    if (!workspace) throw new Error("Task workspace not found");
    return new ExecutionEnvironmentController(workspace, this.daemon, task.id);
  }

  private async desktopBot(taskId: string): Promise<{ botId: string; name: string }> {
    const task = await this.daemon.getTaskById(taskId);
    const botId = task?.assignedAgentRoleId;
    const role = botId ? this.daemon.getAgentRoleById(botId) : undefined;
    if (
      task?.agentConfig?.executionEnvironment ||
      task?.agentConfig?.executionEnvironmentBinding ||
      role?.executionEnvironment
    )
      throw new Error(
        "Use the task computer file tools; legacy desktop teaching is unavailable for this environment.",
      );
    if (!botId || role?.worksOn !== "own_desktop") {
      throw new Error("This bot doesn't work on its own desktop.");
    }
    return { botId, name: role.displayName || "Bot" };
  }
}
