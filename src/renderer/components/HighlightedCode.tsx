import { useMemo } from "react";
import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import css from "highlight.js/lib/languages/css";
import diff from "highlight.js/lib/languages/diff";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import markdown from "highlight.js/lib/languages/markdown";
import plaintext from "highlight.js/lib/languages/plaintext";
import python from "highlight.js/lib/languages/python";
import shell from "highlight.js/lib/languages/shell";
import sql from "highlight.js/lib/languages/sql";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";

// Each grammar registers its own aliases. Registering them again as languages
// makes auto-detection parse unlabelled blocks once for every spelling.
hljs.registerLanguage("bash", bash);
hljs.registerLanguage("css", css);
hljs.registerLanguage("diff", diff);
hljs.registerLanguage("javascript", javascript);
hljs.registerLanguage("json", json);
hljs.registerLanguage("markdown", markdown);
hljs.registerLanguage("plaintext", plaintext);
hljs.registerLanguage("python", python);
hljs.registerLanguage("shell", shell);
// Preserve the existing shell-session rendering for sh instead of Bash's default alias.
hljs.registerAliases("sh", { languageName: "shell" });
hljs.registerLanguage("sql", sql);
hljs.registerLanguage("typescript", typescript);
hljs.registerLanguage("xml", xml);
hljs.registerLanguage("yaml", yaml);

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizeHighlightedHtml(html: string): string {
  if (!html) return "";
  if (typeof DOMParser === "undefined") {
    return escapeHtml(html);
  }

  const parser = new DOMParser();
  const parsed = parser.parseFromString(`<div>${html}</div>`, "text/html");
  const sourceRoot = parsed.body.firstElementChild;
  if (!sourceRoot) return "";

  const outputDoc = parser.parseFromString("<div></div>", "text/html");
  const outputRoot = outputDoc.body.firstElementChild as HTMLElement;

  const appendSanitized = (node: ChildNode, parent: HTMLElement): void => {
    if (node.nodeType === 3) {
      parent.appendChild(outputDoc.createTextNode(node.textContent || ""));
      return;
    }
    if (node.nodeType !== 1) return;

    const element = node as HTMLElement;
    const tag = element.tagName.toLowerCase();

    if (tag === "span") {
      const span = outputDoc.createElement("span");
      const classes = (element.getAttribute("class") || "")
        .split(/\s+/)
        .map((name) => name.trim())
        .filter((name) => /^hljs(?:-[a-z0-9_-]+)?$/i.test(name));
      if (classes.length > 0) {
        span.setAttribute("class", classes.join(" "));
      }
      for (const child of Array.from(element.childNodes)) {
        appendSanitized(child, span);
      }
      parent.appendChild(span);
      return;
    }

    if (tag === "br") {
      parent.appendChild(outputDoc.createElement("br"));
      return;
    }

    for (const child of Array.from(element.childNodes)) {
      appendSanitized(child, parent);
    }
  };

  for (const child of Array.from(sourceRoot.childNodes)) {
    appendSanitized(child, outputRoot);
  }

  return outputRoot.innerHTML;
}

function highlightCode(code: string, language?: string): string | null {
  if (!code) return null;
  if (language && hljs.getLanguage(language)) {
    try {
      return sanitizeHighlightedHtml(hljs.highlight(code, { language }).value);
    } catch {
      // Fall through to auto-detection.
    }
  }
  try {
    return sanitizeHighlightedHtml(hljs.highlightAuto(code).value);
  } catch {
    return null;
  }
}

export type SourceToken = { text: string; style?: string };

/** Highlight one small group of lines. Preserve text and rows exactly, including
 * indentation. Anything that doesn't round-trip is left as plain text in the diff. */
export function sourceTokens(lines: string[], language: string): SourceToken[][] | undefined {
  if (!lines.length || typeof DOMParser === "undefined" || !hljs.getLanguage(language)) return;
  const source = lines.join("\n");
  if (source.length > 48000 || lines.length > 800) return;
  try {
    const markup = sanitizeHighlightedHtml(hljs.highlight(source, { language }).value);
    const doc = new DOMParser().parseFromString("<div>" + markup + "</div>", "text/html");
    const root = doc.body.firstElementChild;
    if (!root || root.textContent !== source) return;
    const rows: SourceToken[][] = [[]];
    const walk = (node: Node, style?: string) => {
      if (node.nodeType === 3) {
        const parts = (node.textContent || "").split("\n");
        for (let i = 0; i < parts.length; i++) {
          if (i) rows.push([]);
          if (parts[i]) rows[rows.length - 1].push({ text: parts[i], style });
        }
        return;
      }
      const token = node.nodeType === 1 ? (node as Element).getAttribute("class") : null;
      for (const child of Array.from(node.childNodes)) walk(child, token || style);
    };
    walk(root);
    if (
      rows.length === lines.length &&
      rows.every((tokens, i) => tokens.map((t) => t.text).join("") === lines[i])
    )
      return rows;
  } catch {
    // Unknown grammars or incomplete hunks retain the exact, unstyled patch.
  }
  return;
}

export function HighlightedCodeBlock({
  code,
  language,
  className,
  codeProps,
}: {
  code: string;
  language?: string;
  className?: string;
  codeProps?: Record<string, unknown>;
}) {
  const highlightedHtml = useMemo(() => highlightCode(code, language), [code, language]);
  if (highlightedHtml) {
    return (
      <code
        className={`hljs ${className || ""}`}
        {...codeProps}
        dangerouslySetInnerHTML={{ __html: highlightedHtml }}
      />
    );
  }
  return (
    <code className={className} {...codeProps}>
      {code}
    </code>
  );
}

export function HighlightedCodePreview({ code, language }: { code: string; language?: string }) {
  const highlightedHtml = useMemo(() => highlightCode(code, language), [code, language]);
  if (highlightedHtml) {
    return (
      <pre className="code-preview-content">
        <code className="hljs" dangerouslySetInnerHTML={{ __html: highlightedHtml }} />
      </pre>
    );
  }
  return (
    <pre className="code-preview-content">
      <code>{code}</code>
    </pre>
  );
}
