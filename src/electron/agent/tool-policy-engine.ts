import {
  ConversationMode,
  ExecutionMode,
  TaskDomain,
  ToolDecision,
  type HumanInputPolicy,
  type RuntimeToolMetadata,
} from "../../shared/types";
import { isComputerUseToolName } from "../../shared/computer-use-contract";
import { isComputerTool, type BotWorksOn } from "../../shared/bot-computer";
import {
  allowsHardBlockerHumanInput,
  allowsStructuredHumanInput,
  resolveHumanInputPolicy,
} from "../../shared/human-input-policy";
import { isCanonicalWriteToolName, isMemoryWriteToolName } from "./tool-semantics";
import { MEETING_ARTIFACT_TOOLS, hasMeetingArtifactIntent } from "./meeting-tool-intent";
import { CREDENTIAL_REQUEST_TOOL, hasCredentialIntent } from "./credential-tool-intent";
import { hasGpuMachineIntent } from "./gpu-tool-intent";
import { WEB_PAGE_PREVIEW_TOOL, hasWebPagePreviewIntent } from "./web-page-preview-intent";
import { asksForLinuxApp } from "./linux-app-intent";
import { isGpuRentalToolName, isGpuToolName } from "../../shared/gpu-machines";
import { STUDIO_TOOL_NAMES } from "../studio/tools";
import { isVisualAnalysisTool } from "../../shared/visual-consent";
import { asksToRentGpu, namesGpuMachine } from "../gpu-machines/request";
import { getTaskRentals } from "../studio/rentals/task-rentals";
import { mentionsSession } from "./tools/session-read";

export type ToolLane =
  | "core"
  | "code"
  | "research"
  | "browser"
  | "integration"
  | "artifact"
  | "memory"
  | "system"
  | "admin"
  | "orchestration"
  | "business";

export type ToolExposure = "always" | "conditional" | "explicit_only";

export interface ToolExposureMetadata {
  lane: ToolLane;
  exposure: ToolExposure;
  overlapGroup?: string;
}

export interface ToolAvailabilityContext extends ToolPolicyContext {
  taskText?: string;
  /**
   * Only words the user wrote: the prompt they gave the task and their latest message. Never
   * agent output, plan steps, tool results, another agent's message, or the task title (a model
   * rewrites it). The admin lane reads this alone, so the agent cannot write its way into its
   * own persona tools. Attached files' text and a channel's quote of the message being answered
   * are left out as well (user-typed-words.ts): neither is the user asking for anything.
   */
  userText?: string;
  recentlyUsedTools?: Iterable<string>;
  requiredTools?: Iterable<string>;
}

export interface ToolAvailabilityResult {
  decision: "allow" | "defer";
  reason?: string;
  metadata: ToolExposureMetadata;
}

export interface ToolPolicyContext {
  executionMode?: ExecutionMode;
  taskDomain?: TaskDomain;
  conversationMode?: ConversationMode;
  taskIntent?: string;
  shellEnabled?: boolean;
  humanInputPolicy?: HumanInputPolicy;
  /** Set only for a project worker explicitly configured to ask for required decisions. */
  workspaceProjectInput?: boolean;
  /** True only for a persistent bot conversation, never a generic task. */
  botConversation?: boolean;
  /** The bot's "Works on" setting for this task; unset outside bot work. */
  botWorksOn?: BotWorksOn;
  /** Verified workspace-scoped persistent team identifier. */
  botTeamId?: string;
  /** Set only after the daemon verifies the sender's active team membership. */
  botMessagingAuthorized?: boolean;
  /**
   * Set only when the executor resolved the task's swarm from its parent chain and the
   * task's swarm layer is on (not for verifiers): swarm_note may cross the plan gate.
   */
  swarmMember?: boolean;
  roomMember?: boolean;
  /** Local review of the connector that owns dispatch. Returns undefined for native tools. */
  getMcpReadPolicy?: (
    toolName: string,
  ) => { reviewedReadOnly?: boolean; enabled: boolean; blockedReason?: string } | undefined;
}

export interface ToolPolicyResult {
  decision: ToolDecision;
  reason?: string;
  mode: ExecutionMode;
  domain: TaskDomain;
}

export interface BlockedTool {
  name: string;
  decision: ToolDecision;
  reason?: string;
}

const EXPLICIT_ONLY_TOOLS = new Set([
  "set_personality",
  "set_persona",
  "set_agent_name",
  "set_user_name",
  "set_response_style",
  "set_quirks",
  // Both save into the personality prompt of every later task, like the persona tools
  // above. Without this entry they fell through to the conditional system lane, so the
  // agent could reach them without the user asking for a rule or an expertise change.
  "add_behavioral_rule",
  "set_expertise",
  "set_vibes",
  "update_lore",
  "manage_heartbeat",
  "integration_setup",
]);

const ORCHESTRATION_TOOLS = new Set([
  "spawn_agent",
  "orchestrate_agents",
  "wait_for_agent",
  "get_agent_status",
  "get_orchestration_status",
  "list_agents",
  "send_agent_message",
  "capture_agent_events",
  "cancel_agent",
  "pause_agent",
  "resume_agent",
]);

const INTEGRATION_TOOLS = new Set([
  "notion_action",
  "box_action",
  "onedrive_action",
  "google_drive_action",
  "gmail_action",
  "gmail_search_emails",
  "gmail_search_email_ids",
  "gmail_batch_read_email",
  "gmail_read_email_thread",
  "gmail_create_draft",
  "gmail_list_drafts",
  "gmail_update_draft",
  "gmail_send_draft",
  "gmail_send_email",
  "gmail_apply_labels_to_emails",
  "gmail_bulk_label_matching_emails",
  "gmail_forward_emails",
  "mailbox_action",
  "calendar_action",
  "apple_calendar_action",
  "apple_reminders_action",
  "dropbox_action",
  "sharepoint_action",
  "voice_call",
]);

