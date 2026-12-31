import path from "node:path";
import { promises as fs } from "node:fs";
import {
  formatHandoff,
  type HandoffPreviewInput,
  type HandoffCreateInput,
  type AgentHandoffReceipt,
} from "../../../shared/agent-handoff";
import { whyNoSecondOpinion } from "../../../shared/second-opinion";
import type { AgentConfig, Task } from "../../../shared/types";
import { GitService } from "../../git/GitService";
import { redactSecrets } from "../../memory/sensitive-content";
import { isPathStrictlyInside } from "../../utils/path-containment";
import type { AgentDaemon } from "../daemon";
import { takeSnapshot, hashText, type HandoffFileMap, isPortablePath } from "./snapshot";
import { resolveHandoffRoute } from "./route";

interface Callbacks {
  create(source: Task, config: AgentConfig, prompt: string): Task;
  save(taskId: string, patch: Partial<Task>): void;
  carry(sourceId: string, destId: string): void;
}

/** Only into a newly created checkout. A link anywhere on the way means no copy. */
export async function materializeSelection(
  host: AgentDaemon,
  task: Task,
  folder: string,
  files: HandoffFileMap,
  paths: string[],
) {
  const root = await fs.realpath(folder);
  for (const name of paths) {
    const entry = files.get(name);
    if (!entry) continue;
    if (!isPortablePath(name)) throw new Error("Unsupported transfer path.");
    const file = path.resolve(folder, name);
    if (!isPathStrictlyInside(folder, file))
      throw new Error("The selected file is outside the new checkout.");
    const operation = entry.bytes ? "write" : "delete";
    host.assertTaskWorkspaceFilesystemAccess(task.id, file, operation, "handoff copy");
    let parent = folder;
    for (const segment of name.split("/").slice(0, -1)) {
      parent = path.join(parent, segment);
      const state = await fs.lstat(parent).catch((e: NodeJS.ErrnoException) => {
        if (e.code === "ENOENT") return undefined;
        throw e;
      });
      if (!state && entry.bytes) await fs.mkdir(parent);
      if ((state && !state.isDirectory()) || !isPathStrictlyInside(root, await fs.realpath(parent)))
        throw new Error("A transfer folder is a link. Inspect the new checkout.");
    }
    const before = await fs.lstat(file).catch((e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT") return undefined;
      throw e;
    });
    if (before && !before.isFile()) throw new Error("Only regular files can be transferred.");
    if (entry.bytes) {
      // Write a new inode before replacing a version from the pinned commit.
      const temp = path.join(parent, ".cowork-handoff-" + task.id);
      await fs.writeFile(temp, entry.bytes, { mode: entry.mode, flag: "wx" });
      await fs.rename(temp, file);
      if (hashText(await fs.readFile(file)) !== hashText(entry.bytes))
        throw new Error("The transferred version changed.");
    } else if (before) await fs.unlink(file);
  }
}

export class AgentHandoffService {
  private readonly creating = new Set<string>();
  constructor(
    private readonly host: AgentDaemon,
    private readonly callbacks: Callbacks,
  ) {}

  private async inspect(input: HandoffPreviewInput) {
    const task = this.host.getTask(input.taskId);
    if (!task) throw new Error("The source session is no longer available.");
    // Device runs transfer ownership through their coordinator, which fences the
    // old run before another device takes over. A personal fork cannot do that.
    if (
      task.agentConfig?.roomJob ||
      task.agentConfig?.deviceRun ||
      task.outcomeReason?.startsWith("device_run_moved:")
    )
      throw new Error("Use the device run or team room to continue this coordinated task.");
    if (
      whyNoSecondOpinion(task) ||
      task.parentTaskId ||
      task.workerRole ||
      task.agentConfig?.workspaceProjectTask ||
      task.agentConfig?.responsibilityRun ||
      task.agentConfig?.scheduledJobId ||
      task.agentConfig?.botContained
    )
      throw new Error("Use a regular, saved personal session for a handoff.");
    if (
      !["completed", "paused", "failed", "cancelled", "blocked", "interrupted"].includes(
        task.status,
      )
    )
      throw new Error("Pause the session or wait for it to finish before making a handoff.");
    const { preview, workspace, copies, fingerprint } = await takeSnapshot(this.host, task);
    let config: AgentConfig | undefined;
    if (input.destination) {
      try {
        const route = resolveHandoffRoute(task, workspace, input.destination, !!preview.checkout);
        preview.destination = route.label;
        preview.authority = route.authority;
        config = route.config;
        if (
          preview.checkout &&
          (!workspace.permissions.write || workspace.permissions.accessSandboxMode === "read-only")
        ) {
          preview.blocked =
            "Your profile does not allow creating a new checkout. Use read-only Second opinion instead.";
        }
      } catch (error) {
        preview.blocked = error instanceof Error ? error.message : "Select another provider.";
      }
    }
    preview.revision = hashText(
      JSON.stringify([
        preview,
        input.destination,
        task.runId,
        task.runRevision,
        task.status,
        task.workspaceId,
        task.agentConfig?.accessCeilingProfileId,
        config,
        fingerprint,
      ]),
    );
    return { task, preview, config, copies };
  }

