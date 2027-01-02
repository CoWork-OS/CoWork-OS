/**
 * CronTools - Agent tools for managing scheduled tasks
 * Allows the AI agent to create, manage, and execute scheduled tasks
 * through natural language interaction
 */

import { Workspace } from "../../../shared/types";
import { inheritableAccessCeilings } from "../../../shared/access-profiles";
import {
  initialUntrustedSourcesForTask,
  mergeInitialUntrustedSources,
} from "../security/untrusted-content-source";
import { AgentDaemon } from "../daemon";
import { LLMTool } from "../llm/types";
import type { DraftModel } from "../../../shared/draft-model";
import { TASK_REASONING_EFFORTS } from "../../../shared/task-model-options";
import { getCronService } from "../../cron";
import { findScheduledModel } from "../../cron/scheduled-model";
import { CHANNEL_TYPES } from "../../gateway/channels/types";
import type {
  CronJob,
  CronJobCreate,
  CronSchedule,
  CronStatusSummary,
  CronRunHistoryResult,
} from "../../cron/types";

function unsupportedDeliveryChannelError(channelType: string | undefined): string | null {
  if (channelType === undefined || (CHANNEL_TYPES as readonly string[]).includes(channelType)) {
    return null;
  }
  return `Unsupported delivery channel type: ${channelType}`;
}

/**
 * CronTools provides scheduled task management capabilities
 * Enables agents to schedule reminders, recurring tasks, and one-time events
 */
export class CronTools {
  constructor(
    private workspace: Workspace,
    private daemon: AgentDaemon,
    private taskId: string,
  ) {}

  /**
   * Update the workspace for this tool
   */
  setWorkspace(workspace: Workspace): void {
    this.workspace = workspace;
  }

  /**
   * Get the status of the cron scheduler
   */
  async getStatus(): Promise<CronStatusSummary | { error: string }> {
    this.daemon.logEvent(this.taskId, "tool_call", {
      tool: "schedule_status",
    });

    const service = getCronService();
    if (!service) {
      return { error: "Scheduler service is not running" };
    }

    const status = await service.status();

    this.daemon.logEvent(this.taskId, "tool_result", {
      tool: "schedule_status",
      success: true,
      jobCount: status.jobCount,
    });

    return status;
  }

  /**
   * List all scheduled tasks
   */
  async listJobs(includeDisabled: boolean = false): Promise<CronJob[] | { error: string }> {
    this.daemon.logEvent(this.taskId, "tool_call", {
      tool: "schedule_list",
      includeDisabled,
    });

    const service = getCronService();
    if (!service) {
      return { error: "Scheduler service is not running" };
    }

    const jobs = await service.list({ includeDisabled });

    this.daemon.logEvent(this.taskId, "tool_result", {
      tool: "schedule_list",
      success: true,
      count: jobs.length,
    });

    return jobs;
  }

