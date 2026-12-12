import { describe, expect, it } from "vitest";
import { buildToolResultEnvelope } from "../tool-result-envelope";

describe("buildToolResultEnvelope", () => {
  it("only attributes saved local files to an asynchronous video job", () => {
    const observed = (result: Record<string, unknown>) =>
      buildToolResultEnvelope({
        toolUseId: "video",
        toolName: "get_video_generation_job",
        status: "success",
        result,
      }).evidence;
    expect(observed({ pending: true, filename: "guess.mp4", outputPaths: ["guess.mp4"] })).toEqual(
      [],
    );
    expect(observed({ remoteOutputs: ["gs://bucket/clip.mp4"] })).toEqual([]);
    expect(observed({ outputPaths: ["clip.mp4", "second.mp4"] })).toMatchObject([
      { type: "artifact", value: "clip.mp4" },
      { type: "artifact", value: "second.mp4" },
    ]);
  });
  it("derives file and policy evidence from structured results", () => {
    const envelope = buildToolResultEnvelope({
      toolUseId: "tool-1",
      toolName: "write_file",
      status: "success",
      result: {
        path: "src/example.ts",
        success: true,
      },
      policyTrace: {
        toolName: "write_file",
        finalDecision: "allow",
        entries: [],
      },
    });

    expect(envelope.evidence).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "file",
          value: "src/example.ts",
        }),
        expect.objectContaining({
          type: "runtime_log",
          value: "final decision: allow",
        }),
      ]),
    );
  });

  it("keeps the model payload valid JSON when a model reminder is present", () => {
    const envelope = buildToolResultEnvelope({
      toolUseId: "tool-2",
      toolName: "task_list_update",
      status: "success",
      result: {
        items: [],
        updatedAt: 1,
        verificationNudgeNeeded: true,
        nudgeReason: "Add a verification item before finishing.",
      },
      modelReminder: "CHECKLIST REMINDER:\n- Add a verification item before finishing.",
    });

    expect(JSON.parse(envelope.modelPayload)).toMatchObject({
      verificationNudgeNeeded: true,
      _modelReminder: "CHECKLIST REMINDER:\n- Add a verification item before finishing.",
    });
  });
});
