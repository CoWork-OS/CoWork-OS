import { hasHostMethod } from "../../host/browser-capabilities";
import { getConversationActionLabels } from "../../utils/bot-conversations";
import { OPEN_IN_EDITOR_COMMAND, type SessionCommand } from "../../utils/session-commands";
import { requestSessionFind } from "../../utils/session-find";
import { requestTaskDiagnostics } from "../../utils/task-diagnostics";
import { openPhoneScreen } from "../PhoneScreen/open-phone-screen";

export type SessionCommandRunner =
  | "openInEditor"
  | "rename"
  | "pin"
  | "archive"
  | "fork"
  | "sideChat"
  | "routine"
  | "copyMarkdown"
  | "copyLink"
  | "copyDirectory";

export interface SessionCommandOptions {
  taskId: string;
  isBotConversation: boolean;
  pinned: boolean;
  canMutate: boolean;
  canFork: boolean;
  canOpenSideChat: boolean;
  canCreateRoutine: boolean;
  canArchive: boolean;
  canOpenPhoneScreen: boolean;
  /** Empty when no code editor can open the session. */
  editorTitle: string;
  editorShortcut: string | undefined;
  hasWorkingDirectory: boolean;
  hasDiagnostics: boolean;
}

/**
 * The actions on the open session for the command menu.
 *
 * It is built here and not in the session view because an action keeps everything the function
 * that made it could see. Made in the view, each list would keep that whole render, and through
 * it the list before, so a long session would keep a copy of its events for every turn.
 */
export function buildSessionCommands(
  options: SessionCommandOptions,
  runners: { readonly current: Record<SessionCommandRunner, () => unknown> },
): SessionCommand[] {
  const {
    taskId,
    isBotConversation,
    pinned,
    canMutate,
    canFork,
    canOpenSideChat,
    canCreateRoutine,
    canArchive,
    canOpenPhoneScreen,
    editorTitle,
    editorShortcut,
    hasWorkingDirectory,
    hasDiagnostics,
  } = options;
  const labels = getConversationActionLabels(isBotConversation);
  const isMac = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform);
  const run = (name: SessionCommandRunner) => () => {
    void runners.current[name]();
  };
  const commands: SessionCommand[] = [
    {
      id: "session-find",
      title: "Find in session",
      keywords: ["search", "find", "messages", "transcript"],
      shortcut: isMac ? "⌘F" : "Ctrl+F",
      run: requestSessionFind,
    },
  ];
  if (canMutate && hasHostMethod("renameTask")) {
    commands.push({
      id: "session-rename",
      title: labels.rename,
      keywords: ["title", "name", "session"],
      run: run("rename"),
    });
  }
  if (canMutate && hasHostMethod("toggleTaskPin")) {
    commands.push({
      id: "session-pin",
      title: pinned ? labels.unpin : labels.pin,
      keywords: ["pin", "favorite", "keep", "session"],
      run: run("pin"),
    });
  }
  if (canFork) {
    commands.push({
      id: "session-fork",
      title: labels.fork,
      keywords: ["branch", "copy", "duplicate", "session"],
      run: run("fork"),
    });
    if (canOpenSideChat) {
      commands.push({
        id: "session-side-chat",
        title: "Open side chat",
        keywords: ["side", "ask", "question", "session"],
        run: run("sideChat"),
      });
    }
  }
  if (canCreateRoutine) {
    commands.push({
      id: "session-routine",
      title: "Create routine from this session",
      keywords: ["automation", "schedule", "repeat", "routine"],
      run: run("routine"),
    });
  }
  commands.push(
    {
      id: "session-copy-markdown",
      title: "Copy session as Markdown",
      keywords: ["export", "transcript", "clipboard"],
      run: run("copyMarkdown"),
    },
    {
      id: "session-copy-link",
      title: labels.copyLink,
      keywords: ["link", "deeplink", "url", "share", "clipboard"],
      run: run("copyLink"),
    },
  );
  if (canOpenPhoneScreen) {
    commands.push({
      id: "session-phone-screen",
      title: "Open phone screen",
      keywords: ["iphone", "ipad", "android", "simulator", "emulator", "mobile"],
      run: () => openPhoneScreen(taskId),
    });
  }
  if (editorTitle) {
    commands.push({
      id: OPEN_IN_EDITOR_COMMAND,
      title: editorTitle,
      keywords: ["code editor", "ide", "folder", "project", "source"],
      shortcut: editorShortcut,
      run: run("openInEditor"),
    });
  }
  if (!isBotConversation && hasWorkingDirectory) {
    commands.push({
      id: "session-copy-directory",
      title: "Copy working directory",
      keywords: ["path", "folder", "cwd", "clipboard"],
      run: run("copyDirectory"),
    });
  }
  if (hasDiagnostics) {
    commands.push({
      id: "session-diagnostics",
      title: "Show session diagnostics",
      keywords: ["error", "failed", "report", "bug", "issue", "debug"],
      run: requestTaskDiagnostics,
    });
  }
  if (canMutate && hasHostMethod("archiveTask") && canArchive) {
    commands.push({
      id: "session-archive",
      title: labels.archive,
      keywords: ["hide", "remove", "close", "session"],
      run: run("archive"),
    });
  }
  return commands;
}
