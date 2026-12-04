/**
 * Reference examples for a bot: a few pieces of finished work the user wants it to match (a
 * weekly update, a reply, a report). Its tasks see them as examples of structure, length and
 * tone, so the first result already looks like the user's own work.
 */

export const BOT_EXAMPLES_MAX = 5;
export const BOT_EXAMPLES_SUGGESTED = 3;
export const BOT_EXAMPLE_MAX_TEXT_LENGTH = 6_000;
export const BOT_EXAMPLE_MAX_TITLE_LENGTH = 80;
export const BOT_EXAMPLE_MAX_NOTE_LENGTH = 300;
/** Largest file an example may be imported from (bytes). */
export const BOT_EXAMPLE_MAX_IMPORT_BYTES = 10 * 1024 * 1024;

export interface BotExample {
  id: string;
  /** Short name shown in the list, like "Weekly metrics update". */
  title: string;
  /** The example itself, as plain text. */
  text: string;
  /** What to take from it, in the user's words ("keep it this short"). */
  note?: string;
  /** File name it was imported from, when it came from a file. */
  sourceName?: string;
  addedAt: number;
}

/** An example as the renderer edits and saves it; ids are kept, new ones get one in main. */
export interface BotExampleDraft {
  id?: string;
  title: string;
  text: string;
  note?: string;
  sourceName?: string;
}

export interface BotExampleImportResult {
  /** Null when the user cancelled the picker. */
  draft: BotExampleDraft | null;
  /** True when the text was cut to fit the size limit. */
  truncated?: boolean;
  error?: string;
}

/** File types an example can be imported from. */
export const BOT_EXAMPLE_IMPORT_EXTENSIONS = [
  "txt",
  "md",
  "markdown",
  "html",
  "htm",
  "csv",
  "json",
  "eml",
  "pdf",
  "docx",
] as const;

/** A title from the first meaningful line of an example, for imports and untitled pastes. */
export function suggestBotExampleTitle(text: string, fallback = "Example"): string {
  const line = text
    .split(/\r?\n/)
    .map((value) => value.replace(/^[#>*\-\s]+/, "").trim())
    .find((value) => value.length > 0);
  if (!line) return fallback;
  return line.length > BOT_EXAMPLE_MAX_TITLE_LENGTH
    ? `${line.slice(0, BOT_EXAMPLE_MAX_TITLE_LENGTH - 1).trimEnd()}…`
    : line;
}
