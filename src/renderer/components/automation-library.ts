import type { CronJob, CronRunHistoryEntry } from "../../electron/cron/types";
import type { EventTrigger, TriggerHistoryEntry } from "../../electron/triggers/types";
import type { Routine, RoutineRun } from "../../electron/routines/types";
import type { HookMappingData } from "../../shared/types";
import type { RoutineWorkflowRunRecord } from "../../shared/routine-workflow";
import { getLanguage, type SupportedLanguage } from "../i18n";
import { translate } from "../i18n/catalog";

export type AutomationOwner = "routines" | "scheduled" | "triggers" | "hooks";
export type AutomationKind = "prompt" | "structured" | "cron" | "event" | "webhook";

export interface AutomationLibraryItem {
  key: string;
  profileScope: string;
  id: string;
  kind: AutomationKind;
  owner: AutomationOwner;
  name: string;
  description: string;
  workspaceId?: string;
  enabled: boolean | null;
  updatedAt?: number;
  triggerSummary: string;
  detail: string;
  workTarget?: string;
  schedulerOwner?: string;
  timezone?: string;
  activeVersionId?: string;
  linkedChildren: string[];
  linkageWarning?: string;
  legacyHookRevision?: string;
  legacyHookIndex?: number;
  actions: {
    run: { supported: boolean; reason?: string };
    pause: { supported: boolean; reason?: string };
    edit: { supported: boolean; reason?: string };
    review: { supported: boolean; reason?: string };
  };
}

export interface AutomationActivityItem {
  key: string;
  ownerKey: string;
  owner: AutomationOwner;
  runId: string;
  name: string;
  source: string;
  at: number;
  execution: string;
  delivery?: string;
  approval?: string;
  detail?: string;
  taskId?: string;
  workflowRunId?: string;
  workflowVersionId?: string;
  needsAttention: boolean;
  retention?: string;
}

export interface AutomationSources {
  profileScope: string;
  routines: Routine[];
  cronJobs: CronJob[];
  eventTriggers: EventTrigger[];
  hookMappings: HookMappingData[];
  hookRevision: string;
}

const available = { supported: true } as const;
const reviewOnly = { supported: true } as const;

function denied(reason: string) {
  return { supported: false, reason };
}

function claimsFor(sources: AutomationSources) {
  const claims = {
    cron: new Map<string, string[]>(),
    event: new Map<string, string[]>(),
    hook: new Map<string, string[]>(),
  };
  const add = (map: Map<string, string[]>, id: string | undefined, owner: string) => {
    if (!id) return;
    const current = map.get(id) || [];
    if (!current.includes(owner)) map.set(id, [...current, owner]);
  };
  for (const routine of sources.routines) {
    for (const trigger of routine.triggers || []) {
      if (trigger.type === "schedule") add(claims.cron, trigger.managedCronJobId, routine.id);
      if (trigger.type === "api") add(claims.hook, trigger.managedHookMappingId, routine.id);
      if ("managedEventTriggerId" in trigger)
        add(claims.event, trigger.managedEventTriggerId, routine.id);
    }
  }
  return claims;
}

function claimWarning(
  owners: string[] | undefined,
  language: SupportedLanguage,
): string | undefined {
  return owners && owners.length > 1
    ? translate(language, "automation.library.linkage.claimedByOwners", {
        count: owners.length,
      })
    : undefined;
}

