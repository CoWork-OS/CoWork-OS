/** A publication byline next to its date. The capture is the provider's displayed date. */
export const PUBLICATION_DATE_CUE =
  /\b(?:published|posted|publication date|date published|last updated)\s*[:–—-]?\s*(?:on\s+)?(20\d{2}-\d{2}-\d{2}|[A-Za-z]+\s+\d{1,2},?\s+20\d{2}|\d{1,2}[/-]\d{1,2}[/-]20\d{2}|today\b|yesterday\b|\d+\s*(?:minutes?|mins?|hours?|hrs?|days?|weeks?|wks?|months?|mos?|years?|yrs?)\s+ago\b)/i;

/** Evaluated on the same document as get_content. Return only the short, visible byline. */
export const PAGE_PUBLICATION_LABEL_EXPRESSION = `(() => {
  const body = document.body;
  const cue = ${PUBLICATION_DATE_CUE};
  if (!body || !cue.test((body.innerText || "").slice(0, 12000))) return null;
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  let text = "";
  let node;
  for (let visited = 0; visited < 6000 && text.length < 12000 && (node = walker.nextNode()); visited++) {
    const parent = node.parentElement;
    if (!parent || !parent.checkVisibility({ visibilityProperty: true })) continue;
    if (parent.closest('a[href], [role="link"], button, script, style, template')) {
      text += "|";
    } else {
      text += " " + (node.nodeValue || "").slice(0, 12000 - text.length);
    }
  }
  return cue.exec(text)?.[0].replace(/\\s+/g, " ").trim() || null;
})()`;

/** Camofox returns Playwright's indented ARIA snapshot, including link names and children. */
export function unlinkedAriaSnapshotText(snapshot: string): string {
  const text: string[] = [];
  let skippedIndent = -1;
  for (const line of snapshot.slice(0, 12000).split("\n")) {
    const row = /^(\s*)-\s+([\w/]+)\b(.*)/.exec(line);
    if (!row) continue;
    const [, indent, role, content] = row;
    if (skippedIndent >= 0 && indent.length > skippedIndent) continue;
    skippedIndent = -1;
    if (/^(?:link|iframe|button)$/i.test(role)) {
      skippedIndent = indent.length;
      text.push("|");
    } else if (
      !content.trimEnd().endsWith(":") &&
      /^(?:text|statictext|paragraph|heading|time|generic)$/i.test(role)
    ) {
      text.push(content.replace(/^[:\s"]+|[\s"]+$/g, ""));
    }
  }
  return text.join("\n");
}
