/**
 * Parsing of linked notes (docs/linked-memory-design.md §2.2): a Markdown note becomes
 * searchable sections, one per heading, long sections split at paragraph boundaries.
 * Front matter `title`, `tags` and `aliases` join every section's search text, so a note is
 * found by its aliases. Obsidian syntax is read as text: `[[target|label]]` becomes `label`,
 * `![[embed]]` becomes `embed`, `%%comments%%` are dropped. Pure: no fs or service imports.
 */

/** Longest section kept as one piece (characters). */
export const LINKED_SECTION_MAX_CHARS = 1800;
/** Sections kept per note; the rest of a very long note is not indexed. */
export const LINKED_SECTIONS_PER_NOTE = 60;

export interface LinkedNoteSection {
  /** 0-based position in the note. */
  index: number;
  /** The heading path (`Note title › Heading › Subheading`). */
  title: string;
  /** Section text as written, minus front matter and comments. */
  text: string;
  /** 1-based line of the section's first line in the file. */
  line: number;
  /** Text matched against queries: title, tags, aliases and the section text. */
  searchText: string;
}

export interface ParsedLinkedNote {
  title: string;
  tags: string[];
  aliases: string[];
  sections: LinkedNoteSection[];
}

interface FrontMatter {
  title?: string;
  tags: string[];
  aliases: string[];
  /** Lines the front matter took, including its fences. */
  lineCount: number;
}

