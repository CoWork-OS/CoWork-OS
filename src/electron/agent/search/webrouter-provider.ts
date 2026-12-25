import { spawn, type ChildProcess } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import {
  SearchProvider,
  SearchProviderConfig,
  SearchQuery,
  SearchResponse,
  SearchResult,
  SearchType,
} from "./types";
import { assertNetworkPolicyAllowed } from "../../security/network-policy";
import { dispatchExternal } from "../runtime/external-action";
import { getInstallRoot } from "../../utils/install-root";
import { WEBROUTER_SEARCH_SERVICES, WEBROUTER_VERSION } from "../../../shared/webrouter-services";

/** Python that uv runs WebRouter on (WebRouter needs 3.11 or newer). */
const WEBROUTER_PYTHON = "3.12";
/** Package hosts uv reads during setup; checked before every run too. */
export const WEBROUTER_PACKAGE_HOSTS = ["pypi.org", "files.pythonhosted.org"] as const;
/** Hosts uv may download a Python build from during setup, when no Python 3.12 is installed. */
export const WEBROUTER_PYTHON_DOWNLOAD_HOSTS = ["releases.astral.sh", "github.com"] as const;

const SEARCH_TIMEOUT_MS = 30_000;
const PROVIDERS_TIMEOUT_MS = 15_000;
const SETUP_TIMEOUT_MS = 5 * 60_000;
const SNIPPET_MAX_LENGTH = 400;

const SETUP_HINT =
  "Set it up in Settings > Web Search > WebRouter (turn it on and save, or press Set up WebRouter).";

const RECENCY: Record<NonNullable<SearchQuery["dateRange"]>, string> = {
  day: "day",
  week: "week",
  month: "month",
  year: "year",
};

/** The only package index uv may use; checked against the network policy with the other hosts. */
const WEBROUTER_INDEX_URL = "https://pypi.org/simple";

/**
 * Variables the child keeps: how to find uvx and its cache, locale, temp dirs, proxies and
 * certificates. API keys and everything else are dropped, so WebRouter only uses keyless services.
 * uv settings that point at other hosts (UV_INDEX*, UV_PYTHON_INSTALL_MIRROR) are dropped too,
 * and every run passes --no-config, so uv only reaches the hosts the network policy checked.
 */
const SAFE_ENVIRONMENT_KEYS = new Set([
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "LANG",
  "TMPDIR",
  "TEMP",
  "TMP",
  "USERPROFILE",
  "APPDATA",
  "LOCALAPPDATA",
  "SystemRoot",
  "WINDIR",
  "PATHEXT",
  "COMSPEC",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "all_proxy",
  "no_proxy",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "UV_CACHE_DIR",
  "UV_PYTHON_INSTALL_DIR",
  "UV_NATIVE_TLS",
  "UV_SYSTEM_CERTS",
]);

export function buildWebRouterEnvironment(
  source: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = { PYTHONUNBUFFERED: "1" };
  for (const [key, value] of Object.entries(source)) {
    if (SAFE_ENVIRONMENT_KEYS.has(key) || key.startsWith("LC_")) {
      environment[key] = value;
    }
  }
  return environment;
}

/** uvx on PATH, or in the usual install dirs an app started from the desktop may not have on PATH. */
function resolveUvx(): string {
  const name = process.platform === "win32" ? "uvx.exe" : "uvx";
  const home = os.homedir();
  const dirs = [
    ...(process.env.PATH || "").split(path.delimiter).filter(Boolean),
    path.join(home, ".local", "bin"),
    path.join(home, ".cargo", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
  ];
  for (const dir of dirs) {
    const candidate = path.join(dir, name);
    if (path.isAbsolute(candidate) && fs.existsSync(candidate)) return candidate;
  }
  return "uvx";
}

/** The shipped constraints file: in the packaged app's resources, else in the install root. */
export function resolveWebRouterConstraintsPath(): string {
  const candidates = [
    ...(process.resourcesPath
      ? [path.join(process.resourcesPath, "webrouter", "constraints.txt")]
      : []),
    path.join(getInstallRoot(), "resources", "webrouter", "constraints.txt"),
  ];
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) throw new Error("WebRouter's constraints file is missing from this install.");
  return found;
}

function uvxArgs(offline: boolean, command: string[]): string[] {
  return [
    ...(offline ? ["--offline"] : []),
    "--no-config",
    "--default-index",
    WEBROUTER_INDEX_URL,
    "--no-build",
    "--python",
    WEBROUTER_PYTHON,
    "--constraints",
    resolveWebRouterConstraintsPath(),
    "--from",
    `webrouter==${WEBROUTER_VERSION}`,
    "webrouter",
    ...command,
  ];
}

interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

/**
 * Stop uvx and the WebRouter process it started: the process group on macOS and Linux
 * (uvx is spawned detached, so it leads its own group), the process tree on Windows.
 */
