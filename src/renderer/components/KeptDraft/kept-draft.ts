import type { ComposerDraft } from "../../../shared/composer-drafts";

const SHOWN_CHARACTERS = 240;

/** What the line above the message box says about a kept draft. */
export function describeKeptDraft(
  draft: Pick<ComposerDraft, "text" | "attachments" | "quotedAssistantMessage">,
): { text: string; files: string } {
  const text = draft.text.replace(/\s+/g, " ").trim();
  const count = draft.attachments.length;
  const files = count === 0 ? "" : count === 1 ? "1 file" : `${count} files`;
  if (text) return { text: text.slice(0, SHOWN_CHARACTERS), files };
  if (count) return { text: draft.attachments[0].name, files };
  return { text: draft.quotedAssistantMessage ? "A quoted answer" : "", files };
}

interface KeyPress {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  isComposing?: boolean;
  repeat?: boolean;
}

/** ⌘S on macOS, Ctrl+S elsewhere, in the message box. */
export function isKeepDraftChord(event: KeyPress, isMac: boolean): boolean {
  return (
    event.key.toLowerCase() === "s" &&
    (isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey) &&
    !event.shiftKey &&
    !event.altKey &&
    !event.isComposing
  );
}
