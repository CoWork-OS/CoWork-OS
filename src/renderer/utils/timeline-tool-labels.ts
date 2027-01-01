/**
 * User-facing labels for agent tool calls (timeline / step feed).
 * Prefer plain language over raw tool ids (snake_case).
 */

import { isSubAgentStillRunning } from "../../shared/run-outcome";
import { SUB_AGENT_STILL_RUNNING_LABEL } from "../../shared/run-outcome-presentation";

const TRUNC = 72;

/** Tools whose name doesn't read as what they do: while running, and once done. */
const TOOL_LABELS: Record<string, readonly [running: string, done: string]> = {
  context_recall: ["Searching memory", "Searched memory"],
  memory_recall: ["Searching memory", "Searched memory"],
  memory_remember: ["Saving to memory", "Saved to memory"],
  memory_forget: ["Removing from memory", "Removed from memory"],
  memory_delete: ["Removing from memory", "Removed from memory"],
  session_read: ["Reading an earlier session", "Read an earlier session"],
  scratchpad_read: ["Reading its notes", "Read its notes"],
  scratchpad_write: ["Taking notes", "Took notes"],
  tool_search: ["Looking for a tool", "Looked for a tool"],
  connector_tools: ["Looking through your connectors", "Looked through your connectors"],
  connector_call: ["Using a connector", "Used a connector"],
  skill_find: ["Looking for a skill", "Looked for a skill"],
  task_list_create: ["Making a checklist", "Made a checklist"],
  task_list_update: ["Updating the checklist", "Updated the checklist"],
  task_list_list: ["Reading the checklist", "Read the checklist"],
  revise_plan: ["Changing the plan", "Changed the plan"],
  request_user_input: ["Asking you a question", "Asked you a question"],
  spawn_agent: ["Starting a subagent", "Started a subagent"],
  start_session: ["Starting a session", "Started a session"],
  orchestrate_agents: ["Starting subagents", "Started subagents"],
  wait_for_agent: ["Waiting for a subagent", "Heard back from a subagent"],
  list_directory: ["Listing a folder", "Listed a folder"],
  list_directory_with_sizes: ["Listing a folder", "Listed a folder"],
  create_directory: ["Creating a folder", "Created a folder"],
  copy_file: ["Copying a file", "Copied a file"],
  rename_file: ["Renaming a file", "Renamed a file"],
  delete_file: ["Deleting a file", "Deleted a file"],
  get_file_info: ["Looking at a file", "Looked at a file"],
  parse_document: ["Reading a document", "Read a document"],
  read_pdf_visual: ["Reading a PDF", "Read a PDF"],
  create_document: ["Creating a document", "Created a document"],
  generate_document: ["Creating a document", "Created a document"],
  edit_document: ["Editing a document", "Edited a document"],
  create_spreadsheet: ["Creating a spreadsheet", "Created a spreadsheet"],
  generate_spreadsheet: ["Creating a spreadsheet", "Created a spreadsheet"],
  create_presentation: ["Creating a presentation", "Created a presentation"],
  generate_presentation: ["Creating a presentation", "Created a presentation"],
  generate_image: ["Generating an image", "Generated an image"],
  analyze_image: ["Looking at an image", "Looked at an image"],
  generate_video: ["Generating a video", "Generated a video"],
  execute_code: ["Running code", "Ran code"],
  process_output: ["Reading a command's output", "Read a command's output"],
  stop_process: ["Stopping a command", "Stopped a command"],
  git_status: ["Checking for changes", "Checked for changes"],
  git_diff: ["Looking at the changes", "Looked at the changes"],
  git_commit: ["Committing the changes", "Committed the changes"],
  gpu_machines: ["Looking at GPU machines", "Looked at GPU machines"],
  gpu_run_command: ["Running a command on a GPU machine", "Ran a command on a GPU machine"],
  gpu_upload: ["Sending files to a GPU machine", "Sent files to a GPU machine"],
  gpu_download: ["Copying files from a GPU machine", "Copied files from a GPU machine"],
  gpu_preview: ["Getting a preview from a GPU machine", "Got a preview from a GPU machine"],
  gpu_job_start: ["Starting a GPU job", "Started a GPU job"],
  gpu_job_status: ["Checking a GPU job", "Checked a GPU job"],
  gpu_job_wait: ["Waiting for a GPU job", "Waited for a GPU job"],
  gpu_job_stop: ["Stopping a GPU job", "Stopped a GPU job"],
  gpu_rental_offers: ["Comparing GPU prices", "Compared GPU prices"],
  gpu_rent: ["Renting a GPU machine", "Rented a GPU machine"],
  gpu_rental_status: ["Checking the rented machine", "Checked the rented machine"],
  gpu_rental_extend: ["Asking for a higher budget", "Raised the rental budget"],
  gpu_end_rental: ["Ending the rented machine", "Ended the rented machine"],
  studio_status: ["Looking at the project", "Looked at the project"],
  studio_inbox: ["Reading messages from the crew", "Read messages from the crew"],
  studio_send: ["Writing to the crew", "Wrote to the crew"],
  studio_wait: ["Waiting for a message from the crew", "Waited for a message from the crew"],
  studio_claim: ["Reserving work in the Studio", "Reserved work in the Studio"],
  studio_release: ["Giving back a reservation", "Gave back a reservation"],
  studio_item_update: ["Updating project work", "Updated project work"],
  studio_shot_update: ["Updating the shot list", "Updated the shot list"],
  studio_submit: ["Sending work for review", "Sent work for review"],
  studio_job_start: ["Starting a Studio job", "Started a Studio job"],
  studio_job_status: ["Checking a Studio job", "Checked a Studio job"],
  studio_job_stop: ["Stopping a Studio job", "Stopped a Studio job"],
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

function formatSkillLabel(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "skill";
  return /\bskill$/i.test(trimmed) ? trimmed : `${trimmed} skill`;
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

function skillReadLabel(name: string, tense: "running" | "completed"): string {
  const skillLabel = formatSkillLabel(name);
  return tense === "running" ? `Reading ${skillLabel}` : `Read ${skillLabel}`;
}

function summarizeList(values: string[], maxItems = 2): string {
  const items = values.slice(0, maxItems);
  if (items.length === 0) return "";
  const joined = items.join(", ");
  return values.length > maxItems ? `${joined}, +${values.length - maxItems} more` : joined;
}

export function isBrowserToolName(toolName: string | undefined): boolean {
  return typeof toolName === "string" && toolName.trim().startsWith("browser_");
}

function browserToolDisplayName(toolName: string): string {
  switch (toolName) {
    case "browser_navigate":
      return "Browser navigate";
    case "browser_screenshot":
      return "Browser take screenshot";
    case "browser_snapshot":
      return "Browser snapshot";
    case "browser_get_content":
      return "Browser get content";
    case "browser_get_text":
      return "Browser get text";
    case "browser_evaluate":
      return "Browser evaluate";
    case "browser_click":
      return "Browser click";
    case "browser_hover":
      return "Browser hover";
    case "browser_drag":
      return "Browser drag";
    case "browser_fill":
      return "Browser fill";
    case "browser_type":
      return "Browser type";
    case "browser_press":
      return "Browser press";
    case "browser_select":
      return "Browser select";
    case "browser_upload_file":
      return "Browser upload file";
    case "browser_handle_dialog":
      return "Browser handle dialog";
    case "browser_scroll":
      return "Browser scroll";
    case "browser_wait":
      return "Browser wait";
    case "browser_tabs":
      return "Browser tabs";
    case "browser_switch_tab":
      return "Browser switch tab";
    case "browser_close_tab":
      return "Browser close tab";
    case "browser_new_tab":
      return "Browser new tab";
    case "browser_history_search":
      return "Browser history search";
    case "browser_back":
      return "Browser back";
    case "browser_forward":
      return "Browser forward";
    case "browser_reload":
      return "Browser reload";
    case "browser_console":
      return "Browser console";
    case "browser_network":
      return "Browser network";
    case "browser_downloads":
      return "Browser downloads";
    case "browser_storage":
      return "Browser storage";
    case "browser_emulate":
      return "Browser emulate";
    case "browser_trace_start":
      return "Browser trace start";
    case "browser_trace_stop":
      return "Browser trace stop";
    case "browser_save_pdf":
      return "Browser save PDF";
    case "browser_close":
      return "Browser close";
    default:
      return "Browser";
  }
}

function friendlyBrowserRunningLabel(toolName: string): string {
  return browserToolDisplayName(toolName);
}

function friendlyBrowserCompletedLabel(toolName: string): string {
  return browserToolDisplayName(toolName);
}

function toolWords(toolName: string): string {
  return toolName.replace(/[-_]+/g, " ").trim();
}

/** A tool's name in plain words, for a list of tools: `run_command` is "Run command". */
export function toolDisplayName(toolName: string): string {
  const words = toolWords(toolName);
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : toolName;
}

/** The file a call is about, by its name alone. */
function calledFile(input: ToolInput): string {
  const path = asTrimmedString(input?.file_path) || asTrimmedString(input?.path);
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? "";
}

/** What a call that did not work was for: "Couldn't read total.js". */
export function failedToolLabel(toolName: string | undefined, input?: ToolInput): string {
  const tool = (toolName || "").trim();
  const file = calledFile(input) || "a file";
  switch (tool) {
    case "read_file":
    case "read_files":
      return `Couldn't read ${file}`;
    case "write_file":
      return `Couldn't create ${file}`;
    case "edit_file":
      return `Couldn't change ${file}`;
    case "list_directory":
      return "Couldn't list a folder";
    case "glob":
    case "grep":
    case "search_files":
      return "A file search failed";
    case "run_command":
    case "execute_code":
      return "A command failed";
    case "web_search":
      return "A web search failed";
    case "web_fetch":
    case "http_request":
      return "Couldn't open a web page";
    default:
      return friendlyToolLaneCompletedLabel(tool, true);
  }
}

/** Short label for parallel lane "running" state. With the call's input it names the file. */
export function friendlyToolRunningLabel(toolName: string | undefined, input?: ToolInput): string {
  const t = (toolName || "").trim();
  const file = calledFile(input);
  if (file && !/^SKILL\.md$/i.test(file)) {
    if (t === "read_file") return `Reading ${truncateLabel(file, 48)}`;
    if (t === "write_file") return `Writing ${truncateLabel(file, 48)}`;
    if (t === "edit_file") return `Editing ${truncateLabel(file, 48)}`;
  }
  if (!t) return "Running tool";
  if (isBrowserToolName(t)) return friendlyBrowserRunningLabel(t);
  if (isSkillToolName(t)) return "Reading a skill";
  if (Object.hasOwn(TOOL_LABELS, t)) return TOOL_LABELS[t][0];
  if (/(?:^|_)send_draft$/.test(t)) return "Saving an email draft";
  if (/(?:^|_)send_(?:email|mail)$/.test(t)) return "Sending an email";
  if (/(?:^|_)send_(?:message|dm)$/.test(t)) return "Sending a message";
  if (/(?:^|_)(?:create|schedule)_event$/.test(t)) return "Creating a calendar event";
  if (/(?:^|_)update_(?:record|row|issue|task)$/.test(t)) return "Updating a record";
  if (/(?:^|_)create_(?:record|row|issue|task)$/.test(t)) return "Creating a record";
  switch (t) {
    case "web_fetch":
    case "http_request":
      return "Fetching a web page";
    case "web_search":
      return "Searching the web";
    case "read_file":
    case "read_files":
      return "Reading a file";
    case "glob":
      return "Finding files";
    case "grep":
      return "Searching in files";
    case "search_files":
      return "Searching the codebase";
    case "write_file":
      return "Writing a file";
    case "edit_file":
      return "Editing a file";
    case "run_command":
      return "Running a command";
    case "task_history":
      return "Checking task history";
    case "task_get":
      return "Recalling a task";
    case "tool_result_read":
      return "Reading more of a result";
    default:
      return `Using ${toolWords(t)}`;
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
export function friendlyToolCallTitle(tool: string | undefined, input: ToolInput): string {
  const tc = (tool || "").trim();
  if (!tc) return "Tool call";

  const ins = input && typeof input === "object" ? input : {};

  if (tc === "web_fetch" || tc === "http_request") {
    const url = typeof ins.url === "string" ? ins.url.trim() : "";
    return url ? `Fetching ${truncateLabel(hostOrPathFromUrl(url), 60)}` : "Fetching a web page";
  }
  if (tc === "web_search") {
    const q = typeof ins.query === "string" ? ins.query.trim() : "";
    const provider = typeof ins.provider === "string" ? ins.provider.trim() : "";
    const via = provider ? ` via ${provider.charAt(0).toUpperCase() + provider.slice(1)}` : "";
    return q ? `Web search${via}: ${truncateLabel(q, 52)}` : `Web search${via}`;
  }
  if (isBrowserToolName(tc)) {
    if (tc === "browser_navigate") {
      const url = typeof ins.url === "string" ? ins.url.trim() : "";
      return url
        ? `Browser navigate: ${truncateLabel(hostOrPathFromUrl(url), 52)}`
        : "Browser navigate";
    }
    if (tc === "browser_get_text") {
      const selector = asTrimmedString(ins.selector) || asTrimmedString(ins.ref);
      return selector ? `Browser get text: ${truncateLabel(selector, 42)}` : "Browser get text";
    }
    if (tc === "browser_click") {
      const target = asTrimmedString(ins.ref) || asTrimmedString(ins.selector);
      return target ? `Browser click: ${truncateLabel(target, 44)}` : "Browser click";
    }
    if (tc === "browser_fill" || tc === "browser_type") {
      const target = asTrimmedString(ins.ref) || asTrimmedString(ins.selector);
      return target ? `Browser type: ${truncateLabel(target, 42)}` : "Browser type";
    }
    return friendlyBrowserRunningLabel(tc);
  }
  if (isSkillToolName(tc)) {
    return skillReadLabel(skillNameFromToolInput(ins), "running");
  }
  if (tc === "read_file") {
    const path = asTrimmedString(ins.path);
    const skillName = skillNameFromSkillPath(path);
    if (skillName) return skillReadLabel(skillName, "running");
    const base = path ? fileBase(path) : "";
    return base ? `Read ${base}` : "Read file";
  }
  if (tc === "read_files") {
    const path = asTrimmedString(ins.path);
    const skillName = skillNameFromSkillPath(path);
    if (skillName) return skillReadLabel(skillName, "running");
    const patterns = asTrimmedStringArray(ins.patterns);
    if (patterns.length > 0) {
      const skillNames = patterns.map(skillNameFromSkillPath).filter((entry) => entry.length > 0);
      if (skillNames.length === 1 && patterns.length === 1) {
        return skillReadLabel(skillNames[0], "running");
      }
      return `Read files: ${truncateLabel(summarizeList(patterns), 52)}`;
    }
    return path ? `Read files in ${truncateLabel(path, 48)}` : "Read files";
  }
  if (tc === "grep") {
    const pattern = asTrimmedString(ins.pattern);
    return pattern ? `Search in files: ${truncateLabel(pattern, 48)}` : "Search in files";
  }
  if (tc === "search_files") {
    const query = asTrimmedString(ins.query) || asTrimmedString(ins.pattern);
    return query ? `Search files: ${truncateLabel(query, 48)}` : "Search files";
  }
  if (tc === "run_command") {
    const cmd = typeof ins.command === "string" ? ins.command.trim() : "";
    return cmd ? `Run: ${truncateLabel(cmd, 56)}` : "Run command";
  }
  if (tc === "gpu_run_command") {
    const cmd = asTrimmedString(ins.command);
    return cmd ? `Run on GPU machine: ${truncateLabel(cmd, 44)}` : friendlyToolRunningLabel(tc);
  }
  if (tc === "write_file") {
    const path = typeof ins.path === "string" ? ins.path.trim() : "";
    const base = path ? path.split("/").pop() || path : "";
    return base ? `Write ${base}` : "Write file";
  }
  if (tc === "edit_file") {
    const path = typeof ins.file_path === "string" ? ins.file_path.trim() : "";
    const base = path ? path.split("/").pop() || path : "";
    return base ? `Edit ${base}` : "Edit file";
  }
  if (tc === "glob") {
    const pattern = asTrimmedString(ins.pattern);
    return pattern ? `Find files: ${truncateLabel(pattern, 52)}` : "Find files";
  }

  return friendlyToolRunningLabel(tc);
}

/** Title for a tool_result row when shown alone (past tense / outcome). */
export function friendlyToolResultTitle(
  tool: string | undefined,
  result: ToolResult,
  success: boolean,
): string {
  const tc = (tool || "").trim();
  const res = result && typeof result === "object" ? result : {};
  const err = typeof res.error === "string" ? res.error : "";

  if (!success && err) {
    const clipped = truncateLabel(err, 64);
    return tc ? `${friendlyPastVerb(tc)} — ${clipped}` : clipped;
  }
  if (isSubAgentStillRunning(tc, res)) return SUB_AGENT_STILL_RUNNING_LABEL;

  if (tc === "web_fetch" || tc === "http_request") {
    const url = typeof res.url === "string" ? res.url.trim() : "";
    const title = typeof res.title === "string" ? res.title.trim() : "";
    const bit = title || (url ? hostOrPathFromUrl(url) : "");
    return bit ? `Fetched ${truncateLabel(bit, 64)}` : "Fetched page";
  }
  if (tc === "web_search") {
    const q = typeof res.query === "string" ? res.query.trim() : "";
    const provider = typeof res.provider === "string" ? res.provider.trim() : "";
    const via = provider ? ` via ${provider.charAt(0).toUpperCase() + provider.slice(1)}` : "";
    return q ? `Searched${via}: ${truncateLabel(q, 52)}` : `Search complete${via}`;
  }
  if (isBrowserToolName(tc)) {
    const url = typeof res.url === "string" ? res.url.trim() : "";
    const title = typeof res.title === "string" ? res.title.trim() : "";
    const page = title || (url ? hostOrPathFromUrl(url) : "");
    if (tc === "browser_navigate") {
      return page ? `Browser navigate: ${truncateLabel(page, 52)}` : "Browser navigate";
    }
    const label = friendlyBrowserCompletedLabel(tc);
    return page ? `${label} — ${truncateLabel(page, 48)}` : label;
  }
  if (isSkillToolName(tc)) {
    return skillReadLabel(skillNameFromPayload(res), "completed");
  }
  if (tc === "read_file") {
    const path = asTrimmedString(res.path);
    const skillName = skillNameFromSkillPath(path);
    if (skillName) return skillReadLabel(skillName, "completed");
    const base = path ? fileBase(path) : "";
    return base ? `Read ${base}` : "Read file";
  }
  if (tc === "read_files") {
    const skillNames = skillNamesFromReadFilesResult(res);
    if (skillNames.length === 1) return skillReadLabel(skillNames[0], "completed");
    if (skillNames.length > 1) {
      return `Read ${skillNames.length} skills`;
    }
    const files = Array.isArray(res.files)
      ? res.files
          .map((entry) => {
            if (!entry || typeof entry !== "object" || Array.isArray(entry)) return "";
            return asTrimmedString((entry as Record<string, unknown>).path);
          })
          .filter((entry) => entry.length > 0)
      : [];
    if (files.length === 1) return `Read ${fileBase(files[0])}`;
    if (files.length > 1) {
      return `Read files: ${truncateLabel(summarizeList(files.map((path) => fileBase(path))), 52)}`;
    }
    const patterns = asTrimmedStringArray(res.includePatterns);
    if (patterns.length > 0) {
      return `Read files: ${truncateLabel(summarizeList(patterns), 52)}`;
    }
    return "Read files";
  }
  if (tc === "grep") {
    const pattern = asTrimmedString(res.pattern);
    return pattern
      ? `Searched in files: ${truncateLabel(pattern, 52)}`
      : `${friendlyPastVerb(tc)}${detailSuffix(res, tc)}`;
  }
  if (tc === "search_files") {
    const query = asTrimmedString(res.query) || asTrimmedString(res.pattern);
    return query
      ? `Searched files: ${truncateLabel(query, 52)}`
      : `${friendlyPastVerb(tc)}${detailSuffix(res, tc)}`;
  }

  return `${friendlyPastVerb(tc)}${detailSuffix(res, tc)}`;
}

/** Lane row when a parallel tool lane finishes */
export function friendlyToolLaneCompletedLabel(
  toolName: string | undefined,
  failed: boolean,
): string {
  const t = (toolName || "").trim();
  if (!t) return failed ? "Step failed" : "Done";
  if (failed) {
    if (isBrowserToolName(t)) return "Browser action failed";
    switch (t) {
      case "web_fetch":
      case "http_request":
        return "Fetch failed";
      case "web_search":
        return "Search failed";
      case "skill":
      case "use_skill":
      case "run_skill":
        return "Skill read failed";
      default:
        return `${friendlyToolRunningLabel(t).replace(/^Using (\S)/, (_, first: string) => first.toUpperCase())} failed`;
    }
  }
  if (isSkillToolName(t)) return "Read skill";
  if (isBrowserToolName(t)) return friendlyBrowserCompletedLabel(t);
  switch (t) {
    case "web_fetch":
    case "http_request":
      return "Fetched page";
    case "web_search":
      return "Searched web";
    case "grep":
    case "search_files":
      return "Search complete";
    default:
      return `${friendlyPastVerb(t)}`;
  }
}

function friendlyPastVerb(tool: string): string {
  if (isBrowserToolName(tool)) return friendlyBrowserCompletedLabel(tool);
  if (isSkillToolName(tool)) return "Read skill";
  if (Object.hasOwn(TOOL_LABELS, tool)) return TOOL_LABELS[tool][1];
  if (/(?:^|_)send_draft$/.test(tool)) return "Saved email draft";
  if (/(?:^|_)send_(?:email|mail)$/.test(tool)) return "Sent email";
  if (/(?:^|_)send_(?:message|dm)$/.test(tool)) return "Sent message";
  if (/(?:^|_)(?:create|schedule)_event$/.test(tool)) return "Created calendar event";
  if (/(?:^|_)update_(?:record|row|issue|task)$/.test(tool)) return "Updated record";
  if (/(?:^|_)create_(?:record|row|issue|task)$/.test(tool)) return "Created record";
  switch (tool) {
    case "web_fetch":
    case "http_request":
      return "Fetched page";
    case "web_search":
      return "Searched web";
    case "grep":
      return "Searched in files";
    case "search_files":
      return "Searched files";
    case "read_file":
      return "Read file";
    case "read_files":
      return "Read files";
    case "run_command":
      return "Ran command";
    case "write_file":
      return "Wrote file";
    case "edit_file":
      return "Edited file";
    case "glob":
      return "Matched files";
    case "task_history":
      return "Loaded task history";
    case "task_get":
      return "Recalled task";
    case "tool_result_read":
      return "Read more of a result";
    default:
      return `Used ${toolWords(tool)}`;
  }
}

function detailSuffix(res: Record<string, unknown>, tool: string): string {
  if (typeof res.path === "string" && res.path.trim()) {
    const base = fileBase(res.path);
    return ` — ${truncateLabel(base, 48)}`;
  }
  if (Array.isArray(res.matches) && res.matches.length > 0) {
    return ` — ${res.matches.length} match${res.matches.length === 1 ? "" : "es"}`;
  }
  if (Array.isArray(res.files) && res.files.length > 0) {
    return ` — ${res.files.length} file${res.files.length === 1 ? "" : "s"}`;
  }
  if (res.content && typeof res.content === "string") {
    const lines = res.content.split("\n").length;
    return ` — ${lines} line${lines === 1 ? "" : "s"}`;
  }
  if ((tool === "run_command" || tool === "gpu_run_command") && typeof res.exitCode === "number") {
    return res.exitCode === 0 ? "" : ` (exit ${res.exitCode})`;
  }
  return "";
}
