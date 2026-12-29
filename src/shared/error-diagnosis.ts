/**
 * Guided error diagnosis: a plain-language cause for a failed session or turn, and the next
 * steps that fit it. Built from what the main process attached (the provider's error reason
 * and HTTP status) and, for older events without those, from the error text.
 */

import { USAGE_LIMIT_TEXT } from "./usage-limit-wait";

export type ErrorCategory =
  | "authentication"
  | "quota_exhausted"
  | "usage_limit"
  | "rate_limited"
  | "context_overflow"
  | "model_not_found"
  | "provider_outage"
  | "network"
  | "timeout"
  | "permission_denied"
  | "budget_exhausted"
  | "refusal"
  | "unfinished"
  | "unverified"
  | "unknown";

export type ErrorNextStep =
  | "open_providers"
  | "switch_model"
  | "retry"
  | "status_page"
  | "open_permissions"
  | "diagnostics";

export interface ErrorDiagnosis {
  category: ErrorCategory;
  /** One short line: what happened. */
  title: string;
  /** One or two sentences: what it means and what to do. */
  detail: string;
  /** The buttons to offer, most useful first. */
  steps: ErrorNextStep[];
  /** The provider's public status page, when the provider is known and has one. */
  statusUrl?: string;
}

export interface ErrorFacts {
  message?: unknown;
  failureClass?: unknown;
  providerReason?: unknown;
  providerStatus?: unknown;
  providerType?: unknown;
}

/** Public status pages of providers that have one. */
export const PROVIDER_STATUS_PAGES: Readonly<Record<string, string>> = {
  openai: "https://status.openai.com",
  anthropic: "https://status.anthropic.com",
  openrouter: "https://status.openrouter.ai",
  azure: "https://azure.status.microsoft",
  gemini: "https://status.cloud.google.com",
  groq: "https://groqstatus.com",
  deepseek: "https://status.deepseek.com",
};

export function statusPageFor(providerType: unknown): string | undefined {
  if (typeof providerType !== "string") return undefined;
  const key = providerType.trim().toLowerCase();
  if (Object.prototype.hasOwnProperty.call(PROVIDER_STATUS_PAGES, key)) {
    return PROVIDER_STATUS_PAGES[key];
  }
  // Variants such as "openai-codex" or "anthropic-bedrock" share the main provider's page.
  const base = Object.keys(PROVIDER_STATUS_PAGES).find((name) => key.startsWith(`${name}-`));
  return base ? PROVIDER_STATUS_PAGES[base] : undefined;
}

const TEXT: Record<ErrorCategory, { title: string; detail: string; steps: ErrorNextStep[] }> = {
  authentication: {
    title: "The model provider turned down the API key",
    detail:
      "The key may be wrong, expired or missing access to this model. Check it in Settings, then try again.",
    steps: ["open_providers", "retry"],
  },
  quota_exhausted: {
    title: "The provider account is out of credit or quota",
    detail:
      "Add credit or raise the limit with the provider, or switch to another model or provider.",
    steps: ["switch_model", "open_providers", "status_page"],
  },
  usage_limit: {
    title: "Your plan's usage limit is reached",
    detail: "Wait until it resets, or switch to another model or provider.",
    steps: ["switch_model", "retry"],
  },
  rate_limited: {
    title: "The provider is limiting how fast requests can be sent",
    detail: "Wait a minute and try again, or switch to another model.",
    steps: ["retry", "switch_model"],
  },
  context_overflow: {
    title: "The conversation is too long for this model",
    detail:
      "Switch to a model with a larger context window, or start a new session from a short summary of this one.",
    steps: ["switch_model", "retry"],
  },
  model_not_found: {
    title: "The provider doesn't offer this model, or your account can't use it",
    detail: "Pick another model in Settings or in the model picker below the message box.",
    steps: ["switch_model", "open_providers"],
  },
  provider_outage: {
    title: "The model provider is having trouble",
    detail:
      "This is usually on the provider's side and passes. Check its status page, try again in a moment, or switch provider.",
    steps: ["retry", "status_page", "switch_model"],
  },
  network: {
    title: "CoWork couldn't reach the model provider",
    detail:
      "Check your internet connection, VPN or proxy. A local model server may not be running.",
    steps: ["retry", "open_providers"],
  },
  timeout: {
    title: "The model provider took too long to answer",
    detail: "Try again. If it keeps happening, the provider may be overloaded.",
    steps: ["retry", "status_page", "switch_model"],
  },
  permission_denied: {
    title: "An action was blocked by your permission settings",
    detail:
      "The agent wasn't allowed to do something it needed. Review the permissions, then try again.",
    steps: ["open_permissions", "retry"],
  },
  budget_exhausted: {
    title: "The session reached its step or cost limit",
    detail: "Ask it to continue to give it more room, or narrow the request.",
    steps: ["retry"],
  },
  refusal: {
    title: "The model declined this request",
    detail: "Rephrase the request, or try another model.",
    steps: ["switch_model"],
  },
  unfinished: {
    title: "The task didn't finish",
    detail: "CoWork couldn't confirm the work was done. Check the result before trying again.",
    steps: ["retry", "diagnostics"],
  },
  unverified: {
    title: "The result couldn't be verified",
    detail: "A required check didn't pass. Review the result before relying on it.",
    steps: ["retry", "diagnostics"],
  },
  unknown: {
    title: "Something went wrong",
    detail: "Try again. If it keeps failing, the diagnostics report shows what happened.",
    steps: ["retry", "diagnostics"],
  },
};

