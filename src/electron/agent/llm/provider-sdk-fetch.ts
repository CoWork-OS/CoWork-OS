import { classifyProviderError } from "./provider-error-classifier";

/**
 * OpenAI and Anthropic retry transient HTTP statuses before returning the
 * error to the adapter. Both honor x-should-retry. Override that hint only
 * for a typed safety block, leaving transport and rate-limit retries intact.
 * Throwing inside the fetch hook would itself trigger a transport retry.
 */
export async function providerSdkFetch(
  input: string | URL | Request,
  init?: RequestInit,
): Promise<Response> {
  const response = await fetch(input, init);
  if (response.ok || !response.body) return response;
  const hint = response.headers.get("x-should-retry");
  if (
    hint === "false" ||
    (hint !== "true" && ![408, 409, 429].includes(response.status) && response.status < 500)
  ) {
    return response;
  }
  const body: unknown = await response
    .clone()
    .json()
    .catch(() => undefined);
  if (!body || classifyProviderError(body, { structuredOnly: true }).reason !== "refusal")
    return response;
  const headers = new Headers(response.headers);
  headers.set("x-should-retry", "false");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
