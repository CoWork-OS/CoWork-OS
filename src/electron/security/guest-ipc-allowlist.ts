import { IPC_CHANNELS } from "../../shared/types";

export interface GuestIpcRule {
  /**
   * `member`: the handler checks the caller's membership of the session itself.
   * `harmless`: it reads or changes nothing of the owner's, and the window needs it.
   */
  kind: "member" | "harmless";
  /** Why a guest may call it. Required, and checked by a test. */
  reason: string;
  /** Set when the handler checks membership only for some requests: the rest are refused. */
  only?: { describe: string; test: (args: readonly unknown[]) => boolean };
}

const member = (reason: string, only?: GuestIpcRule["only"]): GuestIpcRule => ({
  kind: "member",
  reason,
  ...(only ? { only } : {}),
});
const harmless = (reason: string): GuestIpcRule => ({ kind: "harmless", reason });

const hasText = (request: unknown, field: string): boolean => {
  const value =
    request && typeof request === "object" ? (request as Record<string, unknown>)[field] : null;
  return typeof value === "string" && value.trim().length > 0;
};
const withTaskId: GuestIpcRule["only"] = {
  describe: "for a session shared with them",
  test: ([request]) => hasText(request, "taskId"),
};
const withArtifactId: GuestIpcRule["only"] = {
  describe: "for an output of a session shared with them",
  test: ([request]) => hasText(request, "artifactId"),
};
/** Answers that end with this request or this session, not lasting rules for the owner's work. */
const SESSION_APPROVAL_ACTIONS = new Set([
  "allow_once",
  "deny_once",
  "allow_session",
  "deny_session",
]);

/**
 * The only channels a guest window may call; see `installGuestIpcGate`. Everything else is
 * refused, so a new channel is owner-only until someone adds it here.
 *
 * Add a channel only when its handler checks the caller's membership for every request the rule
 * lets through, or when it is harmless. No invited role holds the "manage" capability, so
 * channels that need it are owner-only and stay out.
 */
