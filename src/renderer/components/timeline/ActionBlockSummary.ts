import type { TaskEvent } from "../../../shared/types";
import { APPROVAL_CARD_QUESTION_IDS } from "../../utils/approval-receipts";
import { getEffectiveTaskEventType } from "../../utils/task-event-compat";
import { isTaskTurnTerminalEvent } from "../../utils/task-turn-timing";
import {
  failedToolLabel,
  friendlyToolLaneCompletedLabel,
  friendlyToolRunningLabel,
  isBrowserToolName,
} from "../../utils/timeline-tool-labels";
import { activityIconKindForTool, type ActivityIconKind } from "./activity-icons";

export interface ActionBlockSummary {
  /** Short summary for collapsed header, e.g. "Explored 7 files, 6 searches" */
  summary: string;
  /**
   * Count-free phrase for the compact (Verbose off) row, e.g. "Read files, ran commands,
   * searched the web, fetched pages". Kinds always appear in the same order and only the first is
   * capitalized. A single file goes by its name, and a block where nothing worked says so.
   */
  activityPhrase: string;
  /** Semantic icon category for the collapsed header. */
  iconKind: ActivityIconKind;
  /** Total number of actions in the block */
  actionCount: number;
  /** Number of steps in the block */
  stepCount: number;
  /** Number of tool calls in the block */
  toolCallCount: number;
  /** Duration in ms from first to last event in the block */
  durationMs: number;
  /** Output tokens used in the block (from llm_usage deltas) */
  outputTokens: number;
}

