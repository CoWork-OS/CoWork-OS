/**
 * What CoWork asks Claude Code about itself: its version and whether it is signed in. Only the
 * fields below leave this file; account names, addresses, organizations and paths never do.
 */
import * as os from "node:os";
import { z } from "zod";
import {
  CLAUDE_CODE_MIN_VERSION,
  compareClaudeCodeVersions,
  type ClaudeCodeSignInMethod,
  type ClaudeCodeStatus,
} from "../../../shared/claude-code-runtime";
import { buildClaudeEnvironment } from "./environment";
import { knownWorkspaceRoots, locateClaude, type ClaudeLauncher } from "./locate";
import { runClaudeOnce } from "./process";

const STATUS_TIMEOUT_MS = 30_000;

/** Unknown fields, which include the account's details, are dropped by the schema. */
const authStatusSchema = z.object({
  loggedIn: z.boolean(),
  authMethod: z.string().optional(),
  apiProvider: z.string().optional(),
});

export function parseClaudeVersion(output: string): string | undefined {
  return /^(\d+\.\d+\.\d+) \(Claude Code\)\s*$/.exec(output)?.[1];
}

export function isSupportedVersion(version: string | undefined): boolean {
  return Boolean(version && compareClaudeCodeVersions(version, CLAUDE_CODE_MIN_VERSION) >= 0);
}

export function parseSignIn(
  output: string,
): { signedIn: boolean; method: ClaudeCodeSignInMethod } | null {
  let parsed: z.infer<typeof authStatusSchema>;
  try {
    parsed = authStatusSchema.parse(JSON.parse(output));
  } catch {
    return null;
  }
  if (!parsed.loggedIn) return { signedIn: false, method: "none" };
  if (parsed.apiProvider && parsed.apiProvider !== "firstParty") {
    return { signedIn: true, method: "cloud" };
  }
  const methods: Record<string, ClaudeCodeSignInMethod> = {
    "claude.ai": "claude_account",
    claudeai: "claude_account",
    claude_ai: "claude_account",
    api_key: "api_key",
    api_key_helper: "api_key",
    oauth_token: "long_lived_token",
    third_party: "cloud",
  };
  return { signedIn: true, method: methods[parsed.authMethod?.toLowerCase() ?? ""] ?? "other" };
}

export async function readClaudeVersion(
  launcher: ClaudeLauncher,
  env: NodeJS.ProcessEnv,
): Promise<string | undefined> {
  // Run from the home folder: nothing in a workspace may influence these checks.
  const result = await runClaudeOnce(launcher, ["--version"], {
    cwd: os.homedir(),
    env,
    timeoutMs: STATUS_TIMEOUT_MS,
  });
  return result.code === 0 ? parseClaudeVersion(result.stdout) : undefined;
}

export async function checkClaudeStatus(
  options: { env?: NodeJS.ProcessEnv; now?: () => number } = {},
): Promise<ClaudeCodeStatus> {
  const source = options.env ?? process.env;
  const base = { supported: false, signedIn: false, method: "none" as const };
  const done = (status: Omit<ClaudeCodeStatus, "checkedAt">): ClaudeCodeStatus => ({
    ...status,
    checkedAt: (options.now ?? Date.now)(),
  });
  const launcher = locateClaude({ env: source, excludedRoots: await knownWorkspaceRoots() });
  if (!launcher) return done({ installed: false, ...base });
  const env = buildClaudeEnvironment(source, { binDir: launcher.binDir });
  const version = await readClaudeVersion(launcher, env);
  if (!version) return done({ installed: true, ...base, problem: "version_unreadable" });
  if (!isSupportedVersion(version)) return done({ installed: true, version, ...base });
  const result = await runClaudeOnce(launcher, ["auth", "status", "--json"], {
    cwd: os.homedir(),
    env,
    timeoutMs: STATUS_TIMEOUT_MS,
  });
  // It exits with 1 when signed out, so the answer is read from the output alone.
  const signIn = parseSignIn(result.stdout);
  return done({
    installed: true,
    version,
    supported: true,
    signedIn: signIn?.signedIn ?? false,
    method: signIn?.method ?? "none",
    ...(signIn ? {} : { problem: "sign_in_unreadable" as const }),
  });
}
