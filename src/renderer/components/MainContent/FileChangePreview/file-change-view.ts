import type {
  ApprovalDraftPresentation,
  InlineApprovalDraftPresentation,
} from "../../../../shared/approval-draft-presentation";
import { buildLineDiff, type DiffRow } from "../../../../shared/line-diff";
import type { RequestUserInputFileChange } from "../../../../shared/types";

/** One file of an approval, ready to draw. */
export interface FileChangeView {
  path: string;
  target: string;
  rows: DiffRow[];
  /** The size of the change in a few words: "+2 −1", "New file · 10 lines". */
  size: string;
  /** What the lines alone don't tell. */
  notes: string[];
}

const plain = (text: string) => text.replace(/\r\n?/g, "\n");
const closed = (text: string) => (text && !text.endsWith("\n") ? `${text}\n` : text);
const lines = (count: number) => `${count.toLocaleString()} ${count === 1 ? "line" : "lines"}`;

type Draft = ApprovalDraftPresentation | undefined;
type Previews = InlineApprovalDraftPresentation["previews"];

/** The file as it is now, as far as the copy captured for this request tells. */
function currentFile(
  target: string,
  draft: Draft,
  previews: Previews,
): { state: "missing" | "unknown" } | { state: "present"; text?: string } {
  const file =
    draft?.state === "bound" ? draft.files.find((entry) => entry.reference === target) : undefined;
  if (!file) return { state: "unknown" };
  if (file.status === "missing") return { state: "missing" };
  const preview = previews.find(
    (entry) => entry.reference === target && entry.sha256 === file.sha256,
  );
  return { state: "present", ...(preview && !preview.truncated ? { text: preview.text } : {}) };
}

/**
 * The changes of an approval line by line, or null when one of them can't be compared: the card
 * then shows the plain text. A file that is written whole is compared with the copy captured for
 * the request, so only what differs stands out.
 */
export function describeFileChanges(
  changes: readonly RequestUserInputFileChange[],
  draft: Draft,
  previews: Previews,
): FileChangeView[] | null {
  const views: FileChangeView[] = [];
  for (const change of changes) {
    const current = currentFile(change.target, draft, previews);
    const captured = current.state === "present" ? current.text : undefined;
    const whole = change.before === undefined;
    const before = change.before ?? captured ?? "";
    const diff = buildLineDiff(closed(plain(before)), closed(plain(change.after)));
    if (!diff) return null;

    const notes: string[] = [];
    if (change.everyMatch) notes.push("Every match in the file is replaced.");
    if (whole && current.state === "present" && captured === undefined) {
      notes.push("Replaces the whole file. What is in it now can't be shown here.");
    }
    if (whole && draft && current.state === "unknown") {
      notes.push("Replaces the file if there is one already.");
    }
    if (before && change.after) {
      if (before.includes("\r\n") !== change.after.includes("\r\n")) {
        notes.push("The line endings change too.");
      }
      if (before.endsWith("\n") !== change.after.endsWith("\n")) {
        notes.push(
          change.after.endsWith("\n")
            ? "Adds a line break at the end."
            : "Removes the line break at the end.",
        );
      }
    }
    // Nothing would show that the text differs, so the plain text has to.
    if (diff.hunks.length === 0 && change.after && notes.length === 0 && before !== change.after) {
      return null;
    }

    const added = diff.hunks.reduce((sum, hunk) => sum + hunk.added.length, 0);
    const removed = diff.hunks.reduce((sum, hunk) => sum + hunk.removed.length, 0);
    const compared = !whole || captured !== undefined;
    const counts = [
      added && `+${added.toLocaleString()}`,
      removed && `−${removed.toLocaleString()}`,
    ]
      .filter(Boolean)
      .join(" ");
    views.push({
      path: change.path,
      target: change.target,
      rows: diff.rows,
      size: compared
        ? counts || (diff.hunks.length === 0 && before === change.after ? "No change" : "")
        : change.after === ""
          ? current.state === "missing"
            ? "New empty file"
            : "Empty file"
          : `${current.state === "missing" ? "New file · " : ""}${lines(added)}`,
      notes,
    });
  }
  return views;
}
