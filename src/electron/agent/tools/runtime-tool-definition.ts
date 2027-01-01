import type {
  RuntimeToolApprovalKind,
  RuntimeToolCapabilityTag,
  RuntimeToolConcurrencyClass,
  RuntimeToolInterruptBehavior,
  RuntimeToolMetadata,
  RuntimeToolResultKind,
  RuntimeToolSideEffectLevel,
} from "../../../shared/types";
import { isComputerUseToolName } from "../../../shared/computer-use-contract";
import { isGpuRentalToolName, isGpuToolName } from "../../../shared/gpu-machines";
import { STUDIO_READ_TOOLS, STUDIO_TOOL_NAMES, isStudioToolName } from "../../studio/tools";
import type { LLMTool } from "../llm/types";
import { getToolExposureMetadata } from "../tool-policy-engine";
import {
  canonicalizeToolName,
  isArtifactGenerationToolName,
  isFileMutationToolName,
} from "../tool-semantics";

const READ_PARALLEL_TOOLS = new Set([
  "local_photoshop_inspect",
  // An earlier session the user mentioned, read only.
  "session_read",
  // Saved meeting transcripts, read only.
  "meeting_artifacts_list",
  "meeting_artifact_get",
  "native_application_inspect",
  "pact_discover",
  "pact_get_conversation",
  // Look at a GPU machine or a job on it.
  "gpu_machines",
  "gpu_job_status",
  // Prices, and how a rented machine is doing.
  "gpu_rental_offers",
  "gpu_rental_status",
  ...STUDIO_READ_TOOLS,
  "read_file",
  "read_files",
  "list_directory",
  "list_directory_with_sizes",
  "get_file_info",
  "search_files",
  "glob",
  "grep",
  "web_fetch",
  "web_search",
  "x_search",
  "http_request",
  "git_status",
  "git_diff",
  "git_log",
  "git_show",
  "git_branch",
  "git_ls_files",
  "git_blame",
  "git_refs",
  "task_history",
  "task_get",
  "task_list_list",
  // Memory reads.
  "memory_recall",
  "context_recall",
  "scratchpad_read",
  // Pages of this task's shortened tool results.
  "tool_result_read",
  "browser_snapshot",
  "browser_tabs",
  "browser_history_search",
  "browser_console",
  "browser_network",
  "browser_downloads",
  "browser_storage",
  "browser_get_content",
  "browser_get_text",
  "browser_screenshot",
  "browser_wait",
  "screen_context_resolve",
  "process_output",
]);

const EXCLUSIVE_TOOLS = new Set([
  "local_photoshop_read",
  "local_photoshop_edit",
  "local_photoshop_create",
  "native_application_create",
  // Appends to the swarm folder and commits: one at a time.
  "swarm_note",
  "write_file",
  "edit_file",
  "delete_file",
  "create_directory",
  "rename_file",
  "copy_file",
  "run_command",
  "stop_process",
  "run_applescript",
  "spawn_agent",
  "orchestrate_agents",
  "send_agent_message",
  "team_room",
  // One business turn at a time per task; the runtime also serialises per conversation.
  "pact_send_message",
  "cancel_agent",
  "pause_agent",
  "resume_agent",
  "switch_workspace",
  "git_commit",
  "git_merge_to_base",
]);

/**
 * Long-tail tools hidden from the per-call tool list by default. Sending ~190 schemas
 * on every request costs ~30K tokens and makes tool choice worse. These stay reachable:
 * the step's task text auto-exposes the best-matching deferred tools, and the model can
 * find any of them with tool_search (found tools stay exposed for the rest of the task).
 */
