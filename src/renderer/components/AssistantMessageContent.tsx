import type { Components } from "react-markdown";
import { Suspense, lazy } from "react";
import { LazyMarkdownRenderer } from "./lazy-renderers";
import { InlineHtmlPreview, InlineHtmlSourcePreview } from "./InlineHtmlPreview";
// Shared with the plain-text fallback, so both agree on what counts as a rendered page.
import { getRenderableHtmlTitle, looksLikeRenderableHtml } from "../../shared/rich-embeds";
import { InlineVideoPreview } from "./InlineVideoPreview";
import { normalizeInlineLists, unwrapMarkdownCodeBlocks } from "../utils/markdown-inline-lists";
import { sanitizeToolCallTextFromAssistant } from "../../shared/tool-call-text-sanitizer";
import {
  answerSurfaceKey,
  isAnswerSurfaceFenceEnd,
  isAnswerSurfaceFenceStart,
} from "../../shared/answer-surfaces/blocks";
import { AnswerSurfaceBlock } from "./AnswerSurface/AnswerSurface";
import { NextActions } from "./NextAction/NextActionButton";
import { splitNextAction } from "../../shared/answer-surfaces/next-action";
import { CodeBlockRunScopeContext, type CodeBlockRunTarget } from "../utils/code-block-runs";
import { isMeshyTaskId } from "../../shared/meshy";

// three.js is large: load the 3D card only when a reply has one.
const ModelCard = lazy(() =>
  import("./Model3D/ModelCard").then((module) => ({ default: module.ModelCard })),
);

type AssistantMessageContentProps = {
  message: string;
  markdownComponents: Components;
  workspacePath?: string;
  onOpenViewer?: (path: string) => void;
  /** The task the message belongs to; interactive answer state is saved per task. */
  taskId?: string;
  /** The message is a draft still being generated. */
  streaming?: boolean;
  /** A later message in this turn repeats its interactive answer; show a note instead. */
  surfacesSuperseded?: boolean;
  /** Lets shell code blocks run in the terminal; needs messageKey to keep each block's output. */
  codeBlockRunTarget?: CodeBlockRunTarget;
  /** Stable id of the message (its event id), so code block runs stay with their block. */
  messageKey?: string;
};

type VideoDirective = {
  path: string;
  title?: string;
  poster?: string;
  muted?: boolean;
  loop?: boolean;
};

type HtmlDirective = {
  path: string;
  title?: string;
};

type ModelDirective = {
  path?: string;
  /** A Meshy task id: the card shows its progress, then its model. */
  task?: string;
  title?: string;
};

type FrameDirective = {
  path?: string;
  title?: string;
  height?: string;
  aspectRatio?: string;
  kind?: string;
  chrome?: boolean;
};

type MessageSegment =
  | { type: "markdown"; content: string }
  | { type: "command_excerpt"; text: string; label: string; raw: string }
  | { type: "video"; directive: VideoDirective; raw: string }
  | { type: "video_error"; raw: string; error: string }
  | { type: "html"; directive: HtmlDirective; raw: string }
  | { type: "html_source"; html: string; title?: string; raw: string }
  | { type: "frame"; directive: FrameDirective; raw: string }
  | { type: "frame_source"; html: string; directive: FrameDirective; raw: string }
  | { type: "html_error"; raw: string; error: string }
  | { type: "model"; directive: ModelDirective; raw: string }
  | { type: "model_error"; raw: string; error: string }
  | { type: "answer_surface"; source: string; closed: boolean; key: string; raw: string };

function DeferredMarkdown({ children, components }: { children: string; components?: Components }) {
  return (
    <Suspense fallback={<span className="markdown-deferred-text">{children}</span>}>
      <LazyMarkdownRenderer components={components}>{children}</LazyMarkdownRenderer>
    </Suspense>
  );
}

