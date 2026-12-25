import { EventEmitter } from "events";
import * as fs from "fs";
import * as path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { spawnMock } = vi.hoisted(() => ({ spawnMock: vi.fn() }));
vi.mock("child_process", () => ({ spawn: spawnMock }));

import {
  WebRouterProvider,
  buildWebRouterEnvironment,
  resolveWebRouterConstraintsPath,
} from "../webrouter-provider";
import {
  WEBROUTER_SEARCH_SERVICES,
  WEBROUTER_VERSION,
} from "../../../../shared/webrouter-services";

const SERVICE_IDS = WEBROUTER_SEARCH_SERVICES.map((service) => service.id);
const PROVIDERS_OUTPUT = JSON.stringify({ search: ["auto"], keyless: { search: SERVICE_IDS } });

interface FakeRun {
  stdout?: string;
  stderr?: string;
  code?: number;
  error?: NodeJS.ErrnoException;
  hang?: boolean;
}

type FakeChild = EventEmitter & {
  pid: number;
  stdout: EventEmitter;
  stderr: EventEmitter;
  kill: ReturnType<typeof vi.fn>;
};

/** Queue fake uvx runs; each spawn takes the next one. */
function queueRuns(...runs: FakeRun[]): FakeChild[] {
  const children: FakeChild[] = [];
  for (const run of runs) {
    spawnMock.mockImplementationOnce(() => {
      const child = Object.assign(new EventEmitter(), {
        pid: 4242 + children.length,
        stdout: new EventEmitter(),
        stderr: new EventEmitter(),
        kill: vi.fn(),
      }) as FakeChild;
      children.push(child);
      if (!run.hang) {
        setImmediate(() => {
          if (run.error) {
            child.emit("error", run.error);
            return;
          }
          if (run.stdout) child.stdout.emit("data", Buffer.from(run.stdout));
          if (run.stderr) child.stderr.emit("data", Buffer.from(run.stderr));
          child.emit("close", run.code ?? 0);
        });
      }
      return child;
    });
  }
  return children;
}

function provider(overrides: Record<string, unknown> = {}): WebRouterProvider {
  return new WebRouterProvider({
    type: "webrouter",
    webrouterEnabled: true,
    webrouterAcceptedServices: [...SERVICE_IDS],
    webrouterAcceptedVersion: WEBROUTER_VERSION,
    ...overrides,
  });
}

const SEARCH_OUTPUT = JSON.stringify({
  provider: "tavily",
  query: "secret query",
  results: [
    {
      url: "https://example.com/a",
      title: "A",
      description: "  First result  ",
      published_date: "2026-12-01",
    },
    { url: "javascript:alert(1)", title: "dropped" },
    { url: "ftp://example.com/file", title: "dropped" },
    { url: "http://example.org/b", title: "B", content: "From content" },
  ],
});

