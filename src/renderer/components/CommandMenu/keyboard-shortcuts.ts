import type { CommandMenuShortcutSpec } from "./command-menu-model";
import {
  type ChangeableShortcutId,
  type ShortcutOverrides,
  formatChord,
  isChangeableShortcut,
  matchesShortcut,
  readShortcutOverrides,
  useShortcutOverrides,
} from "./shortcut-overrides";

/**
 * The keyboard shortcuts the app offers, for the command menu's Shortcuts scope, Settings >
 * Keyboard shortcuts and docs/keyboard-shortcuts.md. This list describes the shortcuts with
 * their default keys; each one is still handled where it applies (App.tsx, SidebarRail.tsx, the
 * composer, the browser, the menus), so a change to a handler needs a matching change here. The
 * default check of a shortcut people can change is in shortcut-overrides.ts.
 */

export interface ShortcutKeys {
  /** As shown on macOS, such as "⌘⇧B". */
  mac: string;
  /** As shown on Windows and Linux, such as "Ctrl+Shift+B". Omitted when Mac-only. */
  other?: string;
}

interface ShortcutDefinition extends Omit<CommandMenuShortcutSpec, "keys"> {
  keys: ShortcutKeys;
}

const same = (keys: string): ShortcutKeys => ({ mac: keys, other: keys });
const mod = (mac: string, other: string): ShortcutKeys => ({ mac, other });

