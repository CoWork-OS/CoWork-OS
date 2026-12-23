import type { ComponentProps, KeyboardEvent, ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PromptComposerInput, type PromptComposerInputHandle } from "../PromptComposerInput";

// A small hook runtime: refs persist across renders and every layout effect
// runs after each render, in declaration order, as a commit would. The editor
// works on a fake DOM so the test can see whether it replaced the node the IME
// is composing in or moved the selection, either of which ends a composition.
const hooks = vi.hoisted(() => ({
  refs: [] as Array<{ current: unknown }>,
  refIndex: 0,
  root: null as unknown,
  effects: [] as Array<() => unknown>,
  handle: null as unknown,
  useRef(initial: unknown) {
    const index = hooks.refIndex++;
    hooks.refs[index] ??= { current: index === 0 ? hooks.root : initial };
    return hooks.refs[index];
  },
}));

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useRef: hooks.useRef,
  useMemo: (create: () => unknown) => create(),
  useCallback: (callback: unknown) => callback,
  useEffect: () => {},
  useLayoutEffect: (effect: () => unknown) => {
    hooks.effects.push(effect);
  },
  useImperativeHandle: (_ref: unknown, create: () => unknown) => {
    hooks.handle = create();
  },
}));

type ComposerProps = ComponentProps<typeof PromptComposerInput>;
type EditorProps = {
  onInput: (event: { nativeEvent: { isComposing: boolean } }) => void;
  onCompositionStart: () => void;
  onCompositionEnd: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
  onBlur: () => void;
};

class FakeText {
  readonly nodeType = 3;
  readonly parentElement = null;
  parentNode: unknown = null;
  constructor(public textContent: string) {}
}

type FakeRange = { startContainer: unknown; startOffset: number; endOffset: number };

function createSelection() {
  return {
    rangeCount: 1,
    anchorNode: null as unknown,
    anchorOffset: 0,
    focusNode: null as unknown,
    focusOffset: 0,
    /** Selection changes made by the editor, not by the browser. */
    moves: 0,
    removeAllRanges() {},
    addRange(range: FakeRange) {
      this.anchorNode = range.startContainer;
      this.anchorOffset = range.startOffset;
      this.focusNode = range.startContainer;
      this.focusOffset = range.endOffset;
      this.moves += 1;
    },
  };
}

function createRoot(text: string) {
  const listeners = new Map<string, (event: unknown) => void>();
  const root = {
    nodeType: 1,
    childNodes: [] as FakeText[],
    style: {} as Record<string, string>,
    scrollHeight: 24,
    clientWidth: 400,
    /** DOM redraws made by the editor. */
    replacements: 0,
    contains: (node: unknown) => node === root || root.childNodes.includes(node as FakeText),
    replaceChildren(fragment?: { nodes: FakeText[] }) {
      root.childNodes = fragment ? [...fragment.nodes] : [];
      for (const node of root.childNodes) node.parentNode = root;
      root.replacements += 1;
    },
    addEventListener: (type: string, listener: (event: unknown) => void) => {
      listeners.set(type, listener);
    },
    removeEventListener: () => {},
    focus: () => {},
    listeners,
  };
  if (text) {
    const node = new FakeText(text);
    node.parentNode = root;
    root.childNodes.push(node);
  }
  return root;
}

let selection: ReturnType<typeof createSelection>;

function mountComposer(initialValue: string) {
  const root = createRoot(initialValue);
  hooks.root = root;
  hooks.refs = [];
  const onChange = vi.fn();
  let props: ComposerProps = {
    value: initialValue,
    mentions: [],
    className: "input-field",
    ariaLabel: "Message",
    onChange,
    onKeyDown: vi.fn(),
    onPaste: vi.fn(),
    onCursorChange: vi.fn(),
  };
  let editor: EditorProps;
  const component = PromptComposerInput as unknown as {
    render: (props: ComposerProps, ref: null) => ReactElement<EditorProps>;
  };
  const render = (next: Partial<ComposerProps> = {}) => {
    props = { ...props, ...next };
    hooks.refIndex = 0;
    hooks.effects = [];
    editor = component.render(props, null).props;
    for (const effect of hooks.effects) effect();
  };
  render();
  const textNode = () => root.childNodes[0];
  /** The browser edits the composing text node and puts the caret after it. */
  const browserTypes = (text: string) => {
    let node = textNode();
    if (!node) {
      node = new FakeText("");
      node.parentNode = root;
      root.childNodes.push(node);
    }
    node.textContent = text;
    selection.anchorNode = node;
    selection.anchorOffset = text.length;
    selection.focusNode = node;
    selection.focusOffset = text.length;
  };
  browserTypes(initialValue);
  if (!initialValue) root.childNodes = [];
  selection.moves = 0;
  return {
    root,
    onChange,
    render,
    textNode,
    browserTypes,
    get editor() {
      return editor;
    },
    get handle() {
      return hooks.handle as PromptComposerInputHandle;
    },
    /** The parent commits the latest value the editor reported. */
    commitReported() {
      const last = onChange.mock.lastCall;
      if (last) render({ value: last[0], mentions: last[2] });
    },
  };
}