  /**
   * Create a new scheduled task
   */
  async createJob(params: {
    name: string;
    description?: string;
    prompt: string;
    target?: "new_task" | "current_thread" | "task";
    targetTaskId?: string;
    schedule: {
      type: "once" | "interval" | "cron";
      // For 'once': timestamp in ISO format or milliseconds
      at?: string | number;
      // For 'interval': interval string like "5m", "1h", "1d"
      every?: string;
      // For 'cron': cron expression
      cron?: string;
      // Optional timezone for cron
      timezone?: string;
    };
    enabled?: boolean;
    deleteAfterRun?: boolean;
    model?: string;
    effort?: string;
    delivery?: {
      enabled: boolean;
      channelType?: string;
      channelDbId?: string;
      channelId?: string;
      deliverOnSuccess?: boolean;
      deliverOnError?: boolean;
      summaryOnly?: boolean;
      deliverOnlyIfResult?: boolean;
    };
  }): Promise<{ success: boolean; job?: CronJob; error?: string }> {
    this.daemon.logEvent(this.taskId, "tool_call", {
      tool: "schedule_create",
      name: params.name,
      scheduleType: params.schedule.type,
    });

    const service = getCronService();
    if (!service) {
      return { success: false, error: "Scheduler service is not running" };
    }
    // The id is trimmed once here; the check and the saved job use the same value.
    const namedTargetTaskId = params.target === "task" ? params.targetTaskId?.trim() : undefined;
    if (params.target === "task" && !namedTargetTaskId) {
      return { success: false, error: 'targetTaskId is required when target is "task"' };
    }
    if (namedTargetTaskId) {
      const refused = this.refusedTarget(namedTargetTaskId);
      if (refused) return { success: false, error: refused };
    }
    const deliveryChannelError = unsupportedDeliveryChannelError(params.delivery?.channelType);
    if (deliveryChannelError) {
      return { success: false, error: deliveryChannelError };
    }

    let model: DraftModel | undefined;
    try {
      const followsUp = params.target === "current_thread" || params.target === "task";
      model = this.chosenModel(params, followsUp) ?? undefined;
    } catch (error) {
      return { success: false, error: (error as Error).message };
    }

    // Parse the schedule into CronSchedule format
    let schedule: CronSchedule;
    try {
      schedule = this.parseSchedule(params.schedule);
    } catch (error) {
      this.daemon.logEvent(this.taskId, "tool_error", {
        tool: "schedule_create",
        error: (error as Error).message,
      });
      return { success: false, error: (error as Error).message };
    }

    const sourceTask =
      typeof this.daemon.getTask === "function" ? this.daemon.getTask(this.taskId) : undefined;
    const inheritedAccessProfileId =
      typeof sourceTask?.agentConfig?.accessProfileId === "string" &&
      sourceTask.agentConfig.accessProfileId.trim().length > 0
        ? sourceTask.agentConfig.accessProfileId.trim()
        : undefined;
    const inheritedLegacyAgentConfig = inheritedAccessProfileId
      ? undefined
      : sourceTask?.agentConfig &&
          (sourceTask.agentConfig.permissionMode !== undefined ||
            sourceTask.agentConfig.shellAccess !== undefined)
        ? {
            ...(sourceTask.agentConfig.permissionMode
              ? { permissionMode: sourceTask.agentConfig.permissionMode }
              : {}),
            ...(sourceTask.agentConfig.shellAccess !== undefined
              ? { shellAccess: sourceTask.agentConfig.shellAccess }
              : {}),
          }
        : undefined;

    // A scheduled run works under every access limit the scheduling session does, and stays
    // its agent's work, so the agent's current limit applies when it runs as well.
    const inheritedCeilings = inheritableAccessCeilings(sourceTask?.agentConfig);
    const sourceRoleId =
      typeof sourceTask?.assignedAgentRoleId === "string" && sourceTask.assignedAgentRoleId.trim()
        ? sourceTask.assignedAgentRoleId.trim()
        : undefined;
    // The prompt is this run's text: the job stores what this run has read, for the task it
    // later starts or is sent to.
    const schedulerSources = this.daemon.untrustedSourcesHeldBy?.(this.taskId) ?? [];
    const taskAgentConfig =
      inheritedLegacyAgentConfig || inheritedCeilings.length > 0 || schedulerSources.length > 0
        ? {
            ...inheritedLegacyAgentConfig,
            ...(inheritedCeilings.length > 0
              ? { inheritedAccessCeilingProfileIds: inheritedCeilings }
              : {}),
            ...(schedulerSources.length > 0 ? { initialUntrustedSources: schedulerSources } : {}),
          }
        : undefined;

    // Create the job
    const jobCreate: CronJobCreate = {
      name: params.name,
      description: params.description,
      enabled: params.enabled ?? true,
      deleteAfterRun: params.deleteAfterRun ?? params.schedule.type === "once",
      schedule,
      workspaceId: this.workspace.id,
      taskPrompt: params.prompt,
      taskTitle: params.name,
      ...(model ? { model } : {}),
      ...(inheritedAccessProfileId ? { accessProfileId: inheritedAccessProfileId } : {}),
      ...(taskAgentConfig ? { taskAgentConfig } : {}),
      ...(sourceRoleId ? { assignedAgentRoleId: sourceRoleId } : {}),
      runMode:
        params.target === "current_thread" || params.target === "task"
          ? "thread_follow_up"
          : "new_task",
      targetTaskId: params.target === "current_thread" ? this.taskId : namedTargetTaskId,
      threadAutomation:
        params.target === "current_thread" || params.target === "task"
          ? {
              sourceTaskId: params.target === "current_thread" ? this.taskId : namedTargetTaskId,
              wakeObjective: params.prompt,
              includeContextBrief: true,
            }
          : undefined,
      delivery: params.delivery
        ? {
            enabled: params.delivery.enabled,
            channelType: params.delivery.channelType as Any,
            channelDbId: params.delivery.channelDbId,
            channelId: params.delivery.channelId,
            deliverOnSuccess: params.delivery.deliverOnSuccess,
            deliverOnError: params.delivery.deliverOnError,
            summaryOnly: params.delivery.summaryOnly,
            deliverOnlyIfResult: params.delivery.deliverOnlyIfResult,
          }
        : undefined,
    };

    const result = await service.add(jobCreate);

    if (result.ok) {
      // Only once the job is saved: the task it will message takes on what this run has read.
      this.carryJobSourcesToTarget(result.job);
      this.daemon.logEvent(this.taskId, "tool_result", {
        tool: "schedule_create",
        success: true,
        jobId: result.job.id,
        nextRun: result.job.state.nextRunAtMs,
      });
      return { success: true, job: result.job };
    } else {
      this.daemon.logEvent(this.taskId, "tool_error", {
        tool: "schedule_create",
        error: result.error,
      });
      return { success: false, error: result.error };
    }
  }

