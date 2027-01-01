import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InputRequest } from "../../../../shared/types";
import type { CardKeys } from "../structured-input-flow";
import { StructuredQuestionCard } from "../StructuredQuestionCard";

// The suite has no DOM, so keep hook state here and call the component directly; its state
// changes, click handlers and key handler are the real ones.
const hooks = vi.hoisted(() => ({
  slots: [] as unknown[],
  cursor: 0,
  effects: [] as Array<() => void | (() => void)>,
}));

vi.mock("react", async (importOriginal) => {
  const slot = (create: () => unknown) => {
    const index = hooks.cursor++;
    if (!(index in hooks.slots)) hooks.slots[index] = create();
    return index;
  };
  return {
    ...(await importOriginal<typeof import("react")>()),
    useState: (initial: unknown) => {
      const index = slot(() => initial);
      return [
        hooks.slots[index],
        (next: unknown) => {
          hooks.slots[index] = typeof next === "function" ? next(hooks.slots[index]) : next;
        },
      ];
    },
    useRef: (current: unknown) => hooks.slots[slot(() => ({ current }))],
    useId: () => "card",
    useLayoutEffect: () => undefined,
    useEffect: (effect: () => void | (() => void)) => {
      hooks.effects.push(effect);
    },
  };
});

type Node = ReactElement<Record<string, unknown> & { children?: ReactNode }>;

function nodes(node: ReactNode): Node[] {
  if (Array.isArray(node)) return node.flatMap(nodes);
  if (!isValidElement<Node["props"]>(node)) return [];
  return [node, ...nodes(node.props.children)];
}

let now = 0;
let keyListener: ((event: KeyboardEvent) => void) | null = null;
let activeElement: object | null = null;

