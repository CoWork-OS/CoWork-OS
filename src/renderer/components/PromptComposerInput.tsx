import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
} from "react";
import type {
  ClipboardEvent as ReactClipboardEvent,
  KeyboardEvent as ReactKeyboardEvent,
} from "react";
import type { ComposerDraftMentionSpan } from "../../shared/composer-drafts";
import {
  mayRestoreFocus,
  navigationModalOpen,
  rememberPosition,
  type PaneNavigation,
} from "../hooks/usePaneNavigation";
import {
  IntegrationMentionIcon,
  renderIntegrationMentionIconContent,
} from "./IntegrationMentionIcon";

export type IntegrationMentionSpan = ComposerDraftMentionSpan;

export type PromptComposerInputHandle = {
  focus: () => void;
  setSelectionRange: (start: number, end: number) => void;
  getSelectionStart: () => number;
  resize: (shrink?: boolean) => void;
};

type PromptComposerInputProps = {
  paneNavigation?: PaneNavigation;
  taskId?: string;
  draftRevision?: number;
  prediction?: string;
  onDismissPrediction?: () => void;
  value: string;
  mentions: IntegrationMentionSpan[];
  className: string;
  placeholder?: string;
  ariaLabel: string;
  onChange: (
    value: string,
    cursor: number,
    mentions: IntegrationMentionSpan[],
    shrink: boolean,
  ) => void;
  onKeyDown: (event: ReactKeyboardEvent<HTMLDivElement>) => void;
  onPaste: (event: ReactClipboardEvent<HTMLDivElement>) => void | Promise<void>;
  onCursorChange: (cursor: number) => void;
  onContentPresenceChange?: (hasContent: boolean) => void;
  onFocus?: () => void;
  onBlur?: () => void;
};

type RenderPart =
  | { type: "text"; key: string; text: string }
  | { type: "mention"; key: string; span: IntegrationMentionSpan }
  | { type: "link"; key: string; span: ComposerLinkSpan };

type ComposerEditState = {
  value: string;
  mentions: IntegrationMentionSpan[];
  selection: { start: number; end: number } | null;
};

type ComposerLinkSpan = {
  start: number;
  end: number;
  markdown: string;
  url: string;
  label: string;
  domain: string;
  /** A link to an earlier session (an @-mention), not a web page. */
  session?: boolean;
};

const canonicalMentionText = (mention: IntegrationMentionSpan["mention"]): string =>
  `@${mention.label}`;
const markdownLinkPattern =
  /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+|cowork:\/\/tasks\/[0-9a-f-]{36})\)/gi;
const SESSION_LINK_RE =
  /^cowork:\/\/tasks\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The composer text for an @-mentioned session: a link the agent and the app both read. */
export function sessionMentionMarkdown(title: string, taskId: string): string {
  const label =
    title
      .replace(/[[\]()\n\r]+/g, " ")
      // No address in the label: a title can't carry a link to another session.
      .replace(/[a-z][a-z0-9+.-]*:\/\/\S*/gi, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80) || "Untitled session";
  return `[${label}](cowork://tasks/${taskId})`;
}

function parseWebUrl(text: string): URL | null {
  try {
    const url = new URL(text);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

function formatComposerLinkLabel(url: URL): string {
  const host = url.hostname.replace(/^www\./i, "");
  const pathParts = url.pathname
    .split("/")
    .filter(Boolean)
    .map((part) => {
      // URL accepts literal percent signs and incomplete percent escapes.
      // Those URLs must still be pasteable even when their label cannot be decoded.
      try {
        return decodeURIComponent(part);
      } catch {
        return part;
      }
    });

  if (host === "github.com" && pathParts.length >= 2) {
    return `${pathParts[0]}/${pathParts[1].replace(/\.git$/i, "")}`;
  }

  const path = pathParts.slice(0, 2).join("/");
  return path ? `${host}/${path}` : host;
}

export function formatPastedWebLinkAsMarkdown(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  const url = parseWebUrl(trimmed);
  if (!url) return null;
  return `[${formatComposerLinkLabel(url)}](${url.toString()})`;
}

const endsWithLinkPattern = new RegExp(`(?:${markdownLinkPattern.source})$`, "i");

/**
 * Text as it goes in after `before`. A word right after a link gets a space: the chip's padding
 * hides that it is missing here, but the sent message shows it.
 */
export function composerTextToInsert(text: string, before: string): string {
  if (/^[\p{L}\p{N}]/u.test(text) && endsWithLinkPattern.test(before)) return ` ${text}`;
  return text;
}

/** Pasted text for the message: a web address becomes a link, set apart from the words around it. */
export function composerTextForPaste(text: string, before: string, after: string): string {
  const link = formatPastedWebLinkAsMarkdown(text);
  if (!link) return composerTextToInsert(text, before);
  const lead = /[\p{L}\p{M}\p{N}\p{Extended_Pictographic}.,:;!?%)\]}’”]$/u.test(before) ? " " : "";
  const trail = /^[\p{L}\p{N}[@]/u.test(after) ? " " : "";
  return `${lead}${link}${trail}`;
}

export function getPastedText(clipboardData: Pick<DataTransfer, "getData">): string {
  const plainText = clipboardData.getData("text/plain");
  if (plainText) return plainText;

  const html = clipboardData.getData("text/html");
  if (!html || typeof document === "undefined") return "";

  const container = document.createElement("div");
  container.innerHTML = html;
  return container.textContent ?? "";
}

