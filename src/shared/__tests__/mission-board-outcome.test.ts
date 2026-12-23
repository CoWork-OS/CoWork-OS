import { describe, expect, it } from "vitest";
import { isSuccessfulBoardTask, missionBoardDependencyState } from "../mission-board-workflow";
import { stoppedRunCases } from "./run-outcome-cases";

describe("Mission Board prerequisites", () => {
  it.each(stoppedRunCases)(
    "uses the same outcome for $kind workers and prerequisites",
    ({ snapshot, kind }) => {
      expect(isSuccessfulBoardTask(snapshot)).toBe(kind === "verified");
      expect(missionBoardDependencyState({ ...snapshot, workspaceId: "w" }, "w")).toBe(
        kind === "verified" ? "ready" : "blocked",
      );
    },
  );
  it("waits for a running verification and refuses another workspace", () => {
    expect(
      missionBoardDependencyState(
        { status: "blocked", terminalStatus: "awaiting_verification", workspaceId: "w" },
        "w",
      ),
    ).toBe("waiting");
    expect(
      missionBoardDependencyState(
        { status: "completed", terminalStatus: "ok", workspaceId: "x" },
        "w",
      ),
    ).toBe("blocked");
  });
});
