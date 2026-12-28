/**
 * What CoWork asks Claude Code about itself: its version and whether it is signed in. Only the
 * fields below leave this file; account names, addresses, organizations and paths never do. To
 * notice a switch to another account, a fingerprint of it does, which means nothing outside this
 * run of the app and is never stored or sent to the window.
 */
import { createHmac, randomBytes } from "node:crypto";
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

const FINGERPRINT_KEY = randomBytes(32);

/** The status, and which account it is about: equal for the same account, for this run only. */
export type ClaudeCodeAccountStatus = ClaudeCodeStatus & { account?: string };

/** Unknown fields are dropped by the schema. `email` and `orgId` only go into the fingerprint. */
const authStatusSchema = z.object({
  loggedIn: z.boolean(),
  authMethod: z.string().optional(),
  apiProvider: z.string().optional(),
  email: z.string().nullish().catch(undefined),
  orgId: z.string().nullish().catch(undefined),
});

export function parseClaudeVersion(output: string): string | undefined {
  return /^(\d+\.\d+\.\d+) \(Claude Code\)\s*$/.exec(output)?.[1];
}

export function isSupportedVersion(version: string | undefined): boolean {
  return Boolean(version && compareClaudeCodeVersions(version, CLAUDE_CODE_MIN_VERSION) >= 0);
}

export function parseSignIn(
  output: string,
): { signedIn: boolean; method: ClaudeCodeSignInMethod; account?: string } | null {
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
  const { email, orgId } = parsed;
  return {
    signedIn: true,
    method: methods[parsed.authMethod?.toLowerCase() ?? ""] ?? "other",
    ...(email || orgId
      ? {
          account: createHmac("sha256", FINGERPRINT_KEY)
            .update(JSON.stringify([email ?? "", orgId ?? ""]))
            .digest("hex"),
        }
      : {}),
  };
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
): Promise<ClaudeCodeAccountStatus> {
  const source = options.env ?? process.env;
  const base = { supported: false, signedIn: false, method: "none" as const };
  const done = (status: Omit<ClaudeCodeAccountStatus, "checkedAt">): ClaudeCodeAccountStatus => ({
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
    ...(signIn?.account ? { account: signIn.account } : {}),
    ...(signIn ? {} : { problem: "sign_in_unreadable" as const }),
  });
}
