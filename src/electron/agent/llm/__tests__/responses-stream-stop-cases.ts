import { expect } from "vitest";
import { classifyProviderError, LLMRefusalError } from "../provider-error-classifier";

const privateText = "private refusal 503 service unavailable";
const part = { type: "refusal", refusal: privateText };
const item = { type: "message", content: [part] };
const call = { type: "function_call", call_id: "one", name: "lookup", arguments: "{}" };
const before = { type: "response.output_item.done", item: call, output_index: 0 };
const end = { type: "response.completed", response: { output: [call] } };

// An earlier tool, a missing terminal event and a later contradictory result must
// all lose to a structured refusal. The refusal text itself is never diagnostic.
export const responsesStreamStops = [
  [{ type: "response.refusal.delta", delta: privateText }],
  [before, { type: "response.refusal.done", refusal: privateText }, { type: "response.completed" }],
  [before, { type: "response.content_part.added", part }, end],
  [before, { type: "response.content_part.done", part }, end],
  [before, { type: "response.output_item.added", item }, end],
  [before, { type: "response.output_item.done", item }, end],
  [{ type: "response.incomplete", response: { incomplete_details: { reason: "content_filter" } } }],
  [
    {
      type: "response.failed",
      response: { error: { code: "content_filter", message: privateText } },
    },
  ],
  [{ type: "error", code: "content_policy_violation", message: privateText }],
].map((events) => ({ kind: events[events.length > 1 ? 1 : 0]!.type, events }));

export async function expectProtectedStop(request: Promise<unknown>) {
  const error = await request.catch((reason: unknown) => reason);
  expect(error).toBeInstanceOf(LLMRefusalError);
  expect(classifyProviderError(error)).toMatchObject({
    reason: "refusal",
    retryable: false,
    failoverEligible: false,
  });
  expect(String(error)).not.toContain(privateText);
  expect(JSON.stringify(error)).not.toContain(privateText);
}
