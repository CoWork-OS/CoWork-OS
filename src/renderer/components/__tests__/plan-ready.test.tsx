import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { resolveInteractionMode } from "../../../electron/agent/strategy/interaction-mode";
import {
  isPlanning,
  PLAN_MODE,
  prepareInteractionMode,
  type InteractionModeSelection,
} from "../../../shared/interaction-mode";
import type { Task } from "../../../shared/types";
import { CalmModeToggle } from "../calm/CalmModeToggle";
import { PlanReadyCard, START_PLANNED_WORK, waitsForGoAhead } from "../PlanReady/PlanReadyCard";

const planned = prepareInteractionMode({}, PLAN_MODE);
const task = (more: Partial<Task> = {}) =>
  ({ id: "t1", status: "completed", agentConfig: planned, ...more }) as Task;

describe("the go-ahead after a plan", () => {
  it("is offered only when the person chose Plan and the turn ended well", () => {
    expect(waitsForGoAhead(task())).toBe(true);
    expect(waitsForGoAhead(task({ terminalStatus: "ok" }))).toBe(true);
    expect(waitsForGoAhead(task({ status: "executing" }))).toBe(false);
    expect(waitsForGoAhead(task({ terminalStatus: "needs_user_action" }))).toBe(false);
    // "Just explain" holds for one message; the session itself is in Do.
    const worded = resolveInteractionMode({}, { mode: "smart" }, "Just explain how this works.");
    expect(isPlanning(worded)).toBe(true);
    expect(waitsForGoAhead(task({ agentConfig: worded }))).toBe(false);
  });

  it("is a message that ends the planning", () => {
    const config = resolveInteractionMode(planned, { mode: "smart" }, START_PLANNED_WORK);
    expect(isPlanning(config)).toBe(false);
    expect(config.executionMode).toBe("execute");
  });

  it("says that nothing starts by itself", () => {
    const html = renderToStaticMarkup(<PlanReadyCard onStart={async () => true} />);
    expect(html).toContain("Until then this session only plans.");
    expect(html).toContain("Start the work</button>");
  });
});

describe("the choice where a session starts", () => {
  type Choice = ReactElement<{ "aria-checked": boolean; children: ReactNode; onClick(): void }>;
  const choices = (selection: InteractionModeSelection, onChange = vi.fn()) => {
    const group = CalmModeToggle({ selection, onChange }) as ReactElement<{ children: Choice[] }>;
    return group.props.children.filter(isValidElement) as Choice[];
  };
  const named = (all: Choice[], name: string) => all.find((c) => c.props.children === name)!;

  it("offers Plan between Ask and Do", () => {
    const onChange = vi.fn();
    const all = choices({ mode: "smart" }, onChange);
    expect(all.map((choice) => choice.props.children)).toEqual(["Ask", "Plan", "Do"]);
    named(all, "Do").props.onClick();
    expect(onChange).not.toHaveBeenCalled();
    named(all, "Plan").props.onClick();
    expect(onChange).toHaveBeenCalledExactlyOnceWith(PLAN_MODE);
  });

  it("shows which one is chosen", () => {
    for (const [selection, name] of [
      [{ mode: "chat" }, "Ask"],
      [PLAN_MODE, "Plan"],
      [{ mode: "smart" }, "Do"],
    ] as const) {
      const chosen = choices(selection).filter((choice) => choice.props["aria-checked"]);
      expect(chosen.map((choice) => choice.props.children)).toEqual([name]);
    }
  });
});
