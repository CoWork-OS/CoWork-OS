import { classifyRunOutcome } from "../../shared/run-outcome";
import { canRespondToTaskRequest } from "../../shared/run-outcome-presentation";
import {
  classifyTaskActivity,
  indexDevicesByNode,
  isLocalTaskNode,
  type AttentionItem,
} from "../../shared/attention";
import type { SupportedLanguage } from "../i18n";
import { translate, type CatalogStringKey } from "../i18n/catalog";
import { localizedAccessProfileLabel } from "./access-profile-label";
import { deriveCanonicalTaskStatus } from "../../shared/task-status";
import type { AgentAutonomyLevel, Task } from "../../shared/types";

/**
 * The Team view: everyone and everything that works on the user's behalf, shown as
 * teammates. Agent roles and bots, scheduled tasks and automations each say what they are
 * doing, what they wait on the user for, and where to change them. Devices are the places
 * the work runs.
 *
 * Nothing here grants or changes permissions. How much a teammate may do alone is shown as
 * it is configured (access profile, autonomy level) and changed where it is set today.
 */

/** The agent role fields the Team view reads. */
export interface TeamRole {
  id: string;
  name: string;
  displayName: string;
  description?: string;
  icon?: string;
  color?: string;
  isSystem: boolean;
  isActive: boolean;
  roleKind?: string;
  sourceTemplateId?: string;
  autonomyLevel?: AgentAutonomyLevel;
  /** "May do alone": the most access this agent's work gets. */
  accessProfileId?: string;
  heartbeatEnabled?: boolean;
  pulseEveryMinutes?: number;
  heartbeatIntervalMinutes?: number;
  heartbeatStatus?: string;
  lastHeartbeatAt?: number;
  autoPausedAt?: number | null;
}

export type TeamSchedule =
  | { kind: "at"; atMs: number }
  | { kind: "every"; everyMs: number; anchorMs?: number }
  | { kind: "cron"; expr: string; tz?: string };

/** The scheduled-task fields the Team view reads. */
export interface TeamCronJob {
  id: string;
  name: string;
  description?: string;
  enabled: boolean;
  accessProfileId?: string;
  schedule: TeamSchedule;
  workspaceId: string;
  taskPrompt: string;
  assignedAgentRoleId?: string;
  /** Set when an automation's schedule trigger compiled into this job. */
  workflowRoutineId?: string;
  state: {
    nextRunAtMs?: number;
    runningAtMs?: number;
    lastRunAtMs?: number;
    lastStatus?: string;
    lastTaskId?: string;
    runHistory?: Array<{ runAtMs: number; status: string; taskId?: string }>;
  };
}

/** The automation fields the Team view reads. */
export interface TeamRoutine {
  id: string;
  name: string;
  description?: string;
  enabled: boolean;
  workspaceId: string;
  triggers?: Array<{ type: string; enabled?: boolean }>;
  updatedAt?: number;
}

export interface TeamDeviceInput {
  id: string;
  name: string;
  role: "local" | "remote";
  status: string;
  /** The node id tasks routed to the device carry. */
  taskNodeId?: string | null;
  clientId?: string;
}

export type TeamMemberKind = "bot" | "agent" | "schedule" | "automation";
export type TeamMemberState = "needs" | "running" | "idle" | "off";

export type TeamOpenTarget =
  | { type: "bots" }
  | { type: "schedules" }
  | { type: "routine"; routineId: string };

export interface TeamRecentItem {
  id: string;
  title: string;
  statusLabel: string;
  at: number;
  taskId?: string;
}

export interface TeamMember {
  id: string;
  kind: TeamMemberKind;
  kindLabel: string;
  name: string;
  /** Role colour, when the role has one. */
  color?: string;
  state: TeamMemberState;
  /** One line under the name: what it is doing or waiting for. */
  status: string;
  /** What it is responsible for, in its own description or prompt. */
  description?: string;
  /** Short labelled facts: where it works, when it runs, how much it may do alone. */
  facts: Array<{ label: string; value: string }>;
  /** Queue items waiting on the user for this teammate. */
  waiting: AttentionItem[];
  recent: TeamRecentItem[];
  open: TeamOpenTarget;
  /** Scheduled tasks can be paused and resumed from here. */
  schedule?: { cronJobId: string; enabled: boolean };
  /** Agents and bots: their "May do alone" limit, set from here; none means no limit. */
  access?: { roleId: string; profileId?: string };
  lastActiveAt: number;
}

