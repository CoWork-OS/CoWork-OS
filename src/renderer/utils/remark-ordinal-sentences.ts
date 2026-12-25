/** The parts of a Markdown syntax tree node that this plugin reads or writes. */
type MarkdownNode = {
  type: string;
  value?: string;
  ordered?: boolean | null;
  start?: number | null;
  checked?: boolean | null;
  children?: MarkdownNode[];
  position?: { start: { offset?: number }; end: { offset?: number } };
};

function isOrderedList(node: MarkdownNode): boolean {
  return node.type === "list" && node.ordered === true;
}

/** The number and dot as written ("49."), or null for another marker such as "49)". */
function ordinalMarker(list: MarkdownNode, source: string): string | null {
  const offset = list.position?.start.offset;
  if (offset === undefined) return null;
  return /^\d{1,9}\.(?=[ \t])/.exec(source.slice(offset, offset + 11))?.[0] ?? null;
}

/** A code block or bullets between "1." and "2." split one list into several. */
function continuesAnotherList(list: MarkdownNode, siblings: MarkdownNode[]): boolean {
  const start = list.start ?? 1;
  return siblings.some((sibling) => {
    if (sibling === list || !isOrderedList(sibling)) return false;
    const siblingStart = sibling.start ?? 1;
    return siblingStart === start + 1 || siblingStart + (sibling.children?.length ?? 0) === start;
  });
}

function endsLikeSentence(paragraph: MarkdownNode, source: string): boolean {
  const end = paragraph.position?.end.offset;
  return end !== undefined && /[.!?…]["'”’)*_]*$/.test(source.slice(0, end).slice(-8));
}

function toSentence(
  list: MarkdownNode,
  siblings: MarkdownNode[],
  source: string,
): MarkdownNode | null {
  if (!isOrderedList(list) || list.children?.length !== 1) return null;
  const item = list.children[0];
  const paragraph = item.children?.[0];
  if (item.children?.length !== 1 || paragraph?.type !== "paragraph") return null;
  if (typeof item.checked === "boolean") return null;
  const marker = ordinalMarker(list, source);
  if (!marker || continuesAnotherList(list, siblings)) return null;

  // "1." also opens every list whose other items are still streaming in, so it needs more
  // evidence: a sentence that goes on in lowercase after the number and is finished.
  if ((list.start ?? 1) === 1) {
    const first = paragraph.children?.[0];
    if (first?.type !== "text" || !/^\p{Ll}/u.test(first.value ?? "")) return null;
    if (!endsLikeSentence(paragraph, source)) return null;
  }

  return {
    ...paragraph,
    children: [{ type: "text", value: `${marker} ` }, ...(paragraph.children ?? [])],
    position: list.position,
  };
}

/**
 * Shows a sentence that opens with an ordinal as a sentence. Turkish, German and other
 * languages write "49th frame" as "49. kare", which Markdown reads as item 49 of a list.
 *
 * Only a lone item of plain text changes. A list with two or more items stays a list whatever
 * number it starts at, and so does an item that continues another list or holds more blocks.
 */
export function remarkOrdinalSentences() {
  return (tree: MarkdownNode, file: { value: unknown }): void => {
    const source = String(file.value);
    const visit = (node: MarkdownNode): void => {
      const siblings = node.children;
      if (!siblings) return;
      node.children = siblings.map((child) => toSentence(child, siblings, source) ?? child);
      node.children.forEach(visit);
    };
    visit(tree);
  };
}
