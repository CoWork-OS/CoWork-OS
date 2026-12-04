import { getSystemErrorName } from "node:util";

export type StepFailureReason =
  | "approval_denied"
  | "auth_required"
  | "integration_disconnected"
  | "access_profile_denied"
  | "system_permission_required"
  | "user_action_required"
  | "rate_limited"
  | "quota_exhausted"
  | "local_io"
  | "untyped";

const LOCAL_IO_CODES = new Set([
  "EACCES",
  "EPERM",
  "ENOENT",
  "EISDIR",
  "ENOTDIR",
  "ENOSPC",
  "EROFS",
  "EMFILE",
  "ENAMETOOLONG",
]);
const QUOTA_CODES = new Set([
  "INSUFFICIENT_QUOTA",
  "QUOTA_EXCEEDED",
  "BILLING_HARD_LIMIT_REACHED",
  "INSUFFICIENT_USER_QUOTA",
]);
const RATE_LIMIT_CODES = new Set(["RATE_LIMITED", "RATE_LIMIT_ERROR", "RATE_LIMIT_EXCEEDED"]);
const AUTH_CODES = new Set(["EAUTH", "UNAUTHENTICATED", "INVALID_API_KEY", "AUTHENTICATION_ERROR"]);
const APPROVAL_CODES = new Set(["APPROVAL_DENIED", "APPROVAL_REQUIRED", "APPROVAL_TIMEOUT"]);
const POLICY_CODES = new Set(["ACCESS_PROFILE_DENIED", "POLICY_DENIED"]);
const INTEGRATION_CODES = new Set(["INTEGRATION_DISCONNECTED", "INTEGRATION_NOT_CONFIGURED"]);

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : undefined;
}

function classifyCode(code: string): StepFailureReason | undefined {
  if (LOCAL_IO_CODES.has(code)) return "local_io";
  if (QUOTA_CODES.has(code)) return "quota_exhausted";
  if (RATE_LIMIT_CODES.has(code)) return "rate_limited";
  if (AUTH_CODES.has(code)) return "auth_required";
  if (APPROVAL_CODES.has(code)) return "approval_denied";
  if (POLICY_CODES.has(code)) return "access_profile_denied";
  if (INTEGRATION_CODES.has(code)) return "integration_disconnected";
  return undefined;
}

function classifyStatus(status: unknown): StepFailureReason | undefined {
  // A generic HTTP authorization failure can come from web_fetch or a
  // resource policy. Only explicit credential signals should ask the user to sign in.
  if (status === 429) return "rate_limited";
  if (status === 402 || status === 432) return "quota_exhausted";
  return undefined;
}

function readStructured(error: unknown): StepFailureReason | undefined {
  let entry = asRecord(error);
  for (let depth = 0; entry && depth < 8; depth += 1) {
    for (const rawCode of [entry.reasonCode, entry.code]) {
      if (typeof rawCode !== "string") continue;
      const coded = classifyCode(rawCode.trim().toUpperCase());
      if (coded) return coded;
    }
    const errno = entry.errno;
    if (
      typeof errno === "number" &&
      Number.isInteger(errno) &&
      errno < 0 &&
      errno >= -2147483648 &&
      LOCAL_IO_CODES.has(getSystemErrorName(errno))
    ) {
      return "local_io";
    }
    for (const status of [
      entry.status,
      entry.statusCode,
      asRecord(entry.response)?.status,
      asRecord(entry.$metadata)?.httpStatusCode,
    ]) {
      const coded = classifyStatus(status);
      if (coded) return coded;
    }
    entry = asRecord(entry.cause ?? entry.error);
  }
  return undefined;
}