export interface TeamDevice {
  id: string;
  name: string;
  local: boolean;
  online: boolean;
  statusLabel: string;
  running: number;
  waiting: number;
}

export interface TeamModel {
  members: TeamMember[];
  devices: TeamDevice[];
}

const RECENT_LIMIT = 5;

const AUTONOMY_LABEL_KEY: Record<AgentAutonomyLevel, CatalogStringKey> = {
  intern: "team.model.autonomy.intern",
  specialist: "team.model.autonomy.specialist",
  lead: "team.model.autonomy.lead",
};

const TRIGGER_LABEL_KEY: Record<string, CatalogStringKey> = {
  schedule: "team.model.trigger.schedule",
  api: "team.model.trigger.api",
  connector_event: "team.model.trigger.connectorEvent",
  channel_event: "team.model.trigger.channelEvent",
  mailbox_event: "team.model.trigger.mailboxEvent",
  github_event: "team.model.trigger.githubEvent",
  manual: "team.model.trigger.manual",
};

const CRON_STATUS_LABEL_KEY: Record<string, CatalogStringKey> = {
  ok: "team.model.cronStatus.ok",
  partial_success: "team.model.cronStatus.partialSuccess",
  needs_user_action: "team.model.cronStatus.needsUserAction",
  error: "team.model.cronStatus.error",
  skipped: "team.model.cronStatus.skipped",
  timeout: "team.model.cronStatus.timeout",
  cancelled: "team.model.cronStatus.cancelled",
};

