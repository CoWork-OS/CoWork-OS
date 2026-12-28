import { useEffect, useState, type ReactNode } from "react";
import type { changedLines } from "./verdict";
type Lines = ReturnType<typeof changedLines>;
const grammars: Readonly<Record<string, string>> = {
  js: "javascript",
  jsx: "javascript",
  cjs: "javascript",
  mjs: "javascript",
  ts: "typescript",
  tsx: "typescript",
  cts: "typescript",
  mts: "typescript",
  py: "python",
  sql: "sql",
  json: "json",
  jsonl: "json",
  css: "css",
  html: "xml",
  xml: "xml",
  svg: "xml",
  yml: "yaml",
  yaml: "yaml",
  sh: "bash",
  bash: "bash",
  md: "markdown",
};

export function fileGrammar(path?: string) {
  const match = path?.match(/\.([a-z]+)$/i);
  if (!match) return;
  const extension = match[1].toLowerCase();
  if (Object.hasOwn(grammars, extension)) return grammars[extension];
}

/** Parse both sides separately to avoid coloring an added line as part of a
 * string or comment that only exists on the other side. Always show plain
 * source first. Never auto-detect a language from patch content. */
export function usePatchColors(lines: Lines, path?: string) {
  const language = fileGrammar(path);
  const [result, setResult] = useState<{
    lines: Lines;
    language: string;
    parts: Map<Lines[number], ReactNode>;
  }>();
  useEffect(() => {
    if (!language || !lines.length || lines.length > 800 || lines.some((l) => l.line.length > 1024))
      return;
    let active = true;
    void import("../HighlightedCode")
      .then(({ sourceTokens }) => {
        if (!active) return;
        const parts = new Map<Lines[number], ReactNode>();
        for (const side of ["before", "after"] as const) {
          const source = lines.filter((line) => !!line[side]);
          const tokens = sourceTokens(
            source.map((line) => line.line.slice(1)),
            language,
          );
          if (!tokens) continue;
          tokens.forEach((group, i) => {
            const line = source[i];
            if (!group.some((token) => token.style)) return;
            parts.set(
              line,
              <>
                {line.line[0]}
                {group.map((token, k) =>
                  token.style ? (
                    <span className={token.style} key={k}>
                      {token.text}
                    </span>
                  ) : (
                    token.text
                  ),
                )}
              </>,
            );
          });
        }
        if (parts.size) setResult({ lines, language, parts });
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [lines, language]);
  return result?.lines === lines && result.language === language ? result.parts : undefined;
}