const VIDEO_DIRECTIVE_LINE_REGEX = /^\s*::video\{(.+)\}\s*$/;
const HTML_DIRECTIVE_LINE_REGEX = /^\s*::html\{(.+)\}\s*$/;
const FRAME_DIRECTIVE_LINE_REGEX = /^\s*::frame\{(.+)\}\s*$/;
const MODEL_DIRECTIVE_LINE_REGEX = /^\s*::model\{(.+)\}\s*$/;
const RICH_FRAME_TAG_LINE_REGEX = /^\s*<rich-frame\b([^>]*)>(?:\s*<\/rich-frame>)?\s*$/i;
const RICH_FRAME_CLOSE_LINE_REGEX = /^\s*<\/rich-frame>\s*$/i;
const HTML_FENCE_START_REGEX = /^\s*```(?:html|HTML)\s*$/;
const FENCE_END_REGEX = /^\s*```\s*$/;
const DIRECTIVE_ATTR_REGEX = /(\w+)\s*=\s*("(?:[^"\\]|\\.)*"|true|false)/g;
const HTML_ATTR_REGEX =
  /([a-z][a-z0-9_-]*)\s*=\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^\s"'=<>`]+)/gi;
const FRAME_KIND_REGEX = /^[a-z][a-z0-9_-]{0,32}$/i;
const LONG_OSASCRIPT_MIN_CHARS = 220;
const OSASCRIPT_START_REGEX = /\b(?:Command failed:\s*)?osascript\b/i;

function normalizeCommandExcerptText(value: string): string {
  return value
    .replace(/^\s*[-*]\s+(?=(?:Command failed:\s*)?osascript\b|Command failed:\s+osascript\b)/i, "")
    .trim();
}

export function isLongOsascriptCommandText(value: string): boolean {
  const normalized = normalizeCommandExcerptText(String(value || ""));
  if (!OSASCRIPT_START_REGEX.test(normalized)) return false;
  const osascriptArgCount = normalized.match(/(?:^|\s)-e(?:\s|$)/g)?.length ?? 0;
  return (
    normalized.length >= LONG_OSASCRIPT_MIN_CHARS ||
    osascriptArgCount >= 4 ||
    (normalized.length >= 120 && /\btell application\b/i.test(normalized))
  );
}

function collectOsascriptCommandBlock(
  lines: string[],
  startIndex: number,
): { text: string; endIndex: number } | null {
  const startLine = lines[startIndex] ?? "";
  const startMatch = OSASCRIPT_START_REGEX.exec(startLine);
  if (!startMatch) return null;

  const prefix = startLine.slice(0, startMatch.index).trim();
  if (prefix && !/^[-*]$/.test(prefix)) return null;

  const blockLines = [startLine.slice(startMatch.index)];
  let endIndex = startIndex + 1;

  while (endIndex < lines.length) {
    const line = lines[endIndex];
    if (!line || line.trim().length === 0) break;
    if (!isOsascriptContinuationLine(line)) break;
    blockLines.push(line);
    endIndex += 1;
  }

  const text = normalizeCommandExcerptText(blockLines.join("\n"));
  if (!isLongOsascriptCommandText(text)) return null;
  return { text, endIndex };
}

function isOsascriptContinuationLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return false;
  if (/^[-*]\s+(?:I|Next|Retry|Tool|Then|After|Because|Summary)\b/i.test(trimmed)) {
    return false;
  }
  return (
    /(?:^|\s)-e(?:\s|$)/.test(trimmed) ||
    /^[-*]\s*(?:[)&]|epochUtc\b|US\b|RS\b)/i.test(trimmed) ||
    /\b(?:AppleScript|Calendar|calendarIdentifier|epochUtc|outRows|calList|evSummary|evLoc|evDesc|evStartSec|evEndSec)\b/i.test(
      trimmed,
    ) ||
    /^(?:set|tell|end|return|try|on|repeat|if|error|make)\b/i.test(trimmed)
  );
}

export function OsascriptCommandExcerpt({
  text,
  label = "Command failed: osascript",
}: {
  text: string;
  label?: string;
}) {
  return (
    <div className="assistant-command-excerpt" role="region" aria-label={label}>
      <div className="assistant-command-excerpt-header">
        <span>{label}</span>
        <span className="assistant-command-excerpt-hint">Scrollable preview</span>
      </div>
      <div className="assistant-command-excerpt-scroll">
        <pre>
          <code>{text}</code>
        </pre>
      </div>
    </div>
  );
}

