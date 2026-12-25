import { describe, expect, it } from "vitest";

import { AgentDaemon } from "../daemon";

type DenialRecord = { type: string; summary: string; approvalUnavailable: boolean };

function fixture() {
  const daemon = { lastApprovalDenial: new Map<string, DenialRecord>() } as unknown as AgentDaemon;
  const record = (
    AgentDaemon.prototype as unknown as {
      recordApprovalDenial: (
        taskId: string,
        type: string,
        summary: string | undefined,
        approvalUnavailable: boolean,
      ) => void;
    }
  ).recordApprovalDenial.bind(daemon);
  const consume = AgentDaemon.prototype.consumeApprovalDenialReason.bind(daemon);
  return { record, consume };
}

describe("approval denial reason", () => {
  it("hands the reason to the tool that asked, once", () => {
    const { record, consume } = fixture();
    record("task", "run_command", "Writing outside the workspace needs consent.", true);

    expect(consume("task", "run_command")).toEqual({
      summary: "Writing outside the workspace needs consent.",
      approvalUnavailable: true,
    });
    expect(consume("task", "run_command")).toBeNull();
  });

  it("keeps a reason for one kind of request away from another", () => {
    const { record, consume } = fixture();
    record("task", "external_file_access", "A file outside the workspace.", false);

    expect(consume("task", "run_command")).toBeNull();
    expect(consume("task", "external_file_access")?.approvalUnavailable).toBe(false);
  });

  it("keeps tasks apart", () => {
    const { record, consume } = fixture();
    record("task", "run_command", "Denied by a rule.", false);

    expect(consume("other", "run_command")).toBeNull();
  });

  it("forgets the last reason when a later denial carries none", () => {
    const { record, consume } = fixture();
    record("task", "run_command", "Denied by a rule.", false);
    record("task", "run_command", "   ", true);

    expect(consume("task", "run_command")).toBeNull();
  });
});
