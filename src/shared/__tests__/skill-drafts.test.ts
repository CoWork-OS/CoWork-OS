import { describe, expect, it } from "vitest";
import { getTaskEventStatus } from "../task-event-status-map";

describe("skill draft events", () => {
  it("never make a finished task look as if it runs again", () => {
    for (const legacyType of ["skill_draft_created", "skill_draft_updated"]) {
      expect(getTaskEventStatus("timeline_step_updated", { legacyType })).toBeUndefined();
      expect(getTaskEventStatus(legacyType, {})).toBeUndefined();
    }
  });
});