const SHORTCUTS: readonly ShortcutDefinition[] = [
  // Anywhere in the app window
  {
    id: "repository-diff",
    title: "Show changes beside the conversation",
    keys: mod("⌘⇧D", "Ctrl+Shift+D"),
    where: "Git session",
    keywords: ["branch", "source", "file", "diff", "patch", "compare"],
  },
  {
    id: "repository-checkout",
    title: "Choose where to work, or compare approaches",
    keys: mod("⌘⇧O", "Ctrl+Shift+O"),
    where: "New Git session",
    keywords: ["worktree", "local", "branch", "isolate"],
  },
  {
    id: "repository-model",
    title: "Search models for this draft",
    keys: mod("⌘⇧M", "Ctrl+Shift+M"),
    where: "New Git session",
    keywords: ["agent", "provider", "model", "favorites"],
  },
  {
    id: "review-move",
    title: "Review the previous or next branch",
    keys: same("Alt+↑ / Alt+↓"),
    where: "Branch review",
    keywords: ["comparison", "approaches", "diff"],
  },
  {
    id: "session-history",
    title: "Back or forward in the current session tab",
    keys: mod("⌘[ / ⌘]", "Alt+Left / Alt+Right"),
    where: "Sessions, Work and Library",
    keywords: ["history", "return", "navigate", "previous"],
  },
  {
    id: "steering-actions",
    title: "Edit the latest queued message or reach Reply, Ask aside and Fork",
    keys: same("↑"),
    where: "Empty session message box",
    keywords: ["steer", "question", "quote", "queue", "edit", "side chat"],
  },
  {
    id: "work-results",
    title: "Browse results, inspect a session and return to the list",
    keys: same("↑ ↓ / → / ←"),
    where: "Work results",
    keywords: ["choose", "activity", "work", "inspect"],
  },
  {
    id: "command-menu",
    title: "Open the command menu",
    keys: mod("⌘K", "Ctrl+K"),
    where: "Anywhere",
    keywords: ["search", "find", "palette", "jump", "files"],
  },
  {
    id: "shortcut-list",
    title: "Show keyboard shortcuts",
    keys: mod("⌘/", "Ctrl+/"),
    where: "Anywhere",
    keywords: ["keys", "hotkeys", "help", "list"],
  },
  {
    id: "next-attention",
    title: "Next session that needs you",
    keys: mod("⌘⇧U", "Ctrl+Shift+U"),
    where: "Anywhere",
    keywords: ["unread", "attention", "waiting", "approval", "question", "finished"],
    action: { type: "next-attention-session" },
  },
  {
    id: "open-in-editor",
    title: "Open the session's folder, or the project, in your code editor",
    keys: mod("⌘⇧E", "Ctrl+Shift+E"),
    where: "Anywhere",
    keywords: ["vs code", "cursor", "zed", "ide", "xcode", "files", "source"],
  },
  {
    id: "session-position",
    title: "Open session 1–9 in the sidebar list",
    keys: mod("⌃1 … ⌃9", "Alt+1 … Alt+9"),
    where: "Anywhere",
    keywords: ["jump", "switch", "chat", "number"],
  },
  {
    id: "rail-position",
    title: "Open sidebar destination 1–9",
    keys: mod("⌘1 … ⌘9", "Ctrl+1 … Ctrl+9"),
    where: "Anywhere",
    keywords: ["rail", "navigate", "inbox", "home", "number"],
  },
  {
    id: "session-tab-next",
    title: "Next or previous tab",
    keys: mod("⌥⌘→ / ⌥⌘←", "Ctrl+PageDown / Ctrl+PageUp"),
    where: "Anywhere, with two or more tabs open",
    keywords: ["tabs", "switch", "session", "page"],
  },
  {
    id: "session-tab-number",
    title: "Go to tab 1–8, or the last tab",
    keys: mod("⌥⌘1 … ⌥⌘9", "Ctrl+Shift+1 … Ctrl+Shift+9"),
    where: "Anywhere, with two or more tabs open",
    keywords: ["tabs", "jump", "number"],
  },
  {
    id: "session-tab-close",
    title: "Close tab",
    keys: mod("⌥⌘W", "Ctrl+Shift+W"),
    where: "Anywhere, with two or more tabs open",
    keywords: ["tabs", "session"],
  },
  {
    id: "new-session",
    title: "New session",
    keys: { mac: "⌘N" },
    where: "Anywhere",
    keywords: ["new task", "create", "chat"],
    action: { type: "new-session" },
  },
  {
    id: "settings",
    title: "Open Settings",
    keys: { mac: "⌘," },
    where: "Anywhere",
    keywords: ["preferences", "options"],
    action: { type: "open-settings" },
  },
  {
    id: "quick-task",
    title: "Quick task window",
    keys: mod("⌘⇧Space", "Ctrl+Shift+Space"),
    where: "From any app",
    keywords: ["global", "hotkey", "quick input"],
  },
  {
    id: "window-capture",
    title: "Attach the window in front to your message",
    keys: { mac: "⌘⇧2" },
    where: "From any app",
    keywords: ["screenshot", "capture", "window", "screen", "attach"],
  },
  {
    id: "dictation",
    title: "Dictate into the app in front (when turned on)",
    keys: { mac: "⌃⇧Space" },
    where: "From any app",
    keywords: ["dictation", "voice", "speech", "microphone", "talk", "type"],
  },
  {
    id: "voice-task",
    title: "Start or steer a session by voice (when turned on)",
    keys: { mac: "⌃⇧Return" },
    where: "From any app",
    keywords: ["voice", "speech", "microphone", "talk", "task", "session", "steer", "background"],
  },
  {
    id: "rail-reorder",
    title: "Move a sidebar destination up or down",
    keys: mod("⌥↑ / ⌥↓", "Alt+↑ / Alt+↓"),
    where: "Sidebar rail, with a destination focused",
    keywords: ["reorder", "rail"],
  },
  {
    id: "toggle-browser",
    title: "Open the browser, or switch between side and full view",
    keys: mod("⌘⇧B", "Ctrl+Shift+B"),
    where: "Session",
    keywords: ["web", "workbench", "fullscreen"],
  },
  {
    id: "find-in-session",
    title: "Find in session",
    keys: mod("⌘F", "Ctrl+F"),
    where: "Session",
    keywords: ["search", "messages", "transcript", "next match"],
  },
  {
    id: "terminal-find",
    title: "Find text in the terminal",
    keys: mod("⌘F", "Ctrl+Shift+F"),
    where: "Terminal",
    keywords: ["search", "output", "shell", "log", "error"],
  },

  // Composer
  { id: "send", title: "Send message", keys: same("Enter"), where: "Composer" },
  {
    id: "newline",
    title: "New line",
    keys: mod("⇧Enter", "Shift+Enter"),
    where: "Composer",
    keywords: ["line break", "return"],
  },
  {
    id: "earlier-prompts",
    title: "Bring back an earlier message (type first to find one that contains it)",
    keys: mod("⌥↑ / ⌥↓", "Alt+↑ / Alt+↓"),
    where: "Composer",
    keywords: ["history", "previous", "last prompt", "recall", "repeat", "again", "up arrow"],
  },
  {
    id: "keep-draft",
    title: "Keep the draft for later, bring it back, or swap the two",
    keys: mod("⌘S", "Ctrl+S"),
    where: "Composer",
    keywords: ["save", "stash", "set aside", "park", "later", "message", "prompt"],
  },
  {
    id: "send-other-way",
    title: "While the agent works: send the other way (steer now, or after this run)",
    keys: mod("⌘Enter", "Ctrl+Enter"),
    where: "Composer",
    keywords: ["queue", "steer", "later", "after", "running", "interrupt"],
  },
  {
    id: "send-in-background",
    title: "While the agent works: run the message in a new background session",
    keys: mod("⌘⇧Enter", "Ctrl+Shift+Enter"),
    where: "Composer",
    keywords: ["background", "parallel", "fork", "running", "side", "new session"],
  },
  {
    id: "accept-suggestion",
    title: "Accept the suggested prompt",
    keys: same("Tab"),
    where: "Empty composer",
    keywords: ["prediction", "autocomplete"],
  },
  {
    id: "dismiss-suggestion",
    title: "Dismiss the suggested prompt",
    keys: same("Esc"),
    where: "Empty composer",
    keywords: ["prediction"],
  },
  {
    id: "question-option",
    title: "Highlight an answer (Enter picks it)",
    keys: same("A … D / 1 … 4"),
    where: "Question card",
    keywords: ["option", "choice", "approval"],
  },
  {
    id: "question-step",
    title: "Previous or next question",
    keys: same("← / →"),
    where: "Question card",
  },

  // Built-in browser
  { id: "browser-new-tab", title: "New tab", keys: mod("⌘T", "Ctrl+T"), where: "Browser" },
  {
    id: "browser-reopen-tab",
    title: "Reopen closed tab",
    keys: mod("⌘⇧T", "Ctrl+Shift+T"),
    where: "Browser",
  },
  { id: "browser-close-tab", title: "Close tab", keys: mod("⌘W", "Ctrl+W"), where: "Browser" },
  {
    id: "browser-next-tab",
    title: "Next or previous tab",
    keys: mod("⌃Tab / ⌃⇧Tab", "Ctrl+Tab / Ctrl+Shift+Tab"),
    where: "Browser",
  },
  {
    id: "browser-tab-number",
    title: "Go to tab 1–8, or the last tab",
    keys: mod("⌘1 … ⌘9", "Ctrl+1 … Ctrl+9"),
    where: "Browser",
  },
  {
    id: "browser-address",
    title: "Focus the address bar",
    keys: mod("⌘L", "Ctrl+L"),
    where: "Browser",
    keywords: ["url", "location"],
  },
  {
    id: "browser-reload",
    title: "Reload, or hard reload",
    keys: mod("⌘R / ⌘⇧R", "Ctrl+R / Ctrl+Shift+R"),
    where: "Browser",
    keywords: ["refresh"],
  },
  {
    id: "browser-history",
    title: "Back or forward",
    keys: mod("⌘[ / ⌘]", "Ctrl+[ / Ctrl+]"),
    where: "Browser",
    keywords: ["history"],
  },
  {
    id: "browser-find",
    title: "Find in page, next, previous",
    keys: mod("⌘F / ⌘G / ⌘⇧G", "Ctrl+F / Ctrl+G / Ctrl+Shift+G"),
    where: "Browser",
    keywords: ["search"],
  },
  {
    id: "browser-zoom",
    title: "Zoom in, out, reset",
    keys: mod("⌘= / ⌘- / ⌘0", "Ctrl+= / Ctrl+- / Ctrl+0"),
    where: "Browser",
  },

  // Panels and viewers
  {
    id: "inbox-move",
    title: "Next or previous thread",
    keys: same("J / K"),
    where: "Inbox",
    keywords: ["mail", "email"],
  },
  { id: "inbox-archive", title: "Archive thread", keys: same("E"), where: "Inbox" },
  { id: "inbox-trash", title: "Move thread to trash", keys: same("#"), where: "Inbox" },
  { id: "inbox-draft", title: "Draft a reply", keys: same("D"), where: "Inbox" },
  {
    id: "video-play",
    title: "Play or pause",
    keys: same("Space / K"),
    where: "Video player",
  },
  {
    id: "video-seek",
    title: "Back or forward 10 s, 5 s",
    keys: same("J / L, ← / →"),
    where: "Video player",
  },
  { id: "video-volume", title: "Volume", keys: same("↑ / ↓"), where: "Video player" },
  { id: "video-frame", title: "Step one frame", keys: same(", / ."), where: "Video player" },
  {
    id: "video-toggles",
    title: "Mute, full screen, loop",
    keys: same("M / F / R"),
    where: "Video player",
  },
  {
    id: "image-zoom",
    title: "Zoom in, out, reset",
    keys: same("+ / - / 0"),
    where: "Image viewer",
  },
  {
    id: "slides-step",
    title: "Previous or next slide",
    keys: same("← / →"),
    where: "Presentation",
  },
  {
    id: "canvas-keys",
    title: "Refresh, pause, copy, save, history, console",
    keys: same("R / P / C / S / H / L"),
    where: "Live Canvas preview, focused",
  },
];

