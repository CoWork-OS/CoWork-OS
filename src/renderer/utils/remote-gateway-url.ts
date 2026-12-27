import type { SupportedLanguage } from "../i18n";
import { translate } from "../i18n/catalog";

const GATEWAY_PROTOCOLS = new Set(["ws:", "wss:", "http:", "https:"]);

/** Why a remote gateway URL cannot be used, or null when it can. */
export function remoteGatewayUrlProblem(
  url: string,
  language: SupportedLanguage = "en",
): string | null {
  const trimmed = url.trim();
  if (!trimmed) return translate(language, "devices.gatewayUrl.empty");
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return translate(language, "devices.gatewayUrl.invalid");
  }
  if (!GATEWAY_PROTOCOLS.has(parsed.protocol) || !parsed.hostname) {
    return translate(language, "devices.gatewayUrl.protocol");
  }
  return null;
}
