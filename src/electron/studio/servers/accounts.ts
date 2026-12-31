/**
 * Sign-ins of programs on the person's servers. CoWork keeps where a sign-in lies and what the
 * program says about itself, never anything of the sign-in: the person makes it in their own
 * terminal, and only the program reads it.
 */
import { randomUUID } from "crypto";
import { z } from "zod";
import type { GpuMachine } from "../../../shared/gpu-machines";
import {
  STUDIO_LIMITS,
  STUDIO_SERVER_PROGRAMS,
  type StudioServerAccountInput,
  type StudioServerAccountStatus,
  type StudioServerProgram,
} from "../../../shared/studio";
import { machineScript, shellQuote, type RemoteRunner } from "../../gpu-machines/ssh";
import type { StoredAccount } from "../contracts";
import { CHECK_PROGRAM, REPLY_MARK, RUN_PYTHON } from "./turn-script";

const CHECK_TIMEOUT_MS = 150_000;

const inputSchema = z.object({
  id: z.string().max(80).optional(),
  machineId: z.string().min(1).max(80),
  program: z.enum(STUDIO_SERVER_PROGRAMS),
  label: z
    .string()
    .trim()
    .min(1, "Give the sign-in a name.")
    .max(STUDIO_LIMITS.name)
    .regex(/^[^\p{Cc}\p{Cf}]*$/u, "The name can have ordinary characters only."),
  configDir: z.string().max(200),
});

/** Folders that hold other keys and settings. A program told to live there would mix them up. */
const NOT_A_SIGN_IN_FOLDER = /^\.(?:ssh|aws|azure|gnupg|config|local|cache|docker|kube|cowork)$/i;

/** `~/.claude-work/` as `.claude-work`; empty for the program's own default. */
export function normalizeConfigDir(value: string): string {
  const folder = value.trim().replace(/^~\/+/, "").replace(/\/+$/, "");
  if (!folder || folder === "~") return "";
  const parts = folder.split("/");
  if (
    parts.some((part) => !/^[A-Za-z0-9._-]+$/.test(part) || part === "." || part === "..") ||
    folder.startsWith("-")
  ) {
    throw new Error(
      "The folder must be below the home folder on the server, such as ~/.claude-work.",
    );
  }
  if (parts.length === 1 && NOT_A_SIGN_IN_FOLDER.test(parts[0])) {
    throw new Error(
      "This folder holds other settings. Choose one of its own, such as ~/.claude-work.",
    );
  }
  return folder;
}

/** Checks what the window sent against the machines and the accounts there are. */
export function accountFromInput(
  input: StudioServerAccountInput,
  accounts: readonly StoredAccount[],
  machine: (id: string) => GpuMachine | undefined,
): StoredAccount {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Check what you entered.");
  }
  const { id, machineId, program, label } = parsed.data;
  if (!machine(machineId)) throw new Error("Choose one of your machines.");
  const configDir = normalizeConfigDir(parsed.data.configDir);
  const before = id ? accounts.find((account) => account.id === id) : undefined;
  if (id && !before) throw new Error("This sign-in was removed.");
  if (!before && accounts.length >= STUDIO_LIMITS.serverAccounts) {
    throw new Error(`CoWork OS keeps up to ${STUDIO_LIMITS.serverAccounts} sign-ins on servers.`);
  }
  const same = accounts.find(
    (account) =>
      account.id !== id &&
      account.machineId === machineId &&
      account.program === program &&
      account.configDir === configDir,
  );
  if (same) {
    throw new Error(
      `"${same.label}" already uses this folder. Choose another folder to add a second account.`,
    );
  }
  const unchanged =
    before?.machineId === machineId && before.program === program && before.configDir === configDir;
  return {
    id: before?.id ?? randomUUID(),
    machineId,
    program,
    label,
    configDir,
    status: unchanged ? before.status : {},
  };
}

