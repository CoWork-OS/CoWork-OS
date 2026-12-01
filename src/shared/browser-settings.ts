/** Settings > Browser: preferences of the in-app browser. */

import type { ThemeMode } from "./types";

export type BrowserSearchEngine = "google" | "bing" | "duckduckgo" | "brave" | "kagi";
export type BrowserDownloadLocation = "system" | "workspace" | "ask";
export type BrowserAgentPermission = "ask" | "allow" | "block";
/** "webview": tabs are <webview> elements in the app window; "native": main-process WebContentsViews. */
export type BrowserEngine = "webview" | "native";
export type BrowserColorScheme = "light" | "dark";

export interface BrowserSettings {
  searchEngine: BrowserSearchEngine;
  /** Where downloads you start go; downloads CoWork starts always go to the workspace. */
  downloadLocation: BrowserDownloadLocation;
  /** Reopen the workbench's tabs when it is opened again for a task. */
  restoreTabs: boolean;
  /** Present the bundled Chrome's user agent (takes effect after restarting the app). */
  chromeCompatibleUserAgent: boolean;
  /** Open web links from the conversation in the in-app browser instead of the system browser. */
  openChatLinksInBrowser: boolean;
  /** Record pages visited in the in-app browser. */
  historyEnabled: boolean;
  /** What CoWork may do when it downloads a file while driving the browser. */
  agentDownloads: BrowserAgentPermission;
  /** What CoWork may do when it uploads a workspace file to a page. */
  agentUploads: BrowserAgentPermission;
  /**
   * What CoWork may do on particular websites when it drives the browser: browse (open and
   * read pages), act (click, type, submit), download and upload. A site covers its subdomains;
   * anything not set falls back to the default (browse and act allowed, downloads and uploads
   * as set above).
   */
  agentSites: AgentSiteRule[];
  /** Full DevTools access: Inspect element, and CoWork's page script, storage and trace tools. */
  developerMode: boolean;
  /** Experimental: native tab views that stay alive when the browser closes. */
  browserEngine: BrowserEngine;
  /** How CoWork identifies itself on requests it makes for you (web fetch, HTTP, navigation). */
  declaredAgent: DeclaredAgentSettings;
  /** null follows the app's light/dark theme until the user explicitly chooses one. */
  colorScheme: BrowserColorScheme | null;
}

/**
 * Declared agent identity (opt-in). When on, web_fetch and http_request send an honest
 * CoWork-OS user agent instead of a browser's, except to the listed domains, and when a key
 * directory origin is set every agent request over https carries a Web Bot Auth signature.
 */
/** The public key directory to host, why it cannot be shown, or null when there is no key. */
export type AgentIdentityDirectoryResult =
  | { keyid: string; directory: string }
  | { error: string }
  | null;

export interface DeclaredAgentSettings {
  enabled: boolean;
  /** https origin serving /.well-known/http-message-signatures-directory; "" when not set. */
  signatureAgent: string;
  /** Domains (and their subdomains) that still get the browser-compatible user agent. */
  compatibleUserAgentDomains: string[];
}

/** What the organization's admin policy decides for the in-app browser (read-only for users). */
export interface BrowserSettingsPolicy {
  /** Developer mode is set by policy; the toggle shows the forced value. */
  developerModeLocked: boolean;
  /** Site permissions denied without a prompt. */
  blockedSitePermissions: string[];
}

/** Settings as returned to Settings > Browser, with the admin policy applied. */
export type BrowserSettingsState = BrowserSettings & { policy?: BrowserSettingsPolicy };

/** What CoWork does on a website when driving the browser. */
export type AgentSiteCapability = "browse" | "act" | "download" | "upload";

export const AGENT_SITE_CAPABILITIES: readonly AgentSiteCapability[] = [
  "browse",
  "act",
  "download",
  "upload",
];

/** A website and what CoWork may do there; a missing capability uses the default. */
export interface AgentSiteRule {
  /** A domain, such as `example.com`; it covers its subdomains. */
  site: string;
  browse?: BrowserAgentPermission;
  act?: BrowserAgentPermission;
  download?: BrowserAgentPermission;
  upload?: BrowserAgentPermission;
}

export const MAX_AGENT_SITE_RULES = 200;

export const DEFAULT_BROWSER_SETTINGS: BrowserSettings = {
  searchEngine: "google",
  downloadLocation: "system",
  restoreTabs: true,
  chromeCompatibleUserAgent: true,
  openChatLinksInBrowser: true,
  historyEnabled: true,
  agentDownloads: "ask",
  agentUploads: "ask",
  agentSites: [],
  developerMode: false,
  browserEngine: "native",
  declaredAgent: { enabled: false, signatureAgent: "", compatibleUserAgentDomains: [] },
  colorScheme: null,
};

