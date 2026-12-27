import type { SupportedLanguage } from "../../i18n";
import {
  translate,
  translateList,
  type CatalogStringKey,
  type CatalogListPrefix,
} from "../../i18n/catalog";
import type { CommandMenuShortcutSpec } from "./command-menu-model";

/**
 * The keyboard shortcuts the app offers, for the command menu's Shortcuts scope and
 * docs/keyboard-shortcuts.md. This list describes the shortcuts; each one is still handled
 * where it applies (App.tsx, SidebarRail.tsx, the composer, the browser, the menus), so a
 * change to a handler needs a matching change here.
 */

interface ShortcutKeys {
  /** As shown on macOS, such as "⌘⇧B". */
  mac: string;
  /** As shown on Windows and Linux, such as "Ctrl+Shift+B". Omitted when Mac-only. */
  other?: string;
}

interface ShortcutDefinition extends Omit<
  CommandMenuShortcutSpec,
  "keys" | "title" | "where" | "keywords"
> {
  title: Extract<CatalogStringKey, `keyboardShortcut.${string}.title`>;
  where: Extract<CatalogStringKey, `keyboardShortcut.${string}.where`>;
  keywords?: Extract<CatalogListPrefix, `keyboardShortcut.${string}.keywords`>;
  keys: ShortcutKeys;
}

const same = (keys: string): ShortcutKeys => ({ mac: keys, other: keys });
const mod = (mac: string, other: string): ShortcutKeys => ({ mac, other });

