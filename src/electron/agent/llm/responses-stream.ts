import { LLMRefusalError, throwIfProviderBlocked } from "./provider-error-classifier";

function isRefusal(item: Any): boolean {
  return (
    item?.type === "refusal" ||
    (item?.type === "message" &&
      Array.isArray(item.content) &&
      item.content.some((part: Any) => part?.type === "refusal"))
  );
}

export function responsesRefusalReason(response: Any): "refusal" | "content_filter" | undefined {
  if (response?.incomplete_details?.reason === "content_filter") return "content_filter";
  if (Array.isArray(response?.output) && response.output.some(isRefusal)) return "refusal";
  return undefined;
}

/**
 * A structured refusal is final as soon as it arrives. A later disconnect or
 * sparse terminal response must never revive buffered text, tools or images.
 * Do not copy the provider's rejected text or tool arguments into the error.
 */
export function throwIfResponsesStreamBlocked(event: Any): void {
  const type = event?.type;
  if (
    type === "response.refusal.delta" ||
    type === "response.refusal.done" ||
    ((type === "response.content_part.added" || type === "response.content_part.done") &&
      isRefusal(event.part)) ||
    ((type === "response.output_item.added" || type === "response.output_item.done") &&
      isRefusal(event.item))
  ) {
    throw new LLMRefusalError(undefined, "refusal", "response");
  }
  const reason = responsesRefusalReason(event?.response);
  if (reason) throw new LLMRefusalError(undefined, reason, "response");
  if (event?.response?.error) throwIfProviderBlocked(event.response);
  if (type === "error" || type === "response.failed" || event?.error) throwIfProviderBlocked(event);
}