const DEFERRED_BY_DEFAULT_TOOLS = new Set([
  // PACT business agents: exposed by the business-interaction intent or found by tool_search.
  "pact_discover",
  "pact_send_message",
  "pact_get_conversation",
  // Persona and personality settings
  "set_personality",
  "add_behavioral_rule",
  "set_expertise",
  "set_persona",
  "set_agent_name",
  "set_user_name",
  "set_response_style",
  "set_quirks",
  "set_vibes",
  "update_lore",
  // Skill management (Skill itself stays visible)
  "skill_create",
  "skill_duplicate",
  "skill_update",
  "skill_delete",
  "skill_proposal",
  // YouTube ingestion
  "youtube_ingest_video",
  "youtube_ask_video",
  "youtube_ask_or_ingest_video",
  "youtube_search_ingested_segments",
  "youtube_list_ingested_videos",
  // macOS process and launch-agent management
  "resolve_app_bundle_id",
  "find_macos_app_processes",
  "terminate_macos_app_processes",
  "list_macos_launch_agents",
  "disable_macos_launch_agents",
  // Advanced browser diagnostics
  "browser_trace_start",
  "browser_trace_stop",
  "browser_storage",
  "browser_emulate",
  "browser_network",
  "browser_downloads",
  "browser_save_pdf",
  // Canvas history and annotators
  "canvas_checkpoint",
  "canvas_restore",
  "canvas_checkpoints",
  "visual_open_annotator",
  "visual_update_annotator",
  // Monty transforms
  "monty_list_transforms",
  "monty_run_transform",
  "monty_transform_file",
  // The four memory tools are always exposed (ALWAYS_EXPOSE_TOOLS). Knowledge-graph
  // tools are explicit graph editing (audit §8.3): deferred, and discoverable through
  // tool_search or task text that names them.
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
  // Agent lifecycle management (spawn_agent / orchestrate_agents stay visible)
  "capture_agent_events",
  "send_agent_message",
  "pause_agent",
  "resume_agent",
  "cancel_agent",
  "get_orchestration_status",
  "manage_heartbeat",
  // Niche generators and workspace admin
  "generate_epub",
  "generate_narration_audio",
  "compile_latex",
  "link_project_workspace",
  "task_events",
  // Found by tool_search, or exposed when the watchdog's steering note names it.
  "watchdog_status",
]);

const ALWAYS_EXPOSE_TOOLS = new Set([
  "read_file",
  "read_files",
  "list_directory",
  "get_file_info",
  "search_files",
  "glob",
  "grep",
  "web_fetch",
  "web_search",
  "http_request",
  "run_command",
  // Background process control, offered together with run_command.
  "process_output",
  "stop_process",
  "write_file",
  "edit_file",
  "create_directory",
  "rename_file",
  "copy_file",
  "delete_file",
  "revise_plan",
  "request_user_input",
  "task_history",
  // Recall by ID: task ids appear in task_history, memory_recall hits and the prompt.
  "task_get",
  "scratchpad_write",
  "scratchpad_read",
  // Omission markers name this tool, so it must be callable whenever a result was shortened.
  "tool_result_read",
  // Memory (audit §8.3): recall, remember, forget, and active-task context recovery.
  "memory_recall",
  "memory_remember",
  "memory_forget",
  "context_recall",
  // Swarm notes (phase 5 §2): offered only to swarm members, never deferred for them.
  "swarm_note",
  "team_room",
  // Offered only to the agents of a film's crew, never deferred for them.
  ...STUDIO_TOOL_NAMES,
  "gemini_create_media",
  // Keep bot-to-bot handoffs discoverable for persistent bot conversations.
  // Runtime policy still gates execution; deferring this tool makes delegation
  // silently unavailable when the prompt omits the exact tool name.
  "send_agent_message",
  // Defined only while an integration the person set up is signed out; when it exists the
  // agent must see it, since that integration's own tools are missing.
  "connect_integration",
]);