const ARTIFACT_TOOLS = new Set([
  "create_document",
  "generate_document",
  "compile_latex",
  "create_spreadsheet",
  "generate_spreadsheet",
  "create_presentation",
  "generate_presentation",
  "edit_document",
  "create_diagram",
  "generate_image",
  "analyze_image",
  "read_pdf_visual",
  "parse_document",
  // Video generation tools
  "generate_video",
  "get_video_generation_job",
  "cancel_video_generation_job",
]);

const CONDITIONAL_SYSTEM_TOOLS = new Set([
  "read_clipboard",
  "write_clipboard",
  "take_screenshot",
  "open_application",
  "open_url",
  "open_path",
  "show_in_folder",
  "get_env",
  "get_app_paths",
  "run_applescript",
  "screen_context_resolve",
]);

/**
 * The memory lane (audit §8.3): the four memory tools and the knowledge-graph tools. All of them are "always" exposure:
 * memory used to fall through to the conditional system lane and was shown only for
 * clipboard/application/screenshot wording (RECALL-1). The knowledge-graph tools are also
 * deferred-load (runtime-tool-definition.ts), so tool_search surfaces them on demand.
 */
const MEMORY_LANE_TOOLS = new Set([
  "memory_recall",
  "memory_remember",
  "memory_forget",
  "context_recall",
  "kg_search",
  "kg_get_neighbors",
  "kg_get_subgraph",
  "kg_create_entity",
  "kg_update_entity",
  "kg_delete_entity",
  "kg_create_edge",
  "kg_delete_edge",
  "kg_invalidate_edge",
  "kg_add_observation",
]);

const ALWAYS_VISIBLE_TOOLS = new Set([
  // Suggested tasks: noticing work worth proposing is never tied to the request's wording.
  "propose_task",
  "withdraw_task_proposal",
  // The person can ask for another session in any words and any language.
  "start_session",
  // The only way to a tool that is not offered, such as those of a large connector. Wording that
  // misses such a tool must not hide the search for it too.
  "tool_search",
  // Defined only while an integration the person set up is signed out, and only where they
  // can answer the card; the request's wording rarely names sign-in.
  "connect_integration",
  "read_file",
  "read_files",
  "write_file",
  "edit_file",
  "copy_file",
  "list_directory",
  "get_file_info",
  "search_files",
  "create_directory",
  "rename_file",
  "delete_file",
  "glob",
  "grep",
  "count_text",
  "text_metrics",
  "run_command",
  "process_output",
  "stop_process",
  "web_fetch",
  "web_search",
  "http_request",
  "revise_plan",
  "request_user_input",
  "task_history",
  "task_get",
  "scratchpad_write",
  "scratchpad_read",
  "tool_result_read",
  "memory_recall",
  "memory_remember",
  "memory_forget",
  "context_recall",
  // Swarm members only (the registry offers it only to them).
  "swarm_note",
  "team_room",
  // Agents of a film's crew only, likewise.
  ...STUDIO_TOOL_NAMES,
  "gemini_create_media",
  "system_info",
  "Skill",
]);

const SESSION_CHECKLIST_TOOLS = new Set(["task_list_create", "task_list_update", "task_list_list"]);

const CHECKLIST_EXECUTION_INTENT_PATTERN =
  /\b(build|create|edit|fix|implement|modify|refactor|migrate|deploy|install|configure|test|verify|write|generate|ship|workflow|long-running|end-to-end)\b/i;

const INTEGRATION_INTENT_PATTERN =
  /\b(gmail|google drive|google calendar|calendar|notion|box|dropbox|onedrive|sharepoint|slack|jira|linear|hubspot|salesforce|asana|discord|zendesk|servicenow|okta|resend|connector|integration|crm|inbox|email|drive|cloud storage|mcp)\b/i;
const BROWSER_INTENT_PATTERN =
  /\b(browser|website|web page|web app|page|dom|click|button|form|login|navigate|url|screenshot|visual|render|preview|open in browser)\b/i;
const ARTIFACT_INTENT_PATTERN =
  /\b(docx|pdf|document|report|spreadsheet|excel|xlsx|presentation|slides?|powerpoint|diagram|flowchart|mermaid|chart|graph|erd|gantt|timeline|mindmap|image|visualization)\b/i;
const PICTURE_FILE_PATTERN = /\.(?:png|jpe?g|webp|gif|bmp)\b/i;
const PDF_VISUAL_INTENT_PATTERN =
  /\b(pdf|document|page|pages)\b[\s\S]{0,80}\b(layout|visual|format(?:ting)?|design|style|appearance|colors?|font|typography|structure|scan(?:ned)?|ocr|image[- ]based|image[- ]only|handwrit(?:ing|ten)|look(?:s|ing)?)\b|\b(layout|visual|format(?:ting)?|design|style|appearance|colors?|font|typography|structure|scan(?:ned)?|ocr|image[- ]based|image[- ]only|handwrit(?:ing|ten))\b[\s\S]{0,80}\b(pdf|document|page|pages)\b/i;
/** Matches prompts that request AI image generation (draw, picture, create image, etc.) */
const IMAGE_CREATION_INTENT_PATTERN =
  /\b(draw|picture|photo|paint|illustrate|render|sketch)\b|create\s+(?:an?\s+)?(?:image|picture|photo|illustration)|generate\s+(?:an?\s+)?(?:image|picture|photo)|make\s+(?:an?\s+)?(?:image|picture|photo|illustration)/i;
/** Matches prompts that request AI video generation (create video, generate video, etc.) */
const VIDEO_CREATION_INTENT_PATTERN =
  /\b(video|clip|animation|footage|reel|movie)\b|create\s+(?:an?\s+)?video|generate\s+(?:an?\s+)?video|make\s+(?:an?\s+)?video|record\s+(?:an?\s+)?video/i;
const SYSTEM_INTENT_PATTERN =
  /\b(clipboard|screenshot|finder|application|open app|open url|environment variable|env var|applescript|desktop automation)\b/i;
/** Native / full-desktop control — last resort after MCP, browser, and shell. */
const COMPUTER_USE_INTENT_PATTERN =
  /\b(computer use|desktop automation|native app|native desktop|native macos|macos app|native windows|windows app|control my (mac|pc|screen|desktop)|not in browser|gui only|ios simulator|xcode|system preferences|system settings|windows settings|menu bar|taskbar|notepad|file explorer|windows explorer|installer dialog)\b/i;
