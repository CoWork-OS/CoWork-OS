import type { Task } from "../../shared/types";
import type { AgentDaemon } from "../agent/daemon";
import { ToolRegistry } from "../agent/tools/registry";
import { ToolAttemptTracker } from "../agent/runtime/tool-attempts";
import { trailingBackgroundCommand } from "../agent/tools/trailing-background-command";
import { promptDerivedToolRestrictions } from "../agent/task-tool-restrictions";
import { descriptionHasReadOnlyIntent, descriptionHasWriteIntent } from "../agent/step-contract";
import { readOnlyReviewSystemRestrictions } from "../phone/phone-tool-visibility";

/** A repeat of the persisted criterion, with the original profile and command approvals.
 * No channel accepts a command, cwd, environment or shell arguments from the renderer. */
export async function runReviewCommand(
  host: AgentDaemon,
  task: Task,
  folder: string,
  command: string,
  verifyRevision: () => Promise<void>,
) {
  const workspace = host.getEffectiveWorkspaceForTask(task.id);
  if (!workspace || workspace.path !== folder)
    throw new Error("The task checkout is no longer active.");
  if (trailingBackgroundCommand(command) !== undefined)
    throw new Error("Use a foreground check that returns an exit status.");
  const text = task.rawPrompt || task.prompt || "";
  const restrictions = [
    ...(task.agentConfig?.toolRestrictions || []),
    ...promptDerivedToolRestrictions(`${task.title || ""}\n${text}`),
    ...(descriptionHasReadOnlyIntent(task.title) && !descriptionHasWriteIntent(task.title)
      ? readOnlyReviewSystemRestrictions(text)
      : []),
  ];
  const registry = new ToolRegistry(
    workspace,
    host,
    task.id,
    task.agentConfig?.gatewayContext,
    restrictions,
  );
  const tracker = new ToolAttemptTracker(
    host.getToolAttemptRepository(),
    task.id,
    task.runId,
    async () => {
      if (registry.isTaskComputerSelected())
        throw new Error(
          "This check must run in the reviewed local checkout. Switch back to this computer first.",
        );
      await verifyRevision();
    },
  );
  registry.setToolAttemptSource(() => tracker);
  registry.setExecutionModeSource(() => task.agentConfig?.executionMode || "execute");
  try {
    const result = await registry.executeTool("run_command", { command, cwd: folder });
    const exitCode = typeof result?.exitCode === "number" ? result.exitCode : undefined;
    const message = String(result?.error || result?.stderr || "").trim();
    return {
      success: result?.success === true && exitCode === 0,
      exitCode,
      message: [
        exitCode === undefined ? "No exit status. Check permissions." : `Exit ${exitCode}`,
        message,
      ]
        .filter(Boolean)
        .join(" · "),
    };
  } finally {
    await registry.cleanup();
  }
}