/** Classify tool/step failures for both user pauses and automatic recovery. */
export function classifyStepFailure(
  reason: string,
  { error }: { error?: unknown } = {},
): StepFailureReason {
  const lower = String(reason || "").toLowerCase();
  // These explicit denials preserve existing guard behavior even when the OS
  // supplies a generic permissions errno for a macOS privacy permission.
  if (
    /\b(blocked by policy|capability is disabled|disabled by policy|access profile)\b/.test(lower)
  ) {
    return "access_profile_denied";
  }
  if (
    /\b(user denied|execution was not approved|approval request timed out|approval (?:was )?denied|approval for .{1,60} was denied)\b/.test(
      lower,
    )
  ) {
    return "approval_denied";
  }
  if (
    /\b(screen recording|accessibility|automation|full disk access)\b.{0,60}\b(permission|denied|not authorized|not permitted)\b/.test(
      lower,
    )
  ) {
    return "system_permission_required";
  }

  const structured = readStructured(error);
  if (structured) return structured;

  // Recognizable SDK/OS codes survive translation. Status numbers need HTTP
  // context, so a line number or filename containing 429 is not a rate limit.
  const markers = lower.match(/\b[a-z][a-z0-9_]+\b/g) ?? [];
  for (const marker of markers) {
    const coded = classifyCode(marker.toUpperCase());
    if (coded) return coded;
  }
  const status =
    /\b(?:http(?: status)?|status(?: code)?|upstream returned)[_ :]*([0-9]{3})\b(?!\.\d)/.exec(
      lower,
    );
  if (status) {
    const coded = classifyStatus(Number(status[1]));
    if (coded) return coded;
  }
  if (
    /\b(quota (?:exceeded|exhausted|limit reached)|insufficient quota|exceeded (?:your )?(?:current )?quota|usage limit|upgrade your plan|billing (?:error|required|hard limit)|payment required|resource exhausted)\b/.test(
      lower,
    )
  ) {
    return "quota_exhausted";
  }
  if (/\b(rate[ -]limit(?:ed|ing)?|too many requests)\b/.test(lower)) return "rate_limited";
  if (
    /\b(approval (?:is )?required|requires approval|approval system is unavailable)\b/.test(lower)
  ) {
    return "approval_denied";
  }
  if (
    /\b(authentication (?:failed|required)|login[_ ]required|(?:missing|invalid|expired) (?:api key|credentials?|auth token)|(?:api key|credentials?|auth[_ ]?token|oauth token) (?:is )?(?:missing|invalid|required|expired)|please (?:re-authenticate|reauthenticate|sign in)|token required)\b/.test(
      lower,
    )
  ) {
    return "auth_required";
  }
  if (
    /\b(integration|account|provider|channel|wallet)\b.{0,50}\b(?:is disconnected|is not connected|not connected|is not configured)\b/.test(
      lower,
    ) ||
    /\b(?:please |you (?:must|need to) )(?:connect|reconnect|link|authorize)\b.{0,50}\b(integration|account|provider|channel|wallet)\b/.test(
      lower,
    )
  ) {
    return "integration_disconnected";
  }
  if (/\b(permission denied|not authori[sz]ed to access)\b/.test(lower)) {
    return "system_permission_required";
  }
  const requiresUserSpecificDate =
    /\b(?:user[’']?s|your|my|include|provide|confirm|state)\b.{0,50}\b(?:actual|exact|specific)\b.{0,35}\b(?:dates?|years?|tax years?|timeline)\b/.test(
      lower,
    ) &&
    /\b(cannot continue|can't continue|blocked|required|needs to change|what needs to change|missing)\b/.test(
      lower,
    );
  if (
    requiresUserSpecificDate ||
    /\b(action required|structured input request dismissed|waiting for user guidance)\b/.test(
      lower,
    ) ||
    /\b(?:please provide|must provide|need you to provide|provide)\b.{0,80}\b(paths?|values?|inputs?)\b/.test(
      lower,
    ) ||
    /\b(?:provide|confirm|specify)\b.{0,50}\b(?:actual|exact|specific)\b.{0,35}\b(?:dates?|years?|timeline)\b/.test(
      lower,
    )
  ) {
    return "user_action_required";
  }
  if (/\b(no such file|does not exist|invalid path|syntax error)\b/.test(lower)) {
    return "local_io";
  }
  return "untyped";
}

export function isUserActionReason(reason: StepFailureReason): boolean {
  return (
    reason === "approval_denied" ||
    reason === "auth_required" ||
    reason === "integration_disconnected" ||
    reason === "access_profile_denied" ||
    reason === "system_permission_required" ||
    reason === "user_action_required"
  );
}