export const GUEST_IPC_ALLOWLIST: ReadonlyMap<string, GuestIpcRule> = new Map<string, GuestIpcRule>(
  [
    // Joining a session
    [
      IPC_CHANNELS.SESSION_INVITE_ACCEPT_IPC,
      member("The invite token is the authorization; a guest may join another session."),
    ],
    [IPC_CHANNELS.SESSION_MEMBERS_GET_IPC, member("The members snapshot needs view access.")],

    // Reading shared sessions
    [IPC_CHANNELS.TASK_LIST, member("Lists only tasks the caller may view.")],
    [IPC_CHANNELS.TASK_LIST_SIDEBAR, member("Lists only tasks the caller may view.")],
    [IPC_CHANNELS.WORKSPACE_LIST, member("Lists only folders holding a session shared with them.")],
    [IPC_CHANNELS.WORKSPACE_SELECT, member("Refuses a folder without a session shared with them.")],
    [IPC_CHANNELS.TASK_GET, member("Needs view access to the task.")],
    [IPC_CHANNELS.TASK_EVENTS, member("Needs view access; child tasks are filtered.")],
    [IPC_CHANNELS.TASK_TIMELINE_PAGE, member("Needs view access; child tasks are filtered.")],
    [IPC_CHANNELS.TASK_EVENT_DETAIL, member("Needs view access; child tasks are filtered.")],
    [IPC_CHANNELS.TASK_EARLIER_TOOL_USAGE, member("Needs view access to the task.")],
    [IPC_CHANNELS.TASK_LEARNING_PROGRESS, member("Needs view access to the task.")],
    [IPC_CHANNELS.SESSION_PROGRESS_GET, member("Needs view access to the task.")],
    [IPC_CHANNELS.TASK_PROPOSAL_LIST, member("Needs view access to the task.")],
    [IPC_CHANNELS.TASK_QUEUED_INPUTS, member("Needs view access to the task.")],
    [IPC_CHANNELS.TASK_PULL_REQUESTS, member("Needs view access to the task.")],
    [IPC_CHANNELS.TASK_PULL_REQUEST_STATUS, member("Needs view access to the task.")],
    [IPC_CHANNELS.TASK_TRACE_LIST, member("Lists only runs of tasks the caller may view.")],
    [IPC_CHANNELS.TASK_TRACE_GET, member("Needs view access; sibling runs are filtered.")],
    [IPC_CHANNELS.AGENT_GET_CHILDREN, member("Needs view access; child tasks are filtered.")],
    [IPC_CHANNELS.AGENT_GET_STATUS, member("Skips tasks the caller may not view.")],
    [IPC_CHANNELS.AGENT_TERMINAL_LIST, member("Needs view access, checked again per delivery.")],
    [IPC_CHANNELS.AGENT_TERMINAL_READ, member("Needs view access, checked again per delivery.")],
    [IPC_CHANNELS.BROWSER_WORKBENCH_TABS_LIST, member("Needs view access; titles and URLs only.")],
    [IPC_CHANNELS.INPUT_REQUEST_LIST, member("Lists only requests of tasks they may view.")],
    [IPC_CHANNELS.MANAGED_SESSION_LIST_IPC, member("Lists only sessions the caller may view.")],
    [IPC_CHANNELS.MANAGED_SESSION_GET_IPC, member("Needs view access to the session.")],
    [IPC_CHANNELS.MANAGED_SESSION_EVENTS_LIST_IPC, member("Needs view access to the session.")],
    [IPC_CHANNELS.MANAGED_SESSION_WORKPAPER_GET_IPC, member("Needs view access to the session.")],
    [IPC_CHANNELS.ARTIFACT_LIST, member("Needs view access to the task.")],
    [IPC_CHANNELS.FILEHUB_ARTIFACTS, member("Lists only outputs of tasks the caller may view.")],
    [
      IPC_CHANNELS.FILEHUB_THUMBNAIL,
      member(
        "With an artifact ID it needs view access; without one it reads any workspace file.",
        withArtifactId,
      ),
    ],
    [
      IPC_CHANNELS.FILE_READ_FOR_VIEWER,
      member(
        "With an artifact ID it needs view access; without one it reads any workspace file.",
        withArtifactId,
      ),
    ],
    [
      IPC_CHANNELS.DOCUMENT_OPEN_EDITOR_SESSION,
      member(
        "With an artifact ID it needs view access; without one it opens any workspace file.",
        withArtifactId,
      ),
    ],

    // Interactive answers
    [
      IPC_CHANNELS.ANSWER_SURFACE_GET_STATE,
      member("Needs view access to the task it names.", withTaskId),
    ],
    [
      IPC_CHANNELS.ANSWER_SURFACE_SAVE_STATE,
      member("Needs contribute access to the task it names.", withTaskId),
    ],
    [
      IPC_CHANNELS.ANSWER_SURFACE_LOAD_DATA,
      member("Needs view access to the task it names.", withTaskId),
    ],
    [
      IPC_CHANNELS.ANSWER_SURFACE_RESOLVE_IMAGES,
      member("Needs view access to the task it names.", withTaskId),
    ],
    [
      IPC_CHANNELS.ANSWER_SURFACE_REGISTER_HTML,
      harmless("Gives HTML the window already has a sandboxed URL; reads nothing."),
    ],
    [
      IPC_CHANNELS.ANSWER_SURFACE_LOGIC_RUNNER,
      harmless("Returns the URL of a fixed app page; takes no input."),
    ],

    // Contributing to shared sessions
    [
      IPC_CHANNELS.TASK_SEND_MESSAGE,
      member("Needs contribute access; the handler ignores a guest's access settings."),
    ],
    [
      IPC_CHANNELS.COMPOSER_DRAFT_CLEAR,
      harmless("Does nothing for a guest; the composer waits for it to empty itself after a send."),
    ],
    [
      IPC_CHANNELS.MANAGED_SESSION_SEND_USER_MESSAGE_IPC,
      member("Needs contribute access, and view access to each attached output."),
    ],
    [
      IPC_CHANNELS.MANAGED_SESSION_CORRECT_REQUIREMENT_IPC,
      member("Needs contribute access; a correction can check for a file but not run a command."),
    ],
    [IPC_CHANNELS.TASK_EDIT_QUEUED_INPUT, member("Needs contribute access to the task.")],
    [
      IPC_CHANNELS.TASK_HOLD_QUEUED_INPUT,
      member("Needs contribute access and checks Claude Code ownership; ends on its own."),
    ],
    [
      IPC_CHANNELS.TASK_DELETE_QUEUED_INPUT,
      member("Needs contribute access and checks Claude Code ownership."),
    ],
    [IPC_CHANNELS.TASK_PROPOSAL_DO_HERE, member("Needs contribute access to the task.")],
    [IPC_CHANNELS.LOCAL_PREVIEW_START, member("Needs contribute access; fixed templates only.")],
    [IPC_CHANNELS.LOCAL_PREVIEW_STOP, member("Needs contribute access to the preview's task.")],
    [IPC_CHANNELS.LOCAL_PREVIEW_RESTART, member("Needs contribute access to the preview's task.")],
    [IPC_CHANNELS.LOCAL_PREVIEW_GET, member("Needs view access to the preview's task.")],
    [IPC_CHANNELS.LOCAL_PREVIEW_LIST, member("Lists only previews of tasks the caller may view.")],
    [IPC_CHANNELS.LOCAL_PREVIEW_HEALTH, member("Needs view access to the preview's task.")],
    [IPC_CHANNELS.LOCAL_PREVIEW_OPEN, member("Needs view access to the preview's task.")],
    [
      IPC_CHANNELS.LOCAL_PREVIEW_TEMPLATES,
      harmless("Returns the app's fixed list of preview templates."),
    ],

    // Approving in shared sessions
    [
      IPC_CHANNELS.APPROVAL_RESPOND,
      member("Needs approve access to the task. Lasting rules reach beyond the shared session.", {
        describe: "to answer once or for the shared session",
        test: ([request]) => {
          const action = (request as { action?: unknown } | null | undefined)?.action;
          return (
            action === undefined ||
            (typeof action === "string" && SESSION_APPROVAL_ACTIONS.has(action))
          );
        },
      }),
    ],
    [IPC_CHANNELS.APPROVAL_DRAFT_PREVIEW, member("Needs approve access to the approval's task.")],
    [IPC_CHANNELS.INPUT_REQUEST_RESPOND, member("Needs approve access to the request's task.")],
    [
      IPC_CHANNELS.INPUT_REQUEST_DRAFT_REVIEW,
      member("Needs approve access to the request's task."),
    ],
    [
      IPC_CHANNELS.PROTECTED_CREDENTIAL_REQUEST_CREATE,
      member("Needs contribute access to the task it names.", withTaskId),
    ],
    [
      IPC_CHANNELS.PROTECTED_CREDENTIAL_REQUEST_LIST,
      member("Needs view access to the task it names.", withTaskId),
    ],
    [
      IPC_CHANNELS.PROTECTED_CREDENTIAL_REQUEST_FULFILL,
      member("Needs approve access to the request's task."),
    ],
    [
      IPC_CHANNELS.PROTECTED_CREDENTIAL_REQUEST_DENY,
      member("Needs approve access to the request's task."),
    ],

    // The window itself
    [
      IPC_CHANNELS.WORKSPACE_GET_TEMP,
      {
        ...harmless("Returns the app's scratch folder; the sidebar waits for it before it loads."),
        only: {
          describe: "to open the existing scratch folder, not to make a new one",
          test: ([options]) => !(options as { createNew?: unknown } | null | undefined)?.createNew,
        },
      },
    ],
    [
      IPC_CHANNELS.APPEARANCE_GET_SETTINGS,
      harmless("Theme, density and setup flags; without them a reload shows first-run setup."),
    ],
    [
      IPC_CHANNELS.APPEARANCE_GET_RUNTIME_INFO,
      harmless("Reduced-transparency and log-capture flags used to draw the window."),
    ],
    [IPC_CHANNELS.WINDOW_MINIMIZE, harmless("Title bar button of a custom window frame.")],
    [IPC_CHANNELS.WINDOW_MAXIMIZE, harmless("Title bar button of a custom window frame.")],
    [IPC_CHANNELS.WINDOW_CLOSE, harmless("Title bar button of a custom window frame.")],
    [IPC_CHANNELS.RENDERER_PERF_LOG, harmless("Writes a bounded timing line to the app log.")],
  ],
);