const SEARCH_ENGINES = new Set(["google", "bing", "duckduckgo", "brave", "kagi"]);
const DOWNLOAD_LOCATIONS = new Set(["system", "workspace", "ask"]);
const AGENT_PERMISSIONS = new Set(["ask", "allow", "block"]);
const BROWSER_ENGINES = new Set(["webview", "native"]);

/** Fill defaults and drop invalid values (settings arrive from storage and the renderer). */
export function normalizeBrowserSettings(value: unknown): BrowserSettings {
  const input = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const pick = <T extends string>(key: keyof BrowserSettings, allowed: Set<string>): T =>
    (typeof input[key] === "string" && allowed.has(input[key] as string)
      ? input[key]
      : DEFAULT_BROWSER_SETTINGS[key]) as T;
  const flag = (key: keyof BrowserSettings): boolean =>
    typeof input[key] === "boolean"
      ? (input[key] as boolean)
      : (DEFAULT_BROWSER_SETTINGS[key] as boolean);
  return {
    searchEngine: pick<BrowserSearchEngine>("searchEngine", SEARCH_ENGINES),
    downloadLocation: pick<BrowserDownloadLocation>("downloadLocation", DOWNLOAD_LOCATIONS),
    restoreTabs: flag("restoreTabs"),
    chromeCompatibleUserAgent: flag("chromeCompatibleUserAgent"),
    openChatLinksInBrowser: flag("openChatLinksInBrowser"),
    historyEnabled: flag("historyEnabled"),
    agentDownloads: pick<BrowserAgentPermission>("agentDownloads", AGENT_PERMISSIONS),
    agentUploads: pick<BrowserAgentPermission>("agentUploads", AGENT_PERMISSIONS),
    agentSites: normalizeAgentSiteRules(input.agentSites),
    developerMode: flag("developerMode"),
    browserEngine: pick<BrowserEngine>("browserEngine", BROWSER_ENGINES),
    declaredAgent: normalizeDeclaredAgentSettings(input.declaredAgent),
    colorScheme:
      input.colorScheme === "light" || input.colorScheme === "dark" ? input.colorScheme : null,
  };
}

/**
 * The color scheme browser pages get: the user's browser choice, else the app's own theme.
 * null (the app on "system") needs no override, since pages already follow the OS like the app.
 */
export function resolveBrowserColorScheme(
  choice: BrowserColorScheme | null,
  appThemeMode: ThemeMode,
): BrowserColorScheme | null {
  if (choice) return choice;
  return appThemeMode === "light" || appThemeMode === "dark" ? appThemeMode : null;
}

const DOMAIN_PATTERN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** An https origin (no path, query or credentials), or "" when the value is not one. */
export function normalizeHttpsOrigin(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) return "";
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || url.username || url.password) return "";
    if ((url.pathname !== "/" && url.pathname !== "") || url.search || url.hash) return "";
    // Sites fetch the directory from here: a public DNS name, never localhost or an IP literal.
    const host = url.hostname.toLowerCase();
    if (host === "localhost" || host.endsWith(".localhost") || !DOMAIN_PATTERN.test(host)) {
      return "";
    }
    return url.origin;
  } catch {
    return "";
  }
}

export function normalizeDeclaredAgentSettings(value: unknown): DeclaredAgentSettings {
  const input = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const domains = Array.isArray(input.compatibleUserAgentDomains)
    ? input.compatibleUserAgentDomains
        .filter((entry): entry is string => typeof entry === "string")
        .map((entry) => entry.trim().toLowerCase().replace(/^\*\./, ""))
        .filter((entry) => DOMAIN_PATTERN.test(entry))
    : [];
  return {
    enabled: input.enabled === true,
    signatureAgent: normalizeHttpsOrigin(input.signatureAgent),
    compatibleUserAgentDomains: [...new Set(domains)].slice(0, 100),
  };
}

/** Whether a host is one of the domains (or a subdomain of one). */
export function hostMatchesDomains(host: string, domains: readonly string[]): boolean {
  const normalized = host.toLowerCase().replace(/\.$/, "");
  return domains.some((domain) => normalized === domain || normalized.endsWith(`.${domain}`));
}

/** Full DevTools access tools: offered to the agent only in developer mode (Settings > Browser). */
export const DEVELOPER_MODE_BROWSER_TOOLS: ReadonlySet<string> = new Set([
  "browser_evaluate",
  "browser_storage",
  "browser_trace_start",
  "browser_trace_stop",
]);