  /**
   * Update an existing scheduled task
   */
  async updateJob(params: {
    id?: string;
    name?: string; // Can find by name if id not provided
    updates: {
      name?: string;
      description?: string;
      prompt?: string;
      enabled?: boolean;
      schedule?: {
        type: "once" | "interval" | "cron";
        at?: string | number;
        every?: string;
        cron?: string;
        timezone?: string;
      };
      delivery?: {
        enabled: boolean;
        channelType?: string;
        channelId?: string;
        deliverOnSuccess?: boolean;
        deliverOnError?: boolean;
        summaryOnly?: boolean;
        deliverOnlyIfResult?: boolean;
      };
      target?: "new_task" | "current_thread" | "task";
      targetTaskId?: string;
      model?: string;
      effort?: string;
    };
  }): Promise<{ success: boolean; job?: CronJob; error?: string }> {
    this.daemon.logEvent(this.taskId, "tool_call", {
      tool: "schedule_update",
      id: params.id,
      name: params.name,
    });

    const service = getCronService();
    if (!service) {
      return { success: false, error: "Scheduler service is not running" };
    }

    // Find job by ID or name
    let jobId = params.id;
    if (!jobId && params.name) {
      const jobs = await service.list({ includeDisabled: true });
      const target = params.name.toLowerCase();
      const inWorkspace = jobs.find(
        (j) => j.workspaceId === this.workspace.id && j.name.toLowerCase() === target,
      );
      const global = jobs.find((j) => j.name.toLowerCase() === target);
      const job = inWorkspace ?? global;
      if (job) {
        jobId = job.id;
      }
    }

    if (!jobId) {
      return { success: false, error: "Job not found. Provide a valid job ID or name." };
    }

    // Build patch object
    const patch: Any = {};
    if (params.updates.name) patch.name = params.updates.name;
    if (params.updates.description) patch.description = params.updates.description;
    if (params.updates.prompt) patch.taskPrompt = params.updates.prompt;
    if (params.updates.enabled !== undefined) patch.enabled = params.updates.enabled;
    if (params.updates.target) {
      if (params.updates.target === "new_task") {
        patch.runMode = "new_task";
        patch.targetTaskId = undefined;
        patch.threadAutomation = undefined;
      } else {
        // Trimmed once; the check and the saved job use the same value.
        const targetTaskId =
          params.updates.target === "current_thread"
            ? this.taskId
            : params.updates.targetTaskId?.trim();
        if (!targetTaskId) {
          return { success: false, error: 'targetTaskId is required when target is "task"' };
        }
        const refused = this.refusedTarget(targetTaskId);
        if (refused) return { success: false, error: refused };
        patch.runMode = "thread_follow_up";
        patch.targetTaskId = targetTaskId;
        patch.threadAutomation = {
          sourceTaskId: targetTaskId,
          wakeObjective: params.updates.prompt,
          includeContextBrief: true,
        };
      }
    }

    if (params.updates.model || params.updates.effort) {
      const saved = await service.get(jobId);
      const runMode = patch.runMode ?? saved?.runMode;
      try {
        patch.model = this.chosenModel(
          params.updates,
          runMode === "thread_follow_up" || runMode === "workflow",
          saved?.model,
        );
      } catch (error) {
        return { success: false, error: (error as Error).message };
      }
    }

    if (params.updates.schedule) {
      try {
        patch.schedule = this.parseSchedule(params.updates.schedule);
      } catch (error) {
        return { success: false, error: (error as Error).message };
      }
    }

    if (params.updates.delivery !== undefined) {
      const deliveryChannelError = unsupportedDeliveryChannelError(
        params.updates.delivery?.channelType,
      );
      if (deliveryChannelError) {
        return { success: false, error: deliveryChannelError };
      }
      patch.delivery = params.updates.delivery;
    }

    // A rewritten prompt is this run's text: the job adds what this run has read to what it
    // already carried (the scheduler never drops a job's sources).
    if (params.updates.prompt) {
      const schedulerSources = this.daemon.untrustedSourcesHeldBy?.(this.taskId) ?? [];
      const job = schedulerSources.length > 0 ? await service.get(jobId) : null;
      if (job) {
        patch.taskAgentConfig = {
          ...job.taskAgentConfig,
          initialUntrustedSources: mergeInitialUntrustedSources(job.taskAgentConfig, {
            initialUntrustedSources: schedulerSources,
          }),
        };
      }
    }

    const result = await service.update(jobId, patch);

    if (result.ok) {
      // Only once the change is saved, and whenever the text or where it goes changed: the
      // task the job will message takes on everything the job carries.
      if (params.updates.prompt || params.updates.target) {
        this.carryJobSourcesToTarget(result.job);
      }
      this.daemon.logEvent(this.taskId, "tool_result", {
        tool: "schedule_update",
        success: true,
        jobId: result.job.id,
      });
      return { success: true, job: result.job };
    } else {
      this.daemon.logEvent(this.taskId, "tool_error", {
        tool: "schedule_update",
        error: result.error,
      });
      return { success: false, error: result.error };
    }
  }

