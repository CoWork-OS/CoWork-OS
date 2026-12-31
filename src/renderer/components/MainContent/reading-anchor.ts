export interface TaskFeedReadingAnchor {
  taskId: string | undefined;
  key: string;
  /** Row top relative to the scroll container's top edge, in px. */
  top: number;
  /** Width the feed was laid out at. */
  width: number;
  /** The paragraph being read inside that row: when text wraps again, a long row moves within itself. */
  block: { element: HTMLElement; top: number } | null;
}

const READING_BLOCK_SELECTOR = "p, li, h1, h2, h3, h4, h5, h6, pre, blockquote, tr";

/**
 * The feed row at the top of the scroll container, or null when the reader follows or sits on
 * the latest message (the bottom pin follows new content there instead).
 */
export function captureTaskFeedReadingAnchor(
  container: HTMLElement | null,
  taskId: string | undefined,
): TaskFeedReadingAnchor | null {
  if (!container || container.dataset.followingLatest === "true") return null;
  if (container.scrollHeight - container.scrollTop - container.clientHeight < 4) return null;
  const containerTop = container.getBoundingClientRect().top;
  let found: { row: HTMLElement; key: string; top: number } | null = null;
  for (const row of container.querySelectorAll<HTMLElement>("[data-task-feed-row]")) {
    const rect = row.getBoundingClientRect();
    const key = row.dataset.taskFeedRow;
    if (!key || rect.height <= 0 || rect.bottom <= containerTop + 1) continue;
    // Virtualized rows keep their old places until their new heights are applied, so a row that
    // just grew can reach over the rows below it. The last row that starts above the edge is the
    // one being read.
    if (found && rect.top > containerTop + 1) break;
    found = { row, key, top: rect.top - containerTop };
    if (rect.top > containerTop + 1) break;
  }
  if (!found) return null;
  let block: TaskFeedReadingAnchor["block"] = null;
  if (found.top < 0) {
    for (const element of found.row.querySelectorAll<HTMLElement>(READING_BLOCK_SELECTOR)) {
      const rect = element.getBoundingClientRect();
      if (rect.height <= 0 || rect.bottom <= containerTop + 1) continue;
      // Lists and quotes nest: go on to the innermost block, the line being read.
      if (block && !block.element.contains(element)) break;
      block = { element, top: rect.top - containerTop };
    }
  }
  return { taskId, key: found.key, top: found.top, width: container.clientWidth, block };
}

/** How far the anchored row moved since it was captured; null when it is no longer rendered. */
export function getTaskFeedReadingAnchorDrift(
  container: HTMLElement,
  anchor: TaskFeedReadingAnchor,
): number | null {
  const row = container.querySelector<HTMLElement>(
    `[data-task-feed-row="${CSS.escape(anchor.key)}"]`,
  );
  if (!row) return null;
  const containerTop = container.getBoundingClientRect().top;
  if (anchor.block && anchor.width !== container.clientWidth && row.contains(anchor.block.element))
    return anchor.block.element.getBoundingClientRect().top - containerTop - anchor.block.top;
  return row.getBoundingClientRect().top - containerTop - anchor.top;
}

/**
 * Keeps what the reader is looking at in place while the feed changes around it.
 *
 * Text wraps differently at every width, so a feed that gets narrower and wider again (a panel
 * opens and closes, a divider is dragged) would settle on a slightly different line each time.
 * The keeper remembers where the reader left the feed and returns there when that width is back.
 */
export class TaskFeedReadingAnchorKeeper {
  /** What is at the top now. */
  private current: TaskFeedReadingAnchor | null = null;
  /** Where the reader last scrolled to, at the width they read it. */
  private home: TaskFeedReadingAnchor | null = null;
  /** The scroll position the feed left behind itself; a scroll event at it is not the reader's. */
  private settledScrollTop: number | null = null;

  clear(): void {
    this.current = null;
    this.home = null;
    this.settledScrollTop = null;
  }

  /** Notes the position after a scroll event, unless the feed caused that scroll itself. */
  noteScroll(container: HTMLElement | null, taskId: string | undefined): void {
    if (!container) return;
    if (
      this.settledScrollTop !== null &&
      Math.abs(container.scrollTop - this.settledScrollTop) < 1
    ) {
      return;
    }
    this.home = null;
    this.capture(container, taskId);
  }

  /**
   * Moves the feed so that the anchored row is back in place. `getLaidOutTop` gives the top of a
   * row that is not rendered now. Returns true when the row has to be rendered first: call again
   * after that commit.
   */
  restore(
    container: HTMLElement,
    taskId: string | undefined,
    getLaidOutTop: (key: string) => number | null,
  ): boolean {
    const width = container.clientWidth;
    const home = this.home?.taskId === taskId ? this.home : null;
    const returnsHome = home?.width === width && this.current?.width !== width;
    // The row the reader left at this width can be gone, for example when a finished turn regroups
    // its steps. What is at the top now is the next best place.
    for (const anchor of returnsHome ? [home, this.current] : [this.current]) {
      if (!anchor || anchor.taskId !== taskId) continue;
      let drift = getTaskFeedReadingAnchorDrift(container, anchor);
      let needsRender = false;
      if (drift === null) {
        const top = getLaidOutTop(anchor.key);
        if (top === null) continue;
        drift = top - anchor.top;
        needsRender = true;
      }
      if (Math.abs(drift) >= 1) {
        container.scrollTop += drift;
        // This correction can land exactly on the bottom of a feed that just shrank; it
        // must not read as the reader choosing to follow the latest message.
        container.dataset.readingAnchorAdjusted = "true";
        if (needsRender) {
          // Keep the anchor: the commit that renders its row checks it again.
          this.current = anchor;
          this.settledScrollTop = container.scrollTop;
          return true;
        }
      }
      break;
    }
    this.capture(container, taskId);
    return false;
  }

  private capture(container: HTMLElement, taskId: string | undefined): void {
    const next = captureTaskFeedReadingAnchor(container, taskId);
    this.current = next;
    this.settledScrollTop = container.scrollTop;
    const home = this.home?.taskId === taskId ? this.home : null;
    if (!home || home.width === container.clientWidth) this.home = next;
  }
}