/**
 * The shortcut list for this platform, with the person's own keys where they changed them.
 * Mac-only shortcuts are left out elsewhere.
 */
export function buildKeyboardShortcuts(
  isMac: boolean,
  overrides: ShortcutOverrides = readShortcutOverrides(),
): CommandMenuShortcutSpec[] {
  return SHORTCUTS.flatMap(({ keys, ...rest }) => {
    const own = isChangeableShortcut(rest.id) ? overrides[rest.id] : undefined;
    const shown = own ? formatChord(own, isMac) : isMac ? keys.mac : keys.other;
    return shown ? [{ ...rest, keys: shown }] : [];
  });
}

/** The keys that run this shortcut now, as shown on this platform. */
export function shortcutKeys(
  id: ChangeableShortcutId,
  isMac: boolean,
  overrides: ShortcutOverrides = readShortcutOverrides(),
): string {
  return buildKeyboardShortcuts(isMac, overrides).find((entry) => entry.id === id)?.keys ?? "";
}

/** Shown keys as aria-keyshortcuts takes them: "⌘⇧U" as "Meta+Shift+U". */
export function ariaShortcutKeys(keys: string): string {
  return keys
    .replace("⌃", "Control+")
    .replace("⌥", "Alt+")
    .replace("⌘", "Meta+")
    .replace("⇧", "Shift+")
    .replace(/^Ctrl\+/, "Control+");
}