  /**
   * The model an agent named for a schedule: undefined when it named none, null for "default".
   * An effort alone changes the effort of the model already saved.
   */
  private chosenModel(
    input: { model?: string; effort?: string },
    keepsOwnModel: boolean,
    saved?: DraftModel,
  ): DraftModel | null | undefined {
    const name = input.model?.trim();
    const effort = input.effort?.trim() || undefined;
    if (!name && !effort) return undefined;
    if (keepsOwnModel) {
      throw new Error(
        "This schedule continues work that has its own model. Leave model and effort out, or use target new_task.",
      );
    }
    if (name?.toLowerCase() === "default") {
      if (effort)
        throw new Error("The default model keeps its own effort. Name a model to set one.");
      return null;
    }
    if (!name && !saved) throw new Error("Name the model that this effort is for.");
    return findScheduledModel(name || `${saved!.providerType}/${saved!.modelKey}`, effort);
  }

  /**
   * Why a schedule may not be pointed at this task, or null when it may. The prompt is this
   * run's text and marks the task it is sent to, so the target has to be a session this run
   * could already reach: it exists, it is in this workspace, and it is not a contained bot's
   * session (other than this one).
   */
  private refusedTarget(targetTaskId: string): string | null {
    const id = targetTaskId;
    if (id === this.taskId) return null;
    const target = typeof this.daemon.getTask === "function" ? this.daemon.getTask(id) : undefined;
    if (!target) return `No session with id ${id} to schedule a follow-up for.`;
    if (target.workspaceId !== this.workspace.id) {
      return "A schedule can only follow up in a session of this workspace.";
    }
    if (target.agentConfig?.botContained === true) {
      return "A schedule can't follow up in a contained bot's session.";
    }
    return null;
  }

  /** The task a saved job will message takes on the untrusted sources the job carries. */
  private carryJobSourcesToTarget(job: {
    runMode?: string;
    targetTaskId?: string;
    taskAgentConfig?: { initialUntrustedSources?: unknown };
  }): void {
    if (job.runMode !== "thread_follow_up" || !job.targetTaskId) return;
    this.daemon.takeOnUntrustedSources?.(
      job.targetTaskId,
      initialUntrustedSourcesForTask(job.taskAgentConfig),
    );
  }

