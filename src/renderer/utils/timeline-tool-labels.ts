import { translate } from "../i18n/catalog";
/**
 * User-facing labels for agent tool calls (timeline / step feed).
 * Prefer plain language over raw tool ids (snake_case).
 *
 * Every exported label function takes an optional `language` (default "en"); the words
 * CoWork generates come from conversationFlowCopy[language].toolLabels while interpolated
 * URLs, queries, paths, selectors and skill names stay as delivered. Truncation limits and
 * matching logic are unchanged.
 */

import { isSubAgentStillRunning } from "../../shared/run-outcome";
import { SUB_AGENT_STILL_RUNNING_LABEL } from "../../shared/run-outcome-presentation";
import type { SupportedLanguage } from "../i18n";
import { conversationFlowCopy } from "../i18n/conversation-flow";

const TRUNC = 72;

/** GPU machine tools: while running, and once done. */
const GPU_TOOL_LABELS: Record<string, readonly [running: string, done: string]> = {
  gpu_machines: ["Looking at GPU machines", "Looked at GPU machines"],
  gpu_run_command: ["Running a command on a GPU machine", "Ran a command on a GPU machine"],
  gpu_upload: ["Sending files to a GPU machine", "Sent files to a GPU machine"],
  gpu_download: ["Copying files from a GPU machine", "Copied files from a GPU machine"],
  gpu_preview: ["Getting a preview from a GPU machine", "Got a preview from a GPU machine"],
  gpu_job_start: ["Starting a GPU job", "Started a GPU job"],
  gpu_job_status: ["Checking a GPU job", "Checked a GPU job"],
  gpu_job_wait: ["Waiting for a GPU job", "Waited for a GPU job"],
  gpu_job_stop: ["Stopping a GPU job", "Stopped a GPU job"],
};

export function truncateLabel(s: string, max = TRUNC): string {
  const t = s.trim();
  if (t.length <= max) return t;
  return `${t.slice(0, max - 1)}…`;
}

function asTrimmedString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function asTrimmedStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) => (typeof entry === "string" ? entry.trim() : ""))
    .filter((entry) => entry.length > 0);
}

function fileBase(path: string): string {
  return path.split("/").pop() || path;
}

function parentDirBase(path: string): string {
  const parts = path.split("/").filter((part) => part.length > 0);
  if (parts.length < 2) return "";
  return parts[parts.length - 2] || "";
}

function humanizeIdentifier(value: string): string {
  const normalized = value
    .trim()
    .replace(/\.(?:md|markdown)$/i, "")
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ");
  if (!normalized) return "";
  return normalized.replace(/\b[a-z]/g, (char) => char.toUpperCase());
}

type ToolCopy = (typeof conversationFlowCopy)[SupportedLanguage]["toolLabels"];

function formatSkillLabel(name: string, t: ToolCopy): string {
  const trimmed = name.trim();
  if (!trimmed) return t.skillFallback;
  return t.skillLabel(trimmed);
}

export function isSkillToolName(toolName: string | undefined): boolean {
  const normalized = (toolName || "").trim().toLowerCase();
  return normalized === "skill" || normalized === "use_skill" || normalized === "run_skill";
}

function skillNameFromPayload(values: Record<string, unknown>): string {
  const rawName =
    asTrimmedString(values.skillName) ||
    asTrimmedString(values.skill_name) ||
    asTrimmedString(values.name) ||
    asTrimmedString(values.title) ||
    asTrimmedString(values.skill) ||
    asTrimmedString(values.skillId) ||
    asTrimmedString(values.skill_id) ||
    asTrimmedString(values.id);
  return rawName ? humanizeIdentifier(rawName) : "";
}

function skillNameFromSkillPath(path: string): string {
  const base = fileBase(path);
  if (!/^SKILL\.md$/i.test(base)) return "";
  return humanizeIdentifier(parentDirBase(path));
}

function skillNameFromToolInput(input: Record<string, unknown>): string {
  return skillNameFromPayload(input) || skillNameFromSkillPath(asTrimmedString(input.path));
}