/**
 * App names that are also everyday technical words: "a logic-gate simulator", "a terminal
 * emulator", "write a calculator", "mail the report", "in preview mode". Bare, they are prose,
 * and reading them as a desktop request takes the shell away from an ordinary coding task. They
 * count only with app context: "Calculator.app", "the Notes app", "open Preview", "macOS Mail".
 * Names that mean only an app (Finder, Xcode, TextEdit) stand alone in the patterns above.
 */
const AMBIGUOUS_APP_NAMES =
  "calculator|notes|preview|simulator|mail|photos|music|terminal|cursor|explorer";
/**
 * What may follow the name when it stands alone and so can mean the app: the end of the clause, or
 * a word that starts the next part of the sentence ("open Notes and ...", "use Calculator to ...").
 * Anything else makes the name part of something longer: "the calculator example", "the preview
 * pane", "calculator.py", "music/", "mail-parser". This lists the few words that continue a
 * sentence because the nouns that can follow a name have no end.
 */
const AMBIGUOUS_APP_STANDS_ALONE =
  "(?=[\"'”’)\\]]*(?:\\s*$|\\s*\\n|\\s*[,;:!?]|\\.(?:\\s|$)|\\s+[(&–—]|\\s+(?:and|or|then|to|for|from|with|without|on|in|at|by|as|so|if|when|while|until|before|after|via|using|but|is|now|again|first|instead|please|only|called|named|titled|click|press|tap)\\b))";
/** "Build a calculator app" asks for a new program; "open the Calculator app" names the real one. */
const NEW_APP_PREFIX =
  "(?<!\\b(?:an?|new)\\s+(?:(?!(?:the|in|into|inside|on|to|from|with|using|via|through)\\b)[\\w-]+\\s+){0,3})";
const AMBIGUOUS_APP_REFERENCE_PATTERN = new RegExp(
  [
    `\\b(?:${AMBIGUOUS_APP_NAMES})\\.app\\b`,
    `\\b(?=(?:${AMBIGUOUS_APP_NAMES})\\s+app(?:lication)?\\b)${NEW_APP_PREFIX}`,
    `\\b(?:open|launch|activate|focus|switch to|operate|use|in|into|via|inside|through|using)\\s+(?:the\\s+)?(?:${AMBIGUOUS_APP_NAMES})\\b${AMBIGUOUS_APP_STANDS_ALONE}`,
    `\\b(?:macos|mac|apple|windows)\\s+(?:${AMBIGUOUS_APP_NAMES})\\b`,
  ].join("|"),
  "i",
);
const SCREEN_CONTEXT_INTENT_PATTERN =
  /\b(failing one|on screen|latest draft|same doc|what is this|why is this failing|screen context|right side|left side|top right|top left|bottom right|bottom left)\b/i;
const EXPLICIT_APPLESCRIPT_INTENT_PATTERN =
  /\b(applescript|osascript|script editor|apple script|tell application|system events)\b/i;
// An app name that is also an everyday technical word ("a logic-gate simulator", "a terminal
// emulator", "write a calculator", "mail the report", "preview the output") is ordinary prose.
// Those need app context: "Calculator.app", "the Notes app", "open Preview". Names that mean
// only an app ("Finder", "Xcode") stand alone.
const NATIVE_APP_REFERENCE_PATTERN =
  /\b(apple notes|finder|file explorer|windows explorer|textedit|system settings|system preferences|ios simulator|xcode|quicktime|iterm|warp|vscode|visual studio code|menu bar|dock|spotlight|native app|desktop app|macos app)\b|\bnotes?\s+in\s+(?:the\s+)?notes(?!\s+(?:section|field|column|file|tab|panel))\b/i;
// Generic message references (including "no messages") are not requests to
// control Apple's Messages application. Require an explicit app-use phrase.
const MESSAGES_APP_REFERENCE_PATTERN =
  /\b(?:open|launch|activate|focus|use|using|in|via|inside|through|switch to)\s+(?:(?:the|apple)\s+)?messages\b|\bmessages(?:\.app|\s+app(?:lication)?)\b/i;
const NATIVE_GUI_ACTION_PATTERN =
  /\b(click|tap|press|type|enter|select|choose|toggle|drag|drop|scroll|hover|move (?:the )?mouse|cursor|navigate|create|rename|delete|compose|reply|submit)\b/i;
// With only "the app" or "this application" to go on, the action has to be one done on a screen.
// "Create", "type", "select", "enter" and "delete" are as likely to be about the app's code:
// "write tests for the app and delete the old ones".
const SCREEN_ONLY_ACTION_PATTERN =
  /\b(click|tap|press|toggle|drag|drop|scroll|hover|move (?:the )?mouse)\b/i;
// "launch" is an open verb only before an app ("launch the app", "launch Xcode"),
// not as a noun ("for our launch").
const NATIVE_APP_OPEN_PATTERN =
  /\b(open|launch(?=\s+(?:(?:the|an?|apple)\s+)?(?:app|application|calculator|notes|finder|preview|textedit|system settings|system preferences|simulator|ios simulator|xcode|mail|photos|music|quicktime|terminal|iterm|warp|cursor|vscode|visual studio code|messages|spotlight)\b)|activate|bring(?:ing)? .* front|focus|switch to|use)\b/i;
const GENERIC_NATIVE_SURFACE_PATTERN =
  /\b(?:the|this|that|current)\s+(?:(?:native|desktop|macos|windows)\s+)?(?:app|application|desktop|screen)\b/i;
const WEB_SURFACE_PATTERN =
  /\b(browser|website|web page|web app|dom|url|https?:\/\/|localhost|127\.0\.0\.1|chrome|safari|firefox|brave|edge|browser tab|webview)\b/i;
const ORCHESTRATION_INTENT_PATTERN =
  /\b(spawn agent|sub-?agent|child task|child agent|delegate|parallel agent|orchestrate|multi-agent|handoff|coordinate agents|agent team)\b/i;
