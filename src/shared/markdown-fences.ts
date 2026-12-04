interface MarkdownPart {
  text: string;
  language?: string;
}

/** A fence in a blockquote or list belongs to that container. An unclosed
 * fence stops when its container ends or when the stream ends. */
export function splitMarkdownFences(text: string): MarkdownPart[] {
  if (!text.includes("```") && !text.includes("~~~")) return [{ text }];
  const lines = text.split("\n");
  const parts: MarkdownPart[] = [];
  let proseStart = 0;
  for (let i = 0; i < lines.length; i++) {
    const open =
      /^((?:[ \t]*>[ \t]?)*)([ \t]*(?:(?:[-+*]|\d{1,9}[.)])[ \t]+)?)(`{3,}|~{3,})(.*)$/.exec(
        lines[i].replace(/\r$/, ""),
      );
    if (!open || (open[3][0] === "`" && open[4].includes("`"))) continue;

    if (i > proseStart) parts.push({ text: lines.slice(proseStart, i).join("\n") });
    const start = i;
    const quoteDepth = open[1].split(">").length - 1;
    const quotePrefix = new RegExp(`^(?:[ \\t]*>[ \\t]?){${quoteDepth}}`);
    const listIndent = /\S/.test(open[2]) ? open[2].length : 0;
    const close = new RegExp(`^[ \\t]*${open[3][0]}{${open[3].length},}[ \\t]*\\r?$`);
    while (i + 1 < lines.length) {
      const next = lines[i + 1];
      const prefix = next.match(quotePrefix);
      if (!prefix) break;
      const content = next.slice(prefix[0].length);
      if (listIndent && content.trim() && (content.match(/^[ \t]*/)?.[0].length ?? 0) < listIndent)
        break;
      i++;
      if (close.test(content)) break;
    }
    parts.push({
      text: lines.slice(start, i + 1).join("\n"),
      language: open[4].trim().split(/\s+/, 1)[0].toLowerCase(),
    });
    proseStart = i + 1;
  }
  if (proseStart < lines.length) parts.push({ text: lines.slice(proseStart).join("\n") });
  return parts;
}

export function transformOutsideFencedCode(
  text: string,
  transform: (prose: string) => string,
  transformFence?: (block: string, language: string) => string,
): string {
  return splitMarkdownFences(text)
    .map((part) => {
      if (part.language === undefined) return transform(part.text);
      return transformFence ? transformFence(part.text, part.language) : part.text;
    })
    .join("\n");
}