function unquote(value: string): string {
  const trimmed = value.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

/** `[a, b]`, `a, b` or `a` as a list. */
function inlineList(value: string): string[] {
  const trimmed = value.trim();
  const body = trimmed.startsWith("[") && trimmed.endsWith("]") ? trimmed.slice(1, -1) : trimmed;
  return body
    .split(",")
    .map((item) => unquote(item).replace(/^#/, ""))
    .filter(Boolean);
}

/**
 * The small subset of YAML front matter notes use: `key: value`, `key: [a, b]` and block
 * lists (`key:` then `- a` lines). Anything else is ignored rather than misread.
 */
export function parseFrontMatter(lines: string[]): FrontMatter {
  const empty: FrontMatter = { tags: [], aliases: [], lineCount: 0 };
  if (lines[0]?.trim() !== "---") return empty;
  const end = lines.findIndex((line, index) => index > 0 && /^(---|\.\.\.)\s*$/.test(line));
  if (end < 0 || end > 200) return empty;
  const result: FrontMatter = { tags: [], aliases: [], lineCount: end + 1 };
  let listKey: "tags" | "aliases" | null = null;
  for (const line of lines.slice(1, end)) {
    const item = /^\s*-\s+(.*)$/.exec(line);
    if (item && listKey) {
      const value = unquote(item[1]).replace(/^#/, "");
      if (value) result[listKey].push(value);
      continue;
    }
    const pair = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line);
    listKey = null;
    if (!pair) continue;
    const key = pair[1].toLowerCase();
    const value = pair[2];
    if (key === "title") {
      const title = unquote(value);
      if (title) result.title = title;
    } else if (key === "tags" || key === "tag" || key === "aliases" || key === "alias") {
      const target = key.startsWith("tag") ? "tags" : "aliases";
      if (value.trim()) result[target].push(...inlineList(value));
      else listKey = target;
    }
  }
  result.tags = [...new Set(result.tags)].slice(0, 30);
  result.aliases = [...new Set(result.aliases)].slice(0, 30);
  return result;
}

/** Obsidian links and embeds as their visible text; comments removed. */
export function plainLinkText(text: string): string {
  return text
    .replace(/%%[\s\S]*?%%/g, "")
    .replace(/!?\[\[([^\]|#]*)(?:#[^\]|]*)?\|([^\]]+)\]\]/g, "$2")
    .replace(/!?\[\[([^\]|#]*)(#[^\]|]*)?\]\]/g, (_match, target: string, heading?: string) => {
      const name = target.trim().split("/").pop() ?? "";
      const anchor = heading ? heading.slice(1).replace(/^\^/, "").trim() : "";
      return [name.replace(/\.md$/i, ""), anchor].filter(Boolean).join(" › ");
    });
}

/** The note's title: front matter, else the first `# ` heading, else the file name. */
function noteTitle(fileName: string, frontMatter: FrontMatter, lines: string[]): string {
  if (frontMatter.title) return frontMatter.title;
  const h1 = lines.find((line) => /^#\s+\S/.test(line));
  if (h1) return plainLinkText(h1.replace(/^#\s+/, "")).trim();
  return fileName.replace(/\.(md|markdown|txt)$/i, "");
}

/** Split long text at blank lines (or hard at the limit), keeping line numbers. */
function splitLong(text: string, firstLine: number): Array<{ text: string; line: number }> {
  if (text.length <= LINKED_SECTION_MAX_CHARS) return [{ text, line: firstLine }];
  const lines = text.split("\n");
  const parts: Array<{ text: string; line: number }> = [];
  let buffer: string[] = [];
  let bufferStart = firstLine;
  let size = 0;
  const flush = () => {
    const body = buffer.join("\n").trim();
    if (body) parts.push({ text: body, line: bufferStart });
    buffer = [];
    size = 0;
  };
  lines.forEach((line, offset) => {
    if (buffer.length === 0) bufferStart = firstLine + offset;
    const atBoundary = line.trim() === "" && size >= LINKED_SECTION_MAX_CHARS * 0.6;
    if (size + line.length + 1 > LINKED_SECTION_MAX_CHARS || atBoundary) {
      flush();
      if (line.trim() === "") return;
      bufferStart = firstLine + offset;
    }
    // A single line longer than the limit is cut.
    const piece =
      line.length > LINKED_SECTION_MAX_CHARS ? line.slice(0, LINKED_SECTION_MAX_CHARS) : line;
    buffer.push(piece);
    size += piece.length + 1;
  });
  flush();
  return parts;
}

/** A note as searchable sections. `fileName` is the base name, used when there is no title. */
export function parseLinkedNote(fileName: string, raw: string): ParsedLinkedNote {
  const lines = String(raw || "")
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .split("\n");
  const frontMatter = parseFrontMatter(lines);
  const body = lines.slice(frontMatter.lineCount);
  const title = noteTitle(fileName, frontMatter, body);
  const meta = [
    frontMatter.aliases.length ? `aliases: ${frontMatter.aliases.join(", ")}` : "",
    frontMatter.tags.length ? `tags: ${frontMatter.tags.map((tag) => `#${tag}`).join(" ")}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const sections: LinkedNoteSection[] = [];
  const headingPath: string[] = [];
  let buffer: string[] = [];
  let bufferLine = frontMatter.lineCount + 1;
  let inFence = false;

  const pushSection = () => {
    const text = plainLinkText(buffer.join("\n")).trim();
    buffer = [];
    if (!text) return;
    const sectionTitle = [
      title,
      ...headingPath.filter((heading) => Boolean(heading) && heading !== title),
    ].join(" › ");
    for (const part of splitLong(text, bufferLine)) {
      if (sections.length >= LINKED_SECTIONS_PER_NOTE) return;
      sections.push({
        index: sections.length,
        title: sectionTitle,
        text: part.text,
        line: part.line,
        searchText: [sectionTitle, meta, part.text].filter(Boolean).join("\n"),
      });
    }
  };

  body.forEach((line, offset) => {
    const lineNumber = frontMatter.lineCount + offset + 1;
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    const heading = inFence ? null : /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) {
      pushSection();
      const depth = heading[1].length;
      headingPath.length = Math.max(0, depth - 1);
      headingPath[depth - 1] = plainLinkText(heading[2]).trim();
      bufferLine = lineNumber;
      buffer.push(line);
      return;
    }
    if (buffer.length === 0) bufferLine = lineNumber;
    buffer.push(line);
  });
  pushSection();

  // A note with only front matter is still findable by its title, tags and aliases.
  if (sections.length === 0 && (meta || title)) {
    sections.push({
      index: 0,
      title,
      text: title,
      line: 1,
      searchText: [title, meta].filter(Boolean).join("\n"),
    });
  }
  return { title, tags: frontMatter.tags, aliases: frontMatter.aliases, sections };
}
