/**
 * Claude subscription OAuth tokens (`sk-ant-oat…`, from `claude setup-token`) are never a
 * model credential in CoWork: Anthropic's terms keep them to its own apps. This is the one
 * definition of what such a token looks like and what people are told about it. The gates
 * that use it are listed in docs/security/security-model.md ("Subscription Tokens").
 */
const SUBSCRIPTION_TOKEN_MARKER = "sk-ant-oat";

export const ANTHROPIC_SUBSCRIPTION_TOKEN_REFUSED =
  "Claude subscription tokens can't be used in CoWork OS. Create an API key in the Claude Console (https://console.anthropic.com/) and use that instead.";

export const ANTHROPIC_SUBSCRIPTION_TOKEN_REMOVED =
  "Your saved Claude subscription token was removed, because these tokens can't be used in CoWork OS. Create an API key in the Claude Console (https://console.anthropic.com/) and add it in Settings > AI & Models.";

export class AnthropicSubscriptionTokenError extends Error {
  readonly code = "anthropic_subscription_token_refused";
  constructor(message = ANTHROPIC_SUBSCRIPTION_TOKEN_REFUSED) {
    super(message);
    this.name = "AnthropicSubscriptionTokenError";
  }
}

/** Whitespace is ignored: a token pasted from a terminal can carry line breaks. */
export function isAnthropicSubscriptionToken(value: unknown): boolean {
  return (
    typeof value === "string" &&
    value.replace(/\s+/g, "").toLowerCase().includes(SUBSCRIPTION_TOKEN_MARKER)
  );
}

export function assertNotAnthropicSubscriptionToken(value: unknown): void {
  if (isAnthropicSubscriptionToken(value)) throw new AnthropicSubscriptionTokenError();
}

const CREDENTIAL_FIELD = /key|token|secret|password|authorization|credential/i;

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** A copy without credential fields that hold a subscription token, or the same object. */
function withoutTokenFields(value: unknown): unknown {
  if (Array.isArray(value)) {
    const next = value.map(withoutTokenFields);
    return next.some((entry, index) => entry !== value[index]) ? next : value;
  }
  if (!isRecord(value)) return value;
  let next = value;
  for (const [key, entry] of Object.entries(value)) {
    const drop = CREDENTIAL_FIELD.test(key) && isAnthropicSubscriptionToken(entry);
    const cleaned = drop ? undefined : withoutTokenFields(entry);
    if (!drop && cleaned === entry) continue;
    if (next === value) next = { ...value };
    if (drop) delete next[key];
    else next[key] = cleaned;
  }
  return next;
}

export function hasAnthropicSubscriptionToken(settings: object): boolean {
  return withoutTokenFields(settings) !== settings;
}

export interface SubscriptionTokenCleanup<T> {
  settings: T;
  /** Whether anything was dropped; when false, `settings` is the object passed in. */
  changed: boolean;
  /** Whether a saved token (not only the leftover sign-in choice) was dropped. */
  tokenRemoved: boolean;
}

/**
 * Provider settings without subscription tokens and the retired `subscriptionToken` and
 * `authMethod` fields of the Anthropic section. Every other setting is kept. When that
 * leaves Anthropic without an API key, `legacySignInRemoved` records it, so the app can
 * say why Claude is no longer configured.
 */
export function removeAnthropicSubscriptionTokens<T extends object>(
  settings: T,
): SubscriptionTokenCleanup<T> {
  const cleaned = withoutTokenFields(settings) as JsonRecord;
  const saved = (settings as JsonRecord).anthropic;
  const anthropic = cleaned.anthropic;
  let tokenRemoved = cleaned !== settings;
  if (!isRecord(anthropic) || !isRecord(saved)) {
    return { settings: cleaned as T, changed: tokenRemoved, tokenRemoved };
  }

  const { subscriptionToken, authMethod: _authMethod, ...kept } = anthropic;
  // Any value counts, readable or not: nothing but a subscription token was kept there.
  if (typeof subscriptionToken === "string" && subscriptionToken.trim()) tokenRemoved = true;
  const hasApiKey = typeof kept.apiKey === "string" && kept.apiKey.trim().length > 0;
  const anthropicTokenRemoved =
    (typeof saved.subscriptionToken === "string" && saved.subscriptionToken.trim().length > 0) ||
    isAnthropicSubscriptionToken(saved.apiKey);
  if (hasApiKey) delete kept.legacySignInRemoved;
  else if (anthropicTokenRemoved) kept.legacySignInRemoved = true;

  const changed =
    tokenRemoved ||
    "subscriptionToken" in saved ||
    "authMethod" in saved ||
    (hasApiKey && "legacySignInRemoved" in saved);
  if (!changed) return { settings, changed, tokenRemoved };
  return { settings: { ...cleaned, anthropic: kept } as T, changed, tokenRemoved };
}