function keyEvent(key: string): KeyboardEvent<HTMLDivElement> {
  const event = {
    key,
    keyCode: key.toUpperCase().charCodeAt(0),
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    nativeEvent: { isComposing: false },
    defaultPrevented: false,
    preventDefault: vi.fn(() => {
      event.defaultPrevented = true;
    }),
  };
  return event as unknown as KeyboardEvent<HTMLDivElement>;
}

beforeEach(() => {
  selection = createSelection();
  vi.stubGlobal("HTMLElement", class {});
  vi.stubGlobal("Node", { TEXT_NODE: 3 });
  vi.stubGlobal("window", { getSelection: () => selection, setTimeout: vi.fn() });
  vi.stubGlobal("document", {
    createDocumentFragment: () => ({
      nodes: [] as FakeText[],
      appendChild(node: FakeText) {
        this.nodes.push(node);
      },
    }),
    createTextNode: (text: string) => new FakeText(text),
    createRange: () => ({
      startContainer: null as unknown,
      startOffset: 0,
      endOffset: 0,
      setStart(node: unknown, offset: number) {
        this.startContainer = node;
        this.startOffset = offset;
      },
      setEnd(_node: unknown, offset: number) {
        this.endOffset = offset;
      },
    }),
  });
});

afterEach(() => vi.unstubAllGlobals());