const SHORTCUTS: readonly ShortcutDefinition[] = [
  // Anywhere in the app window
  {
    id: "command-menu",
    title: "keyboardShortcut.command-menu.title",
    keys: mod("⌘K", "Ctrl+K"),
    where: "keyboardShortcut.command-menu.where",
    keywords: "keyboardShortcut.command-menu.keywords",
  },
  {
    id: "shortcut-list",
    title: "keyboardShortcut.shortcut-list.title",
    keys: mod("⌘/", "Ctrl+/"),
    where: "keyboardShortcut.shortcut-list.where",
    keywords: "keyboardShortcut.shortcut-list.keywords",
  },
  {
    id: "next-attention",
    title: "keyboardShortcut.next-attention.title",
    keys: mod("⌘⇧U", "Ctrl+Shift+U"),
    where: "keyboardShortcut.next-attention.where",
    keywords: "keyboardShortcut.next-attention.keywords",
    action: { type: "next-attention-session" },
  },
  {
    id: "session-position",
    title: "keyboardShortcut.session-position.title",
    keys: mod("⌃1 … ⌃9", "Alt+1 … Alt+9"),
    where: "keyboardShortcut.session-position.where",
    keywords: "keyboardShortcut.session-position.keywords",
  },
  {
    id: "rail-position",
    title: "keyboardShortcut.rail-position.title",
    keys: mod("⌘1 … ⌘9", "Ctrl+1 … Ctrl+9"),
    where: "keyboardShortcut.rail-position.where",
    keywords: "keyboardShortcut.rail-position.keywords",
  },
  {
    id: "session-tab-next",
    title: "keyboardShortcut.session-tab-next.title",
    keys: mod("⌥⌘→ / ⌥⌘←", "Ctrl+PageDown / Ctrl+PageUp"),
    where: "keyboardShortcut.session-tab-next.where",
    keywords: "keyboardShortcut.session-tab-next.keywords",
  },
  {
    id: "session-tab-number",
    title: "keyboardShortcut.session-tab-number.title",
    keys: mod("⌥⌘1 … ⌥⌘9", "Ctrl+Shift+1 … Ctrl+Shift+9"),
    where: "keyboardShortcut.session-tab-number.where",
    keywords: "keyboardShortcut.session-tab-number.keywords",
  },
  {
    id: "session-tab-close",
    title: "keyboardShortcut.session-tab-close.title",
    keys: mod("⌥⌘W", "Ctrl+Shift+W"),
    where: "keyboardShortcut.session-tab-close.where",
    keywords: "keyboardShortcut.session-tab-close.keywords",
  },
  {
    id: "new-session",
    title: "keyboardShortcut.new-session.title",
    keys: { mac: "⌘N" },
    where: "keyboardShortcut.new-session.where",
    keywords: "keyboardShortcut.new-session.keywords",
    action: { type: "new-session" },
  },
  {
    id: "settings",
    title: "keyboardShortcut.settings.title",
    keys: { mac: "⌘," },
    where: "keyboardShortcut.settings.where",
    keywords: "keyboardShortcut.settings.keywords",
    action: { type: "open-settings" },
  },
  {
    id: "quick-task",
    title: "keyboardShortcut.quick-task.title",
    keys: mod("⌘⇧Space", "Ctrl+Shift+Space"),
    where: "keyboardShortcut.quick-task.where",
    keywords: "keyboardShortcut.quick-task.keywords",
  },
  {
    id: "window-capture",
    title: "keyboardShortcut.window-capture.title",
    keys: { mac: "⌘⇧2" },
    where: "keyboardShortcut.window-capture.where",
    keywords: "keyboardShortcut.window-capture.keywords",
  },
  {
    id: "dictation",
    title: "keyboardShortcut.dictation.title",
    keys: { mac: "⌃⇧Space" },
    where: "keyboardShortcut.dictation.where",
    keywords: "keyboardShortcut.dictation.keywords",
  },
  {
    id: "voice-task",
    title: "keyboardShortcut.voice-task.title",
    keys: { mac: "⌃⇧Return" },
    where: "keyboardShortcut.voice-task.where",
    keywords: "keyboardShortcut.voice-task.keywords",
  },
  {
    id: "rail-reorder",
    title: "keyboardShortcut.rail-reorder.title",
    keys: mod("⌥↑ / ⌥↓", "Alt+↑ / Alt+↓"),
    where: "keyboardShortcut.rail-reorder.where",
    keywords: "keyboardShortcut.rail-reorder.keywords",
  },
  {
    id: "toggle-browser",
    title: "keyboardShortcut.toggle-browser.title",
    keys: mod("⌘⇧B", "Ctrl+Shift+B"),
    where: "keyboardShortcut.toggle-browser.where",
    keywords: "keyboardShortcut.toggle-browser.keywords",
  },
  {
    id: "find-in-session",
    title: "keyboardShortcut.find-in-session.title",
    keys: mod("⌘F", "Ctrl+F"),
    where: "keyboardShortcut.find-in-session.where",
    keywords: "keyboardShortcut.find-in-session.keywords",
  },

  // Composer
  {
    id: "send",
    title: "keyboardShortcut.send.title",
    keys: same("Enter"),
    where: "keyboardShortcut.send.where",
  },
  {
    id: "newline",
    title: "keyboardShortcut.newline.title",
    keys: mod("⇧Enter", "Shift+Enter"),
    where: "keyboardShortcut.newline.where",
    keywords: "keyboardShortcut.newline.keywords",
  },
  {
    id: "send-other-way",
    title: "keyboardShortcut.send-other-way.title",
    keys: mod("⌘Enter", "Ctrl+Enter"),
    where: "keyboardShortcut.send-other-way.where",
    keywords: "keyboardShortcut.send-other-way.keywords",
  },
  {
    id: "send-in-background",
    title: "keyboardShortcut.send-in-background.title",
    keys: mod("⌘⇧Enter", "Ctrl+Shift+Enter"),
    where: "keyboardShortcut.send-in-background.where",
    keywords: "keyboardShortcut.send-in-background.keywords",
  },
  {
    id: "accept-suggestion",
    title: "keyboardShortcut.accept-suggestion.title",
    keys: same("Tab"),
    where: "keyboardShortcut.accept-suggestion.where",
    keywords: "keyboardShortcut.accept-suggestion.keywords",
  },
  {
    id: "dismiss-suggestion",
    title: "keyboardShortcut.dismiss-suggestion.title",
    keys: same("Esc"),
    where: "keyboardShortcut.dismiss-suggestion.where",
    keywords: "keyboardShortcut.dismiss-suggestion.keywords",
  },
  {
    id: "question-option",
    title: "keyboardShortcut.question-option.title",
    keys: same("A … D / 1 … 4"),
    where: "keyboardShortcut.question-option.where",
    keywords: "keyboardShortcut.question-option.keywords",
  },
  {
    id: "question-step",
    title: "keyboardShortcut.question-step.title",
    keys: same("← / →"),
    where: "keyboardShortcut.question-step.where",
  },

  // Built-in browser
  {
    id: "browser-new-tab",
    title: "keyboardShortcut.browser-new-tab.title",
    keys: mod("⌘T", "Ctrl+T"),
    where: "keyboardShortcut.browser-new-tab.where",
  },
  {
    id: "browser-reopen-tab",
    title: "keyboardShortcut.browser-reopen-tab.title",
    keys: mod("⌘⇧T", "Ctrl+Shift+T"),
    where: "keyboardShortcut.browser-reopen-tab.where",
  },
  {
    id: "browser-close-tab",
    title: "keyboardShortcut.browser-close-tab.title",
    keys: mod("⌘W", "Ctrl+W"),
    where: "keyboardShortcut.browser-close-tab.where",
  },
  {
    id: "browser-next-tab",
    title: "keyboardShortcut.browser-next-tab.title",
    keys: mod("⌃Tab / ⌃⇧Tab", "Ctrl+Tab / Ctrl+Shift+Tab"),
    where: "keyboardShortcut.browser-next-tab.where",
  },
  {
    id: "browser-tab-number",
    title: "keyboardShortcut.browser-tab-number.title",
    keys: mod("⌘1 … ⌘9", "Ctrl+1 … Ctrl+9"),
    where: "keyboardShortcut.browser-tab-number.where",
  },
  {
    id: "browser-address",
    title: "keyboardShortcut.browser-address.title",
    keys: mod("⌘L", "Ctrl+L"),
    where: "keyboardShortcut.browser-address.where",
    keywords: "keyboardShortcut.browser-address.keywords",
  },
  {
    id: "browser-reload",
    title: "keyboardShortcut.browser-reload.title",
    keys: mod("⌘R / ⌘⇧R", "Ctrl+R / Ctrl+Shift+R"),
    where: "keyboardShortcut.browser-reload.where",
    keywords: "keyboardShortcut.browser-reload.keywords",
  },
  {
    id: "browser-history",
    title: "keyboardShortcut.browser-history.title",
    keys: mod("⌘[ / ⌘]", "Ctrl+[ / Ctrl+]"),
    where: "keyboardShortcut.browser-history.where",
    keywords: "keyboardShortcut.browser-history.keywords",
  },
  {
    id: "browser-find",
    title: "keyboardShortcut.browser-find.title",
    keys: mod("⌘F / ⌘G / ⌘⇧G", "Ctrl+F / Ctrl+G / Ctrl+Shift+G"),
    where: "keyboardShortcut.browser-find.where",
    keywords: "keyboardShortcut.browser-find.keywords",
  },
  {
    id: "browser-zoom",
    title: "keyboardShortcut.browser-zoom.title",
    keys: mod("⌘= / ⌘- / ⌘0", "Ctrl+= / Ctrl+- / Ctrl+0"),
    where: "keyboardShortcut.browser-zoom.where",
  },

  // Panels and viewers
  {
    id: "inbox-move",
    title: "keyboardShortcut.inbox-move.title",
    keys: same("J / K"),
    where: "keyboardShortcut.inbox-move.where",
    keywords: "keyboardShortcut.inbox-move.keywords",
  },
  {
    id: "inbox-archive",
    title: "keyboardShortcut.inbox-archive.title",
    keys: same("E"),
    where: "keyboardShortcut.inbox-archive.where",
  },
  {
    id: "inbox-trash",
    title: "keyboardShortcut.inbox-trash.title",
    keys: same("#"),
    where: "keyboardShortcut.inbox-trash.where",
  },
  {
    id: "inbox-draft",
    title: "keyboardShortcut.inbox-draft.title",
    keys: same("D"),
    where: "keyboardShortcut.inbox-draft.where",
  },
  {
    id: "video-play",
    title: "keyboardShortcut.video-play.title",
    keys: same("Space / K"),
    where: "keyboardShortcut.video-play.where",
  },
  {
    id: "video-seek",
    title: "keyboardShortcut.video-seek.title",
    keys: same("J / L, ← / →"),
    where: "keyboardShortcut.video-seek.where",
  },
  {
    id: "video-volume",
    title: "keyboardShortcut.video-volume.title",
    keys: same("↑ / ↓"),
    where: "keyboardShortcut.video-volume.where",
  },
  {
    id: "video-frame",
    title: "keyboardShortcut.video-frame.title",
    keys: same(", / ."),
    where: "keyboardShortcut.video-frame.where",
  },
  {
    id: "video-toggles",
    title: "keyboardShortcut.video-toggles.title",
    keys: same("M / F / R"),
    where: "keyboardShortcut.video-toggles.where",
  },
  {
    id: "image-zoom",
    title: "keyboardShortcut.image-zoom.title",
    keys: same("+ / - / 0"),
    where: "keyboardShortcut.image-zoom.where",
  },
  {
    id: "slides-step",
    title: "keyboardShortcut.slides-step.title",
    keys: same("← / →"),
    where: "keyboardShortcut.slides-step.where",
  },
  {
    id: "canvas-keys",
    title: "keyboardShortcut.canvas-keys.title",
    keys: same("R / P / C / S / H / L"),
    where: "keyboardShortcut.canvas-keys.where",
  },
];

