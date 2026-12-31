import type { ApplicationVerification } from "../../shared/application-execution";
import type { DeliveryRecord, ReleaseBoard } from "../../shared/release-review";
import type { TaskEvent } from "../../shared/types";
import { hashText } from "../agent/handoff/snapshot";

type EffectProof =
  | { kind: "deployment"; commit: string }
  | { kind: "delivery"; commit: string; output: string; note: string; destination: string };
const sha = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
/** Receipts for other operations are never evidence of a delivery. Store hashes only. */
export function releaseEffectProof(receipt: ApplicationVerification): EffectProof | undefined {
  const data = receipt.result?.data;
  if (
    !data ||
    receipt.result?.unmetCriteria?.length ||
    !receipt.evidence.length ||
    receipt.status !== "verified"
  )
    return;
  if (typeof data.commitSha !== "string" || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(data.commitSha))
    return;
  if (data.effect === "deployment" && data.deployed === true)
    return { kind: "deployment", commit: data.commitSha };
  if (
    data.effect === "delivery" &&
    data.delivered === true &&
    sha(data.outputSha256) &&
    sha(data.textSha256) &&
    typeof data.destination === "string" &&
    data.destination.trim()
  ) {
    return {
      kind: "delivery",
      commit: data.commitSha,
      output: data.outputSha256,
      note: data.textSha256,
      destination: hashText(data.destination.trim()),
    };
  }
}

/** A local annotation or an agent's prose can never confirm an external effect. */
export function observedEffects(board: ReleaseBoard, receipts: TaskEvent[], now: number) {
  const latest = new Map<string, TaskEvent>();
  const records = board.deliveryRecords?.slice() ?? [];
  let liveDelivery: string | undefined;
  let added: DeliveryRecord | undefined;
  for (const event of receipts) {
    if (
      event.taskId !== board.taskId ||
      (event.legacyType || event.type) !== "tool_receipt_recorded"
    )
      continue;
    const source = event.payload?.source;
    if (typeof source === "string" && source.startsWith("mcp:")) latest.set(source, event);
  }
  // A later operation can supersede live status before anyone opens the panel.
  // Keep the earlier, exact confirmation as history even in that case.
  for (const event of receipts) {
    if (
      event.taskId !== board.taskId ||
      (event.legacyType || event.type) !== "tool_receipt_recorded"
    )
      continue;
    const payload = event.payload;
    const source = payload?.source;
    if (typeof source !== "string" || !source.startsWith("mcp:")) continue;
    const effect = payload.releaseProof as EffectProof | undefined;
    if (
      !effect ||
      payload.observed !== true ||
      payload.status !== "verified" ||
      !Number.isSafeInteger(payload.checkedAt) ||
      payload.checkedAt <= 0 ||
      payload.checkedAt > now ||
      (payload.expiresAt !== undefined &&
        (!Number.isFinite(payload.expiresAt) || payload.expiresAt <= payload.checkedAt))
    )
      continue;
    const current =
      board.patch?.ready &&
      effect.commit === board.patch.head &&
      latest.get(source) === event &&
      (payload.expiresAt === undefined || payload.expiresAt > now);
    const label =
      "Verified · " +
      String(payload.source) +
      " · " +
      new Date(payload.checkedAt).toISOString() +
      " · " +
      event.id;
    if (effect.kind === "deployment" && current) board.deployment = label;
    if (
      effect.kind === "delivery" &&
      board.note &&
      effect.commit === board.note.head &&
      payload.checkedAt >= board.note.at &&
      (!board.note.withdrawn || payload.checkedAt <= board.note.withdrawn.at) &&
      effect.output === board.note.output &&
      effect.destination === hashText(board.note.destination) &&
      effect.note === hashText(board.note.text)
    ) {
      if (current && board.localReady && !board.note.withdrawn) {
        board.delivery = label;
        liveDelivery = event.id;
      }
      if (!records.some((r) => r.id === event.id)) {
        added = {
          id: event.id,
          source: String(payload.source),
          checkedAt: payload.checkedAt,
          approvedAt: board.note.at,
          head: effect.commit,
          output: effect.output,
          noteHash: effect.note,
          destinationHash: effect.destination,
        };
        records.unshift(added);
      }
    }
  }
  board.deliveryRecords = records.sort((a, b) => b.checkedAt - a.checkedAt).slice(0, 30);
  const earlier = board.deliveryRecords.find(
    (r) =>
      r.head === board.patch?.head &&
      r.output === board.inputs?.output?.hash &&
      r.noteHash === hashText(board.currentText || "") &&
      r.destinationHash === hashText(board.draft?.destination?.trim() || ""),
  );
  if (earlier && !liveDelivery)
    board.previousDelivery =
      "A previous delivery of this exact draft and file to this destination was verified on " +
      new Date(earlier.checkedAt).toISOString() +
      " · " +
      earlier.source +
      " · " +
      earlier.id +
      ". Check before resending.";
  return added && board.deliveryRecords.some((r) => r.id === added?.id) ? added : undefined;
}
