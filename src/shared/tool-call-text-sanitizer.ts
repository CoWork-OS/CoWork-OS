import { splitMarkdownFences, transformOutsideFencedCode } from "./markdown-fences";

export interface ToolCallTextSanitizationResult {
  text: string;
  hadToolCallText: boolean;
  removedSegments: number;
}

const PAIRED_TOOL_FRAME =
  /<((?:[a-z0-9_-]+:)?(?:tool_call|tool_use|tool_result|tool|function_call))\b[^>]*>[\s\S]*?<\/\1\s*>|<function=[a-z_][\w.-]*>[\s\S]*?<\/function>|\[(TOOL_CALL|TOOL_RESULT)\][\s\S]*?\[\/\2\]/gi;

const XML_TOOL_PATTERNS: RegExp[] = [
  PAIRED_TOOL_FRAME,
  /<\/?(?:tool_call|tool_use|tool_result|tool|function_call)\b[^>]*>/gi,
  /<\/?[a-z0-9_-]+:(?:tool_call|tool_use|tool_result|tool|function_call)\b[^>]*>/gi,
  /<tool_name>\s*[^<]+<\/tool_name>\s*<parameters>\s*[\s\S]*?<\/parameters>/gi,
  /<tool_name>\s*[^<]+<\/tool_name>/gi,
  /<parameters>\s*[\s\S]*?<\/parameters>/gi,
  // Llama 3 `<|python_tag|>{...}`, up to its end-of-message token
  /<\|python_tag\|>[\s\S]*?(?:<\|eo[mt]_id\|>|$)/gi,
  // Mistral `[TOOL_CALLS][...]` / `[TOOL_CALLS]name[ARGS]{...}` runs to the end of the turn
  /\[TOOL_CALLS\]\s*(?:[[{]|[a-z_][\w.-]*(?:\[CALL_ID\][\w-]*)?\[ARGS\])[\s\S]*$/gi,
];

const PLAIN_TOOL_TRANSCRIPT_MARKERS = [
  "to=run_command",
  "to=skill",
  "to=skill_list",
  "assistant to=run_command",
  "assistant to=skill",
  "assistant to=skill_list",
  '"cwd":',
  '"timeout_ms":',
  // Full-width CJK bracket separators appear in raw Claude tool-call streams
  "】【",
  // Generic JSON parameter patterns common across all tools
  '"pattern":',
  '"file_path":',
  '"command":',
  '"query":',
  '"tool":',
  '"input":',
  '"arguments":',
];

const INLINE_TOOL_JSON_PATTERNS: RegExp[] = [
  /\{\s*"id"\s*:\s*"call_[^"]+"\s*,\s*"tool"\s*:\s*"[^"]+"\s*,\s*"input"\s*:\s*\{[\s\S]*?\}\s*\}/gi,
  /\{\s*"tool_name"\s*:\s*"[^"]+"\s*,\s*"arguments"\s*:\s*"(?:\\.|[^"])*"\s*\}/gi,
];

const STRUCTURED_TOOL_CALL_PREFIX =
  /\b(?:search_web|web_search|web_fetch|browser_search|browser_navigate|tool_call)\s*:\s*\d+/gi;
const TOOL_CALL_EXPLANATION_CONTEXT =
  /\b(?:example|examples|syntax|format|literal|e\.g\.?|for instance|such as|means|looks like|represented by)\b/i;

/** CommonMark closes an inline span only with a backtick run of the same length. */
function transformInlineCode(input: string, transform: (span: string) => string): string {
  if (!input.includes("`")) return input;
  return input
    .split(/(\r?\n[ \t]*\r?\n)/)
    .map((paragraph) => {
      const runs = [...paragraph.matchAll(/`+/g)];
      const next = new Map<number, number>();
      const closing: Array<number | undefined> = [];
      for (let i = runs.length - 1; i >= 0; i--) {
        const length = runs[i][0].length;
        closing[i] = next.get(length);
        next.set(length, i);
      }
      let output = "";
      let start = 0;
      for (let i = 0; i < runs.length; i++) {
        const close = closing[i];
        if (close === undefined) continue;
        const end = runs[close].index + runs[close][0].length;
        output +=
          paragraph.slice(start, runs[i].index) + transform(paragraph.slice(runs[i].index, end));
        start = end;
        i = close;
      }
      return output + paragraph.slice(start);
    })
    .join("");
}

function maskMarkdownCodeExamples(input: string, maskUnclosedInline = true): string {
  const spaces = (span: string) => span.replace(/[^\n]/g, " ");
  return transformOutsideFencedCode(
    input,
    (prose) => {
      const masked = transformInlineCode(prose, spaces);
      return maskUnclosedInline ? masked.replace(/`[^\n]*$/gm, spaces) : masked;
    },
    spaces,
  );
}

function isToolCallExplanationContext(input: string, matchIndex: number): boolean {
  const lineStart = Math.max(0, input.lastIndexOf("\n", Math.max(0, matchIndex - 1)) + 1);
  return TOOL_CALL_EXPLANATION_CONTEXT.test(input.slice(lineStart, matchIndex));
}

function hasStructuredToolCallPrefix(input: string, allowPartial: boolean): boolean {
  STRUCTURED_TOOL_CALL_PREFIX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = STRUCTURED_TOOL_CALL_PREFIX.exec(input)) !== null) {
    if (isToolCallExplanationContext(input, match.index)) continue;

    const suffix = input.slice(match.index + match[0].length);
    if (allowPartial ? /^\s*(?:\{|\[|$)/.test(suffix) : /^\s*(?:\{|\[)/.test(suffix)) {
      return true;
    }
  }
  return false;
}

function hasStructuredInvokeCall(input: string): boolean {
  const openIndex = input.search(/<invoke\b/i);
  if (openIndex < 0 || isToolCallExplanationContext(input, openIndex)) return false;

  const rest = input.slice(openIndex);
  const openTag = rest.match(/^<invoke\b[^>]*(?:>|$)/i)?.[0] || rest;
  const hasNameAttribute = /\bname\s*=\s*(?:["'][^"']*["']|[^\s>]+)/i.test(openTag);
  if (hasNameAttribute) {
    return true;
  }

  // Name-less invoke markup is accepted only when it contains an explicit
  // structured body, avoiding matches for prose that merely mentions the tag.
  return /<invoke\b[^>]*>[\s\S]*?<\/?(?:parameter|argument|input)\b[\s\S]*?<\/invoke\s*>/i.test(
    rest,
  );
}

const TAGGED_TOOL_CALL_OPENER =
  /<tool_call>|<function=[a-z_][\w.-]*>|<\|python_tag\|>|\[TOOL_CALLS\]/gi;

/** Body that must follow each opener for it to be a call, and its partial (streaming) form. */
function taggedCallBodyPatterns(opener: string): { complete: RegExp; partial: RegExp } {
  const lower = opener.toLowerCase();
  if (lower === "<tool_call>") {
    return { complete: /^\s*(?:\{\s*"name"\s*:|<function=[a-z_])/i, partial: /^\s*(?:\{[^}]*)?$/ };
  }
  if (lower === "<|python_tag|>") {
    return { complete: /^\s*[[{]/, partial: /^\s*$/ };
  }
  if (lower === "[tool_calls]") {
    return {
      complete: /^\s*(?:[[{]|[a-z_][\w.-]*(?:\[CALL_ID\][\w-]*)?\[ARGS\])/i,
      partial: /^\s*[\w.-]*$/,
    };
  }
  return { complete: /^\s*(?:\{|<parameter=)/i, partial: /^\s*$/ };
}

/**
 * Hermes/Qwen `<tool_call>{"name": ...}</tool_call>` blocks, Llama/Qwen
 * `<function=name>{...}` or `<function=name><parameter=...>` calls, Llama 3
 * `<|python_tag|>{...}` and Mistral `[TOOL_CALLS][...]`. A bare tag in prose
 * ("the <tool_call> tag wraps each call") is not a call: the tag must be
 * followed by a call body.
 */
function hasTaggedToolCall(input: string, allowPartial: boolean): boolean {
  TAGGED_TOOL_CALL_OPENER.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TAGGED_TOOL_CALL_OPENER.exec(input)) !== null) {
    if (isToolCallExplanationContext(input, match.index)) continue;

    const body = input.slice(match.index + match[0].length);
    const bodyPatterns = taggedCallBodyPatterns(match[0]);
    if (bodyPatterns.complete.test(body)) return true;
    if (allowPartial && bodyPatterns.partial.test(body)) return true;
  }
  return false;
}

export interface UnexecutedToolCallDetectionOptions {
  /** Allow a still-growing stream prefix such as `search_web:0`. */
  allowPartial?: boolean;
}

/**
 * Detect tool-call syntax that a model emitted as assistant text instead of
 * returning a structured tool call. Markdown code examples are ignored so a
 * user can ask the assistant to explain a tool-call format without triggering
 * the guard.
 */
export function responseLooksLikeUnexecutedToolCall(
  raw: string,
  options: UnexecutedToolCallDetectionOptions = {},
): boolean {
  const input = String(raw || "");
  if (!input.trim()) return false;

  const masked = maskMarkdownCodeExamples(input);
  return (
    hasStructuredToolCallPrefix(masked, options.allowPartial === true) ||
    hasStructuredInvokeCall(masked) ||
    hasTaggedToolCall(masked, options.allowPartial === true)
  );
}

function looksLikePlainToolTranscript(input: string): boolean {
  const lower = input.toLowerCase();
  const hasTranscriptLead =
    /\b(?:assistant\s+)?to=[a-z_][\w-]*\b/i.test(input) || lower.includes("to=run_command");
  if (!hasTranscriptLead) return false;
  // One marker is sufficient when paired with a clear to=[tool] lead
  const markerHits = PLAIN_TOOL_TRANSCRIPT_MARKERS.filter((marker) =>
    lower.includes(marker),
  ).length;
  return markerHits >= 1;
}

function looksLikePlainToolTranscriptLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return false;

  const transcriptLeadMatch = trimmed.match(/\b(?:assistant\s+)?to=[a-z_][\w-]*\b/i);
  if (!transcriptLeadMatch) return false;
  if (trimmed.indexOf("{", transcriptLeadMatch.index || 0) !== -1) {
    return false;
  }

  const lower = trimmed.toLowerCase();
  return PLAIN_TOOL_TRANSCRIPT_MARKERS.some((marker) => lower.includes(marker));
}

function stripLeadingPlainToolTranscriptLines(input: string): { text: string; removed: number } {
  const lines = input.split(/\r?\n/);
  let startIndex = 0;

  while (startIndex < lines.length && looksLikePlainToolTranscriptLine(lines[startIndex])) {
    startIndex += 1;
  }

  if (startIndex === 0) {
    return { text: input, removed: 0 };
  }

  return {
    text: lines.slice(startIndex).join("\n").trimStart(),
    removed: startIndex,
  };
}

function stripLeadingPlainToolTranscriptPrefix(input: string): { text: string; removed: number } {
  const source = String(input || "");
  const firstLineBreak = source.search(/\r?\n/);
  const firstLine = firstLineBreak === -1 ? source : source.slice(0, firstLineBreak);
  const rest = firstLineBreak === -1 ? "" : source.slice(firstLineBreak);

  const transcriptLeadMatch = firstLine.match(/\b(?:assistant\s+)?to=[a-z_][\w-]*\b/i);
  if (!transcriptLeadMatch) {
    return { text: source, removed: 0 };
  }

  const jsonStart = firstLine.indexOf("{", transcriptLeadMatch.index || 0);
  if (jsonStart === -1) {
    return { text: source, removed: 0 };
  }

  const prefix = firstLine.slice(0, jsonStart);
  if (!prefix.trim()) {
    return { text: source, removed: 0 };
  }

  return {
    text: `${firstLine.slice(jsonStart)}${rest}`.trimStart(),
    removed: 1,
  };
}

function stripEmptyObjectThenInlineTranscriptPrefix(input: string): {
  text: string;
  removed: number;
} {
  const lines = input.split(/\r?\n/);
  if (lines.length < 2) {
    return { text: input, removed: 0 };
  }

  const firstLine = lines[0].trim();
  if (firstLine !== "{}" && firstLine !== "[]") {
    return { text: input, removed: 0 };
  }

  const secondLine = lines[1];
  const transcriptLeadMatch = secondLine.match(/\b(?:assistant\s+)?to=[a-z_][\w-]*\b/i);
  if (!transcriptLeadMatch) {
    return { text: input, removed: 0 };
  }

  const jsonStart = secondLine.indexOf("{", transcriptLeadMatch.index || 0);
  if (jsonStart === -1) {
    return { text: input, removed: 0 };
  }

  const tail = [secondLine.slice(jsonStart), ...lines.slice(2)].join("\n").trimStart();
  return {
    text: tail,
    removed: 1,
  };
}

export function sanitizeToolCallTextFromAssistant(raw: string): ToolCallTextSanitizationResult {
  const input = String(raw || "");
  if (!input.trim()) {
    return { text: "", hadToolCallText: false, removedSegments: 0 };
  }

  let removedSegments = 0;
  let source = input;
  // Match frames in prose, including those enclosing an entire fenced result.
  // Equal-length masks keep the offsets valid for slicing the original text.
  if (/(?:```|~~~)/.test(input) && /<(?:[\w-]+:)?(?:tool|function)|\[TOOL_/i.test(input)) {
    const visible = maskMarkdownCodeExamples(input, false);
    let start = 0;
    const kept: string[] = [];
    for (const match of visible.matchAll(PAIRED_TOOL_FRAME)) {
      const end = match.index + match[0].length;
      if (!/(?:```|~~~)/.test(input.slice(match.index, end))) continue;
      kept.push(input.slice(start, match.index));
      start = end;
      removedSegments++;
    }
    if (start) source = kept.join("") + input.slice(start);
  }
  const parts = splitMarkdownFences(source);
  const output: string[] = [];
  const addProse = (prose: string) => {
    const cleaned = sanitizeToolTranscriptProse(prose);
    removedSegments += cleaned.removed;
    output.push(cleaned.text);
  };
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (part.language === undefined) {
      const fence = parts[i + 1];
      // During streaming the closing tag may not have arrived yet.
      const openingFrame =
        fence?.language !== undefined &&
        /(?:^|\n)[ \t]*(?:<(?:[\w-]+:)?(?:tool_result|tool_call|tool_use|function_call|tool)\b[^>]*>|<function=[\w.-]+>|\[TOOL_(?:CALL|RESULT)\])[ \t\r\n]*$/i.exec(
          part.text,
        );
      if (openingFrame) {
        if (openingFrame.index) addProse(part.text.slice(0, openingFrame.index));
        removedSegments++;
        i++;
        continue;
      }
      // A standalone recipient and the following argument payload form one unit.
      const recipient =
        fence?.language !== undefined && /^(?:json|xml|)$/.test(fence.language)
          ? /(?:^|\n)([ \t]*(?:assistant\s+)?to=[a-z_][\w.-]*(?:[ \t]+(?:code|json))?[ \t]*:?)[ \t\r\n]*$/i.exec(
              part.text,
            )
          : null;
      if (recipient) {
        const before = part.text.slice(0, recipient.index);
        if (before) addProse(before);
        if (TOOL_CALL_EXPLANATION_CONTEXT.test(before.trimEnd().split("\n").at(-1) || "")) {
          output.push(part.text.slice(recipient.index).replace(/^\n/, ""), fence.text);
        } else {
          removedSegments++;
        }
        i++;
      } else {
        addProse(part.text);
      }
      continue;
    }
    const prev = parts[i - 1];
    const previousLine =
      prev?.language === undefined ? prev?.text.trimEnd().split("\n").at(-1) || "" : "";
    if (
      /^(?:tool_calls?|tool_code|tool_use|function_call|tool)$/.test(part.language) &&
      !TOOL_CALL_EXPLANATION_CONTEXT.test(previousLine) &&
      hasFencedCallBody(part.text)
    ) {
      removedSegments++;
    } else {
      output.push(part.text);
    }
  }
  const text = output.join("\n");
  return {
    text: text.trim(),
    hadToolCallText: removedSegments > 0,
    removedSegments,
  };
}

function hasFencedCallBody(block: string): boolean {
  const lines = block.split("\n").slice(1);
  if (/^[ \t]*(?:`{3,}|~{3,})[ \t]*\r?$/.test(lines.at(-1) || "")) lines.pop();
  const body = lines.join("\n").trim();
  if (hasTaggedToolCall(body, false) || hasStructuredInvokeCall(body)) return true;
  if (body.startsWith("<") && !sanitizeToolTranscriptProse(body).text.trim()) return true;
  try {
    const payload = JSON.parse(body);
    const calls = Array.isArray(payload) ? payload : [payload];
    return (
      calls.length > 0 &&
      calls.every(
        (call) =>
          call &&
          typeof (call.name ?? call.tool_name ?? call.tool ?? call.function?.name) === "string" &&
          ("arguments" in call ||
            "parameters" in call ||
            "input" in call ||
            "args" in call ||
            !!call.function),
      )
    );
  } catch {
    return false;
  }
}

function sanitizeToolTranscriptProse(input: string): { text: string; removed: number } {
  // XML tags, bracketed tool frames, JSON calls, and plain to= transcripts
  // all require at least one of these characters. Fences are handled separately.
  if (!/[<[{=]/.test(input)) return { text: input, removed: 0 };

  let text = input;
  let removedSegments = 0;
  // Hide literal inline spans from every pass, including the final plain-text
  // transcript check. A real surrounding tool frame may consume its spans.
  const spans: string[] = [];
  let marker = "\uE000";
  if (input.includes("`")) {
    while (input.includes(marker)) marker += marker;
    text = transformInlineCode(input, (span) => {
      spans.push(span);
      return marker + (spans.length - 1) + marker;
    });
  }

  for (const pattern of XML_TOOL_PATTERNS) {
    text = text.replace(pattern, (match) => {
      if (match.trim().length > 0) {
        removedSegments += 1;
      }
      return "";
    });
  }

  for (const pattern of INLINE_TOOL_JSON_PATTERNS) {
    text = text.replace(pattern, (match) => {
      if (match.trim().length > 0) {
        removedSegments += 1;
      }
      return "";
    });
  }

  const strippedTranscript = stripLeadingPlainToolTranscriptLines(text);
  text = strippedTranscript.text;
  removedSegments += strippedTranscript.removed;

  const strippedPrefix = stripLeadingPlainToolTranscriptPrefix(text);
  text = strippedPrefix.text;
  removedSegments += strippedPrefix.removed;

  const strippedEmptyObject = stripEmptyObjectThenInlineTranscriptPrefix(text);
  text = strippedEmptyObject.text;
  removedSegments += strippedEmptyObject.removed;

  if (looksLikePlainToolTranscript(text)) {
    return { text: "", removed: Math.max(removedSegments, 1) };
  }
  if (removedSegments) text = closeRemovalGaps(text);
  if (spans.length) {
    text = text.replace(
      new RegExp(marker + "(\\d+)" + marker, "g"),
      (_, index) => spans[Number(index)],
    );
  }
  return { text, removed: removedSegments };
}

function closeRemovalGaps(text: string): string {
  return text
    .replace(/(\S)[ \t]{2,}(?=\S)/g, "$1 ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/\n[ \t]+(?=[{[])/g, "\n");
}
