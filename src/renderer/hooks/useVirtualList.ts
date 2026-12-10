/**
 * useVirtualList
 *
 * React hook that manages a virtual scroll window.  Only the visible items
 * (plus an overscan buffer) are rendered to the DOM.  Item heights come from
 * a caller-supplied function — typically backed by PretextMeasurer — with a
 * fixed `estimatedItemHeight` fallback.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface VirtualItem<T> {
  item: T;
  index: number;
  offsetTop: number;
  height: number;
}

export interface UseVirtualListOptions<T> {
  /** The full list of items. */
  items: T[];
  /** Ref to the scrollable outer container. */
  containerRef: RefObject<HTMLElement | null>;
  /** Return the pixel height for an item.  Should be cheap (pretext‑backed). */
  getItemHeight: (item: T, index: number) => number;
  /** Fallback height when getItemHeight is not available. */
  estimatedItemHeight?: number;
  /** Extra items rendered above/below the viewport. */
  overscan?: number;
  /** Master switch — when false the hook returns all items unstyled. */
  enabled?: boolean;
  /** Top offset of the list content within the scroll container. */
  scrollOffsetTop?: number;
  /** Skip the next item-count auto-scroll, used when callers prepend history. */
  suppressAutoScrollOnItemsChange?: boolean;
  /** Stable task/surface key; a new key lands the list on its latest item. */
  scrollAnchorKey?: string | null;
  scrollToLatestOnKeyChange?: boolean;
}

export interface UseVirtualListResult<T> {
  /** Items visible in (or near) the viewport, with layout metadata. */
  virtualItems: VirtualItem<T>[];
  /** Total content height in pixels. */
  totalHeight: number;
  /** Scroll the container so that `index` is visible. */
  scrollToIndex: (index: number) => void;
  /** Scroll the container to the very bottom. */
  scrollToBottom: () => void;
  /** Top offset of the item at `index` within the list, or null when out of range. */
  getItemOffset: (index: number) => number | null;
  /** Re-read the container's scroll position now, after a caller moved it. */
  syncScrollPosition: () => void;
  /** Whether the user's scroll position is pinned to the bottom. */
  isAtBottom: boolean;
  /** First item index currently rendered, including overscan. */
  visibleStartIndex: number;
  /** Last item index currently rendered, including overscan. */
  visibleEndIndex: number;
}

export function shouldAutoScrollOnItemsChange(options: {
  itemCountChanged: boolean;
  enabled: boolean;
  suppressAutoScrollOnItemsChange: boolean;
  isAtBottom: boolean;
}): boolean {
  return (
    options.itemCountChanged &&
    options.enabled &&
    !options.suppressAutoScrollOnItemsChange &&
    options.isAtBottom
  );
}

// ---------------------------------------------------------------------------
// Height accumulator (pure function, testable)
// ---------------------------------------------------------------------------

export function computeOffsets(
  count: number,
  getHeight: (index: number) => number,
): { offsets: number[]; totalHeight: number } {
  const offsets = Array.from<number>({ length: count });
  let cumulative = 0;
  for (let i = 0; i < count; i++) {
    offsets[i] = cumulative;
    cumulative += getHeight(i);
  }
  return { offsets, totalHeight: cumulative };
}

/**
 * Binary-search the first item whose top offset is >= scrollTop.
 * Returns the index of the first visible item (may need -1 for partial).
 */
export function findStartIndex(offsets: number[], scrollTop: number): number {
  let lo = 0;
  let hi = offsets.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (offsets[mid] < scrollTop) lo = mid + 1;
    else hi = mid;
  }
  // The item at `lo` starts at or after scrollTop, so the first partially
  // visible item is max(lo - 1, 0).
  return Math.max(lo - 1, 0);
}

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

