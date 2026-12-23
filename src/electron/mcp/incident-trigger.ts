import type { ApplicationVerification } from "../../shared/application-execution";
import type { IncidentTrigger } from "../../shared/connector-pause";
import { pilotTools, type PilotTool } from "../../shared/pilot-report";
import type { MCPCallResult } from "./types";

export type TriggerEvidence = Pick<IncidentTrigger, "kind" | "checkedAt">;

// Bind the reply to the connector's source format for this exact invocation.
// Never infer a trigger from text, an agent verdict, or a historical task event.
export function updateTarget(tool: string, args: Record<string, unknown>) {
  if (!Object.hasOwn(pilotTools, tool)) return;
  const id = tool === "servicenow.update_record" ? args.sysId : args.id;
  const object = {
    "salesforce.update_record": args.object,
    "jira.update_issue": "issue",
    "hubspot.update_object": args.objectType,
    "servicenow.update_record": args.table,
    "zendesk.update_ticket": "ticket",
  }[tool as PilotTool];
  if (typeof id !== "string" || !id || typeof object !== "string" || !object) return;
  const provider = tool.split(".")[0];
  return { record: `${provider}:${object}:${id}`, closure: `${provider}:case-closure:${id}` };
}

// Successful comparisons are useful coverage evidence. They never imply that
// automatic containment has actually fired. Both paths use the same binding.
export function incidentTrigger(
  target: ReturnType<typeof updateTarget>,
  reply: MCPCallResult,
  receipt: ApplicationVerification | undefined,
  dispatchedAt: number | undefined,
): TriggerEvidence | undefined {
  return checkedUpdate(target, reply, receipt, dispatchedAt)?.trigger;
}

export function checkedUpdate(
  target: ReturnType<typeof updateTarget>,
  reply: MCPCallResult,
  receipt: ApplicationVerification | undefined,
  dispatchedAt: number | undefined,
): { checkedAt: number; trigger?: TriggerEvidence } | undefined {
  const content = reply?.structuredContent as Record<string, unknown> | undefined;
  // "created" is the five connectors' acknowledgement of a new mutation.
  // An already_exists check can observe subsequent drift without writing.
  if (
    !target ||
    dispatchedAt === undefined ||
    reply?.isError ||
    content?.status !== "created" ||
    content.dispatched === false ||
    !receipt ||
    (receipt.status !== "contradicted" && receipt.status !== "verified") ||
    !Number.isSafeInteger(receipt.checkedAt) ||
    receipt.checkedAt < dispatchedAt ||
    receipt.checkedAt > Date.now() ||
    receipt.evidence[0]?.source !== target.record
  )
    return;
  const { checkedAt, result } = receipt;
  if (result && result.kind !== "record") return;
  const check = result?.data;
  const mismatch = { checkedAt, trigger: { kind: "record_mismatch" as const, checkedAt } };
  const contradicted = receipt.status === "contradicted";
  if (
    !contradicted &&
    (result?.unmetCriteria.length ||
      (receipt.expiresAt !== undefined && receipt.expiresAt <= Date.now()))
  )
    return;
  if (check?.contract === "case-closure.v1") {
    if (contradicted && check.technicalStatus === "contradicted") return mismatch;
    if (
      check.technicalStatus === "verified" &&
      (contradicted
        ? check.businessStatus === "contradicted" && result?.unmetCriteria.length
        : check.businessStatus === "verified") &&
      typeof check.referenceDigest === "string" &&
      /^[a-f0-9]{64}$/.test(check.referenceDigest) &&
      receipt.expiresAt !== undefined &&
      receipt.expiresAt > checkedAt &&
      receipt.expiresAt > Date.now() &&
      receipt.evidence.some((e) => e.source === target.closure)
    )
      return contradicted
        ? { checkedAt, trigger: { kind: "closure_contradiction", checkedAt } }
        : { checkedAt };
    return;
  }
  if (
    check?.contract === undefined &&
    check?.technicalStatus === undefined &&
    check?.businessStatus === undefined
  )
    return contradicted ? mismatch : { checkedAt };
}
