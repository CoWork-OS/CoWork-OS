import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { captureTaskFeedReadingAnchor, TaskFeedReadingAnchorKeeper } from "../reading-anchor";

const TASK = "task-1";

/** A feed of text rows: each takes `chars / width` lines of 20px, as wrapped text does. */
function createFeed(rowChars: number[], width: number) {
  let layoutWidth = width;
  let placedWidth = width;
  const height = (index: number, at: number) => Math.ceil(rowChars[index] / at) * 20;
  const placedTop = (index: number) =>
    rowChars.slice(0, index).reduce((sum, _, row) => sum + height(row, placedWidth), 0);
  const container = {
    dataset: {} as Record<string, string>,
    scrollTop: 0,
    clientHeight: 300,
    get clientWidth() {
      return layoutWidth;
    },
    get scrollHeight() {
      return placedTop(rowChars.length);
    },
    getBoundingClientRect: () => ({ top: 0 }),
    querySelectorAll: () => rows,
    querySelector: (selector: string) =>
      rows.find((row) => selector.includes(`"${row.dataset.taskFeedRow}"`)) ?? null,
  };
  const rows = rowChars.map((_, index) => {
    const row = {
      dataset: { taskFeedRow: `row-${index}` },
      getBoundingClientRect: () => {
        const top = placedTop(index) - container.scrollTop;
        const rowHeight = height(index, layoutWidth);
        return { top, height: rowHeight, bottom: top + rowHeight };
      },
      querySelectorAll: () => [],
      contains: () => false,
    };
    return row;
  });
  return {
    container: container as unknown as HTMLElement,
    /** Wrap the text again; `place: false` leaves the rows at their old offsets for now. */
    resize(next: number, { place = true } = {}) {
      layoutWidth = next;
      if (place) placedWidth = next;
    },
    renameRows(prefix: string) {
      rows.forEach((row, index) => (row.dataset.taskFeedRow = `${prefix}-${index}`));
    },
    placeRows() {
      placedWidth = layoutWidth;
    },
    scrollTo(top: number) {
      container.scrollTop = top;
    },
    topOf: (index: number) => rows[index].getBoundingClientRect().top,
  };
}

const notRendered = () => null;