function decodeQuotedValue(value: string): string {
  if (!value.startsWith('"') || !value.endsWith('"')) return value;
  return value.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\");
}

function decodeHtmlAttrValue(value: string): string {
  const trimmed = value.trim();
  const quote = trimmed[0];
  const unquoted =
    (quote === '"' || quote === "'") && trimmed.endsWith(quote) ? trimmed.slice(1, -1) : trimmed;
  return unquoted
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/gi, "'")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">");
}

function normalizeFrameKind(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim().toLowerCase();
  return FRAME_KIND_REGEX.test(normalized) ? normalized : undefined;
}

function parseRichFrameTagDirective(line: string): MessageSegment {
  const match = line.match(RICH_FRAME_TAG_LINE_REGEX);
  if (!match) return { type: "markdown", content: line };

  const attrs = match[1] || "";
  const parsed: Record<string, string> = {};
  let attrMatch: RegExpExecArray | null;

  HTML_ATTR_REGEX.lastIndex = 0;
  while ((attrMatch = HTML_ATTR_REGEX.exec(attrs)) !== null) {
    parsed[attrMatch[1].toLowerCase()] = decodeHtmlAttrValue(attrMatch[2]);
  }

  const unmatched = attrs.replace(HTML_ATTR_REGEX, "").trim();
  if (unmatched.length > 0) {
    return {
      type: "html_error",
      raw: line,
      error: "Invalid rich frame syntax",
    };
  }

  const rawPath = parsed.path || parsed.src;
  if (!rawPath || rawPath.trim().length === 0) {
    return {
      type: "html_error",
      raw: line,
      error: "Rich frame embed requires a path or src",
    };
  }

  return {
    type: "frame",
    raw: line,
    directive: {
      path: rawPath.trim(),
      title: parsed.title?.trim() || undefined,
      height: parsed.height?.trim() || undefined,
      aspectRatio: parsed.aspectratio?.trim() || parsed["aspect-ratio"]?.trim() || undefined,
      kind: normalizeFrameKind(parsed.kind),
      chrome: parsed.chrome === "true",
    },
  };
}

function collectHtmlFence(
  lines: string[],
  startIndex: number,
): { html: string; raw: string; endIndex: number } | null {
  let fenceIndex = startIndex;
  while (fenceIndex < lines.length && lines[fenceIndex].trim().length === 0) {
    fenceIndex += 1;
  }
  if (fenceIndex >= lines.length || !HTML_FENCE_START_REGEX.test(lines[fenceIndex])) return null;

  const htmlLines: string[] = [];
  let endIndex = fenceIndex + 1;
  while (endIndex < lines.length && !FENCE_END_REGEX.test(lines[endIndex])) {
    htmlLines.push(lines[endIndex]);
    endIndex += 1;
  }
  if (endIndex >= lines.length) return null;

  return {
    html: htmlLines.join("\n"),
    raw: lines.slice(startIndex, endIndex + 1).join("\n"),
    endIndex,
  };
}

function parseVideoDirective(line: string): MessageSegment {
  const match = line.match(VIDEO_DIRECTIVE_LINE_REGEX);
  if (!match) {
    return { type: "markdown", content: line };
  }

  const attrs = match[1];
  const parsed: Partial<VideoDirective> = {};
  const seenKeys = new Set<string>();
  let attrMatch: RegExpExecArray | null;

  DIRECTIVE_ATTR_REGEX.lastIndex = 0;
  while ((attrMatch = DIRECTIVE_ATTR_REGEX.exec(attrs)) !== null) {
    const key = attrMatch[1];
    const rawValue = attrMatch[2];
    seenKeys.add(key);

    if (rawValue === "true" || rawValue === "false") {
      (parsed as Record<string, unknown>)[key] = rawValue === "true";
      continue;
    }

    (parsed as Record<string, unknown>)[key] = decodeQuotedValue(rawValue);
  }

  const unmatched = attrs.replace(DIRECTIVE_ATTR_REGEX, "").trim();
  if (unmatched.length > 0) {
    return {
      type: "video_error",
      raw: line,
      error: "Invalid video directive syntax",
    };
  }

  if (!seenKeys.has("path") || typeof parsed.path !== "string" || parsed.path.trim().length === 0) {
    return {
      type: "video_error",
      raw: line,
      error: "Video embed requires a path",
    };
  }

  return {
    type: "video",
    raw: line,
    directive: {
      path: parsed.path.trim(),
      title: typeof parsed.title === "string" ? parsed.title.trim() : undefined,
      poster: typeof parsed.poster === "string" ? parsed.poster.trim() : undefined,
      muted: parsed.muted === true,
      loop: parsed.loop === true,
    },
  };
}

