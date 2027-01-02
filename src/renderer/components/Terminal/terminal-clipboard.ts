import type { Terminal } from "@xterm/xterm";

type Chord = Pick<KeyboardEvent, "code" | "key" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">;

export interface TerminalPlatform {
  isMac: boolean;
  isWindows: boolean;
}

/** The letter of the key, also on a keyboard whose layout has no Latin letters. */
function letter(event: Chord): string {
  const key = event.key.toLowerCase();
  return /^[a-z]$/.test(key) ? key : (/^Key([A-Z])$/.exec(event.code)?.[1]?.toLowerCase() ?? "");
}

/**
 * What a key does with the clipboard, or null when it belongs to the program in the terminal.
 * On a Mac, Command+C and Command+V are free, so nothing changes there. Elsewhere Ctrl+C copies
 * only what is selected and otherwise still interrupts. Ctrl+V stays with the program on Linux,
 * where shells and editors use it.
 */
export function terminalClipboardAction(
  event: Chord,
  hasSelection: boolean,
  { isMac, isWindows }: TerminalPlatform,
): "copy" | "paste" | null {
  if (isMac || !event.ctrlKey || event.altKey || event.metaKey) return null;
  const key = letter(event);
  if (key === "c" && (event.shiftKey || hasSelection)) return "copy";
  if (key === "v" && (event.shiftKey || isWindows)) return "paste";
  return null;
}

/** Ctrl+C, Ctrl+V and their Shift forms in a terminal on Windows and Linux. */
export function attachTerminalClipboard(
  terminal: Pick<
    Terminal,
    "attachCustomKeyEventHandler" | "hasSelection" | "getSelection" | "clearSelection"
  >,
  platform: TerminalPlatform,
  onError: () => void,
): void {
  let copied = false;
  terminal.attachCustomKeyEventHandler((event) => {
    if (event.type === "keydown") {
      // Holding Ctrl+C repeats it, and must not interrupt once the text is copied.
      if (event.repeat && copied) {
        event.preventDefault();
        return false;
      }
      copied = false;
    }
    const action = terminalClipboardAction(event, terminal.hasSelection(), platform);
    if (action === null) return true;
    // The browser pastes by itself once the terminal leaves the key alone.
    if (action === "paste" || event.type !== "keydown") return false;
    event.preventDefault();
    const text = terminal.getSelection();
    if (text) {
      void navigator.clipboard.writeText(text).catch(onError);
      // The next Ctrl+C interrupts again.
      terminal.clearSelection();
      copied = true;
    }
    return false;
  });
}