  /**
   * Remove a scheduled task
   */
  async removeJob(params: {
    id?: string;
    name?: string;
  }): Promise<{ success: boolean; removed: boolean; error?: string }> {
    this.daemon.logEvent(this.taskId, "tool_call", {
      tool: "schedule_remove",
      id: params.id,
      name: params.name,
    });

    const service = getCronService();
    if (!service) {
      return { success: false, removed: false, error: "Scheduler service is not running" };
    }

    // Find job by ID or name
    let jobId = params.id;
    if (!jobId && params.name) {
      const jobs = await service.list({ includeDisabled: true });
      const target = params.name.toLowerCase();
      const inWorkspace = jobs.find(
        (j) => j.workspaceId === this.workspace.id && j.name.toLowerCase() === target,
      );
      const global = jobs.find((j) => j.name.toLowerCase() === target);
      const job = inWorkspace ?? global;
      if (job) {
        jobId = job.id;
      }
    }

    if (!jobId) {
      return {
        success: false,
        removed: false,
        error: "Job not found. Provide a valid job ID or name.",
      };
    }

    const result = await service.remove(jobId);

    if (result.ok) {
      this.daemon.logEvent(this.taskId, "tool_result", {
        tool: "schedule_remove",
        success: true,
        removed: result.removed,
      });
      return { success: true, removed: result.removed };
    } else {
      this.daemon.logEvent(this.taskId, "tool_error", {
        tool: "schedule_remove",
        error: result.error,
      });
      return { success: false, removed: false, error: result.error };
    }
  }

  /**
   * Run a scheduled task immediately
   */
  async runJob(params: {
    id?: string;
    name?: string;
  }): Promise<{ success: boolean; taskId?: string; error?: string }> {
    this.daemon.logEvent(this.taskId, "tool_call", {
      tool: "schedule_run",
      id: params.id,
      name: params.name,
    });

    const service = getCronService();
    if (!service) {
      return { success: false, error: "Scheduler service is not running" };
    }

    // Find job by ID or name
    let jobId = params.id;
    if (!jobId && params.name) {
      const jobs = await service.list({ includeDisabled: true });
      const target = params.name.toLowerCase();
      const inWorkspace = jobs.find(
        (j) => j.workspaceId === this.workspace.id && j.name.toLowerCase() === target,
      );
      const global = jobs.find((j) => j.name.toLowerCase() === target);
      const job = inWorkspace ?? global;
      if (job) {
        jobId = job.id;
      }
    }

    if (!jobId) {
      return { success: false, error: "Job not found. Provide a valid job ID or name." };
    }

    const result = await service.run(jobId, "force");

    if (result.ok && result.ran) {
      this.daemon.logEvent(this.taskId, "tool_result", {
        tool: "schedule_run",
        success: true,
        taskId: result.taskId,
      });
      return { success: true, taskId: result.taskId };
    } else if (result.ok && !result.ran) {
      return { success: false, error: `Job not run: ${result.reason}` };
    } else {
      this.daemon.logEvent(this.taskId, "tool_error", {
        tool: "schedule_run",
        error: result.error,
      });
      return { success: false, error: result.error };
    }
  }

  /**
   * Get run history for a scheduled task
   */
  async getRunHistory(params: {
    id?: string;
    name?: string;
  }): Promise<CronRunHistoryResult | { error: string }> {
    this.daemon.logEvent(this.taskId, "tool_call", {
      tool: "schedule_history",
      id: params.id,
      name: params.name,
    });

    const service = getCronService();
    if (!service) {
      return { error: "Scheduler service is not running" };
    }

    // Find job by ID or name
    let jobId = params.id;
    if (!jobId && params.name) {
      const jobs = await service.list({ includeDisabled: true });
      const target = params.name.toLowerCase();
      const inWorkspace = jobs.find(
        (j) => j.workspaceId === this.workspace.id && j.name.toLowerCase() === target,
      );
      const global = jobs.find((j) => j.name.toLowerCase() === target);
      const job = inWorkspace ?? global;
      if (job) {
        jobId = job.id;
      }
    }

    if (!jobId) {
      return { error: "Job not found. Provide a valid job ID or name." };
    }

    const history = await service.getRunHistory(jobId);

    if (history) {
      this.daemon.logEvent(this.taskId, "tool_result", {
        tool: "schedule_history",
        success: true,
        totalRuns: history.totalRuns,
      });
      return history;
    } else {
      return { error: "Job not found" };
    }
  }