/**
 * A request to get something done with a business: the user's own account objects ("my order",
 * "my booking"), business objects ("the order", never generic ones like "the plan" or "the
 * ticket", which coding prompts use), account actions on them, or support contact. The user does
 * not need to say "PACT" or a scope name; the tools never act without admission and consent.
 */
const BUSINESS_INTERACTION_INTENT_PATTERN =
  /\b(?:my|our)\s+(?:order|orders|booking|bookings|reservation|reservations|flight|flights|trip|trips|delivery|deliveries|package|parcel|shipment|subscription|subscriptions|account|bill|invoice|refund|return|appointment|ticket|plan|membership|policy|claim)\b|\bthe\s+(?:order|booking|reservation|flight|delivery|package|parcel|shipment|subscription|refund)\b|\b(?:cancel|refund|rebook|reschedule|return|exchange|track|upgrade|downgrade|renew)\b[\s\S]{0,60}\b(?:order|booking|reservation|flight|trip|delivery|package|shipment|subscription|appointment|membership|purchase)\b|\b(?:customer (?:service|support)|support agent|contact (?:the )?(?:store|shop|airline|merchant|business|company|retailer)|(?:ask|tell|message|talk to|chat with) (?:the )?(?:store|shop|airline|merchant|business|company|retailer|support))\b/i;
/** Explicit references, used alone when auto-routing is off. */
const PACT_EXPLICIT_INTENT_PATTERN =
  /\b(?:pact|business agent|agent card|pact_discover|pact_send_message)\b/i;
// "behavioral rule" and "expertise" expose add_behavioral_rule and set_expertise, the two
// admin tools that are named by what the user asks to change rather than by a persona word.
const ADMIN_INTENT_PATTERN =
  /\b(personality|persona|agent name|user name|response style|quirks|vibes|lore|heartbeat|integration setup|behaviou?ral rules?|behaviou?r rules?|expertise)\b/i;

function normalizeTaskText(taskText?: string): string {
  return String(taskText || "")
    .trim()
    .toLowerCase();
}

function hasBrowserSurfaceIntent(taskText: string): boolean {
  return WEB_SURFACE_PATTERN.test(taskText);
}

export function hasPdfVisualIntent(taskText: string): boolean {
  return PDF_VISUAL_INTENT_PATTERN.test(taskText);
}

export function hasNativeDesktopGuiIntent(taskText: string): boolean {
  if (!taskText) return false;
  if (COMPUTER_USE_INTENT_PATTERN.test(taskText)) return true;
  if (AMBIGUOUS_APP_REFERENCE_PATTERN.test(taskText)) return true;
  // Only on Linux, so these names change nothing on macOS and Windows.
  if (process.platform === "linux" && asksForLinuxApp(taskText)) return true;
  const hasOpenOrFocusAction = NATIVE_APP_OPEN_PATTERN.test(taskText);
  if (
    NATIVE_APP_REFERENCE_PATTERN.test(taskText) ||
    MESSAGES_APP_REFERENCE_PATTERN.test(taskText)
  ) {
    if (hasOpenOrFocusAction || NATIVE_GUI_ACTION_PATTERN.test(taskText)) return true;
  }
  if (GENERIC_NATIVE_SURFACE_PATTERN.test(taskText)) {
    if (hasOpenOrFocusAction || SCREEN_ONLY_ACTION_PATTERN.test(taskText)) return true;
  }

  if (hasBrowserSurfaceIntent(taskText)) return false;
  return false;
}

function hasToolAffinity(toolName: string, tools?: Iterable<string>): boolean {
  if (!tools) return false;
  const target = toolName.trim().toLowerCase();
  for (const entry of tools) {
    if (
      String(entry || "")
        .trim()
        .toLowerCase() === target
    )
      return true;
  }
  return false;
}