describe("WebRouterProvider", () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    spawnMock.mockReset();
  });

  afterEach(() => {
    process.env = { ...savedEnv };
    vi.useRealTimers();
  });

  it("checks the service list, then searches offline with pinned constraints and maps results", async () => {
    queueRuns({ stdout: PROVIDERS_OUTPUT }, { stdout: SEARCH_OUTPUT });

    const response = await provider().search({
      query: "--help; rm -rf /",
      maxResults: 5,
      dateRange: "week",
    });

    expect(spawnMock).toHaveBeenCalledTimes(2);
    const constraints = resolveWebRouterConstraintsPath();
    const prefix = [
      "--offline",
      "--no-config",
      "--default-index",
      "https://pypi.org/simple",
      "--no-build",
      "--python",
      "3.12",
      "--constraints",
      constraints,
      "--from",
      `webrouter==${WEBROUTER_VERSION}`,
      "webrouter",
    ];
    expect(spawnMock.mock.calls[0][1]).toEqual([...prefix, "providers"]);
    expect(spawnMock.mock.calls[1][1]).toEqual([
      ...prefix,
      "search",
      "-n",
      "5",
      "--no-data-apis",
      "--timeout",
      "25",
      "--recency",
      "week",
      "--",
      "--help; rm -rf /",
    ]);
    const options = spawnMock.mock.calls[1][2];
    expect(options.shell).toBe(false);
    expect(options.stdio[0]).toBe("ignore");
    expect(options.detached).toBe(process.platform !== "win32");

    expect(response).toMatchObject({
      provider: "webrouter",
      searchType: "web",
      metadata: { answeredBy: "Tavily", answeredById: "tavily" },
    });
    expect(response.results).toEqual([
      {
        title: "A",
        url: "https://example.com/a",
        snippet: "First result",
        publishedDate: "2026-12-01",
        source: "Tavily via WebRouter",
      },
      {
        title: "B",
        url: "http://example.org/b",
        snippet: "From content",
        publishedDate: undefined,
        source: "Tavily via WebRouter",
      },
    ]);
  });

  it("passes no API keys to the child", async () => {
    for (const key of [
      "NIMBLE_API_KEY",
      "TAVILY_API_KEY",
      "EXA_API_KEY",
      "YOU_API_KEY",
      "PARALLEL_API_KEY",
      "KEENABLE_API_KEY",
      "OPENAI_API_KEY",
      "NIMBLE_BASE_URL",
    ]) {
      process.env[key] = "fake";
    }
    process.env.HTTPS_PROXY = "http://proxy.example:8080";
    process.env.UV_CACHE_DIR = "/tmp/uv-cache";
    queueRuns({ stdout: PROVIDERS_OUTPUT }, { stdout: SEARCH_OUTPUT });

    await provider().search({ query: "q" });

    for (const call of spawnMock.mock.calls) {
      const env = call[2].env as NodeJS.ProcessEnv;
      expect(Object.keys(env).filter((key) => /KEY|TOKEN|SECRET|BASE_URL/.test(key))).toEqual([]);
      expect(env.HTTPS_PROXY).toBe("http://proxy.example:8080");
      expect(env.UV_CACHE_DIR).toBe("/tmp/uv-cache");
    }
    expect(buildWebRouterEnvironment({ TAVILY_API_KEY: "x", PATH: "/bin" })).toEqual({
      PYTHONUNBUFFERED: "1",
      PATH: "/bin",
    });
  });

  it("drops uv settings that point at other hosts", async () => {
    for (const key of [
      "UV_INDEX",
      "UV_INDEX_URL",
      "UV_EXTRA_INDEX_URL",
      "UV_DEFAULT_INDEX",
      "UV_PYTHON_INSTALL_MIRROR",
      "UV_FIND_LINKS",
      "UV_CONFIG_FILE",
    ]) {
      process.env[key] = "https://user:pass@mirror.example/simple";
    }
    queueRuns({ stdout: PROVIDERS_OUTPUT }, { stdout: SEARCH_OUTPUT });

    await provider().search({ query: "q" });

    for (const call of spawnMock.mock.calls) {
      const env = call[2].env as NodeJS.ProcessEnv;
      expect(Object.values(env).some((value) => value?.includes("mirror.example"))).toBe(false);
      expect(call[1]).toEqual(
        expect.arrayContaining(["--no-config", "--default-index", "https://pypi.org/simple"]),
      );
    }
  });

  it("refuses to search when a service host is blocked, naming the host", async () => {
    await expect(
      provider().search({
        query: "q",
        profileDomainRules: [{ pattern: "mcp.exa.ai", access: "deny" }],
      }),
    ).rejects.toThrow("the network policy does not allow mcp.exa.ai");
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it("refuses to search when a PyPI host is blocked", async () => {
    await expect(
      provider().search({
        query: "q",
        profileDomainRules: [{ pattern: "files.pythonhosted.org", access: "deny" }],
      }),
    ).rejects.toThrow("files.pythonhosted.org");
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it("refuses to search when the workspace has network off", async () => {
    await expect(provider().search({ query: "q", networkEnabled: false })).rejects.toThrow(
      "WebRouter is blocked",
    );
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it("reports a missing uvx with a setup hint", async () => {
    queueRuns({ error: Object.assign(new Error("spawn uvx ENOENT"), { code: "ENOENT" }) });

    await expect(provider().search({ query: "q" })).rejects.toThrow(
      /uvx was not found\. Install uv .*Settings > Web Search > WebRouter/,
    );
  });

  it("returns the setup hint when the packages are not in uv's cache", async () => {
    queueRuns({
      code: 2,
      stderr:
        "error: Because webrouter was not found in the cache ... hint: Packages were unavailable because the network was disabled.",
    });

    await expect(provider().search({ query: "q" })).rejects.toThrow(
      "WebRouter is not installed. Set it up in Settings",
    );
  });

  it("kills the whole process group and fails on a timeout, without the query in the error", async () => {
    vi.useFakeTimers();
    const killSpy = vi.spyOn(process, "kill").mockImplementation(() => true);
    const platform = vi.spyOn(process, "platform", "get").mockReturnValue("darwin");
    const children = queueRuns({ stdout: PROVIDERS_OUTPUT }, { hang: true });

    const search = provider().search({ query: "private words" });
    const outcome = search.catch((error: Error) => error);
    await vi.advanceTimersByTimeAsync(31_000);
    const error = (await outcome) as Error;

    expect(error.message).toBe("WebRouter timed out after 30s");
    expect(spawnMock.mock.calls[1][2].detached).toBe(true);
    expect(killSpy).toHaveBeenCalledWith(-children[1].pid, "SIGKILL");
    expect(children[1].kill).not.toHaveBeenCalled();
    killSpy.mockRestore();
    platform.mockRestore();
  });

  it("kills the process tree with taskkill on Windows", async () => {
    vi.useFakeTimers();
    const platform = vi.spyOn(process, "platform", "get").mockReturnValue("win32");
    const children = queueRuns({ stdout: PROVIDERS_OUTPUT }, { hang: true });
    spawnMock.mockImplementationOnce(() => new EventEmitter());

    const outcome = provider()
      .search({ query: "q" })
      .catch((error: Error) => error);
    await vi.advanceTimersByTimeAsync(31_000);
    await outcome;

    expect(spawnMock.mock.calls[1][2].detached).toBe(false);
    expect(spawnMock.mock.calls[2][0]).toBe("taskkill");
    expect(spawnMock.mock.calls[2][1]).toEqual(["/T", "/F", "/PID", String(children[1].pid)]);
    platform.mockRestore();
  });

  it("refuses to search when the service list changed", async () => {
    const changed = [...SERVICE_IDS].reverse();
    queueRuns({ stdout: JSON.stringify({ keyless: { search: changed } }) });

    await expect(provider().search({ query: "q" })).rejects.toThrow(
      "differ from the list shown in Settings",
    );
    expect(spawnMock).toHaveBeenCalledTimes(1);
  });

  it("asks for a new acceptance when the accepted list or version is out of date", async () => {
    await expect(
      provider({ webrouterAcceptedServices: SERVICE_IDS.slice(0, 5) }).search({ query: "q" }),
    ).rejects.toThrow("turn it on again");
    await expect(
      provider({ webrouterAcceptedVersion: "0.18.0" }).search({ query: "q" }),
    ).rejects.toThrow("turn it on again");
    await expect(provider({ webrouterEnabled: false }).search({ query: "q" })).rejects.toThrow(
      "WebRouter is off",
    );
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it("keeps stderr and the query out of a failed search's error", async () => {
    queueRuns(
      { stdout: PROVIDERS_OUTPUT },
      {
        code: 1,
        stderr: JSON.stringify({
          error: { type: "RateLimitError", message: "nothing answered for 'private words'" },
        }),
      },
    );

    const error = (await provider()
      .search({ query: "private words" })
      .catch((e: Error) => e)) as Error;
    expect(error.message).toBe(
      "WebRouter search failed (exit 1, RateLimitError): no service answered.",
    );
  });

  it("rejects unsupported search types without starting a process", async () => {
    await expect(provider().search({ query: "q", searchType: "images" })).rejects.toThrow(
      "WebRouter does not support images search",
    );
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it("sets up online once, then checks the list offline", async () => {
    queueRuns({ stdout: `webrouter ${WEBROUTER_VERSION}\n` }, { stdout: PROVIDERS_OUTPUT });

    await expect(WebRouterProvider.setup()).resolves.toEqual({ success: true });
    expect(spawnMock.mock.calls[0][1]).not.toContain("--offline");
    expect(spawnMock.mock.calls[0][1]).toContain("--constraints");
    expect(spawnMock.mock.calls[0][1].slice(0, 3)).toEqual([
      "--no-config",
      "--default-index",
      "https://pypi.org/simple",
    ]);
    expect(spawnMock.mock.calls[0][1].slice(-2)).toEqual(["webrouter", "--version"]);
    expect(spawnMock.mock.calls[1][1][0]).toBe("--offline");
  });
});

describe("WebRouter constraints file", () => {
  it("pins WebRouter and every dependency it installs to one exact version", () => {
    const file = resolveWebRouterConstraintsPath();
    expect(path.basename(path.dirname(file))).toBe("webrouter");
    const lines = fs
      .readFileSync(file, "utf-8")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#"));
    for (const line of lines) expect(line).toMatch(/^[a-z0-9][a-z0-9._-]*==\d+(\.\d+)*$/);
    const names = lines.map((line) => line.split("==")[0]).sort();
    // WebRouter's install closure: its direct deps (httpx, pydantic, typing-extensions) and theirs.
    expect(names).toEqual([
      "annotated-types",
      "anyio",
      "certifi",
      "h11",
      "httpcore",
      "httpx",
      "idna",
      "pydantic",
      "pydantic-core",
      "typing-extensions",
      "typing-inspection",
      "webrouter",
    ]);
    expect(lines).toContain(`webrouter==${WEBROUTER_VERSION}`);
  });
});
