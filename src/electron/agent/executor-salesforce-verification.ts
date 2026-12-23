import type { TaskEvent } from "../../shared/types";

const update = "salesforce.update_record";

/** A matching PATCH read-back proves the submitted fields only. Salesforce
 * automation can change others. Limit affirmative claims in prose, leaving
 * quoted values, negative findings and the verification verdict intact. */
export function scopeSalesforceReadback(text: string, audit: () => string): string {
  if (!/\bother fields?\b/i.test(text)) return text;
  const claim =
    /(^|[.!?—–;,]\s+|\band\s+)(?:(?:all )?other fields? (?:were |are |remain(?:ed)? |was )(?:left )?(?:untouched|unchanged|unmodified|unaffected)|no other fields? (?:were |was |have been |has been )?(?:changed|modified|affected|updated|touched))(?=[.!?]|$)/gim;
  let verified: boolean | undefined;
  return text.replace(claim, (original, separator: string) => {
    verified ??= Boolean(audit());
    if (!verified) return original;
    const start = !separator || /^[.!?]/.test(separator) ? "The" : "the";
    return separator + start + " read-back covered only the submitted fields";
  });
}

/**
 * Bind a read-back to the actual arguments of the one update in this run.
 * Earlier turns, previews and text copied into a model message are not receipts.
 * Only surface field names here. Never copy customer values into the audit.
 */
export function salesforceUpdateAudit(
  events: Pick<TaskEvent, "type" | "legacyType" | "payload">[],
  runId: string,
  request: string,
): string {
  const current = events.filter((event) => event.payload?.taskRunId === runId);
  const ofType = (type: string) =>
    current.filter((event) => (event.legacyType ?? event.type) === type).map((e) => e.payload);
  const calls = ofType("tool_call").filter((p) => p.tool === "mcp_" + update);
  const receipts = ofType("tool_receipt_recorded");
  if (calls.length !== 1 || receipts.length !== 1) return "";
  const [call] = calls;
  const [receipt] = receipts;
  const results = ofType("tool_result").filter((p) => p.tool === call.tool);
  if (
    !call.toolUseId ||
    results.length !== 1 ||
    results[0].toolUseId !== call.toolUseId ||
    results[0].envelope?.status !== "success" ||
    receipt.tool !== update ||
    !receipt.attemptId ||
    receipt.observed !== true ||
    receipt.status !== "verified" ||
    !Number.isFinite(receipt.checkedAt) ||
    receipt.checkedAt > Date.now() ||
    receipt.expiresAt !== undefined ||
    receipt.contract !== undefined
  )
    return "";

  const { object, id, fields } = call.input ?? {};
  if (
    typeof object !== "string" ||
    !/^[A-Za-z]\w{0,254}$/.test(object) ||
    typeof id !== "string" ||
    !/^[A-Za-z0-9]{15}(?:[A-Za-z0-9]{3})?$/.test(id) ||
    !fields ||
    typeof fields !== "object" ||
    Array.isArray(fields)
  )
    return "";
  const keys = Object.keys(fields);
  if (!keys.length || keys.length > 40 || !keys.every((key) => /^[A-Za-z]\w{0,79}$/.test(key)))
    return "";
  const claim = `Read-back matched ${keys.length} requested ${keys.length === 1 ? "field" : "fields"}.`;
  if (receipt.summary !== `Salesforce ${object} ${id}: ${claim}`) return "";
  try {
    const result = JSON.parse(results[0].result);
    if (
      result?.ok !== true ||
      !["created", "already_exists"].includes(result.status) ||
      result.receipt?.status !== "verified" ||
      result.receipt.checkedAt !== receipt.checkedAt ||
      result.receipt.summary !== receipt.summary ||
      result.receipt.evidence?.[0]?.source !== `salesforce:${object}:${id}` ||
      result.receipt.evidence[0].claim !== claim
    )
      return "";
  } catch {
    return "";
  }
  // Restrict the audit to explicit targets and literal values from this request.
  if (
    !request.includes(id) ||
    !request.includes(object) ||
    !keys.every(
      (key) =>
        request.includes(key) &&
        ["string", "boolean", "number"].includes(typeof fields[key]) &&
        request.includes(JSON.stringify(fields[key])),
    )
  )
    return "";
  return [
    `Salesforce ${object} ${id}. One update submitted only these fields and built-in read-back matched their supplied values: ${keys.join(", ")}.`,
    "Do not repeat the write. This verifies the submitted fields only. Other fields and effects of Salesforce automation were not checked. Never claim that all other fields stayed unchanged.",
  ].join(" ");
}

export function isSalesforceReadbackCheck(audit: string, step: string): boolean {
  return Boolean(audit) && /\bread[- ]?back\b/i.test(step);
}

/** A malformed affirmative answer can request a fresh, tool-free review. It cannot itself pass. */
export function needsSalesforceVerdictReview(audit: string, step: string, text: string): boolean {
  return (
    isSalesforceReadbackCheck(audit, step) &&
    /\S\s*\n\s*OK[.!]?$/i.test(text.trim()) &&
    /\bread[- ]?back\b/i.test(text) &&
    !/\b(?:fail\w*|warn\w*|pending\w*|error\w*|missing|wrong|not|never|unable|cannot|mismatch\w*|differ\w*|inconsistent|contradict\w*|unverified|unavailable|unknown|incomplete|but|however)\b|n['’]t\b|❌|✗/i.test(
      text,
    )
  );
}