/** The current keys for a button that names them, updated when the person changes them. */
export function useShortcutKeys(id: ChangeableShortcutId, isMac: boolean) {
  const keys = shortcutKeys(id, isMac, useShortcutOverrides());
  return { keys, ariaKeys: ariaShortcutKeys(keys) };
}

/** Cmd/Ctrl+/ unless changed: open the menu on the Shortcuts scope. */
export function isShortcutListShortcut(event: KeyChord): boolean {
  return matchesShortcut("shortcut-list", event);
}

export function sessionHistoryStep(event: KeyChord, isMac: boolean): -1 | 1 | null {
  if (event.ctrlKey || event.shiftKey) return null;
  if (isMac) {
    if (!event.metaKey || event.altKey) return null;
    if (event.key === "[" || event.code === "BracketLeft") return -1;
    if (event.key === "]" || event.code === "BracketRight") return 1;
  } else if (event.altKey && !event.metaKey) {
    if (event.key === "ArrowLeft") return -1;
    if (event.key === "ArrowRight") return 1;
  }
  return null;
}

/** Cmd/Ctrl+Shift+U unless changed: the next session that needs you. */
export function isNextAttentionShortcut(event: KeyChord, isMac: boolean): boolean {
  return matchesShortcut("next-attention", event, isMac);
}

/**
 * The sidebar position for Ctrl+1–9 on macOS and Alt+1–9 elsewhere, or null. Cmd/Ctrl+1–9
 * already opens the rail destinations, and Option+digit types characters on macOS.
 */
export function sessionPositionFromShortcut(event: KeyChord, isMac: boolean): number | null {
  const held = isMac
    ? event.ctrlKey && !event.metaKey && !event.altKey
    : event.altKey && !event.ctrlKey && !event.metaKey;
  if (!held || event.shiftKey) return null;
  const digit = /^Digit([1-9])$/.exec(event.code)?.[1];
  return digit ? Number(digit) : null;
}

export type SessionTabShortcut =
  | { type: "next" }
  | { type: "previous" }
  | { type: "close" }
  | { type: "position"; position: number };

/**
 * The tab strip's keys: Option+Cmd+arrows, digits and W on macOS; Ctrl+PageDown/PageUp,
 * Ctrl+Shift+digit and Ctrl+Shift+W elsewhere. They avoid Cmd/Ctrl+digit (the rail),
 * Ctrl or Alt+digit (sidebar sessions), Cmd+W (the window's Close menu item) and the
 * built-in browser's keys, which never use Option/Alt or Ctrl+Shift+W. Only the W chord can be
 * changed.
 */
export function sessionTabShortcutFromEvent(
  event: KeyChord,
  isMac: boolean,
): SessionTabShortcut | null {
  if (matchesShortcut("session-tab-close", event, isMac)) return { type: "close" };
  if (isMac) {
    if (!event.metaKey || !event.altKey || event.ctrlKey || event.shiftKey) return null;
    if (event.code === "ArrowRight") return { type: "next" };
    if (event.code === "ArrowLeft") return { type: "previous" };
  } else {
    if (!event.ctrlKey || event.metaKey || event.altKey) return null;
    if (!event.shiftKey && event.key === "PageDown") return { type: "next" };
    if (!event.shiftKey && event.key === "PageUp") return { type: "previous" };
    if (!event.shiftKey) return null;
  }
  const digit = /^Digit([1-9])$/.exec(event.code)?.[1];
  return digit ? { type: "position", position: Number(digit) } : null;
}

export interface KeyChord {
  key: string;
  code: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}