  async preview(input: HandoffPreviewInput) {
    return (await this.inspect(input)).preview;
  }

  async create(input: HandoffCreateInput) {
    if (this.creating.has(input.taskId)) throw new Error("This handoff is already being prepared.");
    this.creating.add(input.taskId);
    try {
      if (!input.confirmAccess || redactSecrets(input.note).count)
        throw new Error("Review the access and remove any sensitive values before continuing.");
      const binding = hashText(
        JSON.stringify([
          input.taskId,
          input.revision,
          input.destination,
          [...input.paths].sort(),
          input.note,
        ]),
      );
      const existing = (await this.host.findTaskHandoffs(input.taskId)).find(
        (t) => t.agentConfig?.agentHandoff?.binding === binding,
      );
      if (existing) {
        if (!existing.agentConfig?.agentHandoff?.ready)
          throw new Error(
            "This transfer was interrupted. Inspect the incomplete checkout. The original is unchanged.",
          );
        return existing;
      }
      const { task, preview, config, copies } = await this.inspect(input);
      if (preview.blocked || !config || !preview.destination)
        throw new Error(preview.blocked || "Choose a connection.");
      if (preview.revision !== input.revision)
        throw new Error("The source, files or connection changed. Refresh the handoff.");
      const selected = preview.files.filter((f) => input.paths.includes(f.path));
      if (selected.length !== input.paths.length)
        throw new Error("Choose only files from this preview.");
      const checkout = preview.checkout;
      const base = this.host.getWorkspaceById(task.workspaceId);
      if (!base) throw new Error("The project folder is missing.");
      const manager = this.host.getWorktreeManager();
      if (checkout) {
        const storage = await manager.getWorktreeStoragePath(base.path);
        this.host.assertTaskBaseWorkspaceFilesystemAccess(
          task.id,
          storage,
          "write",
          "handoff checkout",
        );
        config.worktreeBaseCommit = checkout.head;
        config.worktreeBaseBranch = checkout.target;
      }
      const receipt: AgentHandoffReceipt = {
        sourceId: task.id,
        binding,
        sourceRevision: preview.revision,
        destination: preview.destination,
        createdAt: Date.now(),
        ready: false,
      };
      const prompt = formatHandoff(preview, input.paths, input.note);
      const child = this.callbacks.create(task, { ...config, agentHandoff: receipt }, prompt);
      try {
        this.callbacks.carry(task.id, child.id);
        if (checkout) {
          this.host.assertTaskBaseWorkspaceFilesystemAccess(
            child.id,
            await manager.getWorktreeStoragePath(base.path),
            "write",
            "handoff checkout",
          );
          const info = await manager.createForTask(
            child.id,
            child.title,
            base.id,
            base.path,
            checkout.target,
            checkout.head,
            true,
          );
          this.callbacks.save(child.id, {
            worktreePath: info.worktreePath,
            worktreeBranch: info.branchName,
            worktreeStatus: "active",
          });
          if (
            (await GitService.getHeadCommit(info.worktreePath)) !== checkout.head ||
            (await GitService.hasUncommittedChanges(info.worktreePath))
          )
            throw new Error("The new checkout changed during setup. Inspect it before continuing.");
          await materializeSelection(this.host, child, info.worktreePath, copies, input.paths);
        }
        const updated = this.host.getTask(child.id);
        if (!updated) throw new Error("This handoff was closed.");
        this.callbacks.save(child.id, {
          agentConfig: { ...updated.agentConfig, agentHandoff: { ...receipt, ready: true } },
        });
        this.host.logEvent(child.id, "user_message", {
          message: prompt,
          messageSource: "user",
          handoff: true,
        });
        this.host.logEvent(child.id, "log", {
          message: "Handoff prepared. No agent has run. Send your next instruction to continue.",
          handoffFrom: task.id,
        });
        return this.host.getTask(child.id)!;
      } catch (error) {
        this.callbacks.save(child.id, {
          status: "failed",
          error:
            "The transfer was incomplete. No model was started. Return to the original session.",
        });
        throw error;
      }
    } finally {
      this.creating.delete(input.taskId);
    }
  }
}
