import { beforeEach, describe, expect, it, vi } from "vitest";
import { AnimatedDisclosure } from "../AnimatedDisclosure";

// Refs persist across renders and layout effects run after each one, as a commit would.
const hooks = vi.hoisted(() => ({
  refs: [] as Array<{ current: unknown }>,
  index: 0,
  effects: [] as Array<() => unknown>,
}));

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useRef: (initial: unknown) => (hooks.refs[hooks.index++] ??= { current: initial }),
  useLayoutEffect: (effect: () => unknown) => {
    hooks.effects.push(effect);
  },
}));

const animate = vi.fn(() => ({ cancel: vi.fn() }));

function commit(open: boolean) {
  hooks.index = 0;
  hooks.effects = [];
  const output = AnimatedDisclosure({ id: "steps", open, children: "Read 3 files" });
  hooks.refs[0].current = output ? { animate } : null;
  for (const effect of hooks.effects) effect();
  return output;
}

describe("AnimatedDisclosure", () => {
  beforeEach(() => {
    hooks.refs = [];
    animate.mockClear();
  });

  it("frees its space in the same commit when it closes", () => {
    expect(commit(true)).not.toBeNull();
    // Nothing may linger to fade: it would hold a gap open in the feed and then let it drop.
    expect(commit(false)).toBeNull();
    expect(animate).not.toHaveBeenCalled();
  });

  it("animates only when it opens after being closed", () => {
    commit(false);
    commit(true);
    commit(true);
    expect(animate).toHaveBeenCalledTimes(1);
  });
});
