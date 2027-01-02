import { countLineChanges } from "../../../shared/line-change-stats";

const HOW_TO_REPLACE = "call write_file again with replace_existing: true";

/**
 * Whether a failed write is this guard's refusal: a question back to the agent, which neither
 * shows a broken tool nor leaves a change undone.
 */
export function isExistingFileRefusal(error: unknown): boolean {
  return String(error ?? "").includes(HOW_TO_REPLACE);
}

/** Below this a file is a value more than a text, and changing it replaces every line. */
const MIN_LINES = 3;

export interface ExistingFileReplacement {
  /** Path as the agent wrote it, for the message. */
  path: string;
  /** What the file holds now, or null when it is too large to compare by line. */
  previousContent: string | null;
  previousSize: number;
  content: string;
}

/**
 * The refusal for a write that would drop most of a file this task did not make, or null.
 *
 * Asked for a summary of notes.txt, an agent can write the summary over notes.txt. Its tool call
 * looks like any other write, so it is stopped once and told how to say that it means it.
 */
export function describeExistingFileLoss(write: ExistingFileReplacement): string | null {
  const { previousContent, previousSize, content } = write;
  let lost: string;
  if (previousContent === null) {
    if (Buffer.byteLength(content, "utf8") * 2 >= previousSize) return null;
    lost = `most of its ${previousSize} bytes`;
  } else {
    const total = countLineChanges("", previousContent).added;
    const { removed } = countLineChanges(previousContent, content);
    if (total < MIN_LINES || removed * 2 <= total) return null;
    lost = `${removed} of its ${total} lines`;
  }
  return (
    `"${write.path}" already exists and this task did not create it. This write would remove ${lost}, so nothing was written. ` +
    "To save a result, use a new file name. To change part of the file, use edit_file. " +
    `If the user asked for this file itself to be rewritten, ${HOW_TO_REPLACE}.`
  );
}
