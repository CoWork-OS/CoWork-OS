/**
 * When request_protected_credential is offered: when the task is about calling an API or
 * needs a key or token, or names the tool. It only returns ids of secrets the person saved, or
 * asks them for one, so offering it on those words is safe.
 */
export const CREDENTIAL_REQUEST_TOOL = "request_protected_credential";

// "_" is a word character, so the tool name is matched on its own.
const CREDENTIAL_INTENT_PATTERN =
  /\bapis?\b|\bapi[ -]?keys?\b|\b(?:access |auth |bearer |personal access )?tokens?\b|\bsecrets?\b|\bcredentials?\b|\bauthori[sz]ation header\b|\brequest_protected_credential\b/i;

export function hasCredentialIntent(text: string): boolean {
  return CREDENTIAL_INTENT_PATTERN.test(text || "");
}
