import { useTranslation } from "../../i18n/useTranslation";
import { useLayoutEffect, useRef, type RefObject } from "react";

import { SESSION_FIND_PROMPT_KEY } from "../../utils/session-find";
import { transcriptSearchPassages, type TranscriptSearchJump } from "./transcript-search-jump";

const PASSAGE_HIGHLIGHT = "cowork-search-passage";

function passageRanges(root: HTMLElement, query: string): Range[] {
  const document = root.ownerDocument;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const runs: { node: Node; start: number; end: number }[] = [];
  let text = "";
  let previousBlock: Element | null = null;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!node.nodeValue || parent?.closest("button, textarea, script, style, [aria-hidden=true]"))
      continue;
    const block = parent?.closest("p, li, pre, div, td, th, h1, h2, h3, h4, h5, h6") ?? null;
    if (previousBlock !== block && text) text += "\n";
    previousBlock = block;
    const start = text.length;
    text += node.nodeValue;
    runs.push({ node, start, end: text.length });
  }
  const ranges: Range[] = [];
  let cursor = 0;
  for (const [start, end] of transcriptSearchPassages(text, query)) {
    while (cursor < runs.length && runs[cursor].end <= start) cursor++;
    const first = runs[cursor];
    while (cursor < runs.length && runs[cursor].end < end) cursor++;
    const last = runs[cursor];
    if (!first || !last) break;
    const range = document.createRange();
    range.setStart(first.node, Math.max(0, start - first.start));
    range.setEnd(last.node, end - last.start);
    ranges.push(range);
  }
  return ranges;
}

export function useTranscriptSearchJump({
  jump,
  rowKey,
  rowMounted,
  virtualized,
  containerRef,
  revealRow,
  captureAnchor,
  onResult,
  onDismiss,
}: {
  jump: TranscriptSearchJump | null;
  rowKey: string | null;
  rowMounted: boolean;
  virtualized: boolean;
  containerRef: RefObject<HTMLDivElement | null>;
  revealRow: (key: string) => boolean;
  captureAnchor: () => void;
  onResult?: (requestId: number, found: boolean) => void;
  onDismiss?: () => void;
}) {
  const { language, t } = useTranslation();
  const reported = useRef<number | null>(null);
  const focusedRequest = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (!jump) return;
    // Removing a focused virtual row leaves focus on the document. Remember its owner across
    // remounts, unless the reader clicks or focuses something else in the meantime.
    const trackFocusOwner = (event: Event) => {
      const row =
        event.target instanceof Element && event.target.closest("[data-transcript-search-hit]");
      focusedRequest.current =
        row && row.getAttribute("data-transcript-search-hit") === jump.eventId
          ? jump.requestId
          : null;
    };
    document.addEventListener("focusin", trackFocusOwner, true);
    document.addEventListener("pointerdown", trackFocusOwner, true);
    return () => {
      document.removeEventListener("focusin", trackFocusOwner, true);
      document.removeEventListener("pointerdown", trackFocusOwner, true);
      focusedRequest.current = null;
    };
  }, [jump]);
  const actions = useRef({ revealRow, captureAnchor, onResult, onDismiss });
  useLayoutEffect(() => {
    actions.current = { revealRow, captureAnchor, onResult, onDismiss };
  });

  useLayoutEffect(() => {
    if (!jump) return;
    function report(found: boolean) {
      if (!jump || reported.current === jump.requestId) return;
      reported.current = jump.requestId;
      actions.current.onResult?.(jump.requestId, found);
    }
    if (!rowKey) {
      report(false);
      return;
    }

    let target: HTMLElement | null = null;
    let observer: MutationObserver | undefined;
    const previousAttributes = new Map<string, string | null>();
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) actions.current.onDismiss?.();
    };
    // Parent layout effects release the latest-message pin before this frame.
    let frame = 0;
    let attempts = 0;
    const reveal = () => {
      // The scroll container is an ancestor. Its ref attaches after child layout effects.
      const container = containerRef.current;
      const root =
        rowKey === SESSION_FIND_PROMPT_KEY
          ? container?.querySelector<HTMLElement>("[data-session-find-root]")
          : container?.querySelector<HTMLElement>(`[data-task-feed-row="${CSS.escape(rowKey)}"]`);
      if (!container || !root) {
        if (reported.current === jump.requestId) return;
        // Switching pages or measuring rows can invalidate the first estimated offset.
        // Consult the current virtual layout until the exact row actually mounts.
        if (++attempts >= 120) {
          report(false);
          return;
        }
        actions.current.revealRow(rowKey);
        frame = requestAnimationFrame(reveal);
        return;
      }
      target =
        root?.querySelector<HTMLElement>(
          ".chat-message, .agent-inbound-message, .code-block-run-sent, .transcript-search-excerpt",
        ) ?? root;
      if (!target || !target.hasChildNodes()) {
        report(false);
        return;
      }
      for (const name of ["data-transcript-search-hit", "tabindex", "role", "aria-label"]) {
        previousAttributes.set(name, target.getAttribute(name));
      }
      target.dataset.transcriptSearchHit = jump.eventId;
      target.tabIndex = -1;
      target.setAttribute("role", "group");
      target.setAttribute("aria-label", t("conversation.searchJump.selectedResultAria"));
      target.addEventListener("keydown", dismiss);
      if (target instanceof HTMLDetailsElement && reported.current !== jump.requestId)
        target.open = true;
      const paint = () => {
        if (!target) return null;
        const ranges = passageRanges(target, jump.query);
        if (ranges.length && globalThis.CSS?.highlights && typeof Highlight !== "undefined") {
          CSS.highlights.set(PASSAGE_HIGHLIGHT, new Highlight(...ranges));
        } else {
          globalThis.CSS?.highlights?.delete(PASSAGE_HIGHLIGHT);
        }
        return ranges[0] ?? null;
      };
      const range = paint();
      if (reported.current !== jump.requestId) {
        target.focus({ preventScroll: true });
        const passage = range?.getBoundingClientRect();
        const rect = passage?.height ? passage : target.getBoundingClientRect();
        const viewport = container.getBoundingClientRect();
        container.scrollTop +=
          rect.top -
          viewport.top -
          (container.clientHeight - Math.min(rect.height, container.clientHeight)) / 2;
        actions.current.captureAnchor();
        report(true);
      } else if (
        focusedRequest.current === jump.requestId &&
        document.activeElement === document.body
      ) {
        target.focus({ preventScroll: true });
      }
      // Deferred markdown replaces text nodes after mount. Repaint without moving the reader.
      observer = new MutationObserver(paint);
      observer.observe(target, { childList: true, subtree: true, characterData: true });
    };
    frame = requestAnimationFrame(reveal);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      if (target) {
        for (const [name, value] of previousAttributes) {
          if (value === null) target.removeAttribute(name);
          else target.setAttribute(name, value);
        }
        target.removeEventListener("keydown", dismiss);
        globalThis.CSS?.highlights?.delete(PASSAGE_HIGHLIGHT);
      }
    };
  }, [containerRef, jump, language, rowKey, rowMounted, virtualized]);
}