describe("task feed reading anchor", () => {
  beforeEach(() => {
    vi.stubGlobal("CSS", { escape: (value: string) => value });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns to the same line after the feed got narrower and wider again, every time", () => {
    const feed = createFeed([900, 700, 1300, 800, 1000, 600, 1500, 900, 1100, 1200], 60);
    const keeper = new TaskFeedReadingAnchorKeeper();
    feed.scrollTo(730);
    keeper.noteScroll(feed.container, TASK);
    const before = feed.topOf(5);

    for (let round = 0; round < 3; round += 1) {
      for (const width of [52, 45, 38, 31, 38, 45, 52, 60]) {
        feed.resize(width);
        keeper.restore(feed.container, TASK, notRendered);
        // The browser reports the correction as a scroll; it is not the reader's.
        keeper.noteScroll(feed.container, TASK);
      }
      expect(feed.topOf(5)).toBe(before);
    }
  });

  it("stays where the reader scrolls to at the new width", () => {
    const feed = createFeed([900, 700, 1300, 800, 1000, 600, 1500, 900, 1100, 1200], 60);
    const keeper = new TaskFeedReadingAnchorKeeper();
    feed.scrollTo(730);
    keeper.noteScroll(feed.container, TASK);
    feed.resize(40);
    keeper.restore(feed.container, TASK, notRendered);

    feed.scrollTo(200);
    keeper.noteScroll(feed.container, TASK);
    feed.resize(60);
    keeper.restore(feed.container, TASK, notRendered);
    // Row 0 was at the top of the feed again, not the row from before the scroll.
    expect(feed.topOf(0)).toBe(-200);
  });

  it("reads through rows that have grown but are not placed again yet", () => {
    const feed = createFeed([900, 700, 1300, 800, 1000, 600, 1500, 900, 1100, 1200], 60);
    const keeper = new TaskFeedReadingAnchorKeeper();
    // Row 2 starts 20px above the edge; row 1 ends right before it.
    feed.scrollTo(300 + 240 + 20);
    keeper.noteScroll(feed.container, TASK);
    expect(feed.topOf(2)).toBe(-20);

    // Row 1 now reaches over row 2, as in a virtualized feed before its next commit.
    feed.resize(30, { place: false });
    keeper.restore(feed.container, TASK, notRendered);
    feed.placeRows();
    keeper.restore(feed.container, TASK, notRendered);
    expect(feed.topOf(2)).toBe(-20);
  });

  it("places a row that is not rendered from its laid-out offset", () => {
    const feed = createFeed([900, 700, 1300, 800, 1000, 600, 1500, 900, 1100, 1200], 60);
    const keeper = new TaskFeedReadingAnchorKeeper();
    feed.scrollTo(560);
    keeper.noteScroll(feed.container, TASK);
    vi.spyOn(feed.container, "querySelector").mockReturnValueOnce(null);
    expect(keeper.restore(feed.container, TASK, () => 480)).toBe(true);
    expect(feed.container.scrollTop).toBe(560 + 480 + 20);
  });

  it("holds what is at the top now when the row the reader left is gone", () => {
    const feed = createFeed([900, 700, 1300, 800, 1000, 600, 1500, 900, 1100, 1200], 60);
    const keeper = new TaskFeedReadingAnchorKeeper();
    feed.scrollTo(730);
    keeper.noteScroll(feed.container, TASK);
    feed.resize(40);
    keeper.restore(feed.container, TASK, notRendered);
    // The turn ended and its rows got new keys.
    feed.renameRows("regrouped");
    keeper.restore(feed.container, TASK, notRendered);
    const reading = captureTaskFeedReadingAnchor(feed.container, TASK)!;
    const index = Number(reading.key.split("-")[1]);

    feed.resize(60);
    keeper.restore(feed.container, TASK, notRendered);
    expect(feed.topOf(index)).toBe(reading.top);
  });

  it("follows the innermost block of a nested list", () => {
    const block = (top: number, bottom: number, children: unknown[] = []) => {
      const element = {
        getBoundingClientRect: () => ({ top, bottom, height: bottom - top }),
        contains: (other: unknown): boolean =>
          other === element ||
          children.some((child) =>
            (child as { contains: typeof element.contains }).contains(other),
          ),
      };
      return element;
    };
    const read = block(-10, 30);
    const above = block(-400, -10);
    const outer = block(-800, 500, [above, read]);
    const after = block(30, 60);
    const row = {
      dataset: { taskFeedRow: "row-0" },
      getBoundingClientRect: () => ({ top: -800, bottom: 600, height: 1400 }),
      querySelectorAll: () => [outer, above, read, after],
    };
    const container = {
      dataset: {},
      scrollTop: 800,
      scrollHeight: 4000,
      clientHeight: 300,
      clientWidth: 60,
      getBoundingClientRect: () => ({ top: 0 }),
      querySelectorAll: () => [row],
    } as unknown as HTMLElement;
    expect(captureTaskFeedReadingAnchor(container, TASK)?.block).toEqual({
      element: read,
      top: -10,
    });
  });

  it("leaves a reader on the latest message to the bottom pin", () => {
    const feed = createFeed([900, 700, 1300, 800, 1000, 600, 1500], 60);
    feed.container.dataset.followingLatest = "true";
    const keeper = new TaskFeedReadingAnchorKeeper();
    feed.scrollTo(400);
    keeper.noteScroll(feed.container, TASK);
    feed.resize(40);
    expect(keeper.restore(feed.container, TASK, notRendered)).toBe(false);
    expect(feed.container.scrollTop).toBe(400);
  });
});