function getFaviconUrl(domain: string): string {
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=32`;
}

function sortedValidMentions(
  value: string,
  mentions: IntegrationMentionSpan[],
): IntegrationMentionSpan[] {
  return mentions
    .filter((span) => {
      if (span.start < 0 || span.end <= span.start || span.end > value.length) return false;
      return value.slice(span.start, span.end) === canonicalMentionText(span.mention);
    })
    .sort((a, b) => a.start - b.start);
}

function parseMarkdownLinks(value: string, mentions: IntegrationMentionSpan[]): ComposerLinkSpan[] {
  const mentionRanges = sortedValidMentions(value, mentions);
  const links: ComposerLinkSpan[] = [];
  markdownLinkPattern.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = markdownLinkPattern.exec(value))) {
    const markdown = match[0];
    const label = match[1]?.trim();
    const urlText = match[2];
    const start = match.index;
    const end = start + markdown.length;
    if (!label || !urlText) continue;
    if (mentionRanges.some((span) => span.start < end && span.end > start)) continue;
    if (SESSION_LINK_RE.test(urlText)) {
      links.push({ start, end, markdown, url: urlText, label, domain: "", session: true });
      continue;
    }
    const url = parseWebUrl(urlText);
    if (!url) continue;
    links.push({
      start,
      end,
      markdown,
      url: url.toString(),
      label,
      domain: url.hostname.replace(/^www\./i, ""),
    });
  }
  return links;
}

function buildRenderParts(value: string, mentions: IntegrationMentionSpan[]): RenderPart[] {
  const parts: RenderPart[] = [];
  let cursor = 0;
  const tokens = [
    ...sortedValidMentions(value, mentions).map((span) => ({
      type: "mention" as const,
      start: span.start,
      end: span.end,
      span,
    })),
    ...parseMarkdownLinks(value, mentions).map((span) => ({
      type: "link" as const,
      start: span.start,
      end: span.end,
      span,
    })),
  ].sort((a, b) => a.start - b.start || b.end - a.end);

  for (const token of tokens) {
    if (token.start < cursor) continue;
    if (token.start > cursor) {
      parts.push({
        type: "text",
        key: `text:${cursor}:${token.start}`,
        text: value.slice(cursor, token.start),
      });
    }
    if (token.type === "mention") {
      parts.push({ type: "mention", key: token.span.spanId, span: token.span });
    } else {
      parts.push({ type: "link", key: `link:${token.start}:${token.end}`, span: token.span });
    }
    cursor = token.end;
  }
  if (cursor < value.length) {
    parts.push({ type: "text", key: `text:${cursor}:end`, text: value.slice(cursor) });
  }
  return parts;
}

function getTokenElement(node: Node | null): HTMLElement | null {
  let current: HTMLElement | null =
    node instanceof HTMLElement ? node : (node?.parentElement ?? null);
  while (current) {
    if (current.dataset.integrationMentionId || current.dataset.composerLinkText) return current;
    current = current.parentElement;
  }
  return null;
}

function textLengthForNode(node: Node, mentionsById: Map<string, IntegrationMentionSpan>): number {
  if (node instanceof HTMLElement && node.dataset.integrationMentionId) {
    const span = mentionsById.get(node.dataset.integrationMentionId);
    return span ? canonicalMentionText(span.mention).length : 0;
  }
  if (node instanceof HTMLElement && node.dataset.composerLinkText) {
    return node.dataset.composerLinkText.length;
  }
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent?.length ?? 0;
  }
  let length = 0;
  node.childNodes.forEach((child) => {
    length += textLengthForNode(child, mentionsById);
  });
  return length;
}

function getIndexForDomPosition(
  root: HTMLElement,
  targetNode: Node | null,
  targetOffset: number,
  mentionsById: Map<string, IntegrationMentionSpan>,
): number {
  if (!targetNode || !root.contains(targetNode)) return textLengthForNode(root, mentionsById);

  const tokenEl = getTokenElement(targetNode);
  if (tokenEl) {
    let index = 0;
    const children = Array.from(root.childNodes);
    for (const child of children) {
      if (child === tokenEl || child.contains(tokenEl)) {
        return index + (targetOffset > 0 ? textLengthForNode(child, mentionsById) : 0);
      }
      index += textLengthForNode(child, mentionsById);
    }
  }

  let index = 0;
  let found = false;
  const visit = (node: Node): void => {
    if (found) return;
    if (node instanceof HTMLElement && node.dataset.integrationMentionId) {
      index += textLengthForNode(node, mentionsById);
      return;
    }
    if (node instanceof HTMLElement && node.dataset.composerLinkText) {
      index += textLengthForNode(node, mentionsById);
      return;
    }
    if (node === targetNode) {
      if (node.nodeType === Node.TEXT_NODE) {
        index += Math.min(targetOffset, node.textContent?.length ?? 0);
      } else {
        const children = Array.from(node.childNodes).slice(0, targetOffset);
        children.forEach((child) => {
          index += textLengthForNode(child, mentionsById);
        });
      }
      found = true;
      return;
    }
    if (node.nodeType === Node.TEXT_NODE) {
      index += node.textContent?.length ?? 0;
      return;
    }
    node.childNodes.forEach(visit);
  };
  visit(root);
  return index;
}

function getSelectionIndex(
  root: HTMLElement,
  mentionsById: Map<string, IntegrationMentionSpan>,
): number {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return textLengthForNode(root, mentionsById);
  return getIndexForDomPosition(root, selection.anchorNode, selection.anchorOffset, mentionsById);
}

function findDomPosition(
  root: HTMLElement,
  target: number,
  mentionsById: Map<string, IntegrationMentionSpan>,
): { node: Node; offset: number } {
  let seen = 0;
  let fallback: { node: Node; offset: number } = { node: root, offset: root.childNodes.length };

  const visit = (node: Node): { node: Node; offset: number } | null => {
    if (node instanceof HTMLElement && node.dataset.integrationMentionId) {
      const length = textLengthForNode(node, mentionsById);
      if (target <= seen) return { node: node.parentNode || root, offset: childOffset(node) };
      if (target <= seen + length) {
        return { node: node.parentNode || root, offset: childOffset(node) + 1 };
      }
      seen += length;
      return null;
    }
    if (node instanceof HTMLElement && node.dataset.composerLinkText) {
      const length = textLengthForNode(node, mentionsById);
      if (target <= seen) return { node: node.parentNode || root, offset: childOffset(node) };
      if (target <= seen + length) {
        return { node: node.parentNode || root, offset: childOffset(node) + 1 };
      }
      seen += length;
      return null;
    }
    if (node.nodeType === Node.TEXT_NODE) {
      const length = node.textContent?.length ?? 0;
      if (target <= seen + length) {
        return { node, offset: Math.max(0, Math.min(length, target - seen)) };
      }
      seen += length;
      fallback = { node, offset: length };
      return null;
    }
    const children = Array.from(node.childNodes);
    if (children.length === 0 && target <= seen) return { node, offset: 0 };
    for (const child of children) {
      const result = visit(child);
      if (result) return result;
    }
    fallback = { node, offset: children.length };
    return null;
  };

  return visit(root) || fallback;
}

function childOffset(node: Node): number {
  if (!node.parentNode) return 0;
  return Array.prototype.indexOf.call(node.parentNode.childNodes, node) as number;
}

function setDomSelection(
  root: HTMLElement,
  start: number,
  end: number,
  mentionsById: Map<string, IntegrationMentionSpan>,
): void {
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  const startPos = findDomPosition(root, start, mentionsById);
  const endPos = findDomPosition(root, end, mentionsById);
  range.setStart(startPos.node, startPos.offset);
  range.setEnd(endPos.node, endPos.offset);
  selection.removeAllRanges();
  selection.addRange(range);
}

function readEditable(
  root: HTMLElement,
  mentionsById: Map<string, IntegrationMentionSpan>,
): { value: string; mentions: IntegrationMentionSpan[]; cursor: number } {
  let value = "";
  const mentions: IntegrationMentionSpan[] = [];

  const visit = (node: Node): void => {
    if (node instanceof HTMLElement && node.dataset.integrationMentionId) {
      const original = mentionsById.get(node.dataset.integrationMentionId);
      if (!original) return;
      const start = value.length;
      value += canonicalMentionText(original.mention);
      mentions.push({ ...original, start, end: value.length });
      return;
    }
    if (node instanceof HTMLElement && node.dataset.composerLinkText) {
      value += node.dataset.composerLinkText;
      return;
    }
    if (node.nodeType === Node.TEXT_NODE) {
      value += node.textContent ?? "";
      return;
    }
    node.childNodes.forEach(visit);
  };

  root.childNodes.forEach(visit);
  return { value, mentions, cursor: getSelectionIndex(root, mentionsById) };
}

function replaceRange(
  value: string,
  mentions: IntegrationMentionSpan[],
  start: number,
  end: number,
  replacement: string,
): { value: string; mentions: IntegrationMentionSpan[]; cursor: number } {
  const nextValue = `${value.slice(0, start)}${replacement}${value.slice(end)}`;
  const delta = replacement.length - (end - start);
  const nextMentions = mentions.flatMap((span) => {
    if (span.end <= start) return [span];
    if (span.start >= end) return [{ ...span, start: span.start + delta, end: span.end + delta }];
    return [];
  });
  return { value: nextValue, mentions: nextMentions, cursor: start + replacement.length };
}

/**
 * Replace `[start, end)` in the composer text. A range that touches a mention
 * or link chip is widened to the whole chip so a chip is never half-edited.
 */
export function applyComposerTextReplacement(
  value: string,
  mentions: IntegrationMentionSpan[],
  start: number,
  end: number,
  replacement: string,
): { value: string; mentions: IntegrationMentionSpan[]; cursor: number } {
  const validMentions = sortedValidMentions(value, mentions);
  const touchedSpans = [...validMentions, ...parseMarkdownLinks(value, validMentions)].filter(
    (span) => span.start < end && span.end > start,
  );
  const expandedStart = Math.min(start, ...touchedSpans.map((span) => span.start));
  const expandedEnd = Math.max(end, ...touchedSpans.map((span) => span.end));
  return replaceRange(value, validMentions, expandedStart, expandedEnd, replacement);
}

const composerGraphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export function getComposerDeletionRange(
  value: string,
  start: number,
  end: number,
  direction: "backward" | "forward",
): { start: number; end: number } {
  if (start !== end) return { start, end };
  // DOM offsets count UTF-16 code units. A visible character can span several
  // of them (emoji, combining accents, joined emoji), so never delete one unit.
  for (const segment of composerGraphemes.segment(value)) {
    const segmentEnd = segment.index + segment.segment.length;
    const touchesCaret =
      direction === "backward"
        ? segment.index < start && segmentEnd >= start
        : segment.index <= end && segmentEnd > end;
    if (touchesCaret) return { start: segment.index, end: segmentEnd };
  }
  return { start, end };
}

/**
 * The native input a handled keydown would have produced. The editor applies
 * the edit itself on keydown and cancels the key, which already suppresses the
 * native input in Chromium. The echo is kept only to drop a stray copy of that
 * same edit; it must never swallow a different input that happens to arrive
 * before the next task (a paste, IME commit, dictation, or programmatic text
 * insertion right after Shift+Enter).
 */
export type KeyboardEditEcho = {
  inputTypes: readonly string[];
  data?: string;
};

const LINE_BREAK_INPUT_TYPES = ["insertLineBreak", "insertParagraph"] as const;
const BACKWARD_DELETE_INPUT_TYPES = [
  "deleteContentBackward",
  "deleteWordBackward",
  "deleteSoftLineBackward",
  "deleteHardLineBackward",
] as const;
const FORWARD_DELETE_INPUT_TYPES = [
  "deleteContentForward",
  "deleteWordForward",
  "deleteSoftLineForward",
  "deleteHardLineForward",
] as const;

export function keyboardEditEchoForKey(key: string): KeyboardEditEcho | null {
  if (key === "Enter") return { inputTypes: LINE_BREAK_INPUT_TYPES };
  if (key === "Backspace") return { inputTypes: BACKWARD_DELETE_INPUT_TYPES };
  if (key === "Delete") return { inputTypes: FORWARD_DELETE_INPUT_TYPES };
  if (key.length === 1) return { inputTypes: ["insertText"], data: key };
  return null;
}

export function isKeyboardEditEcho(
  echo: KeyboardEditEcho,
  inputType: string,
  data: string | null,
): boolean {
  if (!echo.inputTypes.includes(inputType)) return false;
  return echo.data === undefined || data === echo.data;
}

/**
 * One IME composition (Chinese, Japanese or Korean input, dictation preview).
 * While it runs the browser owns the marked text node and the selection:
 * replacing the node or moving the selection ends the composition, and the
 * candidate window closes on the next key.
 */
type ComposerComposition = {
  /** The text the composition started from and every value it reported. */
  ownValues: Set<string>;
  /** The parent replaced the text with something else while composing. */
  externalChange: boolean;
};

/** Whether the editor DOM already shows exactly these parts, node for node. */
function domMatchesRenderParts(root: HTMLElement, parts: RenderPart[]): boolean {
  const nodes = root.childNodes;
  if (nodes.length !== parts.length) return false;
  return parts.every((part, index) => {
    const node = nodes[index];
    if (part.type === "text") {
      return node.nodeType === Node.TEXT_NODE && node.textContent === part.text;
    }
    if (!(node instanceof HTMLElement)) return false;
    if (part.type === "mention") return node.dataset.integrationMentionId === part.span.spanId;
    return node.dataset.composerLinkText === part.span.markdown;
  });
}

function domSelectionIs(
  root: HTMLElement,
  target: { start: number; end: number },
  mentionsById: Map<string, IntegrationMentionSpan>,
): boolean {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return false;
  if (!root.contains(selection.anchorNode) || !root.contains(selection.focusNode)) return false;
  const anchor = getIndexForDomPosition(
    root,
    selection.anchorNode,
    selection.anchorOffset,
    mentionsById,
  );
  const focus = getIndexForDomPosition(
    root,
    selection.focusNode,
    selection.focusOffset,
    mentionsById,
  );
  return Math.min(anchor, focus) === target.start && Math.max(anchor, focus) === target.end;
}

function sameMentionSpans(a: IntegrationMentionSpan[], b: IntegrationMentionSpan[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (span, index) =>
        span.spanId === b[index].spanId &&
        span.start === b[index].start &&
        span.end === b[index].end,
    )
  );
}

function renderComposerDom(root: HTMLElement, parts: RenderPart[]): void {
  const fragment = document.createDocumentFragment();

  for (const part of parts) {
    if (part.type === "text") {
      fragment.appendChild(document.createTextNode(part.text));
      continue;
    }

    if (part.type === "link") {
      const chip = document.createElement("span");
      chip.className = "composer-link-chip";
      chip.contentEditable = "false";
      chip.dataset.composerLinkText = part.span.markdown;
      chip.title = part.span.session ? "Earlier session" : part.span.url;

      let icon: HTMLElement;
      if (part.span.session) {
        // A session, not a site: a fixed icon, nothing fetched.
        icon = document.createElement("span");
        icon.className = "composer-link-session-icon";
        icon.setAttribute("aria-hidden", "true");
        chip.classList.add("composer-session-chip");
      } else {
        const favicon = document.createElement("img");
        favicon.className = "composer-link-favicon";
        favicon.onerror = () => {
          favicon.hidden = true;
        };
        favicon.src = getFaviconUrl(part.span.domain);
        favicon.alt = "";
        favicon.draggable = false;
        icon = favicon;
      }

      const label = document.createElement("span");
      label.className = "composer-link-label";
      label.textContent = part.span.label;

      chip.append(icon, label);
      fragment.appendChild(chip);
      continue;
    }

    const chip = document.createElement("span");
    chip.className = "integration-mention-chip";
    chip.contentEditable = "false";
    chip.dataset.integrationMentionId = part.span.spanId;

    const icon = document.createElement("span");
    icon.className = "integration-mention-icon integration-mention-icon-xs";
    renderIntegrationMentionIconContent(icon, part.span.mention.iconKey, part.span.mention.label);

    const label = document.createElement("span");
    label.className = "integration-mention-chip-label";
    label.textContent = part.span.mention.label;

    chip.append(icon, label);
    fragment.appendChild(chip);
  }

  root.replaceChildren(fragment);
}

export const PromptComposerInput = forwardRef<PromptComposerInputHandle, PromptComposerInputProps>(
  function PromptComposerInput(
    {
      paneNavigation,
      taskId,
      draftRevision = 0,
      value,
      prediction,
      onDismissPrediction,
      mentions,
      className,
      placeholder,
      ariaLabel,
      onChange,
      onKeyDown,
      onPaste,
      onCursorChange,
      onContentPresenceChange,
      onFocus,
      onBlur,
    },
    ref,
  ) {
    const rootRef = useRef<HTMLDivElement>(null);
    const pendingSelectionRef = useRef<{ start: number; end: number } | null>(null);
    const pendingKeyboardEchoRef = useRef<KeyboardEditEcho | null>(null);
    const pasteHandledRef = useRef(false);
    const compositionRef = useRef<ComposerComposition | null>(null);
    const validMentions = useMemo(() => sortedValidMentions(value, mentions), [mentions, value]);
    const mentionsById = useMemo(
      () => new Map(validMentions.map((span) => [span.spanId, span])),
      [validMentions],
    );
    const parts = useMemo(() => buildRenderParts(value, validMentions), [validMentions, value]);
    // The text every edit builds on. Edits update it synchronously, so a second
    // edit that arrives before the parent re-renders with the first one starts
    // from the first edit's result (and caret) instead of the stale `value`
    // prop. Each committed render resets it to the props.
    const committedRef = useRef({ value, mentions: validMentions });
    const editStateRef = useRef<ComposerEditState>({
      value,
      mentions: validMentions,
      selection: null,
    });

    const resize = useCallback((_shrink = false) => {
      const root = rootRef.current;
      if (!root) return;
      // Always measure from the natural content height. Keeping the previous
      // inline height makes a newly wrapped line paint outside the flex row
      // until a later resize pass catches up.
      root.style.height = "auto";
      const nextHeight = Math.min(root.scrollHeight, 200);
      root.style.height = `${Math.max(24, nextHeight)}px`;
    }, []);

    // A resize pass that runs while the editor has no layout width (mounted
    // hidden, mid view switch, before fonts settle) measures one line and the
    // height sticks until the value changes again. Re-measure whenever the
    // editor's width changes; height-only changes come from resize itself.
    useEffect(() => {
      const root = rootRef.current;
      if (!root || typeof ResizeObserver === "undefined") return;
      let lastWidth = root.clientWidth;
      const observer = new ResizeObserver(() => {
        const width = root.clientWidth;
        if (width === lastWidth) return;
        lastWidth = width;
        resize();
      });
      observer.observe(root);
      return () => observer.disconnect();
    }, [resize]);

    const applySelection = useCallback(
      (start: number, end: number) => {
        const root = rootRef.current;
        if (!root) return;
        setDomSelection(root, start, end, mentionsById);
      },
      [mentionsById],
    );

    useImperativeHandle(
      ref,
      () => ({
        focus: () => rootRef.current?.focus(),
        setSelectionRange: (start, end) => {
          pendingSelectionRef.current = { start, end };
          // Moving the selection would end the composition; it applies once it ends.
          if (compositionRef.current) return;
          applySelection(start, end);
        },
        getSelectionStart: () =>
          rootRef.current ? getSelectionIndex(rootRef.current, mentionsById) : value.length,
        resize,
      }),
      [applySelection, mentionsById, resize, value.length],
    );

    // Brings the DOM in line with the props. A DOM that already shows them (the
    // browser made the edit itself: an IME commit, dictation, a modified delete)
    // keeps its nodes and caret.
    const syncDomToProps = useCallback(() => {
      const root = rootRef.current;
      const replaced =
        !!root && typeof document !== "undefined" && !domMatchesRenderParts(root, parts);
      if (root && replaced) renderComposerDom(root, parts);
      onContentPresenceChange?.(value.length > 0);
      resize();
      const pending = pendingSelectionRef.current;
      if (!pending) return;
      pendingSelectionRef.current = null;
      if (root && !replaced && domSelectionIs(root, pending, mentionsById)) return;
      applySelection(pending.start, pending.end);
    }, [applySelection, mentionsById, onContentPresenceChange, parts, resize, value.length]);

    useLayoutEffect(() => {
      const composition = compositionRef.current;
      if (!composition) {
        syncDomToProps();
        return;
      }
      // Leave the composing DOM and selection alone until compositionend. A value
      // this composition did not report (another session's draft, a cleared
      // composer) wins then, instead of the stale composing text.
      if (!composition.ownValues.has(value)) composition.externalChange = true;
      resize();
    }, [prediction, resize, syncDomToProps, value]);

    // Runs after every commit: once the parent has rendered, its props are the
    // source of truth again and the DOM selection reflects the last edit.
    useLayoutEffect(() => {
      committedRef.current = { value, mentions: validMentions };
      editStateRef.current = { value, mentions: validMentions, selection: null };
    });

    // The conversation editor is keyed by task and tab. Wait for its own draft
    // to hydrate before mapping the saved offsets back through mentions and links.
    const pendingReturn = useRef(taskId ? paneNavigation?.positions.get(taskId) : undefined);
    const returningFromModal = useRef(false);
    useLayoutEffect(() => {
      const root = rootRef.current;
      if (!root || !taskId || !paneNavigation) return;
      const restore = (position: typeof pendingReturn.current) => {
        if (
          !position ||
          compositionRef.current ||
          !root.isConnected ||
          position.revision !== draftRevision ||
          position.length !== value.length
        )
          return;
        const anchor = findDomPosition(root, position.anchor, mentionsById);
        const focus = findDomPosition(root, position.focus, mentionsById);
        root.focus({ preventScroll: true });
        window
          .getSelection()
          ?.setBaseAndExtent(anchor.node, anchor.offset, focus.node, focus.offset);
      };
      if (pendingReturn.current && (value.length || !pendingReturn.current.length)) {
        const saved = pendingReturn.current;
        pendingReturn.current = undefined;
        if (mayRestoreFocus()) restore(saved);
      }
      const remember = () => {
        const selection = window.getSelection();
        if (
          !selection ||
          compositionRef.current ||
          document.activeElement !== root ||
          !root.contains(selection.anchorNode) ||
          !root.contains(selection.focusNode)
        )
          return;
        rememberPosition(paneNavigation, taskId, {
          revision: draftRevision,
          length: value.length,
          anchor: getIndexForDomPosition(
            root,
            selection.anchorNode,
            selection.anchorOffset,
            mentionsById,
          ),
          focus: getIndexForDomPosition(
            root,
            selection.focusNode,
            selection.focusOffset,
            mentionsById,
          ),
        });
      };
      const blur = () => {
        returningFromModal.current = navigationModalOpen();
      };
      const focus = () => {
        pendingReturn.current = undefined;
        if (!returningFromModal.current) return;
        returningFromModal.current = false;
        const saved = paneNavigation.positions.get(taskId);
        queueMicrotask(() => {
          if (document.activeElement === root && !navigationModalOpen()) restore(saved);
        });
      };
      root.addEventListener("blur", blur);
      root.addEventListener("focus", focus);
      document.addEventListener("selectionchange", remember);
      return () => {
        root.removeEventListener("blur", blur);
        root.removeEventListener("focus", focus);
        document.removeEventListener("selectionchange", remember);
      };
    }, [taskId, paneNavigation, draftRevision, value.length, mentionsById]);

    const recordUnrenderedEdit = useCallback((next: ComposerEditState) => {
      editStateRef.current = next;
      // A parent that keeps its state unchanged does not re-render, so the
      // layout effect above never resets the edit state. Fall back to the
      // committed props once the current task's synchronous work is done; a
      // parent that does re-render has already committed by then.
      queueMicrotask(() => {
        if (editStateRef.current !== next) return;
        editStateRef.current = { ...committedRef.current, selection: null };
      });
    }, []);

    const emitDomChange = useCallback(
      (shrink: boolean) => {
        const root = rootRef.current;
        if (!root) return;
        const composition = compositionRef.current;
        // The text this composition was typed into has been replaced; reporting
        // the stale DOM would write it into the new owner's draft.
        if (composition?.externalChange) return;
        const snapshot = readEditable(root, mentionsById);
        const caret = { start: snapshot.cursor, end: snapshot.cursor };
        recordUnrenderedEdit({
          value: snapshot.value,
          mentions: snapshot.mentions,
          selection: caret,
        });
        // A composing caret stays where the IME put it.
        if (composition) composition.ownValues.add(snapshot.value);
        else pendingSelectionRef.current = caret;
        onContentPresenceChange?.(snapshot.value.length > 0);
        onChange(snapshot.value, snapshot.cursor, snapshot.mentions, shrink);
      },
      [mentionsById, onChange, onContentPresenceChange, recordUnrenderedEdit],
    );

    const startComposition = useCallback(() => {
      // A selection still pending here was already applied; keeping it would pull
      // the caret back to it at compositionend. Calls made while composing defer.
      pendingSelectionRef.current = null;
      compositionRef.current = {
        ownValues: new Set([committedRef.current.value, editStateRef.current.value]),
        externalChange: false,
      };
    }, []);

    const finishComposition = useCallback(() => {
      const composition = compositionRef.current;
      if (!composition) return;
      compositionRef.current = null;
      const root = rootRef.current;
      if (root && !composition.externalChange) {
        const snapshot = readEditable(root, mentionsById);
        const committed = committedRef.current;
        if (
          snapshot.value !== committed.value ||
          !sameMentionSpans(snapshot.mentions, committed.mentions)
        ) {
          // The parent's render with the committed text brings the DOM in line.
          emitDomChange(false);
          return;
        }
        // Keep the caret where the IME left it if the DOM has to be redrawn.
        const anchor = window.getSelection()?.anchorNode;
        if (!pendingSelectionRef.current && anchor && root.contains(anchor)) {
          pendingSelectionRef.current = { start: snapshot.cursor, end: snapshot.cursor };
        }
      }
      syncDomToProps();
    }, [emitDomChange, mentionsById, syncDomToProps]);

    const applyTextReplacement = useCallback(
      (start: number, end: number, replacement: string) => {
        const base = editStateRef.current;
        const next = applyComposerTextReplacement(
          base.value,
          base.mentions,
          start,
          end,
          replacement,
        );
        const caret = { start: next.cursor, end: next.cursor };
        recordUnrenderedEdit({ value: next.value, mentions: next.mentions, selection: caret });
        pendingSelectionRef.current = caret;
        onContentPresenceChange?.(next.value.length > 0);
        onChange(next.value, next.cursor, next.mentions, next.value.length < base.value.length);
      },
      [onChange, onContentPresenceChange, recordUnrenderedEdit],
    );

    const getSelectionRange = useCallback(() => {
      // An edit that has not been rendered yet leaves the DOM selection behind
      // the text; its caret is the one the next edit must use.
      const unrendered = editStateRef.current.selection;
      if (unrendered) return { start: unrendered.start, end: unrendered.end };
      const root = rootRef.current;
      const selection = window.getSelection();
      if (!root || !selection || selection.rangeCount === 0) {
        const cursor = root
          ? getSelectionIndex(root, mentionsById)
          : editStateRef.current.value.length;
        return { start: cursor, end: cursor };
      }
      const anchor = getIndexForDomPosition(
        root,
        selection.anchorNode,
        selection.anchorOffset,
        mentionsById,
      );
      const focus = getIndexForDomPosition(
        root,
        selection.focusNode,
        selection.focusOffset,
        mentionsById,
      );
      return { start: Math.min(anchor, focus), end: Math.max(anchor, focus) };
    }, [mentionsById]);

    const applyPastedText = useCallback(
      (text: string) => {
        const { start, end } = getSelectionRange();
        const { value } = editStateRef.current;
        applyTextReplacement(
          start,
          end,
          composerTextForPaste(text, value.slice(0, start), value.slice(end)),
        );
      },
      [applyTextReplacement, getSelectionRange],
    );

    const applyTypedText = useCallback(
      (text: string) => {
        const { start, end } = getSelectionRange();
        const before = editStateRef.current.value.slice(0, start);
        applyTextReplacement(start, end, composerTextToInsert(text, before));
      },
      [applyTextReplacement, getSelectionRange],
    );

    const deleteSelectionRange = useCallback(
      (direction: "backward" | "forward") => {
        const selection = getSelectionRange();
        const range = getComposerDeletionRange(
          editStateRef.current.value,
          selection.start,
          selection.end,
          direction,
        );
        if (range.start === range.end) return;
        applyTextReplacement(range.start, range.end, "");
      },
      [applyTextReplacement, getSelectionRange],
    );

    const markKeyboardEditHandled = useCallback((key: string) => {
      const echo = keyboardEditEchoForKey(key);
      pendingKeyboardEchoRef.current = echo;
      if (!echo) return;
      window.setTimeout(() => {
        if (pendingKeyboardEchoRef.current === echo) pendingKeyboardEchoRef.current = null;
      }, 0);
    }, []);

    const markPasteHandled = useCallback(() => {
      pasteHandledRef.current = true;
      window.setTimeout(() => {
        pasteHandledRef.current = false;
      }, 0);
    }, []);

    const handleNativeBeforeInput = useCallback(
      (nativeEvent: InputEvent) => {
        // Composition input is the IME's; cancelling it ends the composition.
        if (nativeEvent.isComposing || compositionRef.current) return;
        const inputType = nativeEvent.inputType;
        const keyboardEcho = pendingKeyboardEchoRef.current;
        if (keyboardEcho) {
          pendingKeyboardEchoRef.current = null;
          if (isKeyboardEditEcho(keyboardEcho, inputType, nativeEvent.data)) {
            nativeEvent.preventDefault();
            return;
          }
        }

        if (inputType === "insertFromPaste") {
          if (pasteHandledRef.current) {
            nativeEvent.preventDefault();
            pasteHandledRef.current = false;
            return;
          }

          const dataTransfer = nativeEvent.dataTransfer;
          if (dataTransfer?.files.length) return;
          const text = dataTransfer ? getPastedText(dataTransfer) : nativeEvent.data;
          if (typeof text !== "string" || !text) return;

          nativeEvent.preventDefault();
          applyPastedText(text);
          markPasteHandled();
          return;
        }

        if (inputType === "insertText") {
          const text = nativeEvent.data;
          if (typeof text !== "string") return;
          nativeEvent.preventDefault();
          applyTypedText(text);
          return;
        }

        if (inputType === "insertParagraph" || inputType === "insertLineBreak") {
          nativeEvent.preventDefault();
          const range = getSelectionRange();
          applyTextReplacement(range.start, range.end, "\n");
          return;
        }

        if (inputType === "deleteContentBackward") {
          nativeEvent.preventDefault();
          deleteSelectionRange("backward");
          return;
        }

        if (inputType === "deleteContentForward") {
          nativeEvent.preventDefault();
          deleteSelectionRange("forward");
        }
      },
      [
        applyPastedText,
        applyTextReplacement,
        applyTypedText,
        deleteSelectionRange,
        getSelectionRange,
        markPasteHandled,
      ],
    );

    useLayoutEffect(() => {
      const root = rootRef.current;
      if (!root) return;
      const listener = (event: Event) => handleNativeBeforeInput(event as InputEvent);
      root.addEventListener("beforeinput", listener);
      return () => root.removeEventListener("beforeinput", listener);
    }, [handleNativeBeforeInput]);

    const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
      // A new key press ends the window in which the previous key's native
      // input could still arrive.
      pendingKeyboardEchoRef.current = null;
      // The parent handles Enter as Send and Tab/Enter as mention acceptance.
      // A composition commit belongs to the IME and must not reach those shortcuts.
      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
      // A key outside a composition means it has ended, even if compositionend
      // never arrived; the editor must not stay frozen.
      finishComposition();
      if (
        !value &&
        prediction &&
        !event.nativeEvent.isComposing &&
        !event.shiftKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey
      ) {
        if (event.key === "Tab") {
          event.preventDefault();
          applyTextReplacement(0, 0, prediction);
          onDismissPrediction?.();
          return;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          onDismissPrediction?.();
          return;
        }
      }
      onKeyDown(event);
      if (event.defaultPrevented) return;
      if (event.key === "Enter" && event.shiftKey) {
        event.preventDefault();
        markKeyboardEditHandled(event.key);
        const range = getSelectionRange();
        applyTextReplacement(range.start, range.end, "\n");
        return;
      }

      // Let Chromium choose the native word/line boundary for modified delete
      // shortcuts, then read the resulting DOM through onInput.
      const hasDeleteModifier = event.metaKey || event.ctrlKey || event.altKey;
      if (event.key === "Backspace" && !hasDeleteModifier) {
        event.preventDefault();
        markKeyboardEditHandled(event.key);
        deleteSelectionRange("backward");
        return;
      }

      if (event.key === "Delete" && !hasDeleteModifier) {
        event.preventDefault();
        markKeyboardEditHandled(event.key);
        deleteSelectionRange("forward");
        return;
      }

      const isPlainTextKey =
        event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey;
      if (!isPlainTextKey) return;

      event.preventDefault();
      markKeyboardEditHandled(event.key);
      applyTypedText(event.key);
    };

    const handlePaste = (event: ReactClipboardEvent<HTMLDivElement>) => {
      void onPaste(event);
      if (event.defaultPrevented) {
        pasteHandledRef.current = false;
        return;
      }
      if (pasteHandledRef.current) {
        event.preventDefault();
        pasteHandledRef.current = false;
        return;
      }
      const text = getPastedText(event.clipboardData);
      if (!text) return;
      event.preventDefault();
      applyPastedText(text);
      markPasteHandled();
    };

    const handleCopy = (event: ReactClipboardEvent<HTMLDivElement>) => {
      const range = getSelectionRange();
      if (range.start === range.end) return;
      event.clipboardData.setData(
        "text/plain",
        editStateRef.current.value.slice(range.start, range.end),
      );
      event.preventDefault();
    };

    const handleCut = (event: ReactClipboardEvent<HTMLDivElement>) => {
      const range = getSelectionRange();
      if (range.start === range.end) return;
      event.clipboardData.setData(
        "text/plain",
        editStateRef.current.value.slice(range.start, range.end),
      );
      event.preventDefault();
      applyTextReplacement(range.start, range.end, "");
    };

    const handleCursorChange = () => {
      const root = rootRef.current;
      if (!root) return;
      onCursorChange(getSelectionIndex(root, mentionsById));
    };

    const handleKeyUp = (event: ReactKeyboardEvent<HTMLDivElement>) => {
      pendingKeyboardEchoRef.current = null;
      // Escape closes the "/" or "@" menu without moving the caret. Reporting its release as a
      // caret move would reopen the menu it just closed.
      if (event.key === "Escape") return;
      handleCursorChange();
    };

    return (
      <div
        ref={rootRef}
        className={`prompt-composer-input ${className}`}
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        aria-label={ariaLabel}
        data-placeholder={!value && prediction ? prediction : placeholder || ""}
        data-has-prediction={!value && !!prediction ? "true" : undefined}
        aria-description={
          !value && prediction
            ? `Suggested next message: ${prediction}. Press Tab to accept or Escape to dismiss.`
            : undefined
        }
        onInput={(event) => {
          if (!compositionRef.current && (event.nativeEvent as InputEvent).isComposing) {
            startComposition();
          }
          emitDomChange(false);
        }}
        onCompositionStart={startComposition}
        onCompositionEnd={finishComposition}
        onKeyDown={handleKeyDown}
        onKeyUp={handleKeyUp}
        onMouseUp={handleCursorChange}
        onPaste={handlePaste}
        onCopy={handleCopy}
        onCut={handleCut}
        onFocus={onFocus}
        onBlur={() => {
          // Losing focus ends any composition.
          finishComposition();
          onBlur?.();
        }}
        spellCheck
      >
        {typeof document === "undefined"
          ? parts.map((part) =>
              part.type === "text" ? (
                <span key={part.key}>{part.text}</span>
              ) : part.type === "mention" ? (
                <span
                  key={part.key}
                  className="integration-mention-chip"
                  contentEditable={false}
                  data-integration-mention-id={part.span.spanId}
                >
                  <IntegrationMentionIcon
                    iconKey={part.span.mention.iconKey}
                    label={part.span.mention.label}
                    size="xs"
                  />
                  <span className="integration-mention-chip-label">{part.span.mention.label}</span>
                </span>
              ) : (
                <span
                  key={part.key}
                  className="composer-link-chip"
                  contentEditable={false}
                  data-composer-link-text={part.span.markdown}
                  title={part.span.url}
                >
                  <img
                    className="composer-link-favicon"
                    src={getFaviconUrl(part.span.domain)}
                    onError={(event) => {
                      event.currentTarget.hidden = true;
                    }}
                    onLoad={(event) => {
                      event.currentTarget.hidden = false;
                    }}
                    alt=""
                    draggable={false}
                  />
                  <span className="composer-link-label">{part.span.label}</span>
                </span>
              ),
            )
          : null}
      </div>
    );
  },
);
