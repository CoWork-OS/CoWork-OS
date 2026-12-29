import { splitMarkdownFences } from "./markdown-fences";

// Private-use characters stand in for text that must not be read as markdown.
const HOLD_START = String.fromCharCode(0xe000);
const HOLD_END = String.fromCharCode(0xe001);
const HELD_PATTERN = new RegExp(`${HOLD_START}(\\d+)${HOLD_END}`, "g");

/** Far more than a notification shows; some patterns below are slow on very long text. */
const MAX_SOURCE_LENGTH = 4_000;

/** The code inside a fence, without the fence lines. */
function fenceContent(block: string): string {
  const lines = block.split("\n").slice(1);
  // The closing fence, which a shortened message can cut in half.
  if (lines.length > 0 && /^[ \t>]*[`~]+(?:…|\.{3})?\s*$/.test(lines[lines.length - 1]))
    lines.pop();
  return lines.join("\n");
}

function plainLine(line: string): string | null {
  // Rules, heading underlines and the row under a table's header.
  if (/^\s{0,3}(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,}|=+\s*)$/.test(line)) return null;
  if (/^(?=.*\|)(?=.*-)[\s:|-]+(?:…|\.{3})?$/.test(line)) return null;

  const text = line
    .replace(/^\s{0,3}(?:>\s?)+/, "")
    .replace(/^\s{0,3}#{1,6}\s+(.*?)(?:\s+#+)?\s*$/, "$1")
    .replace(/^(\s*)[-*+]\s+\[ \]\s+/, "$1☐ ")
    .replace(/^(\s*)[-*+]\s+\[[xX]\]\s+/, "$1☑ ")
    .replace(/^(\s*)[-*+]\s+/, "$1• ");
  if (!/^\s*\|.*\S/.test(text)) return text;
  return text
    .split("|")
    .map((cell) => cell.trim())
    .filter(Boolean)
    .join(" · ");
}

/**
 * Markers left open because the message was shortened in the middle of them. Underscores stay:
 * a cut name (`__init…`) looks the same as cut bold text.
 */
function closeShortenedMarkers(text: string): string {
  if (!/(?:…|\.{3})$/.test(text)) return text;
  return text
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*$/, "$1…")
    .replace(/\s*[*`~]+(…|\.{3})$/, "$1")
    .replace(/(?<=^|[\s([{"'])(\*{1,3}|`+|~~)(?=[^\s*`~_./\\][^\n]*$)(?![^\n]*\1)/, "");
}

function plainProse(prose: string): string {
  const held: string[] = [];
  const hold = (value: string): string => `${HOLD_START}${held.push(value) - 1}${HOLD_END}`;

  const lines = prose
    .replace(/(?<!`)(`+)(?!`)([^\n]*?[^`\n])\1(?!`)/g, (_match, _ticks, code: string) =>
      hold(code.trim()),
    )
    .replace(/\\([*_`~#|[\]<>])/g, (_match, char: string) => hold(char))
    .split("\n")
    .map(plainLine)
    .filter((line): line is string => line !== null);

  const text = lines
    .join("\n")
    // A backslash at the end of a line is a line break.
    .replace(/\\$/gm, "")
    .replace(/!\[([^\]\n]*)\]\((?:[^()\n]|\([^()\n]*\))*\)/g, "$1")
    .replace(/\[([^\]\n]*)\]\((?:[^()\n]|\([^()\n]*\))*\)/g, "$1")
    .replace(/<((?:https?:\/\/|mailto:)[^\s>]+)>/g, "$1")
    // A star or underscore beside a slash belongs to a path or a glob (`src/**/*.ts`).
    .replace(/(?<![/\\])\*\*(?=[^\s*/])((?:(?!\n\s*\n)[\s\S])*?[^\s*/])\*\*/g, "$1")
    .replace(/~~(?=\S)([^\n]*?\S)~~/g, "$1")
    .replace(
      /(?<![\p{L}\p{N}*/\\])\*(?=[^\s*])([^*\n]*[^\s*])\*(?![\p{L}\p{N}*/\\]|\.[\p{L}\p{N}])/gu,
      "$1",
    )
    // One word in double underscores is a name such as __init__, not bold text.
    .replace(
      /(?<![\p{L}\p{N}_/\\])__([^_\n]*[^\p{L}\p{N}_\n][^_\n]*)__(?![\p{L}\p{N}_/\\])/gu,
      "$1",
    )
    .replace(/(?<![\p{L}\p{N}_/\\])_(?=[^\s_])([^_\n]*[^\s_])_(?![\p{L}\p{N}_/\\])/gu, "$1");

  return closeShortenedMarkers(text.trimEnd()).replace(
    HELD_PATTERN,
    (_match, index: string) => held[Number(index)] ?? "",
  );
}

/**
 * Markdown as compact plain text, for places that draw text exactly as given, such as system
 * notifications. Markers go, their text stays, lists get bullets, table rows become one line
 * each and blank lines are dropped. Code keeps every character. Very long text is shortened.
 */
export function markdownToPlainText(markdown: string): string {
  const full = String(markdown || "").trim();
  const source =
    full.length > MAX_SOURCE_LENGTH ? `${full.slice(0, MAX_SOURCE_LENGTH).trimEnd()}…` : full;
  return splitMarkdownFences(source.replace(/\r\n?/g, "\n"))
    .map((part) => (part.language === undefined ? plainProse(part.text) : fenceContent(part.text)))
    .join("\n")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{2,}/g, "\n")
    .trim();
}