  /**
   * Parse user-friendly schedule format into CronSchedule
   */
  private parseSchedule(schedule: {
    type: "once" | "interval" | "cron";
    at?: string | number;
    every?: string;
    cron?: string;
    timezone?: string;
  }): CronSchedule {
    switch (schedule.type) {
      case "once": {
        if (!schedule.at) {
          throw new Error('Schedule type "once" requires "at" parameter (timestamp or ISO date)');
        }

        let atMs: number;
        if (typeof schedule.at === "number") {
          atMs = schedule.at;
        } else {
          // Parse ISO date string
          const date = new Date(schedule.at);
          if (isNaN(date.getTime())) {
            throw new Error(`Invalid date format: ${schedule.at}`);
          }
          atMs = date.getTime();
        }

        // Validate it's in the future
        if (atMs <= Date.now()) {
          throw new Error("Scheduled time must be in the future");
        }

        return { kind: "at", atMs };
      }

      case "interval": {
        if (!schedule.every) {
          throw new Error(
            'Schedule type "interval" requires "every" parameter (e.g., "5m", "1h", "1d")',
          );
        }

        const everyMs = this.parseInterval(schedule.every);
        if (!everyMs) {
          throw new Error(
            `Invalid interval format: ${schedule.every}. Use formats like "5m", "1h", "2d"`,
          );
        }

        // Minimum interval is 1 minute
        if (everyMs < 60000) {
          throw new Error("Minimum interval is 1 minute");
        }

        return { kind: "every", everyMs };
      }

      case "cron": {
        if (!schedule.cron) {
          throw new Error('Schedule type "cron" requires "cron" parameter (cron expression)');
        }

        // Basic validation: 5 fields
        const parts = schedule.cron.trim().split(/\s+/);
        if (parts.length !== 5) {
          throw new Error(`Invalid cron expression: expected 5 fields, got ${parts.length}`);
        }

        return {
          kind: "cron",
          expr: schedule.cron,
          tz: schedule.timezone,
        };
      }

      default:
        throw new Error(`Unknown schedule type: ${schedule.type}`);
    }
  }

  /**
   * Parse interval string to milliseconds
   */
  private parseInterval(interval: string): number | null {
    const match = interval
      .trim()
      .match(
        /^(\d+(?:\.\d+)?)\s*(s|sec|second|seconds|m|min|minute|minutes|h|hr|hour|hours|d|day|days)$/i,
      );
    if (!match) return null;

    const value = parseFloat(match[1]);
    const unit = match[2].toLowerCase();

    switch (unit) {
      case "s":
      case "sec":
      case "second":
      case "seconds":
        return value * 1000;
      case "m":
      case "min":
      case "minute":
      case "minutes":
        return value * 60 * 1000;
      case "h":
      case "hr":
      case "hour":
      case "hours":
        return value * 60 * 60 * 1000;
      case "d":
      case "day":
      case "days":
        return value * 24 * 60 * 60 * 1000;
      default:
        return null;
    }
  }

