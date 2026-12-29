import { MessageSquarePlus } from "lucide-react";

type SelectionLine = { start: number; end: number; removed: boolean };
type Reference = { path: string; pending: boolean; checkpoint?: string; lines?: SelectionLine };
export type ReferenceAction = (reference: Reference) => void;

/** File names may contain punctuation and newlines. Keep a single literal, bounded
 * reference in the draft and never paste source or other text from the clipboard. */
export function fileReference(input: Reference, head: string, revision: string) {
  const { path, pending, checkpoint, lines } = input;
  const version = checkpoint
    ? "commit " + checkpoint.slice(0, 8)
    : pending
      ? (revision ? "pending " + revision.slice(0, 8) + " on " : "project edits against ") +
        head.slice(0, 8)
      : "branch at " + head.slice(0, 8);
  const position = lines
    ? (lines.removed ? " before removal" : "") +
      ":" +
      lines.start +
      (lines.end > lines.start ? "-" + lines.end : "")
    : "";
  return JSON.stringify(path) + position + " (" + version + ")";
}

export function selectedLines(button: HTMLElement): SelectionLine | undefined {
  const area = button.closest("details")?.querySelector(".br-code");
  const selection = window.getSelection();
  if (!area || !selection?.rangeCount || selection.isCollapsed) return;
  const range = selection.getRangeAt(0);
  if (!area.contains(range.commonAncestorContainer)) return;
  const after: number[] = [];
  const before: number[] = [];
  // Only actual code lines count. Search highlights and diff headers have no coordinates.
  for (const node of area.querySelectorAll<HTMLElement>(".br-line code")) {
    if (!range.intersectsNode(node)) continue;
    if (node.dataset.after) after.push(Number(node.dataset.after));
    if (node.dataset.before) before.push(Number(node.dataset.before));
  }
  const numbers = (after.length ? after : before).filter((n) => Number.isSafeInteger(n) && n > 0);
  if (numbers.length)
    return { start: numbers[0], end: numbers[numbers.length - 1], removed: after.length === 0 };
}

export function FileReferenceButton({
  path,
  pending,
  checkpoint,
  onReference,
}: Omit<Reference, "lines"> & { onReference: ReferenceAction }) {
  return (
    <button
      type="button"
      className="br-review-file"
      title="Add this file or its selected lines to your draft"
      aria-label={"Reference " + path + " in your draft"}
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onReference({ path, pending, checkpoint, lines: selectedLines(event.currentTarget) });
      }}
    >
      <MessageSquarePlus aria-hidden="true" size={13} /> Reference
    </button>
  );
}
