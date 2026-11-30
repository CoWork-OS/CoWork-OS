import { describe, expect, it } from "vitest";
import type { MeetingRecorderStatus } from "../../../../shared/types";
import { meetingRecorderBlocker } from "../MeetingRecorderSettings";
import { recordingClock } from "../../../hooks/useMeetingRecorder";

const ready: MeetingRecorderStatus = {
  state: "idle",
  parts: 0,
  partsWritten: 0,
  transcriptionReady: true,
  microphone: "granted",
};

describe("meeting recorder settings", () => {
  it("says what stops a recording from starting", () => {
    expect(meetingRecorderBlocker(ready)).toBeNull();
    expect(meetingRecorderBlocker({ ...ready, microphone: "not-determined" })).toBeNull();
    expect(meetingRecorderBlocker({ ...ready, transcriptionReady: false })).toContain(
      "Settings > Voice",
    );
    expect(meetingRecorderBlocker({ ...ready, microphone: "denied" })).toContain("Microphone");
  });

  it("shows how long it has been recording", () => {
    expect(recordingClock(0, 65_000)).toBe("1:05");
    expect(recordingClock(0, 3_725_000)).toBe("1:02:05");
  });
});