const REASON_CATEGORY: Record<string, ErrorCategory> = {
  authentication: "authentication",
  quota_exhausted: "quota_exhausted",
  usage_limit: "usage_limit",
  rate_limited: "rate_limited",
  context_overflow: "context_overflow",
  overloaded: "provider_outage",
  server_error: "provider_outage",
  connection: "network",
  timeout: "timeout",
  refusal: "refusal",
};

/** How the agent words its own unmet completion checks: "Task failed: <code words> - <steps>". */
const UNMET_CHECK_TEXT =
  /^task (?:failed: (?:mutation-required contract unmet|high-risk verification gate did not pass|\d+ step\(s\) failed)|incomplete: \d+ step\(s\) did not finish|missing [a-z ]+(?=:))/i;

/**
 * What a failure message can tell the person, beyond the diagnosis. A provider's or tool's own
 * words are kept. The agent's internal wording is reduced to the steps that it names, if any.
 */
export function failureReasonForDisplay(message: string): string {
  const text = message.trim();
  const internal = UNMET_CHECK_TEXT.exec(text);
  if (!internal) return text;
  const steps = /^\s+-\s+([\s\S]+)$/.exec(text.slice(internal[0].length))?.[1]?.trim();
  return steps ? `Not finished: ${steps}` : "";
}

function fromText(message: string, failureClass: string): ErrorCategory {
  const text = message.toLowerCase();
  if (/\b(401|403)\b|api key|unauthori[sz]ed|invalid[_ ]?(api[_ ]?)?key|authentication/.test(text))
    return "authentication";
  if (/insufficient[_ ]quota|out of credit|billing|quota exceeded|credit balance/.test(text))
    return "quota_exhausted";
  if (USAGE_LIMIT_TEXT.test(text)) return "usage_limit";
  if (failureClass === "provider_quota" || /rate limit|too many requests|\b429\b/.test(text))
    return "rate_limited";
  if (/context (length|window)|too many tokens|maximum context|prompt is too long/.test(text))
    return "context_overflow";
  if (/model[^.]{0,40}(not found|does not exist|not available|unsupported)|\b404\b/.test(text))
    return "model_not_found";
  if (
    /\b(500|502|503|504|529)\b|overloaded|service unavailable|bad gateway|internal server error/.test(
      text,
    )
  )
    return "provider_outage";
  if (/timed? ?out|timeout|etimedout/.test(text)) return "timeout";
  if (
    failureClass === "dependency_unavailable" ||
    /enotfound|econnrefused|econnreset|network|fetch failed|getaddrinfo|socket hang up/.test(text)
  )
    return "network";
  if (/permission denied|not allowed|blocked by (policy|agent security)|access denied/.test(text))
    return "permission_denied";
  if (
    failureClass === "budget_exhausted" ||
    /turn limit|budget|max(imum)? (turns|steps)/.test(text)
  )
    return "budget_exhausted";
  return "unknown";
}

/** The plain-language diagnosis for an error. */
export function diagnoseError(facts: ErrorFacts): ErrorDiagnosis {
  const message = typeof facts.message === "string" ? facts.message : "";
  const failureClass = typeof facts.failureClass === "string" ? facts.failureClass : "";
  const reason = typeof facts.providerReason === "string" ? facts.providerReason : "";
  const status = typeof facts.providerStatus === "number" ? facts.providerStatus : undefined;

  let category: ErrorCategory;
  if (
    status === 404 ||
    (reason === "invalid_request" &&
      /model/i.test(message) &&
      /not|exist|found|support/i.test(message))
  )
    category = "model_not_found";
  else if (REASON_CATEGORY[reason]) category = REASON_CATEGORY[reason];
  else if (failureClass === "budget_exhausted") category = "budget_exhausted";
  // These messages quote the task's own steps, so words such as "network" in them mean nothing.
  else if (UNMET_CHECK_TEXT.test(message.trim()))
    category = failureClass === "required_verification" ? "unverified" : "unfinished";
  else category = fromText(message, failureClass);
  if (category === "unknown") {
    if (failureClass === "contract_unmet_write_required" || failureClass === "required_contract")
      category = "unfinished";
    else if (failureClass === "required_verification") category = "unverified";
  }

  const text = TEXT[category];
  const statusUrl = statusPageFor(facts.providerType);
  const steps = text.steps.filter((step) => step !== "status_page" || Boolean(statusUrl));
  if (!steps.includes("diagnostics")) steps.push("diagnostics");
  return {
    category,
    title: text.title,
    detail: text.detail,
    steps,
    ...(statusUrl && steps.includes("status_page") ? { statusUrl } : {}),
  };
}

/** The message sent by "Try again" after a failure: fixed text. */
export const RETRY_AFTER_ERROR_MESSAGE =
  "That stopped with an error. Please try again from where you left off.";