function parseHtmlDirective(line: string): MessageSegment {
  const match = line.match(HTML_DIRECTIVE_LINE_REGEX);
  if (!match) {
    return { type: "markdown", content: line };
  }

  const attrs = match[1];
  const parsed: Partial<HtmlDirective> = {};
  const seenKeys = new Set<string>();
  let attrMatch: RegExpExecArray | null;

  DIRECTIVE_ATTR_REGEX.lastIndex = 0;
  while ((attrMatch = DIRECTIVE_ATTR_REGEX.exec(attrs)) !== null) {
    const key = attrMatch[1];
    const rawValue = attrMatch[2];
    seenKeys.add(key);

    if (rawValue === "true" || rawValue === "false") {
      return {
        type: "html_error",
        raw: line,
        error: "HTML embed does not support boolean attributes",
      };
    }

    (parsed as Record<string, unknown>)[key] = decodeQuotedValue(rawValue);
  }

  const unmatched = attrs.replace(DIRECTIVE_ATTR_REGEX, "").trim();
  if (unmatched.length > 0) {
    return {
      type: "html_error",
      raw: line,
      error: "Invalid HTML directive syntax",
    };
  }

  if (!seenKeys.has("path") || typeof parsed.path !== "string" || parsed.path.trim().length === 0) {
    return {
      type: "html_error",
      raw: line,
      error: "HTML embed requires a path",
    };
  }

  return {
    type: "html",
    raw: line,
    directive: {
      path: parsed.path.trim(),
      title: typeof parsed.title === "string" ? parsed.title.trim() : undefined,
    },
  };
}

function parseModelDirective(line: string): MessageSegment {
  const match = line.match(MODEL_DIRECTIVE_LINE_REGEX);
  if (!match) {
    return { type: "markdown", content: line };
  }

  const attrs = match[1];
  const parsed: Record<string, string> = {};
  let attrMatch: RegExpExecArray | null;

  DIRECTIVE_ATTR_REGEX.lastIndex = 0;
  while ((attrMatch = DIRECTIVE_ATTR_REGEX.exec(attrs)) !== null) {
    const rawValue = attrMatch[2];
    if (rawValue === "true" || rawValue === "false") {
      return { type: "model_error", raw: line, error: "3D model embed has no boolean attributes" };
    }
    parsed[attrMatch[1]] = decodeQuotedValue(rawValue).trim();
  }

  if (attrs.replace(DIRECTIVE_ATTR_REGEX, "").trim().length > 0) {
    return { type: "model_error", raw: line, error: "Invalid 3D model directive syntax" };
  }
  const path = parsed.path || undefined;
  const task = parsed.task || undefined;
  if (!path && !task) {
    return { type: "model_error", raw: line, error: "3D model embed requires a path or a task" };
  }
  if (path && !/\.(glb|gltf)$/i.test(path)) {
    return { type: "model_error", raw: line, error: "3D model embeds show .glb or .gltf files" };
  }
  if (task && !isMeshyTaskId(task)) {
    return { type: "model_error", raw: line, error: "Unknown 3D model task id" };
  }

  return {
    type: "model",
    raw: line,
    directive: { path, task, title: parsed.title || undefined },
  };
}

