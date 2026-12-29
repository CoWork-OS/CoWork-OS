import { isBlockedInternalHost } from "../security/address-classes";
import type { ConnectorScreenPageMeta } from "../../shared/connector-screens";

/**
 * The content policy of one connector screen. The page's server names the addresses it needs;
 * each must be a plain public https or wss origin the conversation's network rules allow.
 * Everything else stays shut, so a page that names nothing has no network at all.
 */
export interface ConnectorScreenPolicy {
  csp: string;
  /** Hosts the page may reach, for the line under the screen. */
  hosts: string[];
  /** Hosts it asked for and does not get. */
  blockedHosts: string[];
}

const HOST_LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
// One leading wildcard, then a name with at least two parts: `*.com` would open the web.
const ORIGIN = new RegExp(
  `^(https|wss)://(\\*\\.)?(${HOST_LABEL}(?:\\.${HOST_LABEL})+)(?::(\\d{1,5}))?/?$`,
);

function parseOrigin(
  raw: string,
): { source: string; host: string; probe: string; below?: string } | null {
  const match = ORIGIN.exec(raw.trim().toLowerCase());
  if (!match) return null;
  const [, scheme, wildcard = "", name, port] = match;
  if (port && (Number(port) < 1 || Number(port) > 65_535)) return null;
  // A numeric last part is an address, not a name; screens reach named hosts only.
  if (/^\d+$/.test(name.slice(name.lastIndexOf(".") + 1))) return null;
  if (isBlockedInternalHost(name, true) || /(?:^|\.)(?:localhost|local|internal)$/.test(name))
    return null;
  const suffix = port ? `:${port}` : "";
  return {
    source: `${scheme}://${wildcard}${name}${suffix}`,
    host: `${wildcard}${name}${suffix}`,
    // The rules see an ordinary address; for a wildcard, one below the named host.
    probe: `https://${wildcard ? "any." : ""}${name}${suffix}/`,
    ...(wildcard ? { below: name } : {}),
  };
}

export function buildConnectorScreenPolicy(
  meta: Pick<ConnectorScreenPageMeta, "connectDomains" | "resourceDomains">,
  isAllowed: (url: string) => boolean,
  /** Whether a rule refuses some name below this one; a wildcard would open that name too. */
  deniesBelow: (name: string) => boolean,
): ConnectorScreenPolicy {
  const hosts = new Set<string>();
  const blockedHosts = new Set<string>();
  const admit = (entries: string[], schemes: readonly string[]) => {
    const sources = new Set<string>();
    for (const entry of entries) {
      const origin = parseOrigin(entry);
      if (!origin || !schemes.some((scheme) => origin.source.startsWith(`${scheme}:`))) {
        // Shown to the person as text, so only something short and printable is kept.
        const shown = entry.replace(/[^\x21-\x7e]/g, "").slice(0, 80);
        if (shown) blockedHosts.add(shown);
      } else if (isAllowed(origin.probe) && !(origin.below && deniesBelow(origin.below))) {
        sources.add(origin.source);
        hosts.add(origin.host);
      } else {
        blockedHosts.add(origin.host);
      }
    }
    return [...sources].join(" ");
  };
  const connect = admit(meta.connectDomains, ["https", "wss"]);
  const resources = admit(meta.resourceDomains, ["https"]);
  const from = (...sources: string[]) => sources.filter(Boolean).join(" ") || "'none'";
  return {
    csp: [
      "default-src 'none'",
      `script-src ${from("'unsafe-inline'", "blob:", resources)}`,
      `style-src ${from("'unsafe-inline'", "blob:", resources)}`,
      `img-src ${from("data:", "blob:", resources)}`,
      `font-src ${from("data:", "blob:", resources)}`,
      `media-src ${from("data:", "blob:", resources)}`,
      "worker-src blob:",
      `connect-src ${from(connect)}`,
      // Pages inside the page are not supported: they would run outside this policy.
      "frame-src 'none'",
      "object-src 'none'",
      "form-action 'none'",
      "base-uri 'none'",
    ].join("; "),
    hosts: [...hosts],
    blockedHosts: [...blockedHosts],
  };
}
