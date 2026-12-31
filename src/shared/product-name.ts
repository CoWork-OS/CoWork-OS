/** The product's name wherever a person can read it. `npm run lint:guardrails` rejects the short form. */
export const PRODUCT_NAME = "CoWork OS";

/** What the app called itself in places until 0.5.70. It is still in data saved by those versions. */
export const SHORT_PRODUCT_NAME = "CoWork";

/** The assistant's name as saved. Older versions saved the short product name as the default. */
export function currentAssistantName(saved: string): string {
  return saved.trim() === SHORT_PRODUCT_NAME ? PRODUCT_NAME : saved;
}
