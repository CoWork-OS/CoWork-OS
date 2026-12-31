import { describe, expect, it } from "vitest";
import type { ApplicationVerification } from "../../../shared/application-execution";
import type { ReleaseBoard } from "../../../shared/release-review";
import type { TaskEvent } from "../../../shared/types";
import { hashText } from "../../agent/handoff/snapshot";
import { observedEffects, releaseEffectProof } from "../receipts";

const commit = "a".repeat(40);
const destination = "Customer success";
const output = hashText("unique.csv");
const text = "One order per row.";
const data = {
  effect: "delivery",
  delivered: true,
  commitSha: commit,
  outputSha256: output,
  textSha256: hashText(text),
  destination,
};
function receipt(values: Record<string, string | boolean>): ApplicationVerification {
  return {
    status: "verified",
    checkedAt: 10,
    summary: "read back",
    evidence: [{ source: "post-action read", claim: "version present" }],
    result: {
      kind: "record",
      summary: "confirmed",
      resources: [],
      unmetCriteria: [],
      data: values,
    },
  };
}
function item(extra: Record<string, unknown> = {}, proof = releaseEffectProof(receipt(data))) {
  return {
    taskId: "a",
    id: "receipt",
    type: "tool_receipt_recorded",
    timestamp: 10,
    payload: {
      source: "mcp:release",
      status: "verified",
      observed: true,
      checkedAt: 10,
      expiresAt: 100,
      releaseProof: proof,
      ...extra,
    },
  } as TaskEvent;
}
function result(events: TaskEvent[], ready = true) {
  const board = {
    taskId: "a",
    patch: { ready: true, head: commit },
    localReady: ready,
    note: { text, destination, output, at: 9, head: commit },
    inputs: { output: { hash: output } },
    currentText: text,
    draft: { destination },
    delivery: "Unknown",
    deployment: "Unknown",
  } as ReleaseBoard;
  observedEffects(board, events, 50);
  return board;
}
describe("separate release effects", () => {
  it("binds the confirmed delivery to all four claimed values without putting recipient or content in the event", () => {
    const proof = releaseEffectProof(receipt(data));
    expect(JSON.stringify(proof)).not.toContain(destination);
    expect(JSON.stringify(proof)).not.toContain(text);
    expect(result([item()])).toMatchObject({
      delivery: expect.stringMatching(/^Verified/),
      deployment: "Unknown",
    });
  });
  it("a deployment cannot imply a delivery", () => {
    const evidence = releaseEffectProof(
      receipt({ effect: "deployment", deployed: true, commitSha: commit }),
    );
    expect(result([item({}, evidence)])).toMatchObject({
      delivery: "Unknown",
      deployment: expect.stringMatching(/^Verified/),
    });
  });
  it.each([
    { commitSha: "b".repeat(40) },
    { outputSha256: hashText("other") },
    { textSha256: hashText("changed") },
    { destination: "Different" },
  ])("does not reuse another receipt %#", (edits) =>
    expect(result([item({}, releaseEffectProof(receipt({ ...data, ...edits })))]).delivery).toBe(
      "Unknown",
    ),
  );
  it.each([
    { checkedAt: 4 },
    { expiresAt: 20 },
    { checkedAt: 62 },
    { source: "summary" },
    { observed: false },
    { status: "contradicted" },
  ])("rejects stale, superseded or unverified operations %#", (edits) =>
    expect(result([item(edits)]).delivery).toBe("Unknown"),
  );
  it("rejects superseded receipts or withdrawn approvals", () => {
    expect(result([item(), item({ status: "unavailable" })]).delivery).toBe("Unknown");
    expect(result([item()], false).delivery).toBe("Unknown");
  });
  it("retains a historical confirmation even if the first read is after another operation or expiry", () => {
    for (const events of [
      [item(), { ...item({ status: "unavailable" }), id: "later" }],
      [item({ expiresAt: 30 })],
    ]) {
      const board = result(events);
      expect(board.delivery).toBe("Unknown");
      expect(board.previousDelivery).toContain("Check before resending");
      expect(board.deliveryRecords).toHaveLength(1);
      expect(observedEffects(board, events, 60)).toBeUndefined();
      expect(board.deliveryRecords).toHaveLength(1);
      expect(JSON.stringify(board.deliveryRecords)).not.toContain(destination);
    }
  });
  it("does not convert a receipt after withdrawal into an approval", () => {
    const board = result([], false);
    board.note!.withdrawn = { reason: "new evidence", at: 12 };
    observedEffects(board, [item({ checkedAt: 13 })], 50);
    expect(board.deliveryRecords).toHaveLength(0);
    expect(board.previousDelivery).toBeUndefined();
    observedEffects(board, [item()], 50);
    expect(board.deliveryRecords).toHaveLength(1);
    expect(board.previousDelivery).toContain("Check before resending");
    expect(board.delivery).toBe("Unknown");
  });
  it("keeps unrelated drafts and earlier approvals separate", () => {
    const board = result([item()], false);
    const later = result([]);
    later.note!.at = 15;
    later.deliveryRecords = board.deliveryRecords;
    observedEffects(later, [item()], 50);
    expect(later.delivery).toBe("Unknown");
    expect(later.previousDelivery).toContain("Check before resending");
    const another = result([]);
    another.deliveryRecords = board.deliveryRecords;
    another.draft.destination = "Different organization";
    observedEffects(another, [], 50);
    expect(another.previousDelivery).toBeUndefined();
  });
  it("requires structured verification with evidence and all criteria met", () => {
    const value = receipt(data);
    expect(releaseEffectProof({ ...value, evidence: [] })).toBeUndefined();
    expect(releaseEffectProof({ ...value, status: "unavailable" })).toBeUndefined();
    expect(
      releaseEffectProof({ ...value, result: { ...value.result!, unmetCriteria: ["pending"] } }),
    ).toBeUndefined();
    expect(releaseEffectProof(receipt({ ...data, delivered: false }))).toBeUndefined();
    expect(releaseEffectProof(receipt({ ...data, textSha256: "" }))).toBeUndefined();
  });
});