export function useVirtualList<T>(options: UseVirtualListOptions<T>): UseVirtualListResult<T> {
  const {
    items,
    containerRef,
    getItemHeight,
    estimatedItemHeight = 40,
    overscan = 5,
    enabled = true,
    scrollOffsetTop = 0,
    suppressAutoScrollOnItemsChange = false,
    scrollAnchorKey = null,
    scrollToLatestOnKeyChange = true,
  } = options;

  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);
  const rafRef = useRef(0);
  const isAtBottomRef = useRef(true);
  const previousItemCountRef = useRef(items.length);
  const previousOffsetsRef = useRef<number[]>([]);
  const previousScrollAnchorKeyRef = useRef(scrollAnchorKey);
  const [isAtBottom, setIsAtBottom] = useState(true);

  // ---- Compute item offsets ------------------------------------------------

  const heightFn = useCallback(
    (index: number) => {
      try {
        return getItemHeight(items[index], index);
      } catch {
        return estimatedItemHeight;
      }
    },
    [items, getItemHeight, estimatedItemHeight],
  );

  const { offsets, totalHeight } = computeOffsets(items.length, heightFn);

  // ---- Scroll handler (rAF‑throttled) -------------------------------------

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !enabled) return;

    const onScroll = () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(() => {
        const st = container.scrollTop;
        setScrollTop(st);
        const atBottom = st + container.clientHeight >= container.scrollHeight - 30;
        isAtBottomRef.current = atBottom;
        setIsAtBottom(atBottom);
      });
    };

    container.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      container.removeEventListener("scroll", onScroll);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [containerRef, enabled]);

  // Opening a task (or switching to another one) always lands on its latest
  // content, like a conversation. Only the reader's own scrolling moves away
  // from it.
  useEffect(() => {
    const previousKey = previousScrollAnchorKeyRef.current;
    const nextKey = scrollAnchorKey;
    if (previousKey === nextKey) return;
    previousScrollAnchorKeyRef.current = nextKey;
    const container = containerRef.current;
    if (!container) return;
    isAtBottomRef.current = true;
    setIsAtBottom(true);
    if (!scrollToLatestOnKeyChange) return;
    const frame = requestAnimationFrame(() => {
      const current = containerRef.current;
      if (!current) return;
      current.scrollTop = current.scrollHeight;
      setScrollTop(current.scrollTop);
    });
    return () => cancelAnimationFrame(frame);
  }, [containerRef, scrollAnchorKey, scrollToLatestOnKeyChange]);

  // Correct the scroll position when a measured row above the viewport grows
  // or shrinks. Late Markdown/image measurement must not move the reader's
  // anchor row. Runs before paint so the shift is never seen.
  useLayoutEffect(() => {
    const container = containerRef.current;
    const previousOffsets = previousOffsetsRef.current;
    if (
      enabled &&
      container &&
      previousOffsets.length === offsets.length &&
      offsets.length > 0 &&
      !isAtBottomRef.current
    ) {
      const anchorIndex = Math.min(
        Math.max(findStartIndex(previousOffsets, container.scrollTop - scrollOffsetTop), 0),
        offsets.length - 1,
      );
      const delta = (offsets[anchorIndex] ?? 0) - (previousOffsets[anchorIndex] ?? 0);
      if (Math.abs(delta) >= 1) {
        container.scrollTop = Math.max(0, container.scrollTop + delta);
        setScrollTop(container.scrollTop);
      }
    }
    previousOffsetsRef.current = offsets;
  }, [containerRef, enabled, offsets, scrollOffsetTop]);

  // ---- ResizeObserver for viewport height ---------------------------------

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !enabled) return;

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setViewportHeight(entry.contentRect.height);
      }
    });
    observer.observe(container);
    setViewportHeight(container.clientHeight);

    return () => observer.disconnect();
  }, [containerRef, enabled]);

  // ---- Auto-scroll to bottom when new items arrive if pinned --------------

  useEffect(() => {
    const previousItemCount = previousItemCountRef.current;
    const itemCountChanged = previousItemCount !== items.length;
    previousItemCountRef.current = items.length;
    if (
      !shouldAutoScrollOnItemsChange({
        itemCountChanged,
        enabled,
        suppressAutoScrollOnItemsChange,
        isAtBottom: isAtBottomRef.current,
      })
    ) {
      return;
    }
    const container = containerRef.current;
    if (container) {
      container.scrollTop = container.scrollHeight;
    }
  }, [items.length, enabled, containerRef, suppressAutoScrollOnItemsChange]);

  // ---- Compute visible window ---------------------------------------------

  let virtualItems: VirtualItem<T>[];

  if (!enabled || items.length === 0) {
    // Fallback: return every item with stacked offsets
    virtualItems = items.map((item, index) => ({
      item,
      index,
      offsetTop: index * estimatedItemHeight,
      height: estimatedItemHeight,
    }));
  } else {
    const visibleWindowStart = Math.max(0, scrollTop - scrollOffsetTop);
    const visibleWindowEnd = Math.max(
      visibleWindowStart,
      scrollTop + viewportHeight - scrollOffsetTop,
    );
    const startIndex = Math.max(findStartIndex(offsets, visibleWindowStart) - overscan, 0);

    let endIndex = startIndex;
    while (endIndex < items.length && offsets[endIndex] < visibleWindowEnd) {
      endIndex++;
    }
    endIndex = Math.min(endIndex + overscan, items.length);

    virtualItems = [];
    for (let i = startIndex; i < endIndex; i++) {
      virtualItems.push({
        item: items[i],
        index: i,
        offsetTop: offsets[i],
        height: heightFn(i),
      });
    }
  }

  // ---- Imperative scroll helpers ------------------------------------------

  const scrollToIndex = useCallback(
    (index: number) => {
      const container = containerRef.current;
      if (!container || index < 0 || index >= offsets.length) return;
      container.scrollTop = offsets[index] + scrollOffsetTop;
    },
    [containerRef, offsets, scrollOffsetTop],
  );

  const scrollToBottom = useCallback(() => {
    const container = containerRef.current;
    if (container) {
      container.scrollTop = container.scrollHeight;
    }
  }, [containerRef]);

  const getItemOffset = useCallback(
    (index: number) => (index >= 0 && index < offsets.length ? offsets[index] : null),
    [offsets],
  );

  const syncScrollPosition = useCallback(() => {
    const container = containerRef.current;
    if (container) setScrollTop(container.scrollTop);
  }, [containerRef]);

  return {
    virtualItems,
    totalHeight,
    scrollToIndex,
    scrollToBottom,
    getItemOffset,
    syncScrollPosition,
    isAtBottom,
    visibleStartIndex: virtualItems[0]?.index ?? 0,
    visibleEndIndex: virtualItems[virtualItems.length - 1]?.index ?? -1,
  };
}