function inferCapabilityTags(toolName: string): RuntimeToolCapabilityTag[] {
  const tags = new Set<RuntimeToolCapabilityTag>();
  const exposure = getToolExposureMetadata(toolName);
  tags.add(exposure.lane as RuntimeToolCapabilityTag);
  if (toolName.startsWith("mcp_")) tags.add("mcp");
  if (
    toolName === "run_command" ||
    toolName === "execute_code" ||
    toolName === "process_output" ||
    toolName === "stop_process" ||
    toolName === "list_terminal_tabs" ||
    toolName === "read_terminal" ||
    toolName === "gpu_run_command" ||
    toolName === "gpu_job_start"
  ) {
    tags.add("shell");
  }
  if (toolName.startsWith("browser_")) tags.add("browser");
  if (toolName.startsWith("canvas_")) tags.add("artifact");
  if (toolName.endsWith("_action")) tags.add("integration");
  return Array.from(tags);
}

function inferConcurrencyClass(toolName: string): RuntimeToolConcurrencyClass {
  if (toolName.startsWith("mcp_")) {
    // The connected catalog supplies annotation-based overrides. Names alone
    // cannot authorize concurrent reads or classify a mutating MCP tool.
    return "serial_only";
  }
  if (READ_PARALLEL_TOOLS.has(toolName)) return "read_parallel";
  if (EXCLUSIVE_TOOLS.has(toolName)) return "exclusive";
  if (toolName.startsWith("browser_") || toolName.startsWith("canvas_")) return "serial_only";
  if (toolName.endsWith("_action")) return "serial_only";
  if (isComputerUseToolName(toolName)) return "serial_only";
  if (isArtifactGenerationToolName(toolName) || isFileMutationToolName(toolName))
    return "exclusive";
  if (
    toolName.startsWith("read_") ||
    toolName.startsWith("list_") ||
    toolName.startsWith("get_") ||
    toolName.startsWith("search_") ||
    toolName.startsWith("find_") ||
    toolName.startsWith("inspect_")
  ) {
    return "read_parallel";
  }
  return "serial_only";
}

function inferReadOnly(toolName: string, concurrencyClass: RuntimeToolConcurrencyClass): boolean {
  if (toolName === "local_photoshop_read") return true;
  if (toolName === "run_command") return false;
  if (toolName === "analyze_image" || toolName === "read_pdf_visual") return false;
  if (toolName.endsWith("_action")) return false;
  if (toolName.startsWith("browser_")) {
    return (
      toolName === "browser_get_content" ||
      toolName === "browser_get_text" ||
      toolName === "browser_snapshot" ||
      toolName === "browser_tabs" ||
      toolName === "browser_history_search" ||
      toolName === "browser_console" ||
      toolName === "browser_network" ||
      toolName === "browser_downloads" ||
      toolName === "browser_storage" ||
      toolName === "browser_screenshot" ||
      toolName === "browser_wait"
    );
  }
  if (toolName.startsWith("canvas_")) return false;
  if (toolName.startsWith("mcp_")) return false;
  if (isArtifactGenerationToolName(toolName) || isFileMutationToolName(toolName)) return false;
  return concurrencyClass === "read_parallel";
}

function inferInterruptBehavior(toolName: string, readOnly: boolean): RuntimeToolInterruptBehavior {
  if (toolName === "run_command" || isGpuToolName(toolName)) return "cancel";
  // What was ordered is written down and looked after without the call.
  if (isGpuRentalToolName(toolName)) return "cancel";
  // A wait or an upload must not hold up a stop.
  if (isStudioToolName(toolName) || toolName === "gemini_create_media") return "cancel";
  if (toolName.startsWith("browser_") || isComputerUseToolName(toolName)) return "cancel";
  return readOnly ? "cancel" : "block";
}

function inferApprovalKind(toolName: string, readOnly: boolean): RuntimeToolApprovalKind {
  if (
    toolName === "task_list_create" ||
    toolName === "task_list_update" ||
    toolName === "task_list_list" ||
    // A proposal only shows a card; nothing runs until the person starts it.
    toolName === "propose_task" ||
    toolName === "withdraw_task_proposal" ||
    // Runs only on the person's own request, and the new session asks for its own actions.
    toolName === "start_session"
  ) {
    return "none";
  }
  if (toolName === "run_command" || toolName === "execute_code") return "shell_sensitive";
  if (toolName === "analyze_image" || toolName === "read_pdf_visual") return "data_export";
  if (
    toolName === "delete_file" ||
    toolName === "git_commit" ||
    toolName === "git_merge_to_base" ||
    toolName.endsWith("_action")
  )
    return "destructive";
  if (toolName.startsWith("mcp_")) return "external_service";
  return readOnly ? "none" : "workspace_policy";
}

