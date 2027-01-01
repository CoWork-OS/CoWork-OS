import { recordBinding, type RecordBinding } from "../../mcp/affected-records";
import { AsyncLocalStorage } from "node:async_hooks";
import { toolBoundaryClass } from "../../../shared/tool-boundaries";
import { connectorPauseStore, PauseJournalTimeoutError } from "../../mcp/connector-pause";
import {
  httpPermissionContext,
  isReadOnlyHttpRequestInput,
} from "../security/http-permission-context";

export type ExternalRoute = "native" | "api" | "shell" | "browser";

// These are specific operations implemented by the host. A model-supplied read hint,
// a name prefix, a shell command string or a batch description cannot grant an exception.
const reads = new Map<string, readonly string[]>([
  ["gmail_action", ["get_profile", "list_messages", "get_message", "get_thread", "list_labels"]],
  ["calendar_action", ["list_calendars", "list_events", "get_event"]],
  ["apple_calendar_action", ["list_calendars", "list_events", "get_event"]],
  ["apple_reminders_action", ["list_lists", "list_reminders", "get_reminder"]],
  ["google_drive_action", ["get_current_user", "list_files", "get_file"]],
  [
    "notion_action",
    [
      "search",
      "list_users",
      "get_user",
      "get_page",
      "get_page_property",
      "get_database",
      "get_block",
      "get_block_children",
      "get_data_source",
      "query_data_source",
    ],
  ],
  ["box_action", ["get_current_user", "get_file", "get_folder", "list_folder_items", "search"]],
  [
    "dropbox_action",
    ["get_current_user", "list_folder", "list_folder_continue", "get_metadata", "search"],
  ],
  ["onedrive_action", ["get_drive", "list_children", "get_item", "search"]],
  [
    "sharepoint_action",
    [
      "get_current_user",
      "search_sites",
      "get_site",
      "list_site_drives",
      "list_drive_items",
      "get_item",
    ],
  ],
  ["application_operation", ["capabilities", "list", "get", "reconcile"]],
]);
const observations = new Set([
  "browser_snapshot",
  "browser_get_content",
  "browser_get_text",
  "browser_tabs",
  "browser_console",
  "browser_network",
  "browser_history_search",
  "browser_wait",
  "browser_downloads",
  "channel_history",
  "channel_list_chats",
  "channel_fetch_discord_messages",
  "gmail_search_emails",
  "gmail_search_email_ids",
  "gmail_batch_read_email",
  "gmail_read_email_thread",
  "gmail_list_drafts",
  "qa_cleanup",
  "qa_report",
  "process_output",
  "stop_process",
  "get_env",
  "web_search",
  "x_search",
  "get_video_generation_job",
  "gpu_machines",
  "gpu_preview",
  "gpu_job_status",
  "gpu_job_wait",
  "gpu_rental_offers",
  "gpu_rental_status",
]);

export function externalRoute(name: string, input: unknown): ExternalRoute | undefined {
  const action = (input as { action?: unknown } | null)?.action;
  if (observations.has(name) || (typeof action === "string" && reads.get(name)?.includes(action)))
    return;
  if (name === "http_request" || name === "web_fetch") {
    if (isReadOnlyHttpRequestInput(input) && !httpPermissionContext(input).credentialId) return;
    return "api";
  }
  if (name === "computer_environment" || name === "desktop_run_command") return "shell";
  if (
    name === "preview_web_page" ||
    name === "canvas_open_url" ||
    name === "canvas_eval" ||
    name === "canvas_show"
  )
    return "browser";
  if (name === "integration_setup" || name === "manage_connector_events") return "native";
  switch (toolBoundaryClass(name)) {
    case "connector": // The connection enforces both workspace and server scope.
    case "app":
    case "host_info":
    case "workspace_files":
    case "handoff":
      return;
    case "host_shell":
    case "remote_machine":
      return "shell";
    case "browser":
    case "local_web":
      return "browser";
    case "web":
      return "api";
    default:
      return "native";
  }
}

type Scope = {
  workspaceId?: string;
  taskId?: string;
  attemptId?: string;
  tool: string;
  route: ExternalRoute;
};
type Guard = ReturnType<ReturnType<typeof connectorPauseStore>["track"]>;
type Context = {
  audit?: RecordBinding;
  scope: Scope;
  guard: Guard;
  revision: number;
  parent?: Context;
  /** Whether this action, or one nested in it, has handed anything over. */
  progress: { sent: boolean };
  background?: boolean;
};
let handingOff: Context | undefined;
const active = new AsyncLocalStorage<Context>();

// A new scope per invocation keeps simultaneous tasks isolated. Preserve the revision
// through nested tool calls, internal approvals and asynchronous provider retries.
export async function withExternalAction<T>(scope: Scope, run: () => Promise<T>): Promise<T> {
  const parent = active.getStore();
  if (
    parent &&
    parent.scope.workspaceId === scope.workspaceId &&
    parent.scope.taskId === scope.taskId &&
    parent.scope.route === scope.route &&
    parent.scope.tool === scope.tool
  ) {
    parent.guard.assertCurrent();
    return run();
  }
  const progress = { sent: false };
  try {
    return await runExternalAction(scope, parent, progress, run);
  } catch (error) {
    if (!(error instanceof PauseJournalTimeoutError)) throw error;
    parent?.guard.block(error);
    // Every effect of a command goes through the handoff, so without one nothing ran. Other
    // tools can change something before their first handoff, and their outcome stays unknown.
    if (parent || progress.sent || scope.tool !== "run_command") throw error;
    throw new CommandNotStartedError(error);
  }
}