function clip(text: string | undefined, max: number): string | undefined {
  const clean = String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return undefined;
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

// Reuse the locale data across roles and run histories, but pick up time zone
// changes on the next model build. Empty teams need no formatters.
function createWhenFormatter(now: number, language: SupportedLanguage) {
  const today = new Date(now).toDateString();
  let clock: Intl.DateTimeFormat | undefined;
  let day: Intl.DateTimeFormat | undefined;
  return (timestamp: number): string => {
    const date = new Date(timestamp);
    if (!Number.isFinite(date.getTime())) {
      return `${date.toLocaleDateString()} ${date.toLocaleTimeString()}`;
    }
    clock ??= new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
    const time = clock.format(date);
    if (today === date.toDateString()) {
      return translate(language, "team.model.todayAt", { time });
    }
    day ??= new Intl.DateTimeFormat(undefined, {
      weekday: "short",
      month: "short",
      day: "numeric",
    });
    return `${day.format(date)} ${time}`;
  };
}

/** "Every 15 minutes", "Once, Oct 14 9:00 AM", or the cron expression. */
export function describeTeamSchedule(
  schedule: TeamSchedule,
  language: SupportedLanguage = "en",
): string {
  switch (schedule.kind) {
    case "at":
      return translate(language, "team.model.schedule.once", {
        date: new Date(schedule.atMs).toLocaleString(undefined, {
          month: "short",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
        }),
      });
    case "every": {
      const units = [
        { size: 86_400_000, unit: "days" },
        { size: 3_600_000, unit: "hours" },
        { size: 60_000, unit: "minutes" },
      ] as const;
      for (const { size, unit } of units) {
        if (schedule.everyMs >= size) {
          const count = Math.round(schedule.everyMs / size);
          if (count === 1) {
            if (unit === "days") return translate(language, "team.model.schedule.everyDays.one");
            if (unit === "hours") return translate(language, "team.model.schedule.everyHours.one");
            return translate(language, "team.model.schedule.everyMinutes.one");
          }
          if (unit === "days") {
            return translate(language, "team.model.schedule.everyDays.many", { count });
          }
          if (unit === "hours") {
            return translate(language, "team.model.schedule.everyHours.many", { count });
          }
          return translate(language, "team.model.schedule.everyMinutes.many", { count });
        }
      }
      return translate(language, "team.model.schedule.everySeconds", {
        count: Math.max(1, Math.round(schedule.everyMs / 1000)),
      });
    }
    case "cron":
      return schedule.tz
        ? translate(language, "team.model.schedule.cronWithZone", {
            expr: schedule.expr,
            tz: schedule.tz,
          })
        : translate(language, "team.model.schedule.cron", { expr: schedule.expr });
  }
}

function taskStatusLabel(task: Task, waiting: boolean, language: SupportedLanguage): string {
  const snapshot = { ...task, status: deriveCanonicalTaskStatus(task) };
  const outcome = classifyRunOutcome(snapshot);
  if (outcome.exitCode !== null) return outcome.label;
  if (waiting && canRespondToTaskRequest(snapshot)) {
    return translate(language, "team.model.needsYou");
  }
  return classifyTaskActivity(task)?.label ?? outcome.label;
}

/** A user-made bot, as opposed to a built-in or template-backed role. */
function isBotRole(role: TeamRole): boolean {
  return (
    role.isSystem !== true &&
    role.roleKind !== "system" &&
    role.roleKind !== "persona_template" &&
    !role.sourceTemplateId
  );
}

export function buildTeamModel(input: {
  roles: readonly TeamRole[];
  cronJobs: readonly TeamCronJob[];
  routines: readonly TeamRoutine[];
  devices: readonly TeamDeviceInput[];
  tasks: readonly Task[];
  attention: readonly AttentionItem[];
  workspaceNames: ReadonlyMap<string, string>;
  localLabel: string;
  now: number;
  language?: SupportedLanguage;
}): TeamModel {
  const language = input.language ?? "en";
  const formatWhen = createWhenFormatter(input.now, language);
  const roots = input.tasks.filter((task) => !task.parentTaskId);
  const tasksById = new Map(input.tasks.map((task) => [task.id, task]));
  const attention = input.attention.filter((item) => {
    if (!item.taskId || (item.kind !== "approval" && item.kind !== "question")) return true;
    const task = tasksById.get(item.taskId);
    return !task || canRespondToTaskRequest(task);
  });
  const tasksByRole = new Map<string, Task[]>();
  for (const task of roots) {
    const roleId = task.assignedAgentRoleId;
    if (roleId == null) continue;
    const tasks = tasksByRole.get(roleId) ?? [];
    tasks.push(task);
    tasksByRole.set(roleId, tasks);
  }
  const waitingByTask = new Map<string, AttentionItem[]>();
  const waitingByRole = new Map<string, AttentionItem[]>();
  for (const item of attention) {
    if (item.taskId) {
      const waiting = waitingByTask.get(item.taskId) ?? [];
      waiting.push(item);
      waitingByTask.set(item.taskId, waiting);
    }
    // Explicit owners include delegating roles. Only an absent owner list
    // falls back to the session's own assignee.
    const assignee = item.taskId ? tasksById.get(item.taskId)?.assignedAgentRoleId : undefined;
    const owners = item.ownerAgentRoleIds ? new Set(item.ownerAgentRoleIds) : [assignee];
    for (const roleId of owners) {
      if (roleId == null) continue;
      const waiting = waitingByRole.get(roleId) ?? [];
      waiting.push(item);
      waitingByRole.set(roleId, waiting);
    }
  }
  const project = (workspaceId: string) =>
    input.workspaceNames.get(workspaceId) ?? translate(language, "team.model.noProject");

  const members: TeamMember[] = [];

  // Agent roles: bots you made, plus built-in agents that have work or check in on their own.
  for (const role of input.roles) {
    if (!role.isActive) continue;
    const roleTasks = (tasksByRole.get(role.id) ?? []).sort(
      (a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt),
    );
    const bot = isBotRole(role);
    if (!bot && !role.heartbeatEnabled && roleTasks.length === 0) continue;

    const waiting = waitingByRole.get(role.id) ?? [];
    const running = roleTasks.find((task) => classifyTaskActivity(task)?.category === "running");
    const lastWorkAt = roleTasks[0]?.updatedAt || 0;
    const lastCheckInAt = role.lastHeartbeatAt || 0;
    const lastActiveAt = Math.max(lastWorkAt, lastCheckInAt);
    let state: TeamMemberState = "idle";
    // A Heartbeat check-in is not work; say which one happened last.
    let status = lastWorkAt
      ? translate(language, "team.model.status.lastActive", { when: formatWhen(lastWorkAt) })
      : lastCheckInAt
        ? translate(language, "team.model.status.lastCheckedIn", {
            when: formatWhen(lastCheckInAt),
          })
        : translate(language, "team.model.status.noWorkYet");
    if (role.autoPausedAt) {
      state = "off";
      status = translate(language, "team.model.status.pausedBudget");
    } else if (waiting.length > 0) {
      state = "needs";
      status =
        waiting.length === 1
          ? translate(language, "team.model.status.waitingOnYou.one", { count: 1 })
          : translate(language, "team.model.status.waitingOnYou.many", {
              count: waiting.length,
            });
    } else if (running) {
      state = "running";
      status = translate(language, "team.model.status.running", {
        title: clip(running.title, 60) ?? translate(language, "team.model.status.aSession"),
      });
    } else if (role.heartbeatStatus === "running") {
      state = "running";
      status = translate(language, "team.model.status.checkingInNow");
    }

    const facts: TeamMember["facts"] = [];
    if (role.autonomyLevel) {
      // The level sets check-in pacing and who leads shared work; it grants no access. What an
      // agent may do alone is its access limit, set in the panel.
      facts.push({
        label: translate(language, "team.model.fact.seniority"),
        value: translate(language, AUTONOMY_LABEL_KEY[role.autonomyLevel]),
      });
    }
    if (role.heartbeatEnabled) {
      const minutes = role.pulseEveryMinutes || role.heartbeatIntervalMinutes || 15;
      facts.push({
        label: translate(language, "team.model.fact.checksIn"),
        value:
          minutes === 1
            ? translate(language, "team.model.everyMinutes.one", { count: 1 })
            : translate(language, "team.model.everyMinutes.many", { count: minutes }),
      });
    }

    members.push({
      id: `role:${role.id}`,
      kind: bot ? "bot" : "agent",
      kindLabel: translate(language, bot ? "team.model.kind.bot" : "team.model.kind.agent"),
      name: role.displayName || role.name,
      color: role.color,
      state,
      status,
      description: clip(role.description, 280),
      facts,
      waiting,
      recent: roleTasks.slice(0, RECENT_LIMIT).map((task) => ({
        id: task.id,
        taskId: task.id,
        title: clip(task.title, 90) ?? translate(language, "team.model.session"),
        statusLabel: taskStatusLabel(task, waitingByTask.has(task.id), language),
        at: task.updatedAt || task.createdAt,
      })),
      open: { type: "bots" },
      access: {
        roleId: role.id,
        ...(role.accessProfileId ? { profileId: role.accessProfileId } : {}),
      },
      lastActiveAt,
    });
  }

  // Scheduled tasks. Jobs compiled from an automation's schedule belong to that automation.
  const agentNames = new Map(input.roles.map((role) => [role.id, role.displayName || role.name]));
  for (const job of input.cronJobs) {
    if (job.workflowRoutineId) continue;
    const history = job.state.runHistory ?? [];
    const waiting: AttentionItem[] = [];
    const seen = new Set<string>();
    for (const entry of history) {
      if (!entry.taskId) continue;
      for (const item of waitingByTask.get(entry.taskId) ?? []) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        waiting.push(item);
      }
    }
    let state: TeamMemberState = "idle";
    let status = job.state.nextRunAtMs
      ? translate(language, "team.model.status.nextRun", {
          when: formatWhen(job.state.nextRunAtMs),
        })
      : translate(language, "team.model.status.noRunScheduled");
    if (!job.enabled) {
      state = "off";
      status = translate(language, "team.model.status.paused");
    } else if (waiting.length > 0 || job.state.lastStatus === "needs_user_action") {
      state = "needs";
      status =
        waiting.length > 0
          ? waiting.length === 1
            ? translate(language, "team.model.status.waitingOnYou.one", { count: 1 })
            : translate(language, "team.model.status.waitingOnYou.many", {
                count: waiting.length,
              })
          : translate(language, "team.model.status.lastRunNeedsYou");
    } else if (job.state.runningAtMs) {
      state = "running";
      status = translate(language, "team.model.status.runningNow");
    }

    const facts: TeamMember["facts"] = [
      {
        label: translate(language, "team.model.fact.runs"),
        value: describeTeamSchedule(job.schedule, language),
      },
      { label: translate(language, "team.model.fact.project"), value: project(job.workspaceId) },
      {
        label: translate(language, "team.model.fact.mayDoAlone"),
        value: localizedAccessProfileLabel(language, job.accessProfileId),
      },
    ];
    const owner = job.assignedAgentRoleId ? agentNames.get(job.assignedAgentRoleId) : undefined;
    if (owner) facts.push({ label: translate(language, "team.model.fact.doneBy"), value: owner });

    members.push({
      id: `cron:${job.id}`,
      kind: "schedule",
      kindLabel: translate(language, "team.model.kind.schedule"),
      name: job.name,
      state,
      status,
      description: clip(job.description || job.taskPrompt, 280),
      facts,
      waiting,
      recent: history.slice(0, RECENT_LIMIT).map((entry, index) => ({
        id: `${job.id}:${entry.runAtMs}:${index}`,
        taskId: entry.taskId,
        title: formatWhen(entry.runAtMs),
        statusLabel: CRON_STATUS_LABEL_KEY[entry.status]
          ? translate(language, CRON_STATUS_LABEL_KEY[entry.status])
          : entry.status,
        at: entry.runAtMs,
      })),
      open: { type: "schedules" },
      schedule: { cronJobId: job.id, enabled: job.enabled },
      lastActiveAt: Math.max(job.state.lastRunAtMs || 0, job.state.runningAtMs || 0),
    });
  }

  // Automations (Automation Studio flows and prompt routines).
  for (const routine of input.routines) {
    const triggers = (routine.triggers ?? []).filter((trigger) => trigger.enabled !== false);
    const when = [
      ...new Set(
        triggers.map((trigger) =>
          translate(language, TRIGGER_LABEL_KEY[trigger.type] ?? "team.model.trigger.default"),
        ),
      ),
    ];
    members.push({
      id: `routine:${routine.id}`,
      kind: "automation",
      kindLabel: translate(language, "team.model.kind.automation"),
      name: routine.name,
      state: routine.enabled ? "idle" : "off",
      status: routine.enabled
        ? when.length > 0
          ? translate(language, "team.model.status.runsWhen", { when: when.join(", ") })
          : translate(language, "team.model.status.runsOnStart")
        : translate(language, "team.model.status.off"),
      description: clip(routine.description, 280),
      facts: [
        {
          label: translate(language, "team.model.fact.project"),
          value: project(routine.workspaceId),
        },
      ],
      waiting: [],
      recent: [],
      open: { type: "routine", routineId: routine.id },
      lastActiveAt: routine.updatedAt || 0,
    });
  }

  const STATE_ORDER: Record<TeamMemberState, number> = { needs: 0, running: 1, idle: 2, off: 3 };
  members.sort(
    (a, b) =>
      STATE_ORDER[a.state] - STATE_ORDER[b.state] ||
      b.lastActiveAt - a.lastActiveAt ||
      a.name.localeCompare(b.name),
  );

  // Devices: this machine, then every remote device the app manages. Tasks name their device
  // by node id, which differs from the device id.
  const devicesByNode = indexDevicesByNode(
    input.devices.filter((device) => device.role === "remote"),
  );
  const deviceOf = (task: Task) =>
    isLocalTaskNode(task.targetNodeId)
      ? undefined
      : (devicesByNode.get(task.targetNodeId as string)?.id ?? task.targetNodeId);
  const running = (deviceId?: string) =>
    roots.filter(
      (task) => deviceOf(task) === deviceId && classifyTaskActivity(task)?.category === "running",
    ).length;
  const waiting = (deviceId?: string) =>
    attention.filter((item) =>
      deviceId ? item.place.deviceId === deviceId : item.place.kind === "local" && item.taskId,
    ).length;
  const devices: TeamDevice[] = [
    {
      id: "local",
      name: input.localLabel,
      local: true,
      online: true,
      statusLabel: translate(language, "team.model.device.thisDevice"),
      running: running(undefined),
      waiting: waiting(undefined),
    },
    ...input.devices
      .filter((device) => device.role === "remote")
      .map((device) => {
        const online = device.status === "connected";
        const statusLabel = online
          ? translate(language, "team.model.device.online")
          : device.status === "disconnected"
            ? translate(language, "team.model.device.offline")
            : device.status === "error"
              ? translate(language, "team.model.device.connectionProblem")
              : translate(language, "team.model.device.connecting");
        return {
          id: device.id,
          name: device.name,
          local: false,
          online,
          statusLabel,
          running: running(device.id),
          waiting: waiting(device.id),
        };
      }),
  ];

  return { members, devices };
}

/** "OB" for "Ops bot", "W" for "Weekly". */
export function teamInitials(name: string): string {
  const words = name.split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  const letters = words.length === 1 ? words[0][0] : words[0][0] + words[1][0];
  return letters.toLocaleUpperCase();
}