function summarizeRoutineTriggers(routine: Routine, language: SupportedLanguage): string {
  const triggers = routine.triggers || [];
  if (!triggers.length) return translate(language, "automation.library.trigger.none");
  return triggers
    .map((trigger) => {
      // The default label keeps the raw trigger type identifier (underscores read as
      // spaces); only the composite labels below carry translatable glue words.
      let label = trigger.type.replace(/_/g, " ");
      if (trigger.type === "schedule") {
        label =
          trigger.schedule.kind === "cron"
            ? trigger.schedule.tz
              ? translate(language, "automation.library.trigger.scheduleCron", {
                  expr: trigger.schedule.expr,
                  tz: trigger.schedule.tz,
                })
              : translate(language, "automation.library.trigger.scheduleCronNoTz", {
                  expr: trigger.schedule.expr,
                })
            : trigger.schedule.kind === "every"
              ? translate(language, "automation.library.trigger.scheduleEvery", {
                  ms: trigger.schedule.everyMs,
                })
              : translate(language, "automation.library.trigger.scheduleOnce", {
                  at: new Date(trigger.schedule.atMs).toLocaleString(),
                });
      } else if (trigger.type === "api" && trigger.path) {
        label = translate(language, "automation.library.trigger.webhook", {
          path: trigger.path,
        });
      } else if (trigger.type === "connector_event") {
        label = translate(language, "automation.library.trigger.connectorEvent", {
          connectorId: trigger.connectorId,
          changeType: trigger.changeType || translate(language, "automation.library.word.event"),
        });
      } else if (trigger.type === "channel_event") {
        label = translate(language, "automation.library.trigger.channelEvent", {
          channel: trigger.channelType || translate(language, "automation.library.word.channel"),
        });
      } else if (trigger.type === "mailbox_event") {
        label = translate(language, "automation.library.trigger.mailboxEvent", {
          provider: trigger.provider || translate(language, "automation.library.word.mailbox"),
          eventType: trigger.eventType || translate(language, "automation.library.word.event"),
        });
      } else if (trigger.type === "github_event") {
        const eventName = trigger.eventName || translate(language, "automation.library.word.event");
        label = trigger.repository
          ? translate(language, "automation.library.trigger.githubEventRepo", {
              eventName,
              repository: trigger.repository,
            })
          : translate(language, "automation.library.trigger.githubEvent", { eventName });
      }
      return trigger.enabled
        ? translate(language, "automation.library.trigger.entryOn", { label })
        : translate(language, "automation.library.trigger.entryOff", { label });
    })
    .join("; ");
}