export interface BuildActionBlockSummaryOptions {
  /** When true, use in-progress phrasing (e.g. "Exploring files…") instead of past-tense totals */
  isActive?: boolean;
  /** Keep approval bookkeeping in the header. Compact mode disables this in favor of the action. */
  showApprovalNarration?: boolean;
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function getToolName(event: TaskEvent): string {
  const payload = asObject(event.payload);
  return typeof payload.tool === "string" ? payload.tool.trim() : "";
}

function getLegacyEventType(event: TaskEvent): string {
  if (typeof event.legacyType === "string" && event.legacyType.trim()) {
    return event.legacyType.trim();
  }
  const payload = asObject(event.payload);
  return typeof payload.legacyType === "string" ? payload.legacyType.trim() : "";
}

function isToolOutcomeEvent(event: TaskEvent): boolean {
  const effectiveType = getEffectiveTaskEventType(event);
  if (effectiveType === "tool_result" || effectiveType === "tool_error") return true;

  // Timeline-v2 represents tool errors as timeline_error while retaining the
  // legacy type. Keep this compatibility path so blocked writes/lookups are
  // treated as outcomes instead of falling back to attempted tool calls.
  return event.type === "timeline_error" && getLegacyEventType(event) === "tool_error";
}

function isSuccessfulToolOutcome(event: TaskEvent): boolean {
  const effectiveType = getEffectiveTaskEventType(event);
  if (
    !isToolOutcomeEvent(event) ||
    effectiveType === "tool_error" ||
    getLegacyEventType(event) === "tool_error"
  ) {
    return false;
  }

  const payload = asObject(event.payload);
  const envelope = asObject(payload.envelope);
  const envelopeStatus = String(envelope.status || "")
    .trim()
    .toLowerCase();
  if (["error", "failed", "blocked", "cancelled"].includes(envelopeStatus)) return false;
  if (
    [event.status, payload.status]
      .map((value) =>
        String(value || "")
          .trim()
          .toLowerCase(),
      )
      .some((value) => ["error", "failed", "blocked", "cancelled"].includes(value))
  ) {
    return false;
  }
  if (payload.success === false || payload.isError === true || payload.is_error === true) {
    return false;
  }

  const result = asObject(payload.result);
  return result.success !== false && result.blocked !== true && !result.error;
}

function getCallKey(event: TaskEvent): string | undefined {
  const payload = asObject(event.payload);
  const id = [payload.toolUseId, payload.callId, payload.id].find(
    (value) => typeof value === "string" && value.length > 0,
  );
  return id ? `${event.taskId}:${id}` : undefined;
}

/** The calls that did not work, each once, although its error can be logged twice. */
function findFailedCalls(
  events: TaskEvent[],
): Array<{ tool: string; input: Record<string, unknown> }> {
  const inputs = new Map<string, Record<string, unknown>>();
  const failed = new Map<string, { tool: string; input: Record<string, unknown> }>();
  for (const event of events) {
    const tool = getToolName(event);
    if (!tool) continue;
    const key = getCallKey(event);
    if (getEffectiveTaskEventType(event) === "tool_call") {
      if (key) inputs.set(key, asObject(asObject(event.payload).input));
    } else if (isToolOutcomeEvent(event)) {
      const id = key ?? `${tool}:${event.id}`;
      if (isSuccessfulToolOutcome(event)) failed.delete(id);
      else failed.set(id, { tool, input: (key && inputs.get(key)) || {} });
    }
  }
  return [...failed.values()];
}

/** The calls that have not run yet because an approval is still open. */
function findCallsAwaitingApproval(events: TaskEvent[]): Set<TaskEvent> {
  const openApprovals = new Set<unknown>();
  const unfinishedCalls = new Map<string, TaskEvent>();
  let batch: unknown;
  for (const event of events) {
    const type = getEffectiveTaskEventType(event);
    const payload = asObject(event.payload);
    const key = getCallKey(event);
    if (type === "tool_call" && key) {
      // The model is asked again only after every call of a batch has ended. A blocked call leaves
      // no outcome with its id, so it would look unfinished for good.
      const callBatch = payload.groupId ?? event.groupId;
      if (callBatch !== batch) unfinishedCalls.clear();
      batch = callBatch;
      unfinishedCalls.set(key, event);
    } else if (isToolOutcomeEvent(event) && key) {
      unfinishedCalls.delete(key);
    } else if (type === "input_request_created") {
      const request = asObject(payload.request);
      const questions = Array.isArray(request.questions) ? request.questions : [];
      if (
        questions.some((question) => APPROVAL_CARD_QUESTION_IDS.has(String(asObject(question).id)))
      ) {
        openApprovals.add(request.id);
      }
    } else if (type === "input_request_resolved" || type === "input_request_dismissed") {
      openApprovals.delete(payload.requestId);
    }
  }
  return new Set(openApprovals.size > 0 ? unfinishedCalls.values() : []);
}

function collectStepActionText(event: TaskEvent): string {
  const payload = asObject(event.payload);
  const step = asObject(payload.step);
  return [
    typeof payload.message === "string" ? payload.message : "",
    typeof payload.description === "string" ? payload.description : "",
    typeof payload.action === "string" ? payload.action : "",
    typeof step.description === "string" ? step.description : "",
    typeof step.action === "string" ? step.action : "",
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

function isGenerativeStepText(text: string): boolean {
  return /\b(generate|generating|generated|draft|drafting|compose|composing|synthesize|synthesizing)\b/.test(
    text,
  );
}

/**
 * Build a human-readable summary for a block of tool/step events.
 * Kept outside the React component module so Fast Refresh can preserve the timeline UI.
 * @param events - Events in this block (used for summary, step count, time range)
 * @param allEventsForLookup - Optional full event list for tool/token lookup when block events are filtered (e.g. summary mode excludes tool_call, llm_usage)
 */
export function buildActionBlockSummary(
  events: TaskEvent[],
  allEventsForLookup?: TaskEvent[],
  options?: BuildActionBlockSummaryOptions,
): ActionBlockSummary {
  const isActive = options?.isActive === true;
  const showApprovalNarration = options?.showApprovalNarration !== false;
  const attemptedToolCounts = new Map<string, number>();
  const successfulToolCounts = new Map<string, number>();
  const toolOutcomeSeen = new Set<string>();
  let stepCount = 0;

  let blockStart = events[0]?.timestamp ?? 0;
  let blockEnd = events[events.length - 1]?.timestamp ?? 0;
  const lookupEvents = allEventsForLookup?.filter((event) => event.taskId === events[0]?.taskId);

  // A block summarizes the work between two messages the user can see. Hidden (internal)
  // step reports do not split that work: treating them as boundaries left a step's tool calls
  // outside every block, and a finished block — whose own events can be just plan-step markers
  // logged after those calls — summarized as "Worked".
  const isVisibleMessageBoundary = (e: TaskEvent) => {
    const t = getEffectiveTaskEventType(e);
    if (t === "user_message") return true;
    return t === "assistant_message" && asObject(e.payload).internal !== true;
  };
  const isBoundary = (event: TaskEvent) =>
    isVisibleMessageBoundary(event) || isTaskTurnTerminalEvent(event);

  // Reach back to just after the previous message or run ending.
  let previousBoundary: TaskEvent | undefined;
  if (lookupEvents && lookupEvents.length > 0 && blockStart > 0) {
    for (const e of lookupEvents) {
      const ts = e.timestamp ?? 0;
      if (ts >= blockStart || !isBoundary(e)) continue;
      if (ts > (previousBoundary?.timestamp ?? -1)) previousBoundary = e;
    }
    if (previousBoundary) blockStart = previousBoundary.timestamp + 1;
  }

  // Sparse summary blocks include hidden calls up to the next message, but never
  // cross completion into idle time or the next run's pre-message routing events.
  if (lookupEvents && lookupEvents.length > 0 && blockStart > 0) {
    const terminalInBlock = lookupEvents.find(
      (event) =>
        event.timestamp >= blockStart &&
        event.timestamp <= blockEnd &&
        isTaskTurnTerminalEvent(event),
    );
    const nextBoundary = lookupEvents.find((e) => {
      const ts = e.timestamp ?? 0;
      if (ts <= blockEnd) return false;
      return isBoundary(e);
    });
    if (terminalInBlock) {
      blockEnd = terminalInBlock.timestamp;
    } else if (nextBoundary && !(previousBoundary && isTaskTurnTerminalEvent(previousBoundary))) {
      const nextTs = (nextBoundary.timestamp ?? 0) - 1;
      if (nextTs > blockEnd) blockEnd = nextTs;
    }
  }

  // In summary mode, block events may exclude tool_call and llm_usage; use full events in time range
  const allEventsInRange =
    lookupEvents && lookupEvents.length > 0 && (blockStart > 0 || blockEnd > 0)
      ? lookupEvents.filter(
          (e) => (e.timestamp ?? 0) >= blockStart && (e.timestamp ?? 0) <= blockEnd,
        )
      : events;
  // The past tense is for what happened: a command that waits for approval did not run yet.
  const awaitingApproval = isActive
    ? new Set<TaskEvent>()
    : findCallsAwaitingApproval(lookupEvents ?? events);
  const eventsInRange = allEventsInRange.filter((event) => !awaitingApproval.has(event));
  const waitsForApproval = eventsInRange.length < allEventsInRange.length;

  for (const event of events) {
    const effectiveType = getEffectiveTaskEventType(event);
    if (
      effectiveType === "step_started" ||
      effectiveType === "step_completed" ||
      effectiveType === "step_failed" ||
      event.type === "timeline_step_started" ||
      event.type === "timeline_step_updated" ||
      event.type === "timeline_step_finished"
    ) {
      stepCount += 1;
    }
  }

  for (const event of eventsInRange) {
    const effectiveType = getEffectiveTaskEventType(event);
    const tool = getToolName(event);
    if (effectiveType === "tool_call" && tool) {
      attemptedToolCounts.set(tool, (attemptedToolCounts.get(tool) || 0) + 1);
    } else if (isToolOutcomeEvent(event) && tool) {
      toolOutcomeSeen.add(tool);
      if (isSuccessfulToolOutcome(event)) {
        successfulToolCounts.set(tool, (successfulToolCounts.get(tool) || 0) + 1);
      }
    }
  }

  // Active blocks describe work currently being attempted. Completed blocks should
  // describe effects that actually succeeded; a failed/blocked tool call must not
  // appear as a completed file write or web lookup. Keep the historical fallback
  // for old events that only persisted tool_call records and have no outcome event.
  const summaryToolCounts = new Map<string, number>();
  const toolNames = new Set([...attemptedToolCounts.keys(), ...successfulToolCounts.keys()]);
  for (const tool of toolNames) {
    const attempted = attemptedToolCounts.get(tool) || 0;
    const successful = successfulToolCounts.get(tool) || 0;
    summaryToolCounts.set(
      tool,
      !isActive && toolOutcomeSeen.has(tool) ? successful : Math.max(attempted, successful),
    );
  }

  const getCommandText = (event: TaskEvent): string => {
    const payload = asObject(event.payload);
    const input = asObject(payload.input);
    return String(input.command || payload.command || "").trim();
  };
  const countDistinctRunCommands = (successfulOnly: boolean): number => {
    const correlatedCalls = new Set<string>();
    const correlatedCommandCounts = new Map<string, number>();
    const uncorrelatedCommandCounts = new Map<string, number>();
    const uncorrelatedCalls = new Set<string>();
    const successfulCorrelatedCalls = new Set<string>();
    let successfulUncorrelatedOutcomes = 0;
    for (const event of eventsInRange) {
      if (getToolName(event) !== "run_command") continue;
      const type = getEffectiveTaskEventType(event);
      const key = getCallKey(event);
      if (type === "tool_call") {
        const command = getCommandText(event);
        if (key) {
          correlatedCalls.add(key);
          if (command) {
            const commandKey = `${event.taskId}:${command}`;
            correlatedCommandCounts.set(
              commandKey,
              (correlatedCommandCounts.get(commandKey) || 0) + 1,
            );
          }
        } else if (command) {
          const commandKey = `${event.taskId}:${command}`;
          uncorrelatedCommandCounts.set(
            commandKey,
            (uncorrelatedCommandCounts.get(commandKey) || 0) + 1,
          );
        } else if (!command) {
          // Preserve legacy/tool-fixture calls that do not include their input.
          uncorrelatedCalls.add(`${event.taskId}:event:${event.id}`);
        }
      } else if (isToolOutcomeEvent(event) && isSuccessfulToolOutcome(event)) {
        if (key) successfulCorrelatedCalls.add(key);
        else successfulUncorrelatedOutcomes += 1;
      }
    }
    const unpairedUncorrelatedCommands = Array.from(uncorrelatedCommandCounts.entries()).reduce(
      (count, [commandKey, uncorrelatedCount]) =>
        count + Math.max(0, uncorrelatedCount - (correlatedCommandCounts.get(commandKey) || 0)),
      0,
    );
    if (!successfulOnly) {
      return correlatedCalls.size + unpairedUncorrelatedCommands + uncorrelatedCalls.size;
    }
    if (successfulCorrelatedCalls.size > 0) return successfulCorrelatedCalls.size;
    return successfulUncorrelatedOutcomes;
  };
  const distinctRunCommandAttempts = countDistinctRunCommands(false);
  const rawRunCommandAttempts = attemptedToolCounts.get("run_command") || 0;
  const totalTools =
    Array.from(attemptedToolCounts.values()).reduce((a, b) => a + b, 0) -
    rawRunCommandAttempts +
    distinctRunCommandAttempts;
  if (attemptedToolCounts.has("run_command")) {
    summaryToolCounts.set(
      "run_command",
      !isActive && toolOutcomeSeen.has("run_command")
        ? countDistinctRunCommands(true)
        : distinctRunCommandAttempts,
    );
  }
  const summaryTotalTools = Array.from(summaryToolCounts.values()).reduce((a, b) => a + b, 0);

  const parts: string[] = [];
  const readFiles =
    (summaryToolCounts.get("read_file") || 0) +
    (summaryToolCounts.get("read_files") || 0) +
    (summaryToolCounts.get("list_directory") || 0) +
    (summaryToolCounts.get("glob") || 0) +
    (summaryToolCounts.get("get_file_info") || 0) +
    (summaryToolCounts.get("count_text") || 0);
  const searches =
    (summaryToolCounts.get("grep") || 0) +
    (summaryToolCounts.get("search_files") || 0) +
    (summaryToolCounts.get("context_recall") || 0);
  /** How many files a tool was used on, and their paths as far as they are known. */
  const fileTargets = (toolName: string): { count: number; paths: string[] } => {
    const pathsByCall = new Map<string, string>();
    const targets = new Set<string>();
    const unknownTargets = new Set<string>();
    const callKey = (event: TaskEvent) => {
      const payload = asObject(event.payload);
      const id = [payload.toolUseId, payload.callId, payload.id].find(
        (value) => typeof value === "string" && value.length > 0,
      );
      return id ? `${event.taskId}:${id}` : undefined;
    };
    const filePath = (value: unknown) => {
      const object = asObject(value);
      const candidate = [object.file_path, object.path, object.filename].find(
        (entry): entry is string => typeof entry === "string" && entry.trim().length > 0,
      );
      return candidate?.replace(/\\/g, "/").replace(/^\.\//, "");
    };
    for (const event of eventsInRange) {
      if (getToolName(event) !== toolName || getEffectiveTaskEventType(event) !== "tool_call")
        continue;
      const key = callKey(event);
      const target = filePath(asObject(event.payload).input);
      if (key && target) pathsByCall.set(key, target);
    }
    const useOutcomes = !isActive && toolOutcomeSeen.has(toolName);
    for (const event of eventsInRange) {
      if (getToolName(event) !== toolName) continue;
      if (
        useOutcomes
          ? !isSuccessfulToolOutcome(event)
          : getEffectiveTaskEventType(event) !== "tool_call"
      )
        continue;
      const payload = asObject(event.payload);
      const key = callKey(event);
      const target =
        filePath(useOutcomes ? payload.result : payload.input) ||
        (key ? pathsByCall.get(key) : undefined);
      if (target) targets.add(`${event.taskId}:${target}`);
      else unknownTargets.add(key || event.id);
    }
    return {
      count: targets.size + unknownTargets.size,
      paths: [...targets].map((target) => target.slice(target.indexOf(":") + 1)),
    };
  };
  const created = fileTargets("write_file");
  const edited = fileTargets("edit_file");
  const createdFiles = created.count;
  const editedFiles = edited.count;
  const writes = createdFiles + editedFiles;
  const commands =
    (summaryToolCounts.get("run_command") || 0) +
    (summaryToolCounts.get("run_skill") || 0) +
    (summaryToolCounts.get("execute_code") || 0);
  const browserActions = Array.from(summaryToolCounts.entries()).reduce(
    (sum, [tool, count]) => sum + (isBrowserToolName(tool) ? count : 0),
    0,
  );
  const webSearches = summaryToolCounts.get("web_search") || 0;
  const pageFetches = summaryToolCounts.get("web_fetch") || 0;
  // http_request is mostly API traffic (webhooks, REST writes), not reading pages.
  const webRequests = summaryToolCounts.get("http_request") || 0;
  const webLookups = webSearches + pageFetches + webRequests + browserActions;
  const summarizedToolNames = new Set([
    "read_file",
    "read_files",
    "list_directory",
    "get_file_info",
    "count_text",
    "glob",
    "grep",
    "search_files",
    "context_recall",
    "write_file",
    "edit_file",
    "run_command",
    "run_skill",
    "execute_code",
    "web_fetch",
    "web_search",
    "http_request",
  ]);
  const latestUnclassifiedTool = [...eventsInRange]
    .reverse()
    .map(getToolName)
    .find(
      (tool) =>
        tool &&
        !summarizedToolNames.has(tool) &&
        !isBrowserToolName(tool) &&
        (summaryToolCounts.get(tool) || 0) > 0,
    );
  let verificationSteps = 0;
  let generativeSteps = 0;
  for (const event of events) {
    const effectiveType = getEffectiveTaskEventType(event);
    if (
      effectiveType === "verification_started" ||
      effectiveType === "verification_passed" ||
      effectiveType === "verification_failed" ||
      effectiveType === "verification_pending_user_action"
    ) {
      verificationSteps += 1;
    }
    if (
      effectiveType === "step_started" ||
      effectiveType === "step_completed" ||
      event.type === "timeline_step_started" ||
      event.type === "timeline_step_updated" ||
      event.type === "timeline_step_finished"
    ) {
      if (isGenerativeStepText(collectStepActionText(event))) {
        generativeSteps += 1;
      }
    }
  }
  let approvedRequests = 0;
  for (const event of events) {
    const effectiveType = getEffectiveTaskEventType(event);
    const payload = event.payload && typeof event.payload === "object" ? event.payload : {};
    const payloadStatus =
      typeof (payload as Record<string, unknown>).status === "string"
        ? ((payload as Record<string, unknown>).status as string)
        : "";
    if (
      effectiveType === "approval_granted" ||
      event.type === "approval_granted" ||
      event.legacyType === "approval_granted" ||
      payloadStatus === "approved"
    ) {
      approvedRequests += 1;
    }
  }

  // Follows the order of activityPhrase so the icon matches the phrase's first kind.
  const iconKind: ActivityIconKind =
    showApprovalNarration && approvedRequests > 0
      ? "approval"
      : writes > 0
        ? "write"
        : searches > 0
          ? "search"
          : readFiles > 0
            ? "read"
            : commands > 0
              ? "command"
              : webLookups > 0
                ? "web"
                : latestUnclassifiedTool
                  ? activityIconKindForTool(latestUnclassifiedTool)
                  : verificationSteps > 0
                    ? "verify"
                    : generativeSteps > 0
                      ? "generate"
                      : "work";

  const unclassifiedTools = Array.from(summaryToolCounts.entries())
    .filter(
      ([tool, count]) => count > 0 && !summarizedToolNames.has(tool) && !isBrowserToolName(tool),
    )
    .map(([tool]) => tool);
  const onlyFile = ({ count, paths }: { count: number; paths: string[] }) =>
    count === 1 ? paths[0]?.split("/").filter(Boolean).at(-1) : undefined;
  const readCalls = summaryToolCounts.get("read_file") || 0;
  const readFile =
    searches === 0 && readFiles === readCalls ? onlyFile(fileTargets("read_file")) : undefined;
  const phraseParts: string[] = [];
  if (browserActions > 0) phraseParts.push("used the browser");
  // Same split as the summary line: write_file creates files, edit_file edits them.
  if (createdFiles > 0 && editedFiles > 0) phraseParts.push("created and edited files");
  else if (createdFiles > 0)
    phraseParts.push(
      createdFiles === 1 ? `created ${onlyFile(created) ?? "a file"}` : "created files",
    );
  else if (editedFiles > 0)
    phraseParts.push(editedFiles === 1 ? `edited ${onlyFile(edited) ?? "a file"}` : "edited files");
  if (readFiles > 0 || searches > 0) phraseParts.push(`read ${readFile ?? "files"}`);
  if (commands > 0) phraseParts.push(commands === 1 ? "ran a command" : "ran commands");
  if (webSearches > 0) phraseParts.push("searched the web");
  if (pageFetches > 0) phraseParts.push(pageFetches === 1 ? "fetched a page" : "fetched pages");
  if (webRequests > 0) {
    phraseParts.push(webRequests === 1 ? "made a web request" : "made web requests");
  }
  if (unclassifiedTools.length > 2) {
    phraseParts.push("called tools");
  } else {
    for (const tool of unclassifiedTools) {
      const label = friendlyToolLaneCompletedLabel(tool, false);
      phraseParts.push(label.charAt(0).toLowerCase() + label.slice(1));
    }
  }
  const failures = isActive ? [] : findFailedCalls(eventsInRange);
  const failedLabel =
    failures.length > 1
      ? `${failures.length} steps failed`
      : failures[0] && failedToolLabel(failures[0].tool, failures[0].input);
  const joinedPhrase = [...new Set(phraseParts)].join(", ");
  const activityPhrase = joinedPhrase
    ? joinedPhrase.charAt(0).toUpperCase() + joinedPhrase.slice(1)
    : waitsForApproval
      ? "Waiting for approval"
      : (failedLabel ?? "Worked");

  if (isActive) {
    if (showApprovalNarration && approvedRequests > 0) {
      parts.push("Approved requests…");
    }
    if (readFiles > 0 && searches > 0) {
      parts.push("Exploring files and searching the codebase…");
    } else if (readFiles > 0) {
      parts.push("Reading files…");
    } else if (searches > 0) {
      parts.push("Searching the codebase…");
    }
    if (webLookups > 0) {
      parts.push("Gathering web sources…");
    }
    if (writes > 0) {
      if (createdFiles > 0 && editedFiles === 0) {
        parts.push("Creating files…");
      } else {
        parts.push("Editing files…");
      }
    }
    if (commands > 0) {
      parts.push("Running commands…");
    }
    if (parts.length === 0 && latestUnclassifiedTool) {
      parts.push(`${friendlyToolRunningLabel(latestUnclassifiedTool)}…`);
    }
    if (parts.length === 0 && stepCount > 0) {
      parts.push("Working…");
    } else if (parts.length === 0 && totalTools > 0) {
      parts.push("Working…");
    }
  } else {
    if (showApprovalNarration && approvedRequests > 0) {
      parts.push(`Approved ${approvedRequests} request${approvedRequests === 1 ? "" : "s"}`);
    }
    if (createdFiles > 0 && editedFiles > 0) {
      parts.push(
        `Created ${createdFiles} file${createdFiles === 1 ? "" : "s"}, edited ${editedFiles} file${editedFiles === 1 ? "" : "s"}`,
      );
    } else if (createdFiles > 0) {
      parts.push(`Created ${createdFiles} file${createdFiles === 1 ? "" : "s"}`);
    } else if (editedFiles > 0) {
      parts.push(`Edited ${editedFiles} file${editedFiles === 1 ? "" : "s"}`);
    }
    if (readFiles > 0 && searches > 0) {
      parts.push(
        `Explored ${readFiles} file${readFiles === 1 ? "" : "s"}, ${searches} search${searches === 1 ? "" : "es"}`,
      );
    } else if (readFiles > 0) {
      parts.push(`Explored ${readFiles} file${readFiles === 1 ? "" : "s"}`);
    } else if (searches > 0) {
      parts.push(`Searched ${searches} time${searches === 1 ? "" : "s"}`);
    }
    if (webLookups > 0) {
      parts.push(`${webLookups} web lookup${webLookups === 1 ? "" : "s"}`);
    }
    if (commands > 0) {
      parts.push(
        `${parts.length > 0 ? "ran" : "Ran"} ${commands} command${commands === 1 ? "" : "s"}`,
      );
    }
    if (parts.length === 0 && latestUnclassifiedTool) {
      parts.push(friendlyToolLaneCompletedLabel(latestUnclassifiedTool, false));
    }
    if (parts.length === 0 && waitsForApproval) parts.push("Waiting for approval");
    if (parts.length === 0 && failedLabel) parts.push(failedLabel);
    if (stepCount > 0 && parts.length === 0)
      parts.push(`${stepCount} step${stepCount === 1 ? "" : "s"}`);
  }

  const summary =
    parts.length > 0
      ? parts.join(", ")
      : totalTools > 0
        ? `${summaryTotalTools > 0 ? summaryTotalTools : totalTools} action${(summaryTotalTools > 0 ? summaryTotalTools : totalTools) === 1 ? "" : "s"}`
        : `${events.length} step${events.length === 1 ? "" : "s"}`;

  // Duration: use full events in range when available for more accurate span (summary mode may have fewer block events)
  const rangeEvents = eventsInRange;
  const durationMs =
    rangeEvents.length >= 2
      ? Math.max(
          0,
          (rangeEvents[rangeEvents.length - 1].timestamp ?? 0) - (rangeEvents[0].timestamp ?? 0),
        )
      : 0;

  // Sum output tokens from llm_usage events in the block's time range
  let outputTokens = 0;
  const llmUsageEvents =
    lookupEvents && lookupEvents.length > 0
      ? lookupEvents.filter(
          (e) =>
            e.type === "llm_usage" &&
            (e.timestamp ?? 0) >= blockStart &&
            (e.timestamp ?? 0) <= blockEnd,
        )
      : events.filter((e) => e.type === "llm_usage");
  for (const event of llmUsageEvents) {
    const payload = event.payload && typeof event.payload === "object" ? event.payload : {};
    const delta = (payload as Record<string, unknown>).delta;
    const deltaObj = delta && typeof delta === "object" ? (delta as Record<string, unknown>) : {};
    const out = typeof deltaObj.outputTokens === "number" ? deltaObj.outputTokens : 0;
    outputTokens += Number.isFinite(out) ? out : 0;
  }

  return {
    summary,
    activityPhrase,
    iconKind,
    actionCount: totalTools + stepCount || events.length,
    stepCount,
    toolCallCount: totalTools,
    durationMs,
    outputTokens,
  };
}