/** The program's own command to sign in, as one line for the person's terminal. */
export function signInCommand(account: StoredAccount, machine: GpuMachine): string {
  const login = account.program === "claude" ? "claude auth login" : "codex login --device-auth";
  const variable = account.program === "claude" ? "CLAUDE_CONFIG_DIR" : "CODEX_HOME";
  const folder = account.configDir && `"$HOME/${account.configDir}"`;
  const remote = [
    // Codex wants its folder to exist.
    ...(folder ? [`umask 077; mkdir -p ${folder}; export ${variable}=${folder};`] : []),
    'PATH="$PATH:$HOME/.local/bin:$HOME/.npm-global/bin:$HOME/.bun/bin";',
    login,
  ].join(" ");
  const words = ["ssh", "-t"];
  if (machine.port) words.push("-p", String(machine.port));
  if (machine.identityFile) {
    // The terminal's shell replaces "~" only outside quotes.
    const file = machine.identityFile;
    words.push("-i", file.startsWith("~/") ? `~/${shellQuote(file.slice(2))}` : shellQuote(file));
  }
  if (machine.user) words.push("-l", machine.user);
  words.push(machine.host.replace(/^\[(.*)\]$/, "$1"));
  return `${words.join(" ")} ${shellQuote(`bash -lc ${shellQuote(remote)}`)}`;
}

const checkSchema = z.object({
  ok: z.boolean(),
  problem: z.string().optional(),
  installed: z.boolean().optional(),
  version: z.string().optional(),
  signedIn: z.boolean().optional(),
  method: z.string().optional(),
  plan: z.string().optional(),
});

function planName(program: StudioServerProgram, method = "", plan = ""): string | undefined {
  if (/^api_key|^console/i.test(method)) return "API key";
  if (program === "codex") return method === "chatgpt" ? "ChatGPT" : undefined;
  if (/^[a-z][a-z0-9_ -]{1,30}$/i.test(plan)) {
    const words = plan.replaceAll("_", " ");
    return `Claude ${words.charAt(0).toUpperCase()}${words.slice(1)}`;
  }
  return /claude/i.test(method) ? "Claude account" : undefined;
}

/** The reply of one of our scripts, or null when it said nothing we know. */
export function readReply(stdout: string): unknown {
  const line = stdout
    .split("\n")
    .filter((entry) => entry.startsWith(REPLY_MARK))
    .at(-1);
  if (!line) return null;
  try {
    return JSON.parse(line.slice(REPLY_MARK.length));
  } catch {
    return null;
  }
}

/** Asks the program on the server for its version and whether it is signed in. */
export async function checkProgram(
  run: RemoteRunner,
  machine: GpuMachine,
  account: Pick<StoredAccount, "program" | "configDir">,
  signal?: AbortSignal,
): Promise<Omit<StudioServerAccountStatus, "checkedAt">> {
  const result = await run(
    machine,
    machineScript(machine, RUN_PYTHON, [
      CHECK_PROGRAM,
      "login",
      account.program,
      account.configDir,
    ]),
    { timeoutMs: CHECK_TIMEOUT_MS, signal },
  );
  const reply = checkSchema.safeParse(readReply(result.stdout));
  if (!reply.success) return { error: `${machine.name} gave no readable answer.` };
  const { data } = reply;
  if (!data.ok) {
    return {
      error:
        data.problem === "python"
          ? `Install python3 on ${machine.name}. CoWork OS needs it to work with programs there.`
          : `The program could not be checked on ${machine.name}.`,
    };
  }
  if (!data.installed) return { installed: false, signedIn: false };
  const version = /\d+\.\d+\.\d+[\w.-]*/.exec(data.version ?? "")?.[0];
  const plan = data.signedIn ? planName(account.program, data.method, data.plan) : undefined;
  return {
    installed: true,
    ...(version ? { version } : {}),
    ...(data.signedIn === undefined
      ? { error: "The program did not say whether it is signed in." }
      : { signedIn: data.signedIn }),
    ...(plan ? { plan } : {}),
  };
}