export type BrowserDataType = "cookies" | "cache" | "storage" | "history";

export interface BrowserSitePermissionEntry {
  origin: string;
  permission: string;
  decision: "allow" | "block";
}

/** A site entry as a bare domain (`https://www.Example.com/x` → `www.example.com`), or "". */
export function normalizeAgentSite(value: unknown): string {
  if (typeof value !== "string") return "";
  let text = value.trim().toLowerCase();
  if (!text) return "";
  text = text.replace(/^\*\./, "");
  // Read it as a URL's host, which also turns an international name into its ASCII form.
  try {
    text = new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(text) ? text : `https://${text}`).hostname;
  } catch {
    return "";
  }
  text = text.replace(/\.$/, "");
  if (text === "localhost" || /^\d{1,3}(\.\d{1,3}){3}$/.test(text)) return text;
  return DOMAIN_PATTERN.test(text) || /^(?:[a-z0-9-]+\.)+xn--[a-z0-9-]+$/.test(text) ? text : "";
}

/** The site rules, cleaned: valid domains, each once (the last entry wins), at most 200. */
export function normalizeAgentSiteRules(value: unknown): AgentSiteRule[] {
  if (!Array.isArray(value)) return [];
  const bySite = new Map<string, AgentSiteRule>();
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const site = normalizeAgentSite(record.site);
    if (!site) continue;
    const rule: AgentSiteRule = { site };
    for (const capability of AGENT_SITE_CAPABILITIES) {
      const permission = record[capability];
      if (typeof permission === "string" && AGENT_PERMISSIONS.has(permission))
        rule[capability] = permission as BrowserAgentPermission;
    }
    bySite.delete(site);
    bySite.set(site, rule);
  }
  return [...bySite.values()].slice(-MAX_AGENT_SITE_RULES);
}

/** The most specific rule for a host: the longest site it is, or is a subdomain of. */
export function agentSiteRuleFor(
  host: string,
  rules: readonly AgentSiteRule[],
): AgentSiteRule | undefined {
  const normalized = host.toLowerCase().replace(/\.$/, "");
  let best: AgentSiteRule | undefined;
  for (const rule of rules) {
    if (normalized !== rule.site && !normalized.endsWith(`.${rule.site}`)) continue;
    if (!best || rule.site.length > best.site.length) best = rule;
  }
  return best;
}

/**
 * What CoWork may do on the site of `url` for one capability. Pages that aren't web pages
 * (about:blank, data:) use the defaults.
 */
export function agentSitePermission(
  url: string | undefined,
  capability: AgentSiteCapability,
  settings: Pick<BrowserSettings, "agentSites" | "agentDownloads" | "agentUploads">,
): BrowserAgentPermission {
  const fallback: BrowserAgentPermission =
    capability === "download"
      ? settings.agentDownloads
      : capability === "upload"
        ? settings.agentUploads
        : "allow";
  let host = "";
  try {
    const parsed = url ? new URL(url) : null;
    if (parsed && (parsed.protocol === "https:" || parsed.protocol === "http:"))
      host = parsed.hostname;
  } catch {
    host = "";
  }
  if (!host) return fallback;
  return agentSiteRuleFor(host, settings.agentSites ?? [])?.[capability] ?? fallback;
}

/** Browser tools that only open or read pages. */
const BROWSE_TOOLS = new Set([
  "browser_console",
  "browser_network",
  "browser_history_search",
  "browser_tabs",
  "browser_wait",
  "browser_navigate",
  "browser_new_tab",
  "browser_back",
  "browser_forward",
  "browser_reload",
  "browser_switch_tab",
  "browser_snapshot",
  "browser_get_content",
  "browser_get_text",
  "browser_screenshot",
  "browser_save_pdf",
]);

/** Browser tools that act on a page. */
const ACT_TOOLS = new Set([
  "browser_click",
  "browser_hover",
  "browser_drag",
  "browser_fill",
  "browser_type",
  "browser_press",
  "browser_select",
  "browser_scroll",
  "browser_handle_dialog",
  "browser_act_batch",
  "browser_evaluate",
  "browser_storage",
]);

/** Which site capability a browser tool uses, or null for tools that don't touch a page. */
export function browserToolCapability(toolName: string): AgentSiteCapability | null {
  if (toolName === "browser_upload_file") return "upload";
  if (ACT_TOOLS.has(toolName)) return "act";
  if (BROWSE_TOOLS.has(toolName)) return "browse";
  return null;
}