  /**
   * Static method to get tool definitions
   */
  static getToolDefinitions(): LLMTool[] {
    return [
      {
        name: "schedule_task",
        description:
          "Schedule a task to run at a specific time or on a recurring basis. " +
          "Use this for reminders, recurring reports, automated checks, or any task that should run automatically. " +
          "Supports one-time scheduling, intervals (every X minutes/hours/days), and cron expressions. " +
          "Optionally configure delivery to send results to a messaging channel (WhatsApp, Telegram, Slack, Discord, etc.).",
        input_schema: {
          type: "object",
          properties: {
            action: {
              type: "string",
              enum: ["create", "list", "update", "remove", "run", "history", "status"],
              description:
                "Action to perform: " +
                "create (new scheduled task), " +
                "list (show all tasks), " +
                "update (modify existing task), " +
                "remove (delete task), " +
                "run (execute immediately), " +
                "history (get run history), " +
                "status (get scheduler status)",
            },
            // For create action
            name: {
              type: "string",
              description: "Name/identifier for the scheduled task",
            },
            description: {
              type: "string",
              description: "Optional description of what the task does",
            },
            prompt: {
              type: "string",
              description: "The task prompt that will be executed when the schedule triggers",
            },
            target: {
              type: "string",
              enum: ["new_task", "current_thread", "task"],
              description:
                "Where the scheduled work should run. Use current_thread when the user asks to return to this conversation, continue here, remind me here, or carry this task forward. Use new_task for standalone recurring work.",
            },
            targetTaskId: {
              type: "string",
              description:
                'Required when target is "task". Omit for current_thread; the current task will be used.',
            },
            schedule: {
              type: "object",
              description: "Schedule configuration",
              properties: {
                type: {
                  type: "string",
                  enum: ["once", "interval", "cron"],
                  description:
                    "Type of schedule: once (run once at specific time), " +
                    "interval (run every X time), cron (cron expression)",
                },
                at: {
                  type: "string",
                  description:
                    'For "once": ISO date string (e.g., "2025-01-31T09:00:00") or ' +
                    "relative time description for the agent to convert",
                },
                every: {
                  type: "string",
                  description:
                    'For "interval": Duration like "5m" (5 minutes), "1h" (1 hour), "1d" (1 day)',
                },
                cron: {
                  type: "string",
                  description:
                    'For "cron": Standard 5-field cron expression. ' +
                    'Examples: "0 9 * * *" (daily 9am), "0 9 * * 1-5" (weekdays 9am), ' +
                    '"*/15 * * * *" (every 15 min)',
                },
                timezone: {
                  type: "string",
                  description: 'Timezone for cron schedules (e.g., "America/New_York")',
                },
              },
            },
            enabled: {
              type: "boolean",
              description: "Whether the task is enabled (default: true)",
            },
            deleteAfterRun: {
              type: "boolean",
              description: 'Delete the task after it runs once (default: true for "once" type)',
            },
            model: {
              type: "string",
              description:
                'Model for every run of a new_task schedule, e.g. "provider/model-key". Set it only when the user asks for a model; otherwise runs use the default model. An unknown name returns the available ones.',
            },
            effort: {
              type: "string",
              enum: [...TASK_REASONING_EFFORTS],
              description:
                "Reasoning effort for that model. Set it only when the user asks for one.",
            },
            delivery: {
              type: "object",
              description:
                "Channel delivery configuration — send job results to a messaging channel",
              properties: {
                enabled: {
                  type: "boolean",
                  description: "Whether delivery is enabled",
                },
                channelType: {
                  type: "string",
                  enum: [...CHANNEL_TYPES],
                  description: "Type of messaging channel to deliver to",
                },
                channelDbId: {
                  type: "string",
                  description:
                    "Database ID of the specific channel instance (from channel list). Use this when multiple channels of the same type exist.",
                },
                channelId: {
                  type: "string",
                  description:
                    "Chat ID / conversation ID on the target channel (e.g., WhatsApp JID, Telegram chat ID)",
                },
                deliverOnSuccess: {
                  type: "boolean",
                  description: "Deliver results when the task succeeds (default: true)",
                },
                deliverOnError: {
                  type: "boolean",
                  description: "Deliver notification when the task fails (default: true)",
                },
                summaryOnly: {
                  type: "boolean",
                  description:
                    "Send only a status summary, not the full result text (default: false)",
                },
                deliverOnlyIfResult: {
                  type: "boolean",
                  description:
                    "Only deliver on success when a non-empty result is available (default: false)",
                },
              },
            },
            // For update/remove/run/history actions
            id: {
              type: "string",
              description: "ID of the task to update/remove/run",
            },
            // For list action
            includeDisabled: {
              type: "boolean",
              description: "Include disabled tasks in the list (default: false)",
            },
            // For update action
            updates: {
              type: "object",
              description: "Fields to update",
              properties: {
                name: { type: "string" },
                description: { type: "string" },
                prompt: { type: "string" },
                enabled: { type: "boolean" },
                schedule: {
                  type: "object",
                  properties: {
                    type: { type: "string", enum: ["once", "interval", "cron"] },
                    at: { type: "string" },
                    every: { type: "string" },
                    cron: { type: "string" },
                    timezone: { type: "string" },
                  },
                },
                delivery: {
                  type: "object",
                  description: "Channel delivery config update",
                  properties: {
                    enabled: { type: "boolean" },
                    channelType: { type: "string", enum: [...CHANNEL_TYPES] },
                    channelDbId: { type: "string" },
                    channelId: { type: "string" },
                    deliverOnSuccess: { type: "boolean" },
                    deliverOnError: { type: "boolean" },
                    summaryOnly: { type: "boolean" },
                    deliverOnlyIfResult: { type: "boolean" },
                  },
                },
                target: {
                  type: "string",
                  enum: ["new_task", "current_thread", "task"],
                  description:
                    "Change where the schedule runs. current_thread continues this conversation; new_task restores standalone scheduled task creation.",
                },
                targetTaskId: {
                  type: "string",
                  description: 'Required when updates.target is "task".',
                },
                model: {
                  type: "string",
                  description:
                    'Change the model of every later run. "default" goes back to the default model.',
                },
                effort: { type: "string", enum: [...TASK_REASONING_EFFORTS] },
              },
            },
          },
          required: ["action"],
        },
      },
    ];
  }