export function buildAutomationLibrary(
  sources: AutomationSources,
  language: SupportedLanguage = getLanguage(),
): AutomationLibraryItem[] {
  const claims = claimsFor(sources);
  const keyFor = (owner: AutomationOwner, id: string) => `${sources.profileScope}:${owner}:${id}`;
  const items: AutomationLibraryItem[] = [];
  for (const routine of sources.routines) {
    const structured = Boolean(routine.workflow);
    const cronTrigger = routine.triggers.find(
      (trigger) => trigger.type === "schedule" && trigger.schedule.kind === "cron",
    );
    items.push({
      key: keyFor("routines", routine.id),
      profileScope: sources.profileScope,
      id: routine.id,
      kind: structured ? "structured" : "prompt",
      owner: "routines",
      name: routine.name,
      description:
        routine.description ||
        (structured
          ? translate(language, "automation.library.routine.descriptionStructured")
          : translate(language, "automation.library.routine.descriptionPrompt")),
      workspaceId: routine.workspaceId,
      enabled: routine.enabled,
      updatedAt: routine.updatedAt,
      triggerSummary: summarizeRoutineTriggers(routine, language),
      detail: structured
        ? routine.activeWorkflowVersionId
          ? translate(language, "automation.library.routine.detailStepsActiveVersion", {
              count: routine.workflow?.nodes.length || 0,
            })
          : translate(language, "automation.library.routine.detailStepsDraftGraph", {
              count: routine.workflow?.nodes.length || 0,
            })
        : translate(language, "automation.library.routine.detailPrompt"),
      workTarget: routine.executionTarget?.kind || "workspace",
      schedulerOwner: routine.triggers.some((trigger) => trigger.type === "schedule")
        ? translate(language, "automation.library.scheduler.localEngine")
        : undefined,
      timezone:
        cronTrigger?.type === "schedule" && cronTrigger.schedule.kind === "cron"
          ? cronTrigger.schedule.tz
          : undefined,
      activeVersionId: routine.activeWorkflowVersionId,
      linkedChildren: (routine.triggers || []).flatMap((trigger) => {
        if (trigger.type === "schedule" && trigger.managedCronJobId)
          return [
            translate(language, "automation.library.linked.scheduledTask", {
              id: trigger.managedCronJobId,
            }),
          ];
        if (trigger.type === "api" && trigger.managedHookMappingId)
          return [
            translate(language, "automation.library.linked.webhook", {
              id: trigger.managedHookMappingId,
            }),
          ];
        if ("managedEventTriggerId" in trigger && trigger.managedEventTriggerId)
          return [
            translate(language, "automation.library.linked.eventTrigger", {
              id: trigger.managedEventTriggerId,
            }),
          ];
        return [];
      }),
      actions: {
        run:
          structured && !routine.activeWorkflowVersionId
            ? denied(translate(language, "automation.library.routine.denyRunNoActiveVersion"))
            : !routine.enabled
              ? denied("Turn triggers on before running this routine.")
              : available,
        pause: routine.triggers.some((trigger) =>
          ["connector_event", "channel_event", "mailbox_event", "github_event"].includes(
            trigger.type,
          ),
        )
          ? denied(translate(language, "automation.library.routine.denyPauseEventIntake"))
          : available,
        edit: available,
        review: reviewOnly,
      },
    });
  }
  for (const job of sources.cronJobs) {
    const owners = claims.cron.get(job.id);
    if (owners?.length === 1) continue;
    items.push({
      key: keyFor("scheduled", job.id),
      profileScope: sources.profileScope,
      id: job.id,
      kind: "cron",
      owner: "scheduled",
      name: job.name,
      description:
        job.description || translate(language, "automation.library.cron.descriptionStandalone"),
      workspaceId: job.workspaceId,
      enabled: job.enabled,
      updatedAt: job.updatedAtMs,
      // Cron expressions and time zones are identifiers and stay verbatim.
      triggerSummary:
        job.schedule.kind === "cron"
          ? `${job.schedule.expr}${job.schedule.tz ? ` (${job.schedule.tz})` : ""}`
          : job.schedule.kind === "every"
            ? translate(language, "automation.library.cron.every", {
                ms: job.schedule.everyMs,
              })
            : translate(language, "automation.library.cron.once", {
                at: new Date(job.schedule.atMs).toLocaleString(),
              }),
      detail:
        job.runMode === "thread_follow_up"
          ? translate(language, "automation.library.cron.detailThreadFollowUp")
          : translate(language, "automation.library.cron.detailCreatesTask"),
      workTarget:
        job.runMode === "thread_follow_up"
          ? translate(language, "automation.library.cron.workTargetExistingThread")
          : translate(language, "automation.library.cron.workTargetNewTask"),
      schedulerOwner: translate(language, "automation.library.scheduler.localEngine"),
      timezone: job.schedule.kind === "cron" ? job.schedule.tz : undefined,
      linkedChildren: [],
      linkageWarning: claimWarning(owners, language),
      actions: { run: available, pause: available, edit: available, review: reviewOnly },
    });
  }
  for (const trigger of sources.eventTriggers) {
    const owners = claims.event.get(trigger.id);
    if (owners?.length === 1) continue;
    if (!trigger.action?.type) continue;
    items.push({
      key: keyFor("triggers", trigger.id),
      profileScope: sources.profileScope,
      id: trigger.id,
      kind: "event",
      owner: "triggers",
      name: trigger.name,
      description:
        trigger.description ||
        translate(language, "automation.library.event.descriptionStandalone"),
      workspaceId: trigger.workspaceId,
      enabled: trigger.enabled,
      updatedAt: trigger.updatedAt,
      // The raw source identifier stays verbatim (underscores read as spaces).
      triggerSummary: trigger.source.replace(/_/g, " "),
      detail: translate(language, "automation.library.event.detailFires", {
        count: trigger.fireCount,
        action: trigger.action.type.replace(/_/g, " "),
      }),
      linkedChildren: [],
      linkageWarning: claimWarning(owners, language),
      actions: {
        run: denied(translate(language, "automation.library.event.denyRun")),
        pause: denied(translate(language, "automation.library.event.denyPause")),
        edit: available,
        review: reviewOnly,
      },
    });
  }
  sources.hookMappings.forEach((mapping, index) => {
    if (mapping.action !== "agent" && mapping.action !== "wake") return;
    const owners = mapping.id ? claims.hook.get(mapping.id) : undefined;
    if (owners?.length === 1) return;
    const legacy = !mapping.id;
    const id = mapping.id || `legacy:${sources.hookRevision}:${index}`;
    items.push({
      key: keyFor("hooks", id),
      profileScope: sources.profileScope,
      id,
      kind: "webhook",
      owner: "hooks",
      name:
        mapping.name ||
        mapping.match?.path ||
        translate(language, "automation.library.webhook.ruleName", { index: index + 1 }),
      description: translate(language, "automation.library.webhook.actionDescription", {
        action: mapping.action,
      }),
      enabled: null,
      triggerSummary:
        mapping.match?.path ||
        mapping.match?.source ||
        translate(language, "automation.library.webhook.sharedListener"),
      detail: legacy
        ? translate(language, "automation.library.webhook.detailLegacy")
        : translate(language, "automation.library.webhook.detailActionBearing"),
      linkedChildren: [],
      linkageWarning: claimWarning(owners, language),
      legacyHookRevision: legacy ? sources.hookRevision : undefined,
      legacyHookIndex: legacy ? index : undefined,
      actions: {
        run: denied(translate(language, "automation.library.webhook.denyRun")),
        pause: denied(translate(language, "automation.library.webhook.denyPause")),
        edit: denied(
          legacy
            ? translate(language, "automation.library.webhook.denyEditLegacy")
            : translate(language, "automation.library.webhook.denyEdit"),
        ),
        review: reviewOnly,
      },
    });
  });
  return items.sort(
    (a, b) => (b.updatedAt || 0) - (a.updatedAt || 0) || a.name.localeCompare(b.name),
  );
}