/** `taskText` is expected in lower case. */
export function hasExplicitToolNameReference(toolName: string, taskText: string): boolean {
  const normalizedName = toolName.trim().toLowerCase();
  if (!normalizedName) return false;
  const escapedName = normalizedName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[^a-z0-9_])${escapedName}(?:$|[^a-z0-9_])`).test(taskText);
}

function inferToolExposureMetadata(
  toolName: string,
  runtime?: RuntimeToolMetadata,
): ToolExposureMetadata {
  if (runtime) {
    const primaryTag = runtime.capabilityTags[0];
    const lane =
      primaryTag === "shell"
        ? "code"
        : primaryTag === "mcp"
          ? "integration"
          : (primaryTag as ToolLane | undefined);
    if (lane) {
      return {
        lane,
        exposure: runtime.exposure,
      };
    }
  }
  if (EXPLICIT_ONLY_TOOLS.has(toolName)) {
    return { lane: "admin", exposure: "explicit_only", overlapGroup: "admin_controls" };
  }
  if (ORCHESTRATION_TOOLS.has(toolName)) {
    return { lane: "orchestration", exposure: "explicit_only", overlapGroup: "multi_agent" };
  }
  if (SESSION_CHECKLIST_TOOLS.has(toolName)) {
    return { lane: "core", exposure: "conditional", overlapGroup: "session_checklist" };
  }
  // Offered only once the person added a machine; listing the machines is always possible, so a
  // task that turns out to need a GPU can find them.
  if (isGpuToolName(toolName)) {
    return {
      lane: "integration",
      exposure: toolName === "gpu_machines" ? "always" : "conditional",
      overlapGroup: "gpu_machine",
    };
  }
  if (isGpuRentalToolName(toolName)) {
    return { lane: "integration", exposure: "conditional", overlapGroup: "gpu_rental" };
  }
  if (toolName.startsWith("pact_")) {
    return { lane: "business", exposure: "conditional", overlapGroup: "business_agent" };
  }
  if (
    INTEGRATION_TOOLS.has(toolName) ||
    toolName.endsWith("_action") ||
    toolName.startsWith("mcp_")
  ) {
    return { lane: "integration", exposure: "conditional", overlapGroup: "integration" };
  }
  // The bot's own desktop: the registry offers these only to a bot set to work there, and
  // for that bot they are its main tools.
  if (toolName.startsWith("desktop_")) {
    return { lane: "core", exposure: "always", overlapGroup: "bot_desktop" };
  }
  if (toolName.startsWith("browser_") || toolName.startsWith("canvas_")) {
    return {
      lane: toolName.startsWith("canvas_") ? "artifact" : "browser",
      exposure: "conditional",
      overlapGroup: toolName.startsWith("canvas_") ? "canvas" : "browser",
    };
  }
  if (ARTIFACT_TOOLS.has(toolName)) {
    const overlapGroup =
      toolName.includes("document") ||
      toolName.includes("presentation") ||
      toolName.includes("spreadsheet")
        ? "artifact_generation"
        : toolName === "create_diagram"
          ? "diagram_generation"
          : toolName.includes("image") || toolName.includes("pdf")
            ? "vision_or_image"
            : undefined;
    return { lane: "artifact", exposure: "conditional", overlapGroup };
  }
  if (MEMORY_LANE_TOOLS.has(toolName) || toolName.startsWith("scratchpad_")) {
    return { lane: "memory", exposure: "always", overlapGroup: "memory" };
  }
  if (CONDITIONAL_SYSTEM_TOOLS.has(toolName)) {
    return {
      lane: "system",
      exposure: "conditional",
      overlapGroup: toolName === "screen_context_resolve" ? "chronicle" : "system_interaction",
    };
  }
  if (isComputerUseToolName(toolName)) {
    return { lane: "system", exposure: "conditional", overlapGroup: "computer_use" };
  }
  if (
    toolName === "web_search" ||
    toolName === "x_search" ||
    toolName === "web_fetch" ||
    toolName === "http_request"
  ) {
    return { lane: "research", exposure: "always", overlapGroup: "web_access" };
  }
  if (toolName === "glob" || toolName === "grep") {
    return { lane: "code", exposure: "always", overlapGroup: "code_navigation" };
  }
  if (ALWAYS_VISIBLE_TOOLS.has(toolName) || isReadOnlyByPrefix(toolName)) {
    return { lane: "core", exposure: "always" };
  }
  return { lane: "system", exposure: "conditional" };
}

export function getToolExposureMetadata(toolName: string): ToolExposureMetadata {
  return inferToolExposureMetadata(String(toolName || "").trim());
}

/** The admin lane: only the user's own words (`userText`) may expose these tools. */
export function isUserIntentOnlyTool(toolName: string, runtime?: RuntimeToolMetadata): boolean {
  return inferToolExposureMetadata(String(toolName || "").trim(), runtime).lane === "admin";
}

/** Host-classified desktop MCP tools; tags are never taken from server descriptions. */
export function isMcpComputerUseRuntime(runtime?: RuntimeToolMetadata): boolean {
  return runtime?.capabilityTags[0] === "system" && runtime.capabilityTags.includes("mcp");
}

export function evaluateToolAvailability(
  toolName: string,
  ctx: ToolAvailabilityContext,
  runtime?: RuntimeToolMetadata,
): ToolAvailabilityResult {
  const normalizedToolName = String(toolName || "").trim();
  const metadata = inferToolExposureMetadata(normalizedToolName, runtime);
  if (!normalizedToolName) {
    return { decision: "defer", reason: "empty_tool_name", metadata };
  }

  // A connected MCP catalog is already an explicit user configuration. Tool
  // discovery must work in any language without requiring protocol keywords.
  // The configured desktop driver is the exception: it drives native apps, so it
  // stays in the system lane and is exposed only for native GUI requests.
  if (
    (normalizedToolName.startsWith("mcp_") || runtime?.capabilityTags.includes("mcp")) &&
    !isMcpComputerUseRuntime(runtime)
  ) {
    return { decision: "allow", metadata };
  }

  // Admin tools (all explicit-only) save into the system prompt of every later task, so only
  // the user's own words may expose them. taskText also carries the agent's last output and
  // its plan step, which the agent (or injected content it repeats) can fill with "persona".
  // The step contract's requiredTools comes from those agent-written steps, and a recent use
  // does not show who asked for it, so neither affinity opens this lane either.
  if (metadata.lane === "admin") {
    return ADMIN_INTENT_PATTERN.test(normalizeTaskText(ctx.userText))
      ? { decision: "allow", metadata }
      : { decision: "defer", reason: "explicit_admin_intent_required", metadata };
  }

  if (hasToolAffinity(normalizedToolName, ctx.requiredTools)) {
    return { decision: "allow", metadata };
  }
  if (hasToolAffinity(normalizedToolName, ctx.recentlyUsedTools)) {
    return { decision: "allow", metadata };
  }
  if (metadata.exposure === "always") {
    return { decision: "allow", metadata };
  }

  const taskText = normalizeTaskText(ctx.taskText);
  if (
    normalizedToolName === "application_operation" &&
    /\bandroid\b|phone-harness|phone\.android\.|android_phone_/.test(taskText)
  ) {
    return { decision: "allow", metadata };
  }
  if (!taskText) {
    return { decision: "defer", reason: `hidden_without_task_signal:${metadata.lane}`, metadata };
  }

  // Asking the person to take over belongs wherever the agent drives a browser or this computer.
  if (normalizedToolName === "request_takeover") {
    // A bot that works on a computer can always hand a step to the person.
    if (ctx.botWorksOn && ctx.botWorksOn !== "off") return { decision: "allow", metadata };
    const usedComputer = Array.from(ctx.recentlyUsedTools ?? []).some(
      (name) => name !== "request_takeover" && isComputerTool(name),
    );
    return usedComputer ||
      BROWSER_INTENT_PATTERN.test(taskText) ||
      hasNativeDesktopGuiIntent(taskText)
      ? { decision: "allow", metadata }
      : { decision: "defer", reason: "computer_intent_missing", metadata };
  }

  // An earlier session: offered when the task text links one (cowork://tasks/<id>). The tool
  // opens only sessions the user mentioned in their own words.
  if (normalizedToolName === "session_read") {
    return mentionsSession(taskText)
      ? { decision: "allow", metadata }
      : { decision: "defer", reason: "session_mention_missing", metadata };
  }

  // GPU machines: offered when the task needs one, or once the agent has looked at them.
  if (isGpuToolName(normalizedToolName)) {
    return hasGpuMachineIntent(taskText) ||
      namesGpuMachine(taskText) ||
      Array.from(ctx.recentlyUsedTools ?? []).some(
        (name) => isGpuToolName(String(name)) || isGpuRentalToolName(String(name)),
      )
      ? { decision: "allow", metadata }
      : { decision: "defer", reason: "gpu_intent_missing", metadata };
  }

  // Renting one: for GPU work once a cloud account is connected, and for everyone who asks to
  // rent, because the tool says what to connect first.
  if (isGpuRentalToolName(normalizedToolName)) {
    return asksToRentGpu(taskText) ||
      (hasGpuMachineIntent(taskText) && getTaskRentals()?.hasKey() === true) ||
      Array.from(ctx.recentlyUsedTools ?? []).some((name) => isGpuRentalToolName(String(name)))
      ? { decision: "allow", metadata }
      : { decision: "defer", reason: "gpu_rental_intent_missing", metadata };
  }

  // Secrets: offered when the task calls an API or needs a key or token.
  if (normalizedToolName === CREDENTIAL_REQUEST_TOOL) {
    return hasCredentialIntent(taskText)
      ? { decision: "allow", metadata }
      : { decision: "defer", reason: "credential_intent_missing", metadata };
  }

  // Saved meeting transcripts: offered when the task is about meetings or names the tools.
  if (MEETING_ARTIFACT_TOOLS.has(normalizedToolName)) {
    return hasMeetingArtifactIntent(taskText)
      ? { decision: "allow", metadata }
      : { decision: "defer", reason: "meeting_intent_missing", metadata };
  }

  // Asked for by name, or handed a picture file to look at ("check shots/frame-012.png").
  if (
    isVisualAnalysisTool(normalizedToolName) &&
    (hasExplicitToolNameReference(normalizedToolName, taskText) ||
      (normalizedToolName === "analyze_image" && PICTURE_FILE_PATTERN.test(taskText)))
  ) {
    return { decision: "allow", metadata };
  }

  if (normalizedToolName === "read_pdf_visual") {
    return hasPdfVisualIntent(taskText)
      ? { decision: "allow", metadata }
      : { decision: "defer", reason: "pdf_visual_intent_missing", metadata };
  }

  // The agent's own check of a page it made: offered when the task is about one.
  if (normalizedToolName === WEB_PAGE_PREVIEW_TOOL) {
    return hasWebPagePreviewIntent(taskText)
      ? { decision: "allow", metadata }
      : { decision: "defer", reason: "web_page_intent_missing", metadata };
  }

  if (SESSION_CHECKLIST_TOOLS.has(normalizedToolName)) {
    const mode = ctx.executionMode || "execute";
    const intent = String(ctx.taskIntent || "").toLowerCase();
    if (mode !== "execute" && mode !== "verified" && mode !== "debug") {
      return { decision: "defer", reason: "checklist_execute_mode_required", metadata };
    }
    if (["advice", "planning", "thinking", "chat"].includes(intent)) {
      return { decision: "defer", reason: "checklist_substantial_execution_required", metadata };
    }
    if (intent === "workflow" || intent === "deep_work") {
      return { decision: "allow", metadata };
    }
    return CHECKLIST_EXECUTION_INTENT_PATTERN.test(taskText)
      ? { decision: "allow", metadata }
      : { decision: "defer", reason: "checklist_substantial_execution_required", metadata };
  }

  switch (metadata.lane) {
    case "business":
      // explicit_only: an administrator turned automatic routing off (`pact.autoRoute`).
      if (PACT_EXPLICIT_INTENT_PATTERN.test(taskText)) return { decision: "allow", metadata };
      return metadata.exposure !== "explicit_only" &&
        BUSINESS_INTERACTION_INTENT_PATTERN.test(taskText)
        ? { decision: "allow", metadata }
        : { decision: "defer", reason: "business_interaction_intent_missing", metadata };
    case "orchestration":
      return ORCHESTRATION_INTENT_PATTERN.test(taskText)
        ? { decision: "allow", metadata }
        : { decision: "defer", reason: "explicit_multi_agent_intent_required", metadata };
    case "integration":
      return INTEGRATION_INTENT_PATTERN.test(taskText) ||
        (normalizedToolName.toLowerCase().startsWith("mcp_") &&
          hasExplicitToolNameReference(normalizedToolName, taskText))
        ? { decision: "allow", metadata }
        : { decision: "defer", reason: "integration_intent_missing", metadata };
    case "browser":
      return BROWSER_INTENT_PATTERN.test(taskText)
        ? { decision: "allow", metadata }
        : { decision: "defer", reason: "browser_intent_missing", metadata };
    case "artifact":
      if (
        ARTIFACT_INTENT_PATTERN.test(taskText) ||
        IMAGE_CREATION_INTENT_PATTERN.test(taskText) ||
        VIDEO_CREATION_INTENT_PATTERN.test(taskText) ||
        ctx.taskDomain === "writing" ||
        ctx.taskDomain === "media" ||
        ctx.taskIntent === "planning"
      ) {
        return { decision: "allow", metadata };
      }
      return { decision: "defer", reason: "artifact_intent_missing", metadata };
    case "system":
      if (normalizedToolName === "open_application") {
        return hasNativeDesktopGuiIntent(taskText) || SYSTEM_INTENT_PATTERN.test(taskText)
          ? { decision: "allow", metadata }
          : { decision: "defer", reason: "system_intent_missing", metadata };
      }
      if (normalizedToolName === "run_applescript") {
        if (EXPLICIT_APPLESCRIPT_INTENT_PATTERN.test(taskText)) {
          return { decision: "allow", metadata };
        }
        if (hasNativeDesktopGuiIntent(taskText)) {
          return { decision: "defer", reason: "prefer_computer_use_for_native_gui", metadata };
        }
        return SYSTEM_INTENT_PATTERN.test(taskText)
          ? { decision: "allow", metadata }
          : { decision: "defer", reason: "system_intent_missing", metadata };
      }
      if (normalizedToolName === "screen_context_resolve") {
        const trimmedTaskText = taskText.trim();
        const barePointerReference = /^(this|that)\??$/i.test(trimmedTaskText);
        return hasNativeDesktopGuiIntent(taskText) ||
          barePointerReference ||
          SCREEN_CONTEXT_INTENT_PATTERN.test(taskText) ||
          SYSTEM_INTENT_PATTERN.test(taskText)
          ? { decision: "allow", metadata: { ...metadata, overlapGroup: "chronicle" } }
          : { decision: "defer", reason: "screen_context_intent_missing", metadata };
      }
      if (isComputerUseToolName(normalizedToolName) || isMcpComputerUseRuntime(runtime)) {
        // An app the prompt names with app context ("open Calculator") outranks a stray
        // browser word elsewhere in the prompt, as a computer-use phrase already does.
        if (
          WEB_SURFACE_PATTERN.test(taskText) &&
          !COMPUTER_USE_INTENT_PATTERN.test(taskText) &&
          !AMBIGUOUS_APP_REFERENCE_PATTERN.test(taskText)
        ) {
          return {
            decision: "defer",
            reason: "prefer_browser_background_for_web_surface",
            metadata,
          };
        }
        return hasNativeDesktopGuiIntent(taskText)
          ? { decision: "allow", metadata }
          : { decision: "defer", reason: "computer_use_intent_missing", metadata };
      }
      return SYSTEM_INTENT_PATTERN.test(taskText)
        ? { decision: "allow", metadata }
        : { decision: "defer", reason: "system_intent_missing", metadata };
    default:
      return { decision: "allow", metadata };
  }
}

const READONLY_GIT_TOOLS = new Set([
  "git_status",
  "git_diff",
  "git_log",
  "git_show",
  "git_branch",
  "git_ls_files",
  "git_blame",
  "git_refs",
]);

const ALWAYS_MUTATING = new Set([
  "android_phone_authorize",
  "android_phone_dispatch",
  // Writes a note to the memory folder; plan mode allows it only for swarm members.
  "swarm_note",
  "team_room",
  "run_command",
  "stop_process",
  "run_applescript",
  "schedule_task",
  // Parks the task and adds a temporary trigger: not for plan or analyze modes.
  "wait_for_event",
  // Change which external thread events reach this task: not for plan or analyze modes.
  "thread_subscribe",
  "thread_unsubscribe",
  "spawn_agent",
  // Starts a session that may write and run commands: not from plan or analyze modes.
  "start_session",
  "orchestrate_agents",
  "send_agent_message",
  // Sends to a business agent, which may change the user's account: never in plan/analyze mode.
  "pact_send_message",
  // Run code on, or copy files to and from, a machine the person pays for by the hour.
  "gpu_run_command",
  "gpu_upload",
  "gpu_download",
  "gpu_preview",
  "gpu_job_start",
  "gpu_job_stop",
  // Spend the person's money, or erase a machine.
  "gpu_rent",
  "gpu_rental_extend",
  "gpu_end_rental",
  // Parks the task, as wait_for_event does.
  "gpu_job_wait",
  // Change the film's shared state, reach other agents or run on a machine. Reading and waiting
  // for messages stays possible in plan mode.
  "gemini_create_media",
  "studio_send",
  "studio_claim",
  "studio_release",
  "studio_shot_update",
  "studio_item_update",
  "studio_submit",
  "studio_job_start",
  "studio_job_stop",
  "cancel_agent",
  "pause_agent",
  "resume_agent",
  "switch_workspace",
  "browser_click",
  "browser_type",
  "browser_drag",
  "browser_scroll",
  "browser_select_option",
  "browser_press_key",
  "browser_handle_dialog",
  "browser_file_upload",
  "browser_go_back",
  "browser_refresh",
  "browser_new_tab",
  "browser_close_tab",
  "browser_close",
  "execute_code",
  "click",
  "double_click",
  "move_mouse",
  "drag",
  "scroll",
  "type_text",
  "keypress",
  "wait",
  "screenshot",
]);

const MUTATING_PREFIXES = [
  "create_",
  "write_",
  "edit_",
  "delete_",
  "rename_",
  "move_",
  "copy_",
  "generate_",
  "publish_",
  "deploy_",
  "submit_",
  "approve_",
  "merge_",
  "rebase_",
  "revert_",
  "push_",
  "mint_",
  "airdrop_",
];

const READONLY_PREFIXES = [
  "read_",
  "list_",
  "get_",
  "search_",
  "find_",
  "inspect_",
  "check_",
  "task_",
  "web_",
];

function isReadOnlyByPrefix(toolName: string): boolean {
  return READONLY_PREFIXES.some((prefix) => toolName.startsWith(prefix));
}

function isMutatingGitTool(toolName: string): boolean {
  return toolName.startsWith("git_") && !READONLY_GIT_TOOLS.has(toolName);
}

export function isMutatingTool(toolName: string): boolean {
  // Canonical taxonomy first, so this classifier cannot disagree with
  // TOOL_GROUPS. ALWAYS_MUTATING and MUTATING_PREFIXES are hand-maintained and
  // missed several group:write tools (organize_folder, compile_latex,
  // monty_transform_file, batch_image_process, scratchpad_write), which let
  // them through applyModeGate in Plan mode.
  if (isCanonicalWriteToolName(toolName)) return true;
  // Memory/KG writes persist state across tasks; plan and analyze
  // modes are read-only, so they must not save or erase memory. (SEC-12)
  if (isMemoryWriteToolName(toolName)) return true;
  if (ALWAYS_MUTATING.has(toolName)) return true;
  if (isMutatingGitTool(toolName)) return true;
  if (toolName.endsWith("_action")) return true;
  if (toolName.startsWith("mcp_")) return true;
  if (isReadOnlyByPrefix(toolName)) return false;
  return MUTATING_PREFIXES.some((prefix) => toolName.startsWith(prefix));
}

function inferModeFromConversationMode(conversationMode?: ConversationMode): ExecutionMode | null {
  if (conversationMode === "chat" || conversationMode === "think") return "chat";
  return null;
}

export function normalizeExecutionMode(
  executionMode: ExecutionMode | undefined,
  conversationMode?: ConversationMode,
): ExecutionMode {
  if (executionMode) return executionMode;
  return inferModeFromConversationMode(conversationMode) ?? "execute";
}

export function normalizeTaskDomain(taskDomain: TaskDomain | undefined): TaskDomain {
  return taskDomain ?? "auto";
}

function hasVerifiedBotMessagingContext(ctx: ToolPolicyContext): boolean {
  return (
    ctx.botConversation === true &&
    typeof ctx.botTeamId === "string" &&
    ctx.botTeamId.trim().length > 0 &&
    ctx.botMessagingAuthorized === true
  );
}

function applyModeGate(
  toolName: string,
  mode: ExecutionMode,
  ctx: ToolPolicyContext,
): string | null {
  // Internal bot routing is the only mutation allowed to cross a plan/analyze
  // gate. The daemon verifies the workspace/team boundary before execution;
  // the context check prevents this exception from widening normal writes.
  if (toolName === "send_agent_message" && hasVerifiedBotMessagingContext(ctx)) {
    return null;
  }
  if (mode === "chat") {
    return `Tool "${toolName}" is blocked in chat mode because chat mode is direct-answer only and does not allow tool calls.`;
  }
  // Read-only helpers run in plan mode but still share what they find with their swarm
  // (phase 5 §2): a note in the swarm folder, not a workspace or memory mutation.
  // An admitted plan can read the room and return its own checkpoint or
  // result. TeamRoomTools checks the mode, and RoomService verifies the receipt.
  if (toolName === "team_room" && ctx.roomMember && mode === "plan") return null;
  if (toolName === "swarm_note" && ctx.swarmMember === true) {
    return null;
  }
  if (toolName === "request_user_input") {
    if (mode === "plan" || mode === "debug") return null;
    if (
      mode === "execute" &&
      ctx.workspaceProjectInput === true &&
      ctx.humanInputPolicy === "structured_plan"
    )
      return null;
    return `Tool "${toolName}" is only available in plan or debug mode, or on an interactive project task.`;
  }
  if (SESSION_CHECKLIST_TOOLS.has(toolName)) {
    if (mode === "execute" || mode === "verified" || mode === "debug") return null;
    return `Tool "${toolName}" is only available in execute, verified, or debug mode.`;
  }

  // Verified and debug modes allow mutations (like execute); debug adds runtime-evidence investigation.
  if (mode === "execute" || mode === "verified" || mode === "debug") return null;
  const mcpPolicy = ctx.getMcpReadPolicy?.(toolName);
  if (mcpPolicy?.reviewedReadOnly && mcpPolicy.enabled && !mcpPolicy.blockedReason) return null;
  if (!mcpPolicy && !isMutatingTool(toolName)) return null;

  if (mode === "plan") {
    return `Tool "${toolName}" is blocked in plan mode because it may mutate state. Switch to execute mode to run it.`;
  }
  return `Tool "${toolName}" is blocked in analyze mode. Analyze mode is read-only by design.`;
}

function applyHumanInputGate(
  toolName: string,
  mode: ExecutionMode,
  policy?: HumanInputPolicy,
): string | null {
  // A take-over waits on the person like any hard blocker: never in a task that must not ask.
  if (toolName === "request_takeover") {
    const resolved = policy ?? resolveHumanInputPolicy({ executionMode: mode });
    if (allowsHardBlockerHumanInput(resolved)) return null;
    return `Tool "${toolName}" is blocked because this task may not wait for the person.`;
  }
  if (toolName !== "request_user_input") return null;
  const resolved = policy ?? resolveHumanInputPolicy({ executionMode: mode });
  if (allowsStructuredHumanInput(resolved)) return null;
  return `Tool "${toolName}" is blocked because structured human input is disabled for this task.`;
}

function applyDomainGate(
  toolName: string,
  domain: TaskDomain,
  shellEnabled?: boolean,
): string | null {
  if (toolName === "execute_code" && shellEnabled === false) {
    return 'Tool "execute_code" is blocked because workspace shell capability is disabled.';
  }
  if (domain === "auto" || domain === "code" || domain === "operations") return null;

  if (toolName === "run_command" || toolName === "run_applescript" || toolName === "execute_code") {
    if (shellEnabled) return null;
    return `Tool "${toolName}" is blocked for the "${domain}" domain. Use non-shell tools or switch domain to code/operations.`;
  }

  if (isMutatingGitTool(toolName)) {
    return `Tool "${toolName}" is blocked for the "${domain}" domain because git mutation is not expected here.`;
  }

  return null;
}

export function evaluateToolPolicy(toolName: string, ctx: ToolPolicyContext): ToolPolicyResult {
  const mode = normalizeExecutionMode(ctx.executionMode, ctx.conversationMode);
  const domain = normalizeTaskDomain(ctx.taskDomain);

  const modeReason = applyModeGate(toolName, mode, ctx);
  if (modeReason) {
    return { decision: "deny", reason: modeReason, mode, domain };
  }

  const humanInputReason = applyHumanInputGate(toolName, mode, ctx.humanInputPolicy);
  if (humanInputReason) {
    return { decision: "deny", reason: humanInputReason, mode, domain };
  }

  const domainReason = applyDomainGate(toolName, domain, ctx.shellEnabled);
  if (domainReason) {
    return { decision: "deny", reason: domainReason, mode, domain };
  }

  return { decision: "allow", mode, domain };
}

export function filterToolsByPolicy<T extends { name: string }>(
  tools: T[],
  ctx: ToolPolicyContext,
): { tools: T[]; blocked: BlockedTool[] } {
  const allowed: T[] = [];
  const blocked: BlockedTool[] = [];

  for (const tool of tools) {
    const decision = evaluateToolPolicy(tool.name, ctx);
    if (decision.decision === "allow") {
      allowed.push(tool);
      continue;
    }

    blocked.push({
      name: tool.name,
      decision: decision.decision,
      reason: decision.reason,
    });
  }

  return { tools: allowed, blocked };
}