describe("PromptComposerInput IME composition", () => {
  it("keeps the composing text node and caret through every keystroke and the commit", () => {
    const composer = mountComposer("");
    composer.editor.onCompositionStart();

    for (const marked of ["n", "ni", "你"]) {
      composer.browserTypes(marked);
      const composingNode = composer.textNode();
      composer.editor.onInput({ nativeEvent: { isComposing: true } });
      expect(composer.onChange).toHaveBeenLastCalledWith(marked, marked.length, [], false);
      composer.commitReported();

      expect(composer.textNode()).toBe(composingNode);
      expect(composer.root.replacements).toBe(0);
      expect(selection.moves).toBe(0);
    }

    composer.editor.onCompositionEnd();

    expect(composer.root.replacements).toBe(0);
    expect(selection.moves).toBe(0);
    expect(composer.onChange).toHaveBeenCalledTimes(3);
  });

  it("goes back to editing the text itself once the composition ends", () => {
    const composer = mountComposer("");
    composer.editor.onCompositionStart();
    composer.browserTypes("你");
    composer.editor.onInput({ nativeEvent: { isComposing: true } });
    composer.commitReported();
    composer.editor.onCompositionEnd();

    const event = keyEvent("a");
    composer.editor.onKeyDown(event);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(composer.onChange).toHaveBeenLastCalledWith("你a", 2, [], false);

    composer.commitReported();
    expect(composer.root.childNodes.map((node) => node.textContent)).toEqual(["你a"]);
    expect(selection.moves).toBe(1);
    expect(selection.anchorOffset).toBe(2);
  });

  it("reports the committed text when compositionend arrives without a final input", () => {
    const composer = mountComposer("");
    composer.editor.onCompositionStart();
    composer.browserTypes("你好");

    composer.editor.onCompositionEnd();

    expect(composer.onChange).toHaveBeenCalledExactlyOnceWith("你好", 2, [], false);
  });

  it("starts tracking a composition from a composing input if compositionstart was missed", () => {
    const composer = mountComposer("");
    composer.browserTypes("n");
    composer.editor.onInput({ nativeEvent: { isComposing: true } });
    composer.commitReported();

    expect(composer.root.replacements).toBe(0);
    expect(selection.moves).toBe(0);
  });

  it("does not write the old composing text into a value the parent switched to", () => {
    const composer = mountComposer("draft A");
    composer.editor.onCompositionStart();
    composer.browserTypes("draft Ani");
    composer.editor.onInput({ nativeEvent: { isComposing: true } });
    composer.commitReported();

    // Another session opens while the IME is still composing.
    composer.render({ value: "draft B" });
    expect(composer.root.replacements).toBe(0);

    composer.browserTypes("draft A你");
    composer.editor.onInput({ nativeEvent: { isComposing: true } });
    composer.editor.onCompositionEnd();

    expect(composer.onChange).toHaveBeenCalledTimes(1);
    expect(composer.root.childNodes.map((node) => node.textContent)).toEqual(["draft B"]);
  });

  it("still accepts a stale echo of its own text while composing", () => {
    const composer = mountComposer("");
    composer.editor.onCompositionStart();
    composer.browserTypes("n");
    composer.editor.onInput({ nativeEvent: { isComposing: true } });
    composer.browserTypes("ni");
    composer.editor.onInput({ nativeEvent: { isComposing: true } });
    // A draft store echo of the first keystroke lands after the second.
    composer.render({ value: "n" });
    composer.browserTypes("你");
    composer.editor.onInput({ nativeEvent: { isComposing: true } });
    composer.editor.onCompositionEnd();

    expect(composer.onChange).toHaveBeenLastCalledWith("你", 1, [], false);
    expect(composer.root.replacements).toBe(0);
  });

  it("never cancels native input while a composition runs", () => {
    const composer = mountComposer("");
    const beforeInput = composer.root.listeners.get("beforeinput");
    if (!beforeInput) throw new Error("beforeinput listener missing");

    composer.editor.onCompositionStart();
    const composing = {
      inputType: "insertText",
      data: "你",
      isComposing: false,
      preventDefault: vi.fn(),
    };
    beforeInput(composing);
    expect(composing.preventDefault).not.toHaveBeenCalled();
    expect(composer.onChange).not.toHaveBeenCalled();

    composer.browserTypes("你");
    composer.editor.onCompositionEnd();
    composer.commitReported();
    const typed = {
      inputType: "insertText",
      data: "a",
      isComposing: false,
      preventDefault: vi.fn(),
    };
    composer.root.listeners.get("beforeinput")?.(typed);
    expect(typed.preventDefault).toHaveBeenCalled();
  });

  it("moves the caret for the parent only after the composition ends", () => {
    const composer = mountComposer("");
    composer.editor.onCompositionStart();
    composer.browserTypes("你");
    composer.editor.onInput({ nativeEvent: { isComposing: true } });
    composer.commitReported();

    composer.handle.setSelectionRange(0, 0);
    expect(selection.moves).toBe(0);

    composer.editor.onCompositionEnd();
    expect(selection.moves).toBe(1);
    expect(selection.anchorOffset).toBe(0);
  });

  it("does not move the caret back to a selection set before the composition", () => {
    // The parent placed the caret after an inserted slash command; no render
    // followed, so that selection was still pending when the composition began.
    const composer = mountComposer("/review ");
    composer.handle.setSelectionRange(8, 8);
    const moves = selection.moves;

    composer.editor.onCompositionStart();
    for (const marked of ["/review k", "/review こ", "/review こんにちは"]) {
      composer.browserTypes(marked);
      composer.editor.onInput({ nativeEvent: { isComposing: true } });
      composer.commitReported();
    }
    composer.editor.onCompositionEnd();

    expect(selection.moves).toBe(moves);
    expect(selection.anchorOffset).toBe("/review こんにちは".length);
  });

  it("ends a composition that never sent compositionend on the next ordinary key", () => {
    const composer = mountComposer("");
    composer.editor.onCompositionStart();
    composer.browserTypes("你");

    composer.editor.onKeyDown(keyEvent("a"));

    expect(composer.onChange.mock.calls.map((call) => call[0])).toEqual(["你", "你a"]);
  });

  it("ends a composition when the editor loses focus", () => {
    const composer = mountComposer("");
    composer.editor.onCompositionStart();
    composer.browserTypes("ni");

    composer.editor.onBlur();

    expect(composer.onChange).toHaveBeenCalledExactlyOnceWith("ni", 2, [], false);
  });
});