export function hookMappingRevision(mappings: HookMappingData[]): string {
  const content = JSON.stringify(mappings);
  let hash = 2166136261;
  for (let i = 0; i < content.length; i += 1) {
    hash ^= content.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function needsAttention(status: string, approval?: string): boolean {
  return (
    Boolean(approval) ||
    [
      "needs_user_action",
      "waiting_for_approval",
      "failed",
      "error",
      "timeout",
      "partial_success",
      "unknown",
    ].includes(status)
  );
}

export function buildAutomationActivity(
  input: {
    items: AutomationLibraryItem[];
    routineRuns: RoutineRun[];
    workflowRuns: RoutineWorkflowRunRecord[];
    cronHistory: Record<string, CronRunHistoryEntry[]>;
    eventHistory: Record<string, TriggerHistoryEntry[]>;
  },
  language: SupportedLanguage = getLanguage(),
): AutomationActivityItem[] {
  const names = new Map(input.items.map((item) => [item.key, item.name]));
  const ownerKeyFor = (owner: AutomationOwner, id: string) =>
    input.items.find((item) => item.owner === owner && item.id === id)?.key || `${owner}:${id}`;
  const workflowById = new Map(input.workflowRuns.map((run) => [run.id, run]));
  const linkedWorkflowIds = new Set(
    input.routineRuns.map((run) => run.workflowRunId).filter(Boolean),
  );
  const rows: AutomationActivityItem[] = [];
  for (const run of input.routineRuns) {
    const workflow = run.workflowRunId ? workflowById.get(run.workflowRunId) : undefined;
    rows.push({
      key: `routine-run:${run.id}`,
      ownerKey: ownerKeyFor("routines", run.routineId),
      owner: "routines",
      runId: run.id,
      name:
        names.get(ownerKeyFor("routines", run.routineId)) ||
        translate(language, "automation.library.activity.nameFallbackRoutine"),
      source: workflow
        ? translate(language, "automation.library.activity.sourceRoutineRunLinked")
        : translate(language, "automation.library.activity.sourceRoutineRun"),
      at: run.startedAt || run.createdAt,
      execution: run.status,
      delivery: run.outputStatus,
      approval:
        run.status === "needs_user_action"
          ? translate(language, "automation.library.activity.approvalNeedsUserAction")
          : workflow?.status === "waiting_for_approval"
            ? translate(language, "automation.library.activity.approvalWorkflowPending")
            : undefined,
      detail: run.errorSummary || run.artifactsSummary || workflow?.error,
      taskId: run.backingTaskId,
      workflowRunId: workflow?.id,
      workflowVersionId: workflow?.workflowVersionId,
      needsAttention:
        needsAttention(run.status, run.status === "needs_user_action" ? "pending" : undefined) ||
        workflow?.status === "waiting_for_approval",
      retention: translate(language, "automation.library.activity.retentionLatest200RoutineRuns", {
        count: 200,
      }),
    });
  }
  for (const run of input.workflowRuns) {
    if (linkedWorkflowIds.has(run.id)) continue;
    rows.push({
      key: `workflow-run:${run.id}`,
      ownerKey: ownerKeyFor("routines", run.routineId),
      owner: "routines",
      runId: run.id,
      name:
        names.get(ownerKeyFor("routines", run.routineId)) ||
        translate(language, "automation.library.activity.nameFallbackStructuredFlow"),
      source: translate(language, "automation.library.activity.sourceWorkflowRunUnlinked"),
      at: run.startedAt || run.createdAt,
      execution: run.status,
      approval:
        run.status === "waiting_for_approval"
          ? translate(language, "automation.library.activity.approvalStepPending")
          : undefined,
      detail: run.error,
      workflowRunId: run.id,
      workflowVersionId: run.workflowVersionId,
      needsAttention: needsAttention(
        run.status,
        run.status === "waiting_for_approval" ? "pending" : undefined,
      ),
      retention: translate(language, "automation.library.activity.retentionLatest60WorkflowRuns", {
        count: 60,
      }),
    });
  }
  for (const item of input.items) {
    if (item.kind === "cron") {
      (input.cronHistory[item.id] || []).forEach((run, index) =>
        rows.push({
          key: `cron-run:${item.id}:${run.runAtMs}:${index}`,
          ownerKey: item.key,
          owner: "scheduled",
          runId: String(run.runAtMs),
          name: item.name,
          source: translate(language, "automation.library.activity.sourceScheduledTaskHistory"),
          at: run.runAtMs,
          execution: run.status,
          delivery: run.deliverableStatus || run.deliveryStatus,
          detail: run.error || run.deliveryError,
          taskId: run.taskId,
          needsAttention:
            needsAttention(run.status) ||
            (run.deliverableStatus || run.deliveryStatus) === "dead_letter",
          retention: translate(language, "automation.library.activity.retentionJobLocal"),
        }),
      );
    }
    if (item.kind === "event") {
      (input.eventHistory[item.id] || []).forEach((run) =>
        rows.push({
          key: `event-run:${item.id}:${run.id}`,
          ownerKey: item.key,
          owner: "triggers",
          runId: run.id,
          name: item.name,
          source: translate(language, "automation.library.activity.sourceEventTriggerHistory"),
          at: run.firedAt,
          execution:
            run.actionResult ||
            translate(language, "automation.library.activity.executionFiredUnclassified"),
          taskId: run.taskId,
          needsAttention: needsAttention(run.actionResult || "unknown"),
          retention: translate(language, "automation.library.activity.retentionLatest20Events", {
            count: 20,
          }),
        }),
      );
    }
  }
  return rows.sort((a, b) => b.at - a.at);
}