beforeEach(() => {
  hooks.slots = [];
  now = 10_000;
  activeElement = null;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.stubGlobal("document", {
    get activeElement() {
      return activeElement;
    },
  });
  vi.stubGlobal("window", {
    addEventListener: (_type: string, listener: typeof keyListener) => {
      keyListener = listener;
    },
    removeEventListener: () => {
      keyListener = null;
    },
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function card(questionCount: number, keys?: CardKeys) {
  const request: InputRequest = {
    id: "input-1",
    taskId: "task-1",
    status: "pending",
    requestedAt: 10,
    questions: Array.from({ length: questionCount }, (_, index) => ({
      id: `q${index + 1}`,
      header: "Choice",
      question: `Question ${index + 1}?`,
      options: [
        { label: `First ${index + 1} (Recommended)`, description: "" },
        { label: `Second ${index + 1}`, description: "" },
      ],
    })),
  };
  const onSubmit = vi.fn();
  const onDismiss = vi.fn();
  let cleanups: Array<void | (() => void)> = [];
  const render = () => {
    for (const cleanup of cleanups) cleanup?.();
    hooks.cursor = 0;
    hooks.effects = [];
    const tree = nodes(
      StructuredQuestionCard({ request, questions: request.questions, onSubmit, onDismiss, keys }),
    );
    cleanups = hooks.effects.map((effect) => effect());
    return tree;
  };
  const byClass = (name: string) =>
    render().filter((node) =>
      String(node.props.className ?? "")
        .split(" ")
        .includes(name),
    );
  const click = (node: Node | undefined, detail = 1) => {
    if (!node) throw new Error("nothing to click");
    (node.props.onClick as (event: { detail: number }) => void)({ detail });
  };
  return {
    onSubmit,
    onDismiss,
    title: () => byClass("input-request-title")[0].props.children,
    selectedRow: () =>
      byClass("input-request-option").findIndex((node) =>
        String(node.props.className).split(" ").includes("selected"),
      ),
    pressed: () => byClass("input-request-option").map((node) => node.props["aria-pressed"]),
    option: (row: number, detail?: number) => click(byClass("input-request-option")[row], detail),
    textButton: () => byClass("input-request-dismiss")[0],
    primaryButton: () => byClass("input-request-submit")[0],
    pager: (label: string) => render().find((node) => node.props["aria-label"] === label)!,
    click,
    type: (value: string) =>
      (
        byClass("input-request-typed-field")[0].props.onChange as (event: {
          target: { value: string };
        }) => void
      )({ target: { value } }),
    press: (key: string, extra: Partial<KeyboardEvent> = {}) => {
      render();
      const preventDefault = vi.fn();
      keyListener?.({ key, target: null, preventDefault, ...extra } as unknown as KeyboardEvent);
      return preventDefault;
    },
    wait: () => {
      now += 1_500;
    },
  };
}

describe("StructuredQuestionCard", () => {
  it("answers on click, moves on, and sends all answers after the last question", () => {
    const view = card(2);
    view.option(1);
    expect(view.title()).toBe("Question 2?");
    expect(view.onSubmit).not.toHaveBeenCalled();
    view.wait();
    view.option(0);
    expect(view.onSubmit).toHaveBeenCalledExactlyOnceWith({
      q1: { optionLabel: "Second 1" },
      q2: { optionLabel: "First 2 (Recommended)" },
    });
  });

  it("answers only one question for a double click", () => {
    const view = card(2);
    view.option(1, 1);
    view.option(1, 2);
    expect(view.title()).toBe("Question 2?");
    // Two quick clicks the system does not count as one double click.
    view.option(1, 1);
    expect(view.onSubmit).not.toHaveBeenCalled();
    view.wait();
    view.option(0, 1);
    view.option(0, 1);
    view.option(0, 2);
    expect(view.onSubmit).toHaveBeenCalledTimes(1);
  });

  it("can be sent again after a while, when sending failed and the card stayed", () => {
    const view = card(1);
    view.option(0);
    view.wait();
    view.option(1);
    expect(view.onSubmit).toHaveBeenCalledTimes(2);
    expect(view.onSubmit).toHaveBeenLastCalledWith({ q1: { optionLabel: "Second 1" } });
  });

  it("skips a question, then sends only what was answered", () => {
    const view = card(2);
    view.option(0);
    view.wait();
    expect(view.textButton().props.children).toBe("Skip");
    view.click(view.textButton());
    expect(view.onSubmit).toHaveBeenCalledExactlyOnceWith({
      q1: { optionLabel: "First 1 (Recommended)" },
    });
    expect(view.onDismiss).not.toHaveBeenCalled();
  });

  it("turns Skip into Dismiss when nothing would be sent, without a double click reaching it", () => {
    const view = card(2);
    view.click(view.textButton(), 1);
    expect(view.textButton().props.children).toBe("Dismiss");
    view.click(view.textButton(), 1);
    view.click(view.textButton(), 2);
    expect(view.onDismiss).not.toHaveBeenCalled();
    view.wait();
    view.click(view.textButton(), 1);
    expect(view.onDismiss).toHaveBeenCalledTimes(1);
    expect(view.onSubmit).not.toHaveBeenCalled();
  });

  it("opens later questions only once the current one is settled, and marks an earlier answer", () => {
    const view = card(2);
    expect(view.pager("Next question").props.disabled).toBe(true);
    expect(view.pager("Previous question").props.disabled).toBe(true);
    view.press("ArrowRight");
    expect(view.title()).toBe("Question 1?");

    view.option(1);
    view.click(view.pager("Previous question"));
    expect(view.title()).toBe("Question 1?");
    expect(view.selectedRow()).toBe(1);
    expect(view.pressed()).toEqual([false, true, undefined]);
    expect(view.pager("Next question").props.disabled).toBe(false);
    view.press("ArrowRight");
    expect(view.title()).toBe("Question 2?");
    expect(view.pressed()).toEqual([undefined, undefined, undefined]);
  });

  it("moves the highlight with letters, digits and arrows, and answers with Enter", () => {
    const view = card(1);
    expect(view.press("B")).toHaveBeenCalled();
    expect(view.selectedRow()).toBe(1);
    view.press("1");
    expect(view.selectedRow()).toBe(0);
    view.press("ArrowDown");
    view.press("ArrowDown");
    view.press("ArrowDown");
    expect(view.selectedRow()).toBe(2);
    view.press("Enter");
    expect(view.onSubmit).not.toHaveBeenCalled();
    view.press("ArrowUp");
    view.press("Enter", { repeat: true });
    expect(view.onSubmit).not.toHaveBeenCalled();
    view.press("Enter");
    expect(view.onSubmit).toHaveBeenCalledExactlyOnceWith({ q1: { optionLabel: "Second 1" } });
  });

  it("keeps up with Enter pressed quickly, and sends once", () => {
    const view = card(2);
    view.press("Enter");
    view.press("Enter");
    view.press("Enter");
    expect(view.onSubmit).toHaveBeenCalledExactlyOnceWith({
      q1: { optionLabel: "First 1 (Recommended)" },
      q2: { optionLabel: "First 2 (Recommended)" },
    });
  });

  it("leaves keys to app shortcuts, text fields and focused buttons", () => {
    const view = card(1);
    for (const modifier of ["metaKey", "ctrlKey", "altKey"] as const) {
      expect(view.press("b", { [modifier]: true })).not.toHaveBeenCalled();
    }
    activeElement = { tagName: "DIV", isContentEditable: true };
    expect(view.press("b")).not.toHaveBeenCalled();
    activeElement = { tagName: "SELECT" };
    expect(view.press("b")).not.toHaveBeenCalled();
    expect(view.selectedRow()).toBe(0);

    activeElement = { tagName: "BUTTON", closest: () => ({}) };
    expect(view.press("Enter")).not.toHaveBeenCalled();
    expect(view.onSubmit).not.toHaveBeenCalled();
    view.press("Escape");
    expect(view.onDismiss).toHaveBeenCalledTimes(1);
  });

  it("leaves keys pressed outside it alone on a page with other things to do", () => {
    const view = card(1, "card");
    for (const key of ["Escape", "Enter", "b", "ArrowDown"]) {
      expect(view.press(key)).not.toHaveBeenCalled();
    }
    expect(view.onDismiss).not.toHaveBeenCalled();
    expect(view.onSubmit).not.toHaveBeenCalled();
    expect(view.selectedRow()).toBe(0);
  });

  it("offers a filled button for a typed answer", () => {
    const view = card(2);
    expect(view.primaryButton()).toBeUndefined();
    view.type("Yup");
    expect(view.selectedRow()).toBe(2);
    expect(view.primaryButton().props.children).toBe("Next");
    view.click(view.primaryButton());
    view.wait();
    view.type("Later");
    expect(view.primaryButton().props.children).toBe("Submit");
    view.click(view.primaryButton());
    expect(view.onSubmit).toHaveBeenCalledExactlyOnceWith({
      q1: { otherText: "Yup" },
      q2: { otherText: "Later" },
    });
  });
});
