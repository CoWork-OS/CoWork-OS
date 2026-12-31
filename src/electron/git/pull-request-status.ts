import { execFile } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import {
  GH_PR_VIEW_FIELDS,
  summarizePullRequest,
  type PullRequestRef,
  type PullRequestStatusResult,
} from "../../shared/pull-request-follow-up";
import { accountIn, cannotSee } from "../../shared/pull-request-review";
import { secretCliEnv } from "../security/secret-references/secret-cli";

/** A status younger than this is reused instead of asking GitHub again. */
export const PULL_REQUEST_STATUS_FRESH_MS = 20_000;
const GH_TIMEOUT_MS = 20_000;
const MAX_CACHE_ENTRIES = 200;

export interface GhOptions {
  /** Sent on standard input: text a person wrote never shows in the list of processes. */
  input?: string;
  /** Room for a long answer. */
  maxBuffer?: number;
}

export type RunGh = (
  args: string[],
  options?: GhOptions,
) => Promise<{ code: number | null; stdout: string; stderr: string; missing?: boolean }>;

/**
 * Where `gh` is looked for: the usual system and Homebrew install folders only. Never a folder
 * in your home or the inherited PATH, where the agent could leave a program named `gh` for the
 * app to run with your GitHub sign-in.
 */
export function ghCandidates(platform: NodeJS.Platform = process.platform): string[] {
  if (platform === "win32") {
    const programFiles = [process.env.ProgramFiles, process.env["ProgramFiles(x86)"]].filter(
      (dir): dir is string => typeof dir === "string" && /^[A-Za-z]:\\/.test(dir),
    );
    const roots = programFiles.length ? programFiles : ["C:\\Program Files"];
    return roots.map((root) => path.win32.join(root, "GitHub CLI", "gh.exe"));
  }
  const dirs =
    platform === "darwin"
      ? ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"]
      : ["/usr/bin", "/usr/local/bin", "/home/linuxbrew/.linuxbrew/bin", "/snap/bin"];
  return dirs.map((dir) => path.posix.join(dir, "gh"));
}

/** The first `gh` installed in one of {@link ghCandidates}, or null. */
export function resolveGh(
  platform: NodeJS.Platform = process.platform,
  isFile: (file: string) => boolean = (file) => {
    try {
      return fs.statSync(file).isFile();
    } catch {
      return false;
    }
  },
): string | null {
  return ghCandidates(platform).find(isFile) ?? null;
}

/** Runs `gh` with a minimal environment: system folders only on PATH, its sign-in, never a prompt. */
export const runGh: RunGh = (args, { input, maxBuffer = 4 * 1024 * 1024 } = {}) =>
  new Promise((resolve) => {
    const gh = resolveGh();
    if (!gh) {
      resolve({ code: null, stdout: "", stderr: "", missing: true });
      return;
    }
    const env = secretCliEnv(process.env, {
      GH_PROMPT_DISABLED: "1",
      GH_NO_UPDATE_NOTIFIER: "1",
      GH_TOKEN: process.env.GH_TOKEN,
      GITHUB_TOKEN: process.env.GITHUB_TOKEN,
      GH_HOST: process.env.GH_HOST,
      GH_CONFIG_DIR: process.env.GH_CONFIG_DIR,
    });
    // gh may start `git` or the keychain helper; only from system folders.
    env.PATH = [
      path.dirname(gh),
      ...(process.platform === "win32" ? [] : ["/usr/bin", "/bin"]),
    ].join(path.delimiter);
    const child = execFile(
      gh,
      args,
      { cwd: os.homedir(), timeout: GH_TIMEOUT_MS, maxBuffer, env },
      (error, stdout, stderr) => {
        const err = error as (NodeJS.ErrnoException & { code?: unknown }) | null;
        resolve({
          code: err ? (typeof err.code === "number" ? err.code : null) : 0,
          stdout: String(stdout || ""),
          stderr: String(stderr || ""),
          missing: err?.code === "ENOENT",
        });
      },
    );
    if (input === undefined) return;
    // `gh` may stop before it has read everything. Its exit, reported above, says why.
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(input);
  });

