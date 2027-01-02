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
  | "check_timeout"
  | "task_timeout"
  | "step_timeout"
  | "approval_timeout"
  | "machine_unreachable"
  | "outcome_unknown"
  | "folder_missing"
  | "unknown";

export type ErrorNextStep =
  | "open_providers"
  | "switch_model"
  | "retry"
  | "check_again"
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
  /** The task's own verification report, when it has one. It can be the message as well. */
  verificationReport?: unknown;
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
    title: "CoWork OS couldn't reach the model provider",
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
    detail: "CoWork OS couldn't confirm the work was done. Check the result before trying again.",
    steps: ["retry", "diagnostics"],
  },
  unverified: {
    title: "The result couldn't be verified",
    detail: "A required check didn't pass. Review the result before relying on it.",
    steps: ["retry", "diagnostics"],
  },
  check_timeout: {
    title: "The final check ran out of time",
    detail:
      "CoWork OS couldn't confirm the result, but the files may be fine. Look at them yourself, or have them checked again.",
    steps: ["check_again", "diagnostics"],
  },
  task_timeout: {
    title: "The task reached CoWork OS's time limit",
    detail:
      "Ask it to continue from where it stopped. You can raise the limit in Settings > Automations > Task Queue.",
    steps: ["retry", "diagnostics"],
  },
  step_timeout: {
    title: "A step took too long and was stopped",
    detail:
      "Some of its work may be done already. Try again, or ask for it in smaller parts if it keeps happening.",
    steps: ["retry", "diagnostics"],
  },
  approval_timeout: {
    title: "A request for your approval got no answer in time",
    detail: "The action was not carried out. Try again, and answer the request when it appears.",
    steps: ["retry", "diagnostics"],
  },
  machine_unreachable: {
    title: "CoWork OS couldn't reach the GPU machine",
    detail:
      "Check that the machine is on, and that its address in Settings is still right. Then try again.",
    steps: ["retry", "diagnostics"],
  },
  outcome_unknown: {
    title: "An action was cut off before it reported back",
    detail: "It may have gone through. Check whether it did before you try again.",
    steps: ["diagnostics"],
  },
  folder_missing: {
    title: "This session's folder isn't there",
    detail:
      "If you moved or renamed it, put it back, or start a new session in the new place. If it is on an external drive, connect the drive. Then try again.",
    steps: ["retry"],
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

/** The independent verifier's report when it was stopped (`VerificationRuntime`). */
const VERIFIER_TIMEOUT_TEXT = /^independent verification did not complete: the verifier timed out/i;

/** The project's folder was moved, renamed or deleted (`assertProjectFolderExists`). */
const MISSING_FOLDER_TEXT =
  /^this session's folder (?:isn't there any more|is now a file): (.+?)\. (?:If you moved|Put the folder)/i;

/**
 * Time and step limits that CoWork sets itself, and its own checks, by the words the code starts
 * these errors with. Only a known start counts, because the model provider's time-outs also say
 * "timed out", often after the name of the call ("LLM execution step timed out after 240s").
 */
const OWN_ERROR_TEXT: ReadonlyArray<readonly [RegExp, ErrorCategory]> = [
  [VERIFIER_TIMEOUT_TEXT, "check_timeout"],
  [MISSING_FOLDER_TEXT, "folder_missing"],
  // A check command without an exit code, or one that threw, was cut off. With an exit code it
  // finished, and "timed out" is then the command's own output.
  [
    /^failed to meet success criteria[^:]*: verification (?:failed \(exit code null\)|command error): [\s\S]*?timed out/i,
    "check_timeout",
  ],
  [
    /^(?:failed to meet success criteria\b|independent verification (?:did not|could not|was not|stopped))/i,
    "unverified",
  ],
  [/^task timed out\b/i, "task_timeout"],
  [/^approval (?:request|for the .+) timed out\b/i, "approval_timeout"],
  [/^outcome unknown: /i, "outcome_unknown"],
  [/^could not reach .+ \([^()]+\)\. check that it is running/i, "machine_unreachable"],
  // Tools, commands and steps; "Tool x failed: ..." carries what the tool or connector said.
  [/^(?:mcp )?tool \S+ (?:timed out|failed: [\s\S]*?(?:timed out|timeout))\b/i, "step_timeout"],
  [/^(?:(?:persistent shell )?command|step|write_file) timed out\b/i, "step_timeout"],
  [/^step soft-deadline reached\b/i, "step_timeout"],
  [
    /^(?:timeout waiting for|request timeout for (?:mcp )?method|remote agent request timed out)\b/i,
    "step_timeout",
  ],
  [
    /^(?:agentmail|box|dropbox|gmail|google (?:calendar|drive|workspace)|notion|onedrive|sharepoint) (?:api |upload )?request timed out/i,
    "step_timeout",
  ],
  [
    /^(?:the job reached its time limit|the command was ended because it ran out of time)\b/i,
    "step_timeout",
  ],
  // The counts in these ("500/500 turns") are not HTTP statuses.
  [
    /^(?:(?:global|lifetime) turn limit exceeded|iteration limit exceeded|[\w -]+ budget exhausted):/i,
    "budget_exhausted",
  ],
];

function fromOwnText(message: string, verificationReport: unknown): ErrorCategory | undefined {
  const text = message.trim();
  const known = OWN_ERROR_TEXT.find(([pattern]) => pattern.test(text))?.[1];
  if (known) return known;
  // A failed check stores the verifier's report as the error. It describes the work, so words
  // such as "network" or "timeout" in it are no cause.
  return text && typeof verificationReport === "string" && verificationReport.trim() === text
    ? "unverified"
    : undefined;
}

/**
 * What a failure message can tell the person, beyond the diagnosis. A provider's or tool's own
 * words are kept. The agent's internal wording is reduced to the steps that it names, if any.
 */
export function failureReasonForDisplay(message: string): string {
  const text = message.trim();
  // The diagnosis says all of this in plainer words.
  if (VERIFIER_TIMEOUT_TEXT.test(text)) return "";
  const folder = MISSING_FOLDER_TEXT.exec(text)?.[1];
  if (folder) return folder;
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

  // First, because the main process reads "timed out" in any error as a provider reason.
  const own = fromOwnText(message, facts.verificationReport);
  let category: ErrorCategory;
  if (own) category = own;
  else if (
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

/** The message sent by "Check again" after a final check that ran out of time: fixed text. */
export const CHECK_AGAIN_MESSAGE =
  "The final check of your work ran out of time. That was a time limit, not a fault in the work. " +
  "Please check the finished files against my request and tell me what you find. " +
  "Don't redo work that is already right.";