/** The host refused the handoff before any part of the command was sent. */
class CommandNotStartedError extends Error {
  readonly dispatched = false;
  constructor(cause: unknown) {
    super(
      "The command was not started because the pause journal did not answer in time. " +
        "Nothing ran, so it can be run again.",
      { cause },
    );
    this.name = "CommandNotStartedError";
  }
}

async function runExternalAction<T>(
  scope: Scope,
  parent: Context | undefined,
  progress: { sent: boolean },
  run: () => Promise<T>,
): Promise<T> {
  const store = connectorPauseStore();
  const revision = parent?.revision ?? store.revision();
  const audit = scope.workspaceId ? recordBinding(scope.workspaceId, scope.route) : undefined;
  const guard = store.track(
    { ...scope, audit, serverId: "@agent/" + scope.route },
    revision,
    () => undefined,
  );
  const context: Context = { scope, guard, revision, audit, parent, progress };
  return active.run(context, async () => {
    let returned = false;
    try {
      const value = await run();
      const result = (value as { result?: unknown } | null)?.result ?? value;
      const outcome = result as {
        status?: unknown;
        timedOut?: boolean;
        timed_out?: boolean;
      } | null;
      returned =
        outcome?.status !== "unknown" &&
        outcome?.status !== 0 &&
        !outcome?.timedOut &&
        !outcome?.timed_out;
      return value;
    } finally {
      if (!context.background) guard.finish(returned);
    }
  });
}

// A successful background launch only acknowledges startup. Keep the outstanding
// call until the process closes, including when its task is cancelled. Returns how to end it
// earlier, for a process that is left running after this one exits.
export function retainBackgroundAction(
  child: import("node:child_process").ChildProcess,
): (() => void) | undefined {
  const context = active.getStore();
  if (!context) return;
  context.background = true;
  const finish = () => {
    try {
      context.guard.finish(true);
    } catch {
      /* Keep the durable entry for reconciliation if storage becomes unavailable. */
    }
  };
  child.once("close", finish);
  return finish;
}

export function assertExternalActionCurrent() {
  active.getStore()?.guard.assertCurrent();
}

// A one-shot browser decision can fire on an event callback after the arming
// tool returned. Carry the original authorization even outside its async context.
export function captureExternalAuthorization() {
  const context = active.getStore();
  if (!context) return <T>(send: () => T) => send();
  const { scope, revision } = context;
  const call = { ...scope, serverId: "@agent/" + scope.route };
  const store = connectorPauseStore();
  return <T>(send: () => T) => {
    if (handingOff) {
      // A synchronous dialog can be raised inside an already locked click.
      store.check(call, revision);
      return send();
    }
    return store.authorize(call, revision, send);
  };
}

// The callback must initiate the handoff synchronously. The journal unlocks
// immediately, even when the transport returns a promise.
export function dispatchExternal<T>(submit: () => T): T {
  const context = active.getStore();
  if (!context || handingOff === context) return submit();
  // A driver can delegate synchronously to a lower-level transport. It already holds
  // the writer lock for that stack. Never carry this flag across an await.
  const prior = handingOff;
  handingOff = context;
  try {
    return context.guard.dispatch(() => {
      for (let owner: Context | undefined = context; owner; owner = owner.parent)
        owner.progress.sent = true;
      return submit();
    });
  } finally {
    handingOff = prior;
  }
}

export function externalFetch(...args: Parameters<typeof fetch>): ReturnType<typeof fetch> {
  const context = active.getStore();
  if (!context) return fetch(...args);
  const [resource, init] = args;
  let request = init;
  if (context.audit && (context.scope.route === "api" || context.scope.route === "native")) {
    const original = resource instanceof Request ? resource : undefined;
    request = auditedRequest(new URL(original?.url ?? String(resource)), {
      ...init,
      method: init?.method ?? original?.method,
      headers: init?.headers ?? original?.headers,
    });
  }
  // A native fetch must not silently repeat a mutation on a redirect. The direct HTTP
  // tool follows approved redirects explicitly and re-enters the gate on each hop.
  return dispatchExternal(() =>
    fetch(resource, { ...request, redirect: request?.redirect === "manual" ? "manual" : "error" }),
  );
}

// These are opaque correlation ids, never an authorization or evidence of success.
export function auditShellEnvironment() {
  const context = active.getStore();
  if (context?.scope.route === "shell" && context.audit)
    return { COWORK_ACTION_ID: context.audit.actionId };
}

export function browserActionBinding(url: () => string) {
  const context = active.getStore();
  if (context?.scope.route !== "browser" || !context.audit) return;
  if (new URL(url()).origin === context.audit.origin)
    return { origin: context.audit.origin, actionId: context.audit.actionId };
}

export function outboundActionId(url: URL, method?: string) {
  const context = active.getStore();
  if (
    context?.audit &&
    (context.scope.route === "api" || context.scope.route === "native") &&
    url.origin === context.audit.origin &&
    /^(PUT|POST|DELETE|PATCH)$/i.test(method ?? "")
  )
    return context.audit.actionId;
}

export function auditedRequest(url: URL, request: RequestInit) {
  const context = active.getStore();
  if (!context?.audit || (context.scope.route !== "api" && context.scope.route !== "native"))
    return request;
  const headers = new Headers(request.headers);
  headers.delete("X-CoWork-Action-Id");
  const id = outboundActionId(url, request.method);
  if (id) headers.set("X-CoWork-Action-Id", id);
  return { ...request, headers };
}