function inferSideEffectLevel(toolName: string, readOnly: boolean): RuntimeToolSideEffectLevel {
  if (readOnly) return "none";
  if (toolName === "analyze_image" || toolName === "read_pdf_visual") return "high";
  if (toolName === "delete_file" || toolName.endsWith("_action")) return "high";
  // Spends money, or erases a machine.
  if (isGpuRentalToolName(toolName)) return "high";
  if (
    toolName === "run_command" ||
    toolName.startsWith("browser_") ||
    isGpuToolName(toolName) ||
    isComputerUseToolName(toolName)
  ) {
    return "medium";
  }
  return "low";
}

function inferResultKind(toolName: string): RuntimeToolResultKind {
  if (
    toolName === "run_command" ||
    toolName === "process_output" ||
    toolName === "stop_process" ||
    isGpuToolName(toolName)
  ) {
    return "command";
  }
  if (toolName.startsWith("browser_")) return "browser";
  if (toolName.endsWith("_action") || toolName.startsWith("mcp_")) return "integration";
  if (
    toolName === "web_search" ||
    toolName === "x_search" ||
    toolName === "glob" ||
    toolName === "grep" ||
    toolName === "search_files"
  ) {
    return "search";
  }
  if (
    isArtifactGenerationToolName(toolName) ||
    toolName.startsWith("generate_") ||
    toolName.startsWith("create_")
  ) {
    return "artifact";
  }
  if (
    isFileMutationToolName(toolName) ||
    toolName.startsWith("write_") ||
    toolName.startsWith("edit_")
  ) {
    return "mutation";
  }
  if (
    toolName.startsWith("read_") ||
    toolName.startsWith("list_") ||
    toolName.startsWith("get_") ||
    toolName === "web_fetch"
  ) {
    return "read";
  }
  return "generic";
}

export function getDefaultRuntimeToolMetadata(toolName: string): RuntimeToolMetadata {
  const canonicalName = canonicalizeToolName(String(toolName || "").trim());
  const exposure = getToolExposureMetadata(canonicalName);
  const concurrencyClass = inferConcurrencyClass(canonicalName);
  const readOnly = inferReadOnly(canonicalName, concurrencyClass);
  return {
    readOnly,
    concurrencyClass,
    interruptBehavior: inferInterruptBehavior(canonicalName, readOnly),
    approvalKind: inferApprovalKind(canonicalName, readOnly),
    sideEffectLevel: inferSideEffectLevel(canonicalName, readOnly),
    deferLoad:
      canonicalName.startsWith("mcp_") ||
      canonicalName.endsWith("_action") ||
      DEFERRED_BY_DEFAULT_TOOLS.has(canonicalName),
    alwaysExpose: ALWAYS_EXPOSE_TOOLS.has(canonicalName),
    resultKind: inferResultKind(canonicalName),
    supportsContextMutation: !readOnly,
    capabilityTags: inferCapabilityTags(canonicalName),
    exposure: canonicalName.startsWith("mcp_") ? "always" : exposure.exposure,
  };
}

export function withRuntimeToolMetadata(
  tool: LLMTool,
  overrides?: Partial<RuntimeToolMetadata>,
): LLMTool {
  return {
    ...tool,
    runtime: {
      ...getDefaultRuntimeToolMetadata(tool.name),
      ...tool.runtime,
      ...overrides,
    },
  };
}

export function withRuntimeToolMetadataList(tools: LLMTool[]): LLMTool[] {
  return tools.map((tool) => withRuntimeToolMetadata(tool));
}