  /**
   * Execute a schedule tool action
   */
  async executeAction(input: {
    action: "create" | "list" | "update" | "remove" | "run" | "history" | "status";
    name?: string;
    description?: string;
    prompt?: string;
    target?: "new_task" | "current_thread" | "task";
    targetTaskId?: string;
    schedule?: {
      type: "once" | "interval" | "cron";
      at?: string | number;
      every?: string;
      cron?: string;
      timezone?: string;
    };
    enabled?: boolean;
    deleteAfterRun?: boolean;
    model?: string;
    effort?: string;
    delivery?: {
      enabled: boolean;
      channelType?: string;
      channelDbId?: string;
      channelId?: string;
      deliverOnSuccess?: boolean;
      deliverOnError?: boolean;
      summaryOnly?: boolean;
      deliverOnlyIfResult?: boolean;
    };
    id?: string;
    includeDisabled?: boolean;
    updates?: {
      name?: string;
      description?: string;
      prompt?: string;
      enabled?: boolean;
      schedule?: {
        type: "once" | "interval" | "cron";
        at?: string | number;
        every?: string;
        cron?: string;
        timezone?: string;
      };
      delivery?: {
        enabled: boolean;
        channelType?: string;
        channelDbId?: string;
        channelId?: string;
        deliverOnSuccess?: boolean;
        deliverOnError?: boolean;
        summaryOnly?: boolean;
        deliverOnlyIfResult?: boolean;
      };
      target?: "new_task" | "current_thread" | "task";
      targetTaskId?: string;
      model?: string;
      effort?: string;
    };
  }): Promise<Any> {
    switch (input.action) {
      case "status":
        return this.getStatus();

      case "list":
        return this.listJobs(input.includeDisabled);

      case "create":
        if (!input.name || !input.prompt || !input.schedule) {
          throw new Error("Create action requires: name, prompt, and schedule");
        }
        return this.createJob({
          name: input.name,
          description: input.description,
          prompt: input.prompt,
          target: input.target,
          targetTaskId: input.targetTaskId,
          schedule: input.schedule,
          enabled: input.enabled,
          deleteAfterRun: input.deleteAfterRun,
          model: input.model,
          effort: input.effort,
          delivery: input.delivery,
        });

      case "update":
        if (!input.id && !input.name) {
          throw new Error("Update action requires: id or name");
        }
        if (!input.updates) {
          throw new Error("Update action requires: updates object");
        }
        return this.updateJob({
          id: input.id,
          name: input.name,
          updates: input.updates,
        });

      case "remove":
        if (!input.id && !input.name) {
          throw new Error("Remove action requires: id or name");
        }
        return this.removeJob({ id: input.id, name: input.name });

      case "run":
        if (!input.id && !input.name) {
          throw new Error("Run action requires: id or name");
        }
        return this.runJob({ id: input.id, name: input.name });

      case "history":
        if (!input.id && !input.name) {
          throw new Error("History action requires: id or name");
        }
        return this.getRunHistory({ id: input.id, name: input.name });

      default:
        throw new Error(`Unknown action: ${input.action}`);
    }
  }
}