function skillNamesFromReadFilesResult(result: Record<string, unknown>): string[] {
  const files = Array.isArray(result.files) ? result.files : [];
  const names = files
    .map((entry) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) return "";
      return skillNameFromSkillPath(asTrimmedString((entry as Record<string, unknown>).path));
    })
    .filter((entry) => entry.length > 0);
  return Array.from(new Set(names));
}

function skillReadLabel(name: string, tense: "running" | "completed", t: ToolCopy): string {
  const skillLabel = formatSkillLabel(name, t);
  return tense === "running" ? t.readingSkillLabel(skillLabel) : t.readSkillLabel(skillLabel);
}

function summarizeList(values: string[], t: ToolCopy, maxItems = 2): string {
  const items = values.slice(0, maxItems);
  if (items.length === 0) return "";
  const joined = items.join(", ");
  return values.length > maxItems ? t.listMore(joined, values.length - maxItems) : joined;
}

export function isBrowserToolName(toolName: string | undefined): boolean {
  return typeof toolName === "string" && toolName.trim().startsWith("browser_");
}

function browserToolDisplayName(toolName: string, t: ToolCopy): string {
  return t.browserName(toolName);
}

function friendlyBrowserRunningLabel(toolName: string, t: ToolCopy): string {
  return browserToolDisplayName(toolName, t);
}

function friendlyBrowserCompletedLabel(toolName: string, t: ToolCopy): string {
  return browserToolDisplayName(toolName, t);
}

