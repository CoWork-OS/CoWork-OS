import { describe, expect, it } from "vitest";
import {
  buildPersistentGoalAgentConfig,
  buildPersistentGoalPrompt,
  parseLeadingGoalSlashCommand,
} from "../goal-slash-command";

describe("goal slash command", () => {
  it("parses a goal objective", () => {
    const parsed = parseLeadingGoalSlashCommand(
      "/goal ship the release --max-continuations=5 --max-turns 300",
    );

    expect(parsed.matched).toBe(true);
    expect(parsed.action).toBe("start");
    expect(parsed.objective).toBe("ship the release");
    expect(parsed.maxAutoContinuations).toBe(5);
    expect(parsed.lifetimeMaxTurns).toBe(300);
  });

  it("parses lifecycle commands", () => {
    expect(parseLeadingGoalSlashCommand("/goal").action).toBe("status");
    expect(parseLeadingGoalSlashCommand("/goal pause").action).toBe("pause");
    expect(parseLeadingGoalSlashCommand("/goal resume").action).toBe("resume");
    expect(parseLeadingGoalSlashCommand("/goal clear").action).toBe("clear");
  });

  it("does not match other slash commands", () => {
    expect(parseLeadingGoalSlashCommand("/goals ship").matched).toBe(false);
    expect(parseLeadingGoalSlashCommand("/schedule daily 9am check").matched).toBe(false);
  });

  it("builds persistent goal runtime defaults", () => {
    const parsed = parseLeadingGoalSlashCommand("/goal publish docs");
    const config = buildPersistentGoalAgentConfig(parsed, 123);

    expect(config.goalMode).toEqual({
      objective: "publish docs",
      status: "active",
      checks: [],
      createdAt: 123,
      updatedAt: 123,
    });
    expect(config.deepWorkMode).toBe(true);
    expect(config.autoContinueOnTurnLimit).toBe(true);
    expect(config.maxAutoContinuations).toBe(12);
    expect(config.lifetimeMaxTurns).toBe(1200);
  });

  it("keeps exact command spacing and separates checks from the objective", () => {
    const parsed = parseLeadingGoalSlashCommand(
      '/goal ship the report --max-continuations=0\nCheck command: npm test -- --grep "a  b"\nCheck artifact: reports/final.json\nCheck readback: documents.read',
    );
    expect(parsed.objective).toBe("ship the report");
    expect(parsed.maxAutoContinuations).toBe(0);
    expect(parsed.checks).toEqual([
      { type: "command", target: 'npm test -- --grep "a  b"' },
      { type: "artifact", target: "reports/final.json" },
      { type: "readback", target: "documents.read" },
    ]);
    expect(buildPersistentGoalPrompt(parsed.objective!, undefined, parsed.checks)).toContain(
      "Required completion checks",
    );
    expect(buildPersistentGoalAgentConfig(parsed, 123).goalMode?.checks).toEqual(parsed.checks);
  });

  it.each([
    "/goal deliver\nCheck artifact: ../outside",
    "/goal deliver\nCheck artifact: /absolute",
    "/goal deliver\nCheck artifact: C:\\outside",
    "/goal deliver\nCheck command:",
    "/goal deliver\nCheck commands: npm test",
    "/goal deliver\nCheck command: npm test\nCheck command: npm test",
    "/goal checks",
    "/goal status\nCheck artifact: report.json",
  ])("rejects invalid or misplaced check declarations (%s)", (input) => {
    expect(parseLeadingGoalSlashCommand(input).error).toBeTruthy();
  });

  it("supports replacing checks for an existing goal", () => {
    expect(parseLeadingGoalSlashCommand("/goal checks\nCheck artifact: new.json")).toMatchObject({
      action: "checks",
      checks: [{ type: "artifact", target: "new.json" }],
    });
  });
});
