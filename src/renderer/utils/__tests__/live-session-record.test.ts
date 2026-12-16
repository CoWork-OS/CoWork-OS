import { describe, expect, it } from "vitest";
import { isLiveSessionRecord } from "../live-session-record";

describe("isLiveSessionRecord", () => {
  it("is true only for a task marked as a live session", () => {
    expect(isLiveSessionRecord({ agentConfig: { liveSession: true } })).toBe(true);
    expect(isLiveSessionRecord({ agentConfig: {} })).toBe(false);
    expect(isLiveSessionRecord({ agentConfig: undefined })).toBe(false);
    expect(isLiveSessionRecord(undefined)).toBe(false);
    expect(isLiveSessionRecord(null)).toBe(false);
  });
});