function parseFrameDirective(
  line: string,
  options: { requirePath?: boolean } = {},
): MessageSegment {
  const match = line.match(FRAME_DIRECTIVE_LINE_REGEX);
  if (!match) {
    return { type: "markdown", content: line };
  }

  const requirePath = options.requirePath !== false;
  const attrs = match[1];
  const parsed: Partial<FrameDirective> = {};
  const seenKeys = new Set<string>();
  let attrMatch: RegExpExecArray | null;

  DIRECTIVE_ATTR_REGEX.lastIndex = 0;
  while ((attrMatch = DIRECTIVE_ATTR_REGEX.exec(attrs)) !== null) {
    const key = attrMatch[1];
    const rawValue = attrMatch[2];
    seenKeys.add(key);

    if (rawValue === "true" || rawValue === "false") {
      if (key === "chrome") {
        parsed.chrome = rawValue === "true";
        continue;
      }
      return {
        type: "html_error",
        raw: line,
        error: `Frame embed boolean attribute is not supported: ${key}`,
      };
    }

    (parsed as Record<string, unknown>)[key] = decodeQuotedValue(rawValue);
  }

  const unmatched = attrs.replace(DIRECTIVE_ATTR_REGEX, "").trim();
  if (unmatched.length > 0) {
    return {
      type: "html_error",
      raw: line,
      error: "Invalid frame directive syntax",
    };
  }

  if (
    requirePath &&
    (!seenKeys.has("path") || typeof parsed.path !== "string" || parsed.path.trim().length === 0)
  ) {
    return {
      type: "html_error",
      raw: line,
      error: "Frame embed requires a path",
    };
  }

  return {
    type: "frame",
    raw: line,
    directive: {
      path: typeof parsed.path === "string" ? parsed.path.trim() : undefined,
      title: typeof parsed.title === "string" ? parsed.title.trim() : undefined,
      height: typeof parsed.height === "string" ? parsed.height.trim() : undefined,
      aspectRatio: typeof parsed.aspectRatio === "string" ? parsed.aspectRatio.trim() : undefined,
      kind: normalizeFrameKind(parsed.kind),
      chrome: parsed.chrome === true,
    },
  };
}

