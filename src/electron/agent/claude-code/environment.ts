/**
 * The environment Claude Code starts with: the person's own, including the variables Claude Code
 * documents for signing in (ANTHROPIC_*, CLAUDE_CODE_USE_BEDROCK and so on, which CoWork must not
 * take away), without anything that belongs to CoWork or to a Claude Code session CoWork itself
 * was started from.
 */
import * as path from "node:path";

const COWORK_OWNED = /^(?:COWORK_|ELECTRON_|VITE_)/i;

/** Set by a parent Claude Code session. They would tie the new process to that session. */
const NESTED_SESSION =
  /^(?:CLAUDECODE|CLAUDE_PID|CLAUDE_PROJECT_DIR|CLAUDE_AGENT_SDK_.*|CLAUDE_CODE_(?:ENTRYPOINT|EXECPATH|SESSION_.*|CHILD_.*|PARENT_.*|MESSAGING_.*|HOST_.*|SDK_.*|SSE_PORT|REMOTE.*|STARTER_.*|DESKTOP_APP_VERSION|ACCOUNT_UUID|ORGANIZATION_UUID|USER_EMAIL))$/i;

/** An open handle to CoWork's own parent process. */
const PARENT_CHANNEL = /^NODE_CHANNEL_/i;

export function buildClaudeEnvironment(
  source: NodeJS.ProcessEnv,
  options: { binDir?: string } = {},
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  let pathKey = "PATH";
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined) continue;
    if (COWORK_OWNED.test(key) || NESTED_SESSION.test(key) || PARENT_CHANNEL.test(key)) continue;
    if (key.toUpperCase() === "PATH") pathKey = key;
    env[key] = value;
  }
  if (options.binDir) {
    const dirs = String(env[pathKey] || "").split(path.delimiter);
    if (!dirs.includes(options.binDir)) {
      env[pathKey] = [...dirs.filter(Boolean), options.binDir].join(path.delimiter);
    }
  }
  // CoWork never triggers an update of the person's program.
  env.DISABLE_AUTOUPDATER = "1";
  return env;
}