function killProcessTree(child: ChildProcess): void {
  if (!child.pid) return;
  try {
    if (process.platform === "win32") {
      spawn("taskkill", ["/T", "/F", "/PID", String(child.pid)], {
        stdio: "ignore",
        windowsHide: true,
      });
      return;
    }
    process.kill(-child.pid, "SIGKILL");
  } catch {
    try {
      child.kill("SIGKILL");
    } catch {
      // The process may have exited already.
    }
  }
}

/**
 * Start uvx with fixed arguments, no shell, a short environment allowlist and stdin closed,
 * and kill its whole process tree when the timeout passes. Errors never carry stderr or the query.
 */
function runUvx(args: string[], timeoutMs: number): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };

    const child: ChildProcess = dispatchExternal(() =>
      spawn(resolveUvx(), args, {
        stdio: ["ignore", "pipe", "pipe"],
        env: buildWebRouterEnvironment(),
        cwd: os.tmpdir(),
        shell: false,
        windowsHide: true,
        detached: process.platform !== "win32",
      }),
    );

    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (data: Buffer) => {
      stdout += data.toString();
    });
    child.stderr?.on("data", (data: Buffer) => {
      stderr += data.toString();
    });

    const timer = setTimeout(() => {
      killProcessTree(child);
      finish(() => reject(new Error(`WebRouter timed out after ${Math.round(timeoutMs / 1000)}s`)));
    }, timeoutMs);

    child.on("error", (error: NodeJS.ErrnoException) => {
      finish(() =>
        reject(
          new Error(
            error.code === "ENOENT"
              ? "WebRouter needs uv, and uvx was not found. Install uv (https://docs.astral.sh/uv/), then set up WebRouter in Settings > Web Search > WebRouter."
              : "WebRouter could not start uvx.",
          ),
        ),
      );
    });

    child.on("close", (code: number | null) => {
      finish(() => resolve({ code, stdout, stderr }));
    });
  });
}

/** True when uv refused an offline run because the pinned packages are not in its cache. */
function isNotInstalled(result: RunResult): boolean {
  return (
    result.code !== 0 &&
    !result.stdout.trim() &&
    /network (?:was|is) disabled|not found in the cache|offline/i.test(result.stderr)
  );
}

/** WebRouter's own error type (such as DeadlineExceededError), never its message. */
function errorType(stderr: string): string | undefined {
  const lastLine = stderr.trim().split("\n").pop() || "";
  try {
    const type = JSON.parse(lastLine)?.error?.type;
    return typeof type === "string" && /^[A-Za-z]{1,64}$/.test(type) ? type : undefined;
  } catch {
    return undefined;
  }
}

function sameList(a: readonly string[] | undefined, b: readonly string[]): boolean {
  return !!a && a.length === b.length && a.every((value, index) => value === b[index]);
}

const SERVICE_IDS = WEBROUTER_SEARCH_SERVICES.map((service) => service.id);

/** Whether the saved consent covers the current WebRouter version and service list. */
export function isWebRouterConsentCurrent(
  acceptedServices: readonly string[] | undefined,
  acceptedVersion: string | undefined,
): boolean {
  return acceptedVersion === WEBROUTER_VERSION && sameList(acceptedServices, SERVICE_IDS);
}

interface NetworkContext {
  networkEnabled?: boolean;
  accessNetworkMode?: SearchQuery["accessNetworkMode"];
  profileDomainRules?: SearchQuery["profileDomainRules"];
}

function assertHostsAllowed(hosts: readonly string[], context: NetworkContext): void {
  for (const host of hosts) {
    try {
      assertNetworkPolicyAllowed({
        url: `https://${host}/`,
        toolName: "web_search",
        networkEnabled: context.networkEnabled,
        accessNetworkMode: context.accessNetworkMode,
        profileDomainRules: context.profileDomainRules,
      });
    } catch {
      throw new Error(`WebRouter is blocked: the network policy does not allow ${host}.`);
    }
  }
}

interface WebRouterResult {
  url?: string;
  title?: string;
  description?: string;
  content?: string;
  published_date?: string | null;
}

interface WebRouterSearchOutput {
  provider?: string;
  results?: WebRouterResult[];
}

function isHttpUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * WebRouter, an open-source search router (https://github.com/Nimbleway/webrouter), run as a
 * CLI through uvx. It is opt-in: it sends a query to the keyless services in
 * WEBROUTER_SEARCH_SERVICES in order until one answers. Setup fetches the pinned packages once;
 * every search then runs with `uvx --offline`.
 */
export class WebRouterProvider implements SearchProvider {
  readonly type = "webrouter" as const;
  readonly supportedSearchTypes: SearchType[] = ["web"];

  private readonly enabled: boolean;
  private readonly consentCurrent: boolean;

  constructor(config: SearchProviderConfig) {
    this.enabled = config.webrouterEnabled === true;
    this.consentCurrent = isWebRouterConsentCurrent(
      config.webrouterAcceptedServices,
      config.webrouterAcceptedVersion,
    );
  }

  /**
   * Fetch WebRouter and its pinned dependencies into uv's cache, then check the service list
   * offline. Runs when the user turns the provider on, never during a search.
   */
  static async setup(): Promise<{ success: boolean; error?: string }> {
    try {
      assertHostsAllowed([...WEBROUTER_PACKAGE_HOSTS, ...WEBROUTER_PYTHON_DOWNLOAD_HOSTS], {});
      const result = await runUvx(uvxArgs(false, ["--version"]), SETUP_TIMEOUT_MS);
      if (result.code !== 0) {
        return { success: false, error: "WebRouter setup failed: uv could not install it." };
      }
      await WebRouterProvider.assertServiceList();
      return { success: true };
    } catch (error: Any) {
      return { success: false, error: error?.message || "WebRouter setup failed." };
    }
  }

  /** Refuse to search when WebRouter's keyless search order differs from the list in Settings. */
  private static async assertServiceList(): Promise<void> {
    const result = await runUvx(uvxArgs(true, ["providers"]), PROVIDERS_TIMEOUT_MS);
    if (isNotInstalled(result)) {
      throw new Error(`WebRouter is not installed. ${SETUP_HINT}`);
    }
    let order: unknown;
    try {
      order = JSON.parse(result.stdout)?.keyless?.search;
    } catch {
      order = undefined;
    }
    if (result.code !== 0 || !Array.isArray(order)) {
      throw new Error("WebRouter could not list its search services.");
    }
    if (!sameList(order as string[], SERVICE_IDS)) {
      throw new Error(
        "WebRouter's search services differ from the list shown in Settings, so the search was not sent.",
      );
    }
  }

  async search(query: SearchQuery): Promise<SearchResponse> {
    const searchType = query.searchType || "web";
    if (!this.supportedSearchTypes.includes(searchType)) {
      throw new Error(
        `WebRouter does not support ${searchType} search. Supported: ${this.supportedSearchTypes.join(", ")}`,
      );
    }
    if (!this.enabled) {
      throw new Error("WebRouter is off. Turn it on in Settings > Web Search > WebRouter.");
    }
    if (!this.consentCurrent) {
      throw new Error(
        "WebRouter's service list changed since you turned it on. Review it in Settings > Web Search > WebRouter and turn it on again.",
      );
    }

    assertHostsAllowed(
      [...WEBROUTER_SEARCH_SERVICES.map((service) => service.host), ...WEBROUTER_PACKAGE_HOSTS],
      query,
    );
    await WebRouterProvider.assertServiceList();

    const maxResults = Math.min(Math.max(query.maxResults || 10, 1), 20);
    const command = [
      "search",
      "-n",
      String(maxResults),
      "--no-data-apis",
      "--timeout",
      String(Math.floor(SEARCH_TIMEOUT_MS / 1000) - 5),
      ...(query.dateRange ? ["--recency", RECENCY[query.dateRange]] : []),
      "--",
      query.query,
    ];
    const result = await runUvx(uvxArgs(true, command), SEARCH_TIMEOUT_MS);
    if (isNotInstalled(result)) {
      throw new Error(`WebRouter is not installed. ${SETUP_HINT}`);
    }
    if (result.code !== 0) {
      const type = errorType(result.stderr);
      throw new Error(
        `WebRouter search failed (exit ${result.code}${type ? `, ${type}` : ""}): no service answered.`,
      );
    }

    let data: WebRouterSearchOutput;
    try {
      data = JSON.parse(result.stdout) as WebRouterSearchOutput;
    } catch {
      throw new Error("WebRouter returned output that is not JSON.");
    }
    const service = WEBROUTER_SEARCH_SERVICES.find((entry) => entry.id === data.provider);
    const serviceName = service?.name || "an unlisted service";
    const results = Array.isArray(data.results) ? data.results : [];
    return {
      results: this.mapResults(results, serviceName),
      query: query.query,
      searchType,
      totalResults: results.length,
      provider: "webrouter",
      metadata: {
        answeredBy: serviceName,
        ...(service ? { answeredById: service.id } : {}),
      },
    };
  }

  async testConnection(): Promise<{ success: boolean; error?: string }> {
    try {
      await this.search({ query: "test", maxResults: 1 });
      return { success: true };
    } catch (error: Any) {
      return { success: false, error: error.message || "WebRouter search failed" };
    }
  }

  private mapResults(results: WebRouterResult[], serviceName: string): SearchResult[] {
    return results
      .filter((result) => isHttpUrl(result.url))
      .map((result) => ({
        title: result.title || "",
        url: result.url as string,
        snippet: (result.description?.trim() || result.content?.trim() || "").slice(
          0,
          SNIPPET_MAX_LENGTH,
        ),
        publishedDate: result.published_date || undefined,
        source: `${serviceName} via WebRouter`,
      }));
  }
}