/** Why a `gh` command gave no answer. */
export function ghProblem(
  out: Pick<Awaited<ReturnType<RunGh>>, "stderr" | "missing">,
): "gh_missing" | "gh_signed_out" | "not_found" | "rate_limited" | "failed" {
  if (out.missing) return "gh_missing";
  const text = out.stderr.toLowerCase();
  if (/gh auth login|not logged in|authentication required|bad credentials|http 401/.test(text))
    return "gh_signed_out";
  if (/could not resolve to|not found|http 404/.test(text)) return "not_found";
  return /rate limit/.test(text) ? "rate_limited" : "failed";
}

/**
 * The account `gh` acts as on github.com now, or "". GitHub says who it is, so a token from the
 * environment counts too, and no token is read here.
 */
export async function activeAccount(
  run: RunGh,
): Promise<{ account: string; out: Awaited<ReturnType<RunGh>> }> {
  const out = await run([
    "api",
    "graphql",
    "--hostname",
    "github.com",
    "-f",
    "query={viewer{login}}",
  ]);
  try {
    return { account: accountIn(JSON.parse(out.stdout)), out };
  } catch {
    return { account: "", out };
  }
}

async function failure(stderr: string, run: RunGh): Promise<PullRequestStatusResult> {
  const reason = ghProblem({ stderr });
  if (reason === "gh_signed_out")
    return {
      ok: false,
      reason: "gh_signed_out",
      message: "Sign in to GitHub with `gh auth login` to see this pull request's status.",
    };
  if (reason === "not_found")
    return {
      ok: false,
      reason: "not_found",
      message: cannotSee((await activeAccount(run)).account),
    };
  return { ok: false, reason: "failed", message: "Couldn't read this pull request's status." };
}

/** Reads pull request statuses from GitHub through `gh`, reusing fresh answers. */
export class PullRequestStatusReader {
  private readonly cache = new Map<string, { at: number; result: PullRequestStatusResult }>();
  private readonly inFlight = new Map<string, Promise<PullRequestStatusResult>>();

  constructor(
    private readonly run: RunGh = runGh,
    private readonly now: () => number = () => Date.now(),
  ) {}

  async read(
    ref: PullRequestRef,
    options: { force?: boolean } = {},
  ): Promise<PullRequestStatusResult> {
    const key = ref.url.toLowerCase();
    const cached = this.cache.get(key);
    if (!options.force && cached && this.now() - cached.at < PULL_REQUEST_STATUS_FRESH_MS)
      return cached.result;
    const pending = this.inFlight.get(key);
    if (pending) return pending;
    const request = this.fetch(ref).finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, request);
    return request;
  }

  /** Whether a commit is part of a pull request. GitHub may have added others after it. */
  async hasCommit(ref: PullRequestRef, commit: string): Promise<boolean> {
    const out = await this.run(["pr", "view", ref.url, "--json", "commits"]);
    if (out.code !== 0) return false;
    try {
      const { commits } = JSON.parse(out.stdout) as { commits?: unknown };
      return (
        Array.isArray(commits) &&
        commits.some((item: { oid?: unknown } | null) => item?.oid === commit)
      );
    } catch {
      return false;
    }
  }

  private async fetch(ref: PullRequestRef): Promise<PullRequestStatusResult> {
    const out = await this.run(["pr", "view", ref.url, "--json", GH_PR_VIEW_FIELDS]);
    let result: PullRequestStatusResult;
    if (out.missing) {
      result = {
        ok: false,
        reason: "gh_missing",
        message: "Install the GitHub CLI (`gh`) and sign in to see this pull request's status.",
      };
    } else if (out.code !== 0) {
      result = await failure(out.stderr, this.run);
    } else {
      let parsed: unknown;
      try {
        parsed = JSON.parse(out.stdout);
      } catch {
        parsed = null;
      }
      const status = summarizePullRequest(parsed, ref, this.now());
      result = status
        ? { ok: true, status }
        : { ok: false, reason: "failed", message: "Couldn't read this pull request's status." };
    }
    if (this.cache.size >= MAX_CACHE_ENTRIES) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(ref.url.toLowerCase(), { at: this.now(), result });
    return result;
  }
}
