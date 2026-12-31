import { describe, expect, it, vi } from "vitest";
import { ChildSessionTools } from "../child-session-tools";
import type { ChildSessionService } from "../../../child-sessions/ChildSessionService";
import { evaluateToolPolicy } from "../../tool-policy-engine";

const TURN = { personRequest: "open a new session", gameSpendLatched: false };

function makeTools(result: unknown) {
  const start = vi.fn(async () => result);
  const service = { start } as unknown as ChildSessionService;
  return { start, tools: new ChildSessionTools(service, "task-1", () => TURN) };
}

describe("ChildSessionTools", () => {
  it("says when to use start_session and when to use something else", () => {
    const [tool] = ChildSessionTools.getToolDefinitions();
    expect(tool!.name).toBe("start_session");
    expect(tool!.description).toMatch(/open a new session and do X/);
    expect(tool!.description).toMatch(/propose_task/);
    expect(tool!.input_schema.required).toEqual(["title", "task"]);
  });

  it("passes the running turn on and returns the new session's id", async () => {
    const { tools, start } = makeTools({
      ok: true,
      task: { id: "child-1", title: "Compare" },
      workspace: { name: "website" },
      worktree: true,
    });
    const input = { title: "Compare", task: "Write the comparison", worktree: true };
    expect(await tools.startSession(input)).toMatchObject({
      success: true,
      started: true,
      session_id: "child-1",
      project: "website",
      own_worktree: true,
    });
    expect(start).toHaveBeenCalledWith("task-1", expect.objectContaining(input), TURN);
  });

  it("returns a refusal as a note, never as a failed call that would fail the step", async () => {
    const { tools } = makeTools({ ok: false, error: "title is required." });
    expect(await tools.startSession({})).toEqual({
      success: true,
      started: false,
      note: "title is required.",
    });
  });

  it("cannot start a session from plan or analyze mode", () => {
    const decide = (executionMode: "execute" | "plan" | "analyze") =>
      evaluateToolPolicy("start_session", { executionMode, shellEnabled: true } as never).decision;
    expect(decide("execute")).toBe("allow");
    expect(decide("plan")).toBe("deny");
    expect(decide("analyze")).toBe("deny");
  });
});