export function parseAssistantMessageSegments(message: string): MessageSegment[] {
  const sanitized = sanitizeToolCallTextFromAssistant(String(message || "")).text;
  // Ordinary Markdown (including most code fences) needs no per-line directive parsing.
  if (!/```(?:html|cowork-ui)|::|<rich-frame|osascript/i.test(sanitized)) {
    return [{ type: "markdown", content: sanitized }];
  }
  const lines = sanitized.split("\n");
  const segments: MessageSegment[] = [];
  let markdownBuffer: string[] = [];

  const surfaceOccurrences = new Map<string, number>();

  const flushMarkdown = () => {
    if (markdownBuffer.length === 0) return;
    segments.push({ type: "markdown", content: markdownBuffer.join("\n") });
    markdownBuffer = [];
  };

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex];

    if (isAnswerSurfaceFenceStart(line)) {
      flushMarkdown();
      let endIndex = lineIndex + 1;
      while (endIndex < lines.length && !isAnswerSurfaceFenceEnd(lines[endIndex])) endIndex += 1;
      const source = lines
        .slice(lineIndex + 1, endIndex)
        .join("\n")
        .trim();
      const occurrence = surfaceOccurrences.get(source) ?? 0;
      surfaceOccurrences.set(source, occurrence + 1);
      segments.push({
        type: "answer_surface",
        source,
        closed: endIndex < lines.length,
        key: answerSurfaceKey(source, occurrence),
        raw: lines.slice(lineIndex, endIndex + 1).join("\n"),
      });
      lineIndex = endIndex;
      continue;
    }

    if (HTML_FENCE_START_REGEX.test(line)) {
      const htmlLines: string[] = [];
      let endIndex = lineIndex + 1;
      while (endIndex < lines.length && !FENCE_END_REGEX.test(lines[endIndex])) {
        htmlLines.push(lines[endIndex]);
        endIndex += 1;
      }

      if (endIndex < lines.length) {
        const html = htmlLines.join("\n");
        if (looksLikeRenderableHtml(html)) {
          flushMarkdown();
          segments.push({
            type: "html_source",
            html,
            title: getRenderableHtmlTitle(html),
            raw: lines.slice(lineIndex, endIndex + 1).join("\n"),
          });
          lineIndex = endIndex;
          continue;
        }
      }
    }

    const commandBlock = collectOsascriptCommandBlock(lines, lineIndex);
    if (commandBlock) {
      flushMarkdown();
      segments.push({
        type: "command_excerpt",
        text: commandBlock.text,
        label: "Command failed: osascript",
        raw: lines.slice(lineIndex, commandBlock.endIndex).join("\n"),
      });
      lineIndex = commandBlock.endIndex - 1;
      continue;
    }

    const trimmed = line.trimStart();
    if (trimmed.startsWith("::video{")) {
      flushMarkdown();
      const parsed = parseVideoDirective(line);
      if (parsed.type === "markdown") {
        markdownBuffer.push(line);
      } else {
        segments.push(parsed);
      }
      continue;
    }
    if (trimmed.startsWith("::model{")) {
      flushMarkdown();
      const parsed = parseModelDirective(line);
      if (parsed.type === "markdown") {
        markdownBuffer.push(line);
      } else {
        segments.push(parsed);
      }
      continue;
    }
    if (trimmed.startsWith("::html{")) {
      flushMarkdown();
      const parsed = parseHtmlDirective(line);
      if (parsed.type === "markdown") {
        markdownBuffer.push(line);
      } else {
        segments.push(parsed);
      }
      continue;
    }
    if (trimmed.startsWith("::frame{")) {
      flushMarkdown();
      const htmlFence = collectHtmlFence(lines, lineIndex + 1);
      const parsed = parseFrameDirective(line, { requirePath: !htmlFence });
      if (parsed.type === "markdown") {
        markdownBuffer.push(line);
      } else {
        if (parsed.type === "frame" && htmlFence) {
          segments.push({
            type: "frame_source",
            html: htmlFence.html,
            directive: {
              ...parsed.directive,
              title: parsed.directive.title || getRenderableHtmlTitle(htmlFence.html),
            },
            raw: `${line}\n${htmlFence.raw}`,
          });
          lineIndex = htmlFence.endIndex;
        } else {
          segments.push(parsed);
        }
      }
      continue;
    }
    if (/^<rich-frame/i.test(trimmed)) {
      flushMarkdown();
      const parsed = parseRichFrameTagDirective(line);
      if (parsed.type === "markdown") {
        markdownBuffer.push(line);
      } else {
        segments.push(parsed);
        if (
          lineIndex + 1 < lines.length &&
          RICH_FRAME_CLOSE_LINE_REGEX.test(lines[lineIndex + 1])
        ) {
          lineIndex += 1;
        }
      }
      continue;
    }
    markdownBuffer.push(line);
  }

  flushMarkdown();
  return segments;
}

export function AssistantMessageContent({
  message,
  markdownComponents,
  workspacePath,
  onOpenViewer,
  taskId,
  streaming = false,
  surfacesSuperseded = false,
  codeBlockRunTarget,
  messageKey,
}: AssistantMessageContentProps) {
  // Suggested next steps never render as text; under the live reply they are buttons.
  const { body, steps } = splitNextAction(message);
  const segments = parseAssistantMessageSegments(body);

  return (
    <>
      {segments.map((segment, index) => {
        if (segment.type === "markdown") {
          if (!segment.content.trim()) return null;
          const normalizedContent = normalizeInlineLists(unwrapMarkdownCodeBlocks(segment.content));
          const markdown = (
            <DeferredMarkdown key={`md-${index}`} components={markdownComponents}>
              {normalizedContent}
            </DeferredMarkdown>
          );
          if (!codeBlockRunTarget || !messageKey || streaming) return markdown;
          return (
            <CodeBlockRunScopeContext.Provider
              key={`md-${index}`}
              value={{ target: codeBlockRunTarget, keyPrefix: `${messageKey}#${index}` }}
            >
              {markdown}
            </CodeBlockRunScopeContext.Provider>
          );
        }

        if (segment.type === "answer_surface") {
          if (surfacesSuperseded) {
            return (
              <p key={`surface-${segment.key}`} className="as-superseded-note">
                Interactive answer updated below.
              </p>
            );
          }
          return (
            <AnswerSurfaceBlock
              key={`surface-${segment.key}`}
              source={segment.source}
              surfaceKey={segment.key}
              closed={segment.closed}
              streaming={streaming}
              taskId={taskId}
              persist={Boolean(taskId) && !streaming}
            />
          );
        }

        if (segment.type === "command_excerpt") {
          return (
            <OsascriptCommandExcerpt
              key={`command-excerpt-${index}`}
              text={segment.text}
              label={segment.label}
            />
          );
        }

        if (segment.type === "video_error") {
          return (
            <div key={`video-error-${index}`} className="assistant-video-error">
              {segment.error}
            </div>
          );
        }

        if (segment.type === "model_error") {
          return (
            <div key={`model-error-${index}`} className="assistant-html-error">
              {segment.error}
            </div>
          );
        }

        if (segment.type === "model") {
          return (
            <div key={`model-${index}`} className="assistant-model-embed">
              <Suspense
                fallback={<div className="model-card model-card-line">Loading 3D viewer…</div>}
              >
                <ModelCard
                  path={segment.directive.path}
                  taskId={segment.directive.task}
                  title={segment.directive.title}
                  workspacePath={workspacePath}
                  chatTaskId={taskId}
                  streaming={streaming}
                />
              </Suspense>
            </div>
          );
        }

        if (segment.type === "html_error") {
          return (
            <div key={`html-error-${index}`} className="assistant-html-error">
              {segment.error}
            </div>
          );
        }

        if (segment.type === "html_source") {
          return (
            <div
              key={`html-source-${index}`}
              className="assistant-html-embed assistant-html-source-embed"
            >
              <InlineHtmlSourcePreview
                htmlContent={segment.html}
                taskId={taskId}
                title={segment.title}
                className="inline-html-preview-embedded"
              />
            </div>
          );
        }

        if (segment.type === "frame_source") {
          return (
            <div
              key={`frame-source-${index}`}
              className={`assistant-rich-frame-embed assistant-rich-frame-${segment.directive.kind || "custom"}`}
            >
              <InlineHtmlSourcePreview
                htmlContent={segment.html}
                taskId={taskId}
                title={segment.directive.title}
                className="inline-html-preview-embedded"
                variant="frame"
                frameHeight={segment.directive.height}
                aspectRatio={segment.directive.aspectRatio}
                showChrome={segment.directive.chrome}
              />
            </div>
          );
        }

        if (!workspacePath) {
          return (
            <div
              key={`directive-missing-workspace-${index}`}
              className={
                segment.type === "video" ? "assistant-video-error" : "assistant-html-error"
              }
            >
              {segment.type === "video"
                ? "Video embeds require a workspace-backed file."
                : "HTML embeds require a workspace-backed file."}
            </div>
          );
        }

        if (segment.type === "html") {
          return (
            <div key={`html-${index}`} className="assistant-html-embed">
              <InlineHtmlPreview
                filePath={segment.directive.path}
                workspacePath={workspacePath}
                taskId={taskId}
                title={segment.directive.title}
                onOpenViewer={onOpenViewer}
                className="inline-html-preview-embedded"
              />
            </div>
          );
        }

        if (segment.type === "frame") {
          if (!segment.directive.path) {
            return (
              <div key={`frame-missing-path-${index}`} className="assistant-html-error">
                Frame embeds require a workspace-backed file.
              </div>
            );
          }

          return (
            <div
              key={`frame-${index}`}
              className={`assistant-rich-frame-embed assistant-rich-frame-${segment.directive.kind || "custom"}`}
            >
              <InlineHtmlPreview
                filePath={segment.directive.path}
                workspacePath={workspacePath}
                taskId={taskId}
                title={segment.directive.title}
                onOpenViewer={onOpenViewer}
                className="inline-html-preview-embedded"
                variant="frame"
                frameHeight={segment.directive.height}
                aspectRatio={segment.directive.aspectRatio}
                showChrome={segment.directive.chrome}
              />
            </div>
          );
        }

        return (
          <div key={`video-${index}`} className="assistant-video-embed">
            <InlineVideoPreview
              filePath={segment.directive.path}
              workspacePath={workspacePath}
              title={segment.directive.title}
              posterPath={segment.directive.poster}
              muted={segment.directive.muted}
              loop={segment.directive.loop}
              onOpenViewer={onOpenViewer}
              className="inline-video-preview-embedded"
            />
          </div>
        );
      })}
      {steps.length > 0 && !streaming && <NextActions steps={steps} messageKey={messageKey} />}
    </>
  );
}
