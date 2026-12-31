import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RightPanelFrame } from "../RightPanelFrame";

// Drives a drag through the real handlers with stand-ins for the hooks and the window, because
// renderer tests run without a DOM.
const cleanups = vi.hoisted((): Array<() => void> => []);

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useRef: (value: unknown) => ({ current: value }),
  useState: (value: unknown) => [value, () => undefined],
  useCallback: (callback: unknown) => callback,
  useMemo: (create: () => unknown) => create(),
  // Only the effects that just return a cleanup do anything without a DOM.
  useEffect: (effect: () => (() => void) | undefined, deps: unknown[]) => {
    if (deps.length === 0) cleanups.push(effect() ?? (() => undefined));
  },
  useLayoutEffect: () => undefined,
}));

const WORKSPACE_RIGHT = 1700;
const CARD = { left: 1408, top: 65, right: 1688, width: 280, height: 200 };

let listeners: Map<string, (event: unknown) => void>;
let frames: Map<number, () => void>;

function runFrame() {
  const [id, callback] = [...frames][0] ?? [];
  if (id === undefined || !callback) throw new Error("No frame was requested");
  frames.delete(id);
  callback();
}

const pointer = (type: string, clientX: number) =>
  listeners.get(type)?.({ pointerId: 1, clientX, clientY: 80 });

function startDrag(mode: "docked" | "floating") {
  const onModeChange = vi.fn();
  const onDockPreviewChange = vi.fn();
  let header: ReactElement<{ onPointerDown: (event: unknown) => void }> | undefined;
  const tree = RightPanelFrame({
    mode,
    canDock: true,
    anchorRef: { current: null },
    containerRef: {
      current: { getBoundingClientRect: () => ({ right: WORKSPACE_RIGHT }) } as HTMLElement,
    },
    onModeChange,
    onDockPreviewChange,
    onClose: vi.fn(),
    children: (node) => {
      header = node as typeof header;
      return null;
    },
  }) as ReactElement<{ children: ReactElement<{ ref: { current: unknown } }>[] }>;
  const card = { getBoundingClientRect: () => CARD };
  const measureFrame = vi.fn(() => CARD);
  tree.props.children[1]!.props.ref.current = {
    getBoundingClientRect: measureFrame,
    querySelector: () => card,
  };
  header!.props.onPointerDown({
    button: 0,
    pointerId: 1,
    clientX: 1500,
    clientY: 80,
    target: { closest: () => null },
    preventDefault: () => undefined,
  });
  measureFrame.mockClear();
  return { onModeChange, onDockPreviewChange, measureFrame };
}

beforeEach(() => {
  listeners = new Map();
  frames = new Map();
  cleanups.length = 0;
  let nextFrame = 1;
  vi.stubGlobal("window", {
    innerWidth: 1721,
    innerHeight: 1200,
    addEventListener: (type: string, listener: (event: unknown) => void) =>
      listeners.set(type, listener),
    removeEventListener: (type: string) => listeners.delete(type),
    requestAnimationFrame: (callback: () => void) => {
      frames.set(nextFrame, callback);
      return nextFrame++;
    },
    cancelAnimationFrame: (id: number) => frames.delete(id),
  });
});

afterEach(() => vi.unstubAllGlobals());

describe("dragging the task panel", () => {
  it("floats a docked panel that is released in the frame it lifts out", () => {
    const { onModeChange, onDockPreviewChange } = startDrag("docked");
    pointer("pointermove", 1300);
    runFrame();
    expect(onModeChange.mock.calls).toEqual([["floating"]]);
    expect(onDockPreviewChange).toHaveBeenLastCalledWith(true);

    pointer("pointerup", 1300);
    expect(onModeChange.mock.calls).toEqual([["floating"]]);
    expect(onDockPreviewChange).toHaveBeenLastCalledWith(false);
    expect(frames.size).toBe(0);
  });

  it("applies a flick that ends before its first frame", () => {
    const { onModeChange } = startDrag("docked");
    pointer("pointermove", 1300);
    pointer("pointerup", 1300);
    expect(onModeChange.mock.calls).toEqual([["floating"]]);
  });

  it("does not measure a card that lifts out and docks again within one frame", () => {
    const { onModeChange, measureFrame } = startDrag("docked");
    pointer("pointermove", 1467);
    pointer("pointerup", 1467);
    expect(onModeChange.mock.calls).toEqual([["floating"], ["docked"]]);
    // The frame is not laid out while docked; its empty box would make the card fly in later.
    expect(measureFrame).not.toHaveBeenCalled();
  });

  it("leaves no dock column behind when the panel closes during a drag", () => {
    const { onModeChange, onDockPreviewChange } = startDrag("docked");
    pointer("pointermove", 1300);
    cleanups.forEach((cleanup) => cleanup());
    expect(frames.size).toBe(0);
    expect(onModeChange).not.toHaveBeenCalled();
    expect(onDockPreviewChange).not.toHaveBeenCalledWith(true);
  });

  it("closes an open dock column when the panel closes during a drag", () => {
    const { onDockPreviewChange } = startDrag("docked");
    pointer("pointermove", 1300);
    runFrame();
    expect(onDockPreviewChange).toHaveBeenLastCalledWith(true);
    cleanups.forEach((cleanup) => cleanup());
    expect(frames.size).toBe(0);
    expect(onDockPreviewChange).toHaveBeenLastCalledWith(false);
  });

  it("keeps a floating panel floating when its drag starts at the edge", () => {
    const { onModeChange, onDockPreviewChange } = startDrag("floating");
    pointer("pointermove", 1498);
    runFrame();
    pointer("pointerup", 1498);
    expect(onModeChange).not.toHaveBeenCalled();
    expect(onDockPreviewChange).not.toHaveBeenCalledWith(true);
  });

  it("docks a floating panel that is dragged away and back to the edge", () => {
    const { onModeChange, onDockPreviewChange } = startDrag("floating");
    pointer("pointermove", 1200);
    runFrame();
    pointer("pointermove", 1500);
    runFrame();
    expect(onDockPreviewChange).toHaveBeenLastCalledWith(true);
    pointer("pointerup", 1500);
    expect(onModeChange.mock.calls).toEqual([["docked"]]);
  });
});
