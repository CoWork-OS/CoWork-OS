import { describe, expect, it, vi } from "vitest";
import {
  createSelectionQuote,
  getSelectionReplySource,
  movePassageCaret,
} from "../selection-reply";

describe("keyboard passage selection", () => {
  const value = "a👩🏾‍💻e\u0301";
  const middle = value.length - 2;
  const cursor = { value, selectionStart: 1, selectionEnd: 1, selectionDirection: "none" as const };
  it("extends by one complete emoji and one combined letter", () => {
    expect(movePassageCaret(cursor, "ArrowRight", true)).toEqual({
      start: 1,
      end: middle,
      backward: false,
    });
    expect(movePassageCaret({ ...cursor, selectionEnd: middle }, "ArrowRight", true)).toEqual({
      start: 1,
      end: value.length,
      backward: false,
    });
  });
  it("preserves the anchor when moving back and collapses the selected range on a plain arrow", () => {
    const reverse = { ...cursor, selectionStart: middle, selectionEnd: middle };
    expect(movePassageCaret(reverse, "ArrowLeft", true)).toEqual({
      start: 1,
      end: middle,
      backward: true,
    });
    expect(
      movePassageCaret(
        { ...cursor, selectionEnd: middle, selectionDirection: "backward" },
        "ArrowRight",
        false,
      ),
    ).toEqual({ start: middle, end: middle, backward: false });
  });
});

function fakeSource(dataset: Record<string, string> = {}) {
  return { dataset, nodeType: 1, childNodes: [] } as unknown as HTMLElement;
}

function fakeTextNode(source: HTMLElement) {
  return { nodeType: 3, parentElement: { closest: () => source } } as unknown as Node;
}

function fakeSelection(text: string, start: Node, end: Node, collapsed = false) {
  const range: Range = {
    startContainer: start,
    endContainer: end,
    cloneRange: () => range,
  } as unknown as Range;
  return {
    rangeCount: 1,
    isCollapsed: collapsed,
    toString: () => text,
    getRangeAt: () => range,
  } as unknown as Selection;
}

const container = { contains: () => true } as unknown as HTMLElement;

describe("getSelectionReplySource", () => {
  it("returns the message both ends of the selection share", () => {
    const source = fakeSource({ replyEventId: "evt-1" });
    const selection = fakeSelection(
      "  the AWS pair appears in 6 files  ",
      fakeTextNode(source),
      fakeTextNode(source),
    );

    const found = getSelectionReplySource(selection, container);

    expect(found?.source).toBe(source);
    expect(found?.text).toBe("the AWS pair appears in 6 files");
  });

  it("ignores a selection spanning two messages", () => {
    const selection = fakeSelection("text", fakeTextNode(fakeSource()), fakeTextNode(fakeSource()));
    expect(getSelectionReplySource(selection, container)).toBeNull();
  });

  it("keeps a triple click, which ends at the start of the next message", () => {
    const source = fakeSource();
    const select = (inSource: string) => {
      const range = {
        startContainer: fakeTextNode(source),
        endContainer: fakeTextNode(fakeSource()),
        endOffset: 0,
        cloneRange: () => range,
        setEnd: vi.fn(),
        toString: () => inSource,
      };
      const selection = { rangeCount: 1, isCollapsed: false, getRangeAt: () => range };
      return {
        range,
        found: getSelectionReplySource(
          { ...selection, toString: () => "The whole\nparagraph\n\n" } as unknown as Selection,
          container,
        ),
      };
    };
    const { range, found } = select("The whole paragraph");
    expect(found?.source).toBe(source);
    expect(found?.text).toBe("The whole\nparagraph");
    expect(range.setEnd).toHaveBeenCalledOnce();
    // The same end after the words of another message is more than one message.
    expect(select("The whole").found).toBeNull();
  });

  it("ignores empty, collapsed and out-of-feed selections", () => {
    const source = fakeSource();
    const node = fakeTextNode(source);
    expect(getSelectionReplySource(fakeSelection("   ", node, node), container)).toBeNull();
    expect(getSelectionReplySource(fakeSelection("x", node, node, true), container)).toBeNull();
    expect(
      getSelectionReplySource(fakeSelection("x", node, node), {
        contains: () => false,
      } as unknown as HTMLElement),
    ).toBeNull();
  });
});

describe("createSelectionQuote", () => {
  it("carries the source message ids", () => {
    expect(
      createSelectionQuote("quoted", fakeSource({ replyEventId: "evt-1", replyTaskId: "task-1" })),
    ).toEqual({ eventId: "evt-1", taskId: "task-1", message: "quoted" });
  });

  it("truncates very long selections", () => {
    const quote = createSelectionQuote("a".repeat(2500), fakeSource());
    expect(quote.truncated).toBe(true);
    expect(quote.message.length).toBe(2000);
    expect(quote.message.endsWith("…")).toBe(true);
  });
});
