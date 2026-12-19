/**
 * Rules of the hosted memory presets (docs/linked-memory-design.md step 4): Supermemory and
 * Letta, reached with their own API key. Pure: no network or storage here, so the settings
 * normaliser, the IPC handlers and tests use it directly.
 *
 * Only non-secret fields are checked here (a Supermemory namespace, a Letta server URL and
 * agent id). The API key is checked by `linkedApiKeyProblem` and stored apart from the settings
 * (src/electron/settings/linked-memory-secrets.ts).
 */
import {
  LETTA_AGENT_ID_PATTERN,
  LETTA_CLOUD_BASE_URL,
  LINKED_MEMORY_API_KEY_MAX,
  LINKED_MEMORY_BASE_URL_MAX,
  SUPERMEMORY_NAMESPACE_PATTERN,
} from "../../../shared/linked-memory-types";
import { looksLikeSecretReference, parseSecretReference } from "../../../shared/secret-references";

/** Hosts a self-hosted Letta server may use plain http on: this machine only. */
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Why `value` cannot be a Letta server URL, or null. https only, except http for a loopback
 * server (localhost, 127.0.0.1, ::1). No credentials, query or fragment; a path prefix is kept.
 */
export function lettaBaseUrlProblem(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return "Enter the Letta server URL.";
  const raw = value.trim();
  if (raw.length > LINKED_MEMORY_BASE_URL_MAX) return "That URL is too long.";
  if (/[\s\p{C}]/u.test(raw)) return "The URL cannot contain spaces or control characters.";
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "Enter a full URL, such as https://api.letta.com.";
  }
  if (url.username || url.password || raw.includes("@")) {
    return "Leave sign-in details out of the URL; the API key is entered separately.";
  }
  if (url.search || raw.includes("?") || url.hash || raw.includes("#")) {
    return "The URL cannot have a query or fragment.";
  }
  if (url.protocol === "https:") return null;
  if (url.protocol === "http:") {
    return LOOPBACK_HOSTS.has(url.hostname.toLowerCase())
      ? null
      : "Use https. Plain http is allowed only for a server on this computer (localhost).";
  }
  return "Use an https URL.";
}

/** The URL as stored: origin plus path prefix, no trailing slash. Assumes it passed the rules. */
export function normalizeLettaBaseUrl(value: string): string {
  const url = new URL(value.trim());
  const path = url.pathname.replace(/\/+$/, "");
  return `${url.protocol}//${url.host}${path}`;
}

/** Letta Cloud needs an API key; a self-hosted server may run without one. */
export function lettaNeedsKey(baseUrl: string): boolean {
  try {
    return new URL(baseUrl).host === new URL(LETTA_CLOUD_BASE_URL).host;
  } catch {
    return true;
  }
}

export function lettaAgentIdProblem(value: unknown): string | null {
  return typeof value === "string" && LETTA_AGENT_ID_PATTERN.test(value.trim())
    ? null
    : "Enter the agent id (agent- followed by its id, as shown in Letta).";
}

export function supermemoryNamespaceProblem(value: unknown): string | null {
  return typeof value === "string" && SUPERMEMORY_NAMESPACE_PATTERN.test(value.trim())
    ? null
    : "Enter the Supermemory namespace (letters, digits, _, : or -, up to 100 characters).";
}

/**
 * Why `value` cannot be stored as an API key, or null. A key is 8 to 500 printable characters
 * with no whitespace; a vault reference (op://, bws://, bw://) has no whitespace either and
 * must parse.
 */
export function linkedApiKeyProblem(value: unknown): string | null {
  if (typeof value !== "string" || !value) return "Enter the API key.";
  const text: string = value;
  if (text.length > LINKED_MEMORY_API_KEY_MAX) return "That key is too long.";
  if (/\s/.test(text)) return "The key cannot contain spaces or line breaks.";
  if (looksLikeSecretReference(value)) {
    const parsed = parseSecretReference(text);
    return parsed && parsed.ok ? null : "That vault reference is not valid.";
  }
  if (!/^[\x21-\x7e]+$/.test(text)) return "The key cannot contain special characters.";
  if (text.length < 8) return "That key is too short.";
  return null;
}

/**
 * Replace every copy of `key` in `text` (a server may echo the key back in an error body).
 * Done before the generic redaction, which may not recognise a service's key format.
 */
export function scrubLinkedKey(text: string, key: string | undefined): string {
  if (!key || key.length < 4) return text;
  return text.split(key).join("[redacted]");
}
