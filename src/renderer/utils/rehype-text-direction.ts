import { hasRightToLeftText, textDirection, type TextDirection } from "./text-direction";

/** The parts of an HTML syntax tree node that this plugin reads or writes. */
type HtmlNode = {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HtmlNode[];
};

const PROSE = /^(?:p|h[1-6]|th|td)$/;
const CONTAINER = /^(?:ul|ol|blockquote|table)$/;
/** Text in these isn't part of the sentence, or belongs to an item of its own. */
const NOT_PROSE = new Set(["code", "pre", "ul", "ol", "table"]);

function textOf(node: HtmlNode): string {
  if (node.type === "text") return node.value ?? "";
  return (node.children ?? [])
    .map((child) => (NOT_PROSE.has(child.tagName ?? "") ? " " : textOf(child)))
    .join("");
}

/** The text of each item, row cell or paragraph a container lays out. */
function partsOf(container: HtmlNode): string[] {
  const parts: string[] = [];
  const visit = (node: HtmlNode) => {
    for (const child of node.children ?? []) {
      const tag = child.tagName ?? "";
      if (tag === "li" || PROSE.test(tag)) parts.push(textOf(child));
      else if (!NOT_PROSE.has(tag) || container.tagName === "blockquote") visit(child);
    }
  };
  visit(container);
  return parts;
}

/** Most parts decide, so one item in another language doesn't turn the list round. */
function containerDirection(container: HtmlNode): TextDirection | null {
  const directions = partsOf(container)
    .map(textDirection)
    .filter((direction) => direction !== null);
  if (directions.length === 0) return null;
  const rtl = directions.filter((direction) => direction === "rtl").length;
  const ltr = directions.length - rtl;
  return rtl === ltr ? directions[0] : rtl > ltr ? "rtl" : "ltr";
}

function addClasses(node: HtmlNode, names: string[]): void {
  const properties = (node.properties ??= {});
  const current = properties.className;
  properties.className = [...(Array.isArray(current) ? current : []), ...names];
}

/**
 * Lays out Arabic, Hebrew, Persian and Urdu from right to left. A paragraph, list, quote or table
 * gets `dir` when it reads the other way from what is around it. An item or cell that differs from
 * its list or table gets a class instead: its words read their own way, but it stays by its marker.
 */
export function rehypeTextDirection() {
  return (tree: HtmlNode, file: unknown) => {
    if (!hasRightToLeftText(String(file))) return;
    const visit = (parent: HtmlNode, around: TextDirection, inContainer: boolean) => {
      for (const node of parent.children ?? []) {
        const tag = node.tagName ?? "";
        if (tag === "pre" || tag === "code") continue;
        if (CONTAINER.test(tag)) {
          const direction = containerDirection(node) ?? around;
          if (direction !== around) (node.properties ??= {}).dir = direction;
          visit(node, direction, tag !== "blockquote");
          continue;
        }
        if (tag === "li" || PROSE.test(tag)) {
          const direction = textDirection(textOf(node)) ?? around;
          if (direction !== around) {
            if (inContainer)
              addClasses(node, [
                "text-own-direction",
                ...(around === "rtl" ? ["text-in-right-to-left"] : []),
              ]);
            else (node.properties ??= {}).dir = direction;
          }
        }
        visit(node, around, inContainer);
      }
    };
    visit(tree, "ltr", false);
  };
}