/**
 * The shortcut list for this platform. Mac-only shortcuts are left out elsewhere.
 * When the language has its own copy, titles, places and keywords come from it;
 * keywords are merged with the English ones so search works in both languages.
 */
export function buildKeyboardShortcuts(
  isMac: boolean,
  language: SupportedLanguage = "en",
): CommandMenuShortcutSpec[] {
  return SHORTCUTS.flatMap(({ keys, title, where, keywords, ...rest }) => {
    const shown = isMac ? keys.mac : keys.other;
    if (!shown) return [];
    return [
      {
        ...rest,
        keys: shown,
        title: translate(language, title),
        where: translate(language, where),
        ...(keywords ? { keywords: translateList(language, keywords) } : {}),
      },
    ];
  });
}

/**
 * True for Cmd/Ctrl+/: open the menu on the Shortcuts scope. Shift may be held, since some
 * layouts need it to type "/"; the key itself must be "/".
 */
export function isShortcutListShortcut(event: KeyChord): boolean {
  return (event.metaKey || event.ctrlKey) && !event.altKey && event.key === "/";
}

/** True for Cmd/Ctrl+Shift+U: the next session that needs you. */
export function isNextAttentionShortcut(event: KeyChord, isMac: boolean): boolean {
  const primary = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  return primary && event.shiftKey && !event.altKey && event.code === "KeyU";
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
 * built-in browser's keys, which never use Option/Alt or Ctrl+Shift+W.
 */
export function sessionTabShortcutFromEvent(
  event: KeyChord,
  isMac: boolean,
): SessionTabShortcut | null {
  if (isMac) {
    if (!event.metaKey || !event.altKey || event.ctrlKey || event.shiftKey) return null;
    if (event.code === "ArrowRight") return { type: "next" };
    if (event.code === "ArrowLeft") return { type: "previous" };
    if (event.code === "KeyW") return { type: "close" };
  } else {
    if (!event.ctrlKey || event.metaKey || event.altKey) return null;
    if (!event.shiftKey && event.key === "PageDown") return { type: "next" };
    if (!event.shiftKey && event.key === "PageUp") return { type: "previous" };
    if (!event.shiftKey) return null;
    if (event.code === "KeyW") return { type: "close" };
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