/** A tool's name in plain words, for a list of tools: `run_command` is "Run command". */
export function toolDisplayName(toolName: string): string {
  const words = toolName.replace(/[-_]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : toolName;
}

/** Short label for parallel lane "running" state */
export function friendlyToolRunningLabel(
  toolName: string | undefined,
  language: SupportedLanguage = "en",
): string {
  const t = conversationFlowCopy[language].toolLabels;
  const name = (toolName || "").trim();
  if (!name) return translate(language, "conversationFlow.toolLabels.runningTool");
  if (isBrowserToolName(name)) return friendlyBrowserRunningLabel(name, t);
  if (isSkillToolName(name)) return translate(language, "conversationFlow.toolLabels.readingSkill");
  if (GPU_TOOL_LABELS[name]) return GPU_TOOL_LABELS[name][0];
  if (/(?:^|_)send_draft$/.test(name))
    return translate(language, "conversationFlow.toolLabels.savingEmailDraft");
  if (/(?:^|_)send_(?:email|mail)$/.test(name))
    return translate(language, "conversationFlow.toolLabels.sendingEmail");
  if (/(?:^|_)send_(?:message|dm)$/.test(name))
    return translate(language, "conversationFlow.toolLabels.sendingMessage");
  if (/(?:^|_)(?:create|schedule)_event$/.test(name))
    return translate(language, "conversationFlow.toolLabels.creatingCalendarEvent");
  if (/(?:^|_)update_(?:record|row|issue|task)$/.test(name))
    return translate(language, "conversationFlow.toolLabels.updatingRecord");
  if (/(?:^|_)create_(?:record|row|issue|task)$/.test(name))
    return translate(language, "conversationFlow.toolLabels.creatingRecord");
  switch (name) {
    case "web_fetch":
    case "http_request":
      return translate(language, "conversationFlow.toolLabels.fetchWebPage");
    case "web_search":
      return translate(language, "conversationFlow.toolLabels.searchingWeb");
    case "read_file":
    case "read_files":
      return translate(language, "conversationFlow.toolLabels.readingFile");
    case "list_directory":
      return translate(language, "conversationFlow.toolLabels.listingFolder");
    case "glob":
      return translate(language, "conversationFlow.toolLabels.findingFiles");
    case "grep":
      return translate(language, "conversationFlow.toolLabels.searchingInFiles");
    case "search_files":
      return translate(language, "conversationFlow.toolLabels.searchingCodebase");
    case "write_file":
      return translate(language, "conversationFlow.toolLabels.writingFile");
    case "edit_file":
      return translate(language, "conversationFlow.toolLabels.editingFile");
    case "run_command":
      return translate(language, "conversationFlow.toolLabels.runningCommand");
    case "task_history":
      return translate(language, "conversationFlow.toolLabels.checkingTaskHistory");
    case "task_get":
      return translate(language, "conversationFlow.toolLabels.recallingTask");
    case "tool_result_read":
      return translate(language, "conversationFlow.toolLabels.readingMoreResult");
    default:
      return translate(language, "conversationFlow.toolLabels.usingTool", {
        name: name.replace(/_/g, " "),
      });
  }
}

function hostOrPathFromUrl(url: string): string {
  try {
    const u = new URL(url);
    const suffix = `${u.pathname || ""}${u.search || ""}`;
    const normalizedSuffix = suffix && suffix !== "/" ? suffix : "";
    return `${u.hostname || ""}${normalizedSuffix}` || url;
  } catch {
    return url;
  }
}

type ToolInput = Record<string, unknown> | null | undefined;
type ToolResult = Record<string, unknown> | null | undefined;

/** Title for a tool_call row (present tense / intent). */
export function friendlyToolCallTitle(
  tool: string | undefined,
  input: ToolInput,
  language: SupportedLanguage = "en",
): string {
  const t = conversationFlowCopy[language].toolLabels;
  const tc = (tool || "").trim();
  if (!tc) return translate(language, "conversationFlow.toolLabels.toolCall");

  const ins = input && typeof input === "object" ? input : {};

  if (tc === "web_fetch" || tc === "http_request") {
    const url = typeof ins.url === "string" ? ins.url.trim() : "";
    return url
      ? translate(language, "conversationFlow.toolLabels.fetchingUrl", {
          host: truncateLabel(hostOrPathFromUrl(url), 60),
        })
      : translate(language, "conversationFlow.toolLabels.fetchWebPage");
  }
  if (tc === "web_search") {
    const q = typeof ins.query === "string" ? ins.query.trim() : "";
    const provider = typeof ins.provider === "string" ? ins.provider.trim() : "";
    const via = provider
      ? translate(language, "conversationFlow.toolLabels.webSearchVia", {
          provider: provider.charAt(0).toUpperCase() + provider.slice(1),
        })
      : "";
    return q
      ? translate(language, "conversationFlow.toolLabels.webSearchQuery", {
          via,
          query: truncateLabel(q, 52),
        })
      : translate(language, "conversationFlow.toolLabels.webSearchNoQuery", { via });
  }
  if (isBrowserToolName(tc)) {
    if (tc === "browser_navigate") {
      const url = typeof ins.url === "string" ? ins.url.trim() : "";
      return url
        ? translate(language, "conversationFlow.toolLabels.browserNavigateDetail", {
            detail: truncateLabel(hostOrPathFromUrl(url), 52),
          })
        : browserToolDisplayName(tc, t);
    }
    if (tc === "browser_get_text") {
      const selector = asTrimmedString(ins.selector) || asTrimmedString(ins.ref);
      return selector
        ? translate(language, "conversationFlow.toolLabels.browserGetTextDetail", {
            detail: truncateLabel(selector, 42),
          })
        : browserToolDisplayName(tc, t);
    }
    if (tc === "browser_click") {
      const target = asTrimmedString(ins.ref) || asTrimmedString(ins.selector);
      return target
        ? translate(language, "conversationFlow.toolLabels.browserClickDetail", {
            detail: truncateLabel(target, 44),
          })
        : browserToolDisplayName(tc, t);
    }
    if (tc === "browser_fill" || tc === "browser_type") {
      const target = asTrimmedString(ins.ref) || asTrimmedString(ins.selector);
      return target
        ? translate(language, "conversationFlow.toolLabels.browserTypeDetail", {
            detail: truncateLabel(target, 42),
          })
        : browserToolDisplayName("browser_type", t);
    }
    return friendlyBrowserRunningLabel(tc, t);
  }
  if (isSkillToolName(tc)) {
    return skillReadLabel(skillNameFromToolInput(ins), "running", t);
  }
  if (tc === "read_file") {
    const path = asTrimmedString(ins.path);
    const skillName = skillNameFromSkillPath(path);
    if (skillName) return skillReadLabel(skillName, "running", t);
    const base = path ? fileBase(path) : "";
    return base
      ? translate(language, "conversationFlow.toolLabels.readFileBase", { base })
      : translate(language, "conversationFlow.toolLabels.readFile");
  }
  if (tc === "read_files") {
    const path = asTrimmedString(ins.path);
    const skillName = skillNameFromSkillPath(path);
    if (skillName) return skillReadLabel(skillName, "running", t);
    const patterns = asTrimmedStringArray(ins.patterns);
    if (patterns.length > 0) {
      const skillNames = patterns.map(skillNameFromSkillPath).filter((entry) => entry.length > 0);
      if (skillNames.length === 1 && patterns.length === 1) {
        return skillReadLabel(skillNames[0], "running", t);
      }
      return translate(language, "conversationFlow.toolLabels.readFilesColon", {
        detail: truncateLabel(summarizeList(patterns, t), 52),
      });
    }
    return path
      ? translate(language, "conversationFlow.toolLabels.readFilesIn", {
          path: truncateLabel(path, 48),
        })
      : translate(language, "conversationFlow.toolLabels.readFiles");
  }
  if (tc === "grep") {
    const pattern = asTrimmedString(ins.pattern);
    return pattern
      ? translate(language, "conversationFlow.toolLabels.searchInFilesColon", {
          pattern: truncateLabel(pattern, 48),
        })
      : translate(language, "conversationFlow.toolLabels.searchInFiles");
  }
  if (tc === "search_files") {
    const query = asTrimmedString(ins.query) || asTrimmedString(ins.pattern);
    return query
      ? translate(language, "conversationFlow.toolLabels.searchFilesColon", {
          query: truncateLabel(query, 48),
        })
      : translate(language, "conversationFlow.toolLabels.searchFiles");
  }
  if (tc === "run_command") {
    const cmd = typeof ins.command === "string" ? ins.command.trim() : "";
    return cmd
      ? translate(language, "conversationFlow.toolLabels.runColon", {
          command: truncateLabel(cmd, 56),
        })
      : translate(language, "conversationFlow.toolLabels.runCommand");
  }
  if (tc === "gpu_run_command") {
    const cmd = asTrimmedString(ins.command);
    return cmd ? `Run on GPU machine: ${truncateLabel(cmd, 44)}` : friendlyToolRunningLabel(tc);
  }
  if (tc === "write_file") {
    const path = typeof ins.path === "string" ? ins.path.trim() : "";
    const base = path ? path.split("/").pop() || path : "";
    return base
      ? translate(language, "conversationFlow.toolLabels.writeBase", { base })
      : translate(language, "conversationFlow.toolLabels.writeFile");
  }
  if (tc === "edit_file") {
    const path = typeof ins.file_path === "string" ? ins.file_path.trim() : "";
    const base = path ? path.split("/").pop() || path : "";
    return base
      ? translate(language, "conversationFlow.toolLabels.editBase", { base })
      : translate(language, "conversationFlow.toolLabels.editFile");
  }
  if (tc === "glob") {
    const pattern = asTrimmedString(ins.pattern);
    return pattern
      ? translate(language, "conversationFlow.toolLabels.findFilesColon", {
          pattern: truncateLabel(pattern, 52),
        })
      : translate(language, "conversationFlow.toolLabels.findFiles");
  }

  return friendlyToolRunningLabel(tc, language);
}

/** Title for a tool_result row when shown alone (past tense / outcome). */
export function friendlyToolResultTitle(
  tool: string | undefined,
  result: ToolResult,
  success: boolean,
  language: SupportedLanguage = "en",
): string {
  const t = conversationFlowCopy[language].toolLabels;
  const tc = (tool || "").trim();
  const res = result && typeof result === "object" ? result : {};
  const err = typeof res.error === "string" ? res.error : "";

  if (!success && err) {
    const clipped = truncateLabel(err, 64);
    return tc ? `${friendlyPastVerb(tc, t)} — ${clipped}` : clipped;
  }
  if (isSubAgentStillRunning(tc, res)) return SUB_AGENT_STILL_RUNNING_LABEL;

  if (tc === "web_fetch" || tc === "http_request") {
    const url = typeof res.url === "string" ? res.url.trim() : "";
    const title = typeof res.title === "string" ? res.title.trim() : "";
    const bit = title || (url ? hostOrPathFromUrl(url) : "");
    return bit
      ? translate(language, "conversationFlow.toolLabels.fetchedBit", {
          bit: truncateLabel(bit, 64),
        })
      : translate(language, "conversationFlow.toolLabels.fetchedPage");
  }
  if (tc === "web_search") {
    const q = typeof res.query === "string" ? res.query.trim() : "";
    const provider = typeof res.provider === "string" ? res.provider.trim() : "";
    const via = provider
      ? translate(language, "conversationFlow.toolLabels.webSearchVia", {
          provider: provider.charAt(0).toUpperCase() + provider.slice(1),
        })
      : "";
    return q
      ? translate(language, "conversationFlow.toolLabels.searchedWebQuery", {
          via,
          query: truncateLabel(q, 52),
        })
      : translate(language, "conversationFlow.toolLabels.searchCompleteVia", { via });
  }
  if (isBrowserToolName(tc)) {
    const url = typeof res.url === "string" ? res.url.trim() : "";
    const title = typeof res.title === "string" ? res.title.trim() : "";
    const page = title || (url ? hostOrPathFromUrl(url) : "");
    if (tc === "browser_navigate") {
      return page
        ? translate(language, "conversationFlow.toolLabels.browserNavigateResultDetail", {
            detail: truncateLabel(page, 52),
          })
        : browserToolDisplayName(tc, t);
    }
    const label = friendlyBrowserCompletedLabel(tc, t);
    return page ? `${label} — ${truncateLabel(page, 48)}` : label;
  }
  if (isSkillToolName(tc)) {
    return skillReadLabel(skillNameFromPayload(res), "completed", t);
  }
  if (tc === "read_file") {
    const path = asTrimmedString(res.path);
    const skillName = skillNameFromSkillPath(path);
    if (skillName) return skillReadLabel(skillName, "completed", t);
    const base = path ? fileBase(path) : "";
    return base
      ? translate(language, "conversationFlow.toolLabels.readFileBasePast", { base })
      : translate(language, "conversationFlow.toolLabels.readFilePast");
  }
  if (tc === "read_files") {
    const skillNames = skillNamesFromReadFilesResult(res);
    if (skillNames.length === 1) return skillReadLabel(skillNames[0], "completed", t);
    if (skillNames.length > 1) {
      return translate(language, "conversationFlow.toolLabels.readNSkills", {
        count: skillNames.length,
      });
    }
    const files = Array.isArray(res.files)
      ? res.files
          .map((entry) => {
            if (!entry || typeof entry !== "object" || Array.isArray(entry)) return "";
            return asTrimmedString((entry as Record<string, unknown>).path);
          })
          .filter((entry) => entry.length > 0)
      : [];
    if (files.length === 1)
      return translate(language, "conversationFlow.toolLabels.readFileBasePast", {
        base: fileBase(files[0]),
      });
    if (files.length > 1) {
      return translate(language, "conversationFlow.toolLabels.readFilesColonPast", {
        detail: truncateLabel(
          summarizeList(
            files.map((path) => fileBase(path)),
            t,
          ),
          52,
        ),
      });
    }
    const patterns = asTrimmedStringArray(res.includePatterns);
    if (patterns.length > 0) {
      return translate(language, "conversationFlow.toolLabels.readFilesColonPast", {
        detail: truncateLabel(summarizeList(patterns, t), 52),
      });
    }
    return translate(language, "conversationFlow.toolLabels.readFilesPast");
  }
  if (tc === "grep") {
    const pattern = asTrimmedString(res.pattern);
    return pattern
      ? translate(language, "conversationFlow.toolLabels.searchedInFilesColon", {
          pattern: truncateLabel(pattern, 52),
        })
      : `${friendlyPastVerb(tc, t)}${detailSuffix(res, tc, t)}`;
  }
  if (tc === "search_files") {
    const query = asTrimmedString(res.query) || asTrimmedString(res.pattern);
    return query
      ? translate(language, "conversationFlow.toolLabels.searchedFilesColon", {
          query: truncateLabel(query, 52),
        })
      : `${friendlyPastVerb(tc, t)}${detailSuffix(res, tc, t)}`;
  }

  return `${friendlyPastVerb(tc, t)}${detailSuffix(res, tc, t)}`;
}

/** Lane row when a parallel tool lane finishes */
export function friendlyToolLaneCompletedLabel(
  toolName: string | undefined,
  failed: boolean,
  language: SupportedLanguage = "en",
): string {
  const t = conversationFlowCopy[language].toolLabels;

  const name = (toolName || "").trim();
  if (!name)
    return failed
      ? translate(language, "conversationFlow.timeline.stepFailed")
      : translate(language, "conversationFlow.done");
  if (failed) {
    if (isBrowserToolName(name))
      return translate(language, "conversationFlow.toolLabels.browserActionFailed");
    switch (name) {
      case "web_fetch":
      case "http_request":
        return translate(language, "conversationFlow.toolLabels.fetchFailed");
      case "web_search":
        return translate(language, "conversationFlow.toolLabels.searchFailed");
      case "skill":
      case "use_skill":
      case "run_skill":
        return translate(language, "conversationFlow.toolLabels.skillReadFailed");
      default:
        return t.runningFailed(friendlyToolRunningLabel(name, language));
    }
  }
  if (isSkillToolName(name)) return translate(language, "conversationFlow.toolLabels.readSkill");
  if (isBrowserToolName(name)) return friendlyBrowserCompletedLabel(name, t);
  switch (name) {
    case "web_fetch":
    case "http_request":
      return translate(language, "conversationFlow.toolLabels.fetchedPage");
    case "web_search":
      return translate(language, "conversationFlow.toolLabels.searchedWeb");
    case "grep":
    case "search_files":
      return translate(language, "conversationFlow.toolLabels.searchComplete");
    default:
      return friendlyPastVerb(name, t);
  }
}

function friendlyPastVerb(tool: string, t: ToolCopy): string {
  if (isBrowserToolName(tool)) return friendlyBrowserCompletedLabel(tool, t);
  if (isSkillToolName(tool)) return t.readSkill;
  if (GPU_TOOL_LABELS[tool]) return GPU_TOOL_LABELS[tool][1];
  if (/(?:^|_)send_draft$/.test(tool)) return t.savedEmailDraft;
  if (/(?:^|_)send_(?:email|mail)$/.test(tool)) return t.sentEmail;
  if (/(?:^|_)send_(?:message|dm)$/.test(tool)) return t.sentMessage;
  if (/(?:^|_)(?:create|schedule)_event$/.test(tool)) return t.createdCalendarEvent;
  if (/(?:^|_)update_(?:record|row|issue|task)$/.test(tool)) return t.updatedRecord;
  if (/(?:^|_)create_(?:record|row|issue|task)$/.test(tool)) return t.createdRecord;
  switch (tool) {
    case "web_fetch":
    case "http_request":
      return t.fetchedPage;
    case "web_search":
      return t.searchedWeb;
    case "grep":
      return t.searchedInFiles;
    case "search_files":
      return t.searchedFiles;
    case "read_file":
      return t.readFilePast;
    case "read_files":
      return t.readFilesPast;
    case "run_command":
      return t.ranCommand;
    case "write_file":
      return t.wroteFile;
    case "edit_file":
      return t.editedFile;
    case "glob":
      return t.matchedFiles;
    case "task_history":
      return t.loadedTaskHistory;
    case "task_get":
      return t.recalledTask;
    case "tool_result_read":
      return t.readMoreResultPast;
    default:
      return t.toolDone(tool.replace(/_/g, " "));
  }
}

function detailSuffix(res: Record<string, unknown>, tool: string, t: ToolCopy): string {
  if (typeof res.path === "string" && res.path.trim()) {
    const base = fileBase(res.path);
    return ` — ${truncateLabel(base, 48)}`;
  }
  if (Array.isArray(res.matches) && res.matches.length > 0) {
    return t.matchesSuffix(res.matches.length);
  }
  if (Array.isArray(res.files) && res.files.length > 0) {
    return t.filesSuffix(res.files.length);
  }
  if (res.content && typeof res.content === "string") {
    const lines = res.content.split("\n").length;
    return t.linesSuffix(lines);
  }
  if ((tool === "run_command" || tool === "gpu_run_command") && typeof res.exitCode === "number") {
    return res.exitCode === 0 ? "" : t.exitSuffix(res.exitCode);
  }
  return "";
}
