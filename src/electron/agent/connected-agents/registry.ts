/**
 * The public agent registry of the Agent Client Protocol. Read only when the person searches it.
 * CoWork downloads no agent: it starts one that is installed already, with the arguments listed
 * when it was added. The window gets text to show and names an entry by its id.
 */
import * as os from "node:os";
import { z } from "zod";
import { agentVariableProblem, type RegistryAgentView } from "../../../shared/connected-agents";
import { isPathStrictlyInside } from "../../utils/path-containment";
import type { LocateOptions } from "../claude-code/locate";
import { findPackageProgram, locateLaunch, type LinkCache } from "./registry-programs";

export const REGISTRY_URL = "https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json";
const FETCH_TIMEOUT_MS = 15_000;
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_AGENTS = 300;
const KEEP_MS = 60 * 60_000;

/** Shown and run as they are, so nothing in them may need quoting. */
const PLAIN = /^[\w./:=@+-]+$/;
const PACKAGE = /^(?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/i;
const VERSION = /^[\w.+-]{1,60}$/;
const COMMAND = /^[A-Za-z0-9][\w.+-]{0,99}$/;

/** They run whatever their arguments say, so an entry could name one to run anything. */
const RUNS_ANYTHING =
  /^(?:(?:ba|z|fi|da|k|c|tc)?sh|cmd|pwsh|powershell|wscript|cscript|mshta|rundll32|osascript|open|start|env|sudo|doas|su|xargs|nohup|time|ssh|curl|wget|git|gh|make|docker|podman|nerdctl|kubectl|busybox|toybox|expect|socat|nc|ncat|rsync|go|gofmt|cargo|rustup|rustc|brew|port|gem|bundle|composer|nix|nix-shell|nix-env|mise|asdf|volta|fnm|dotnet|msbuild|conda|mamba|micromamba|pixi|poetry|pdm|hatch|rye|tsx|ts-node|swift|jbang|jshell|groovy|scala|kotlin|kotlinc|julia|rscript|elixir|mix|erl|ghci|runghc|gradle|mvn|ant|terraform|ansible|apt|apt-get|dnf|yum|pacman|snap|flatpak|winget|choco|scoop|msiexec|regsvr32|certutil|node|nodejs|deno|bun|bunx|npm|npx|pnpm|pnpx|yarn|corepack|uv|uvx|pip3?|pipx|python[\d.]*|pypy[\d.]*|ruby[\d.]*|perl[\d.]*|php[\d.]*|lua[\d.]*|luajit|java|tclsh|awk|sed|find|vim?|emacs)(?:\.exe)?$/i;

/** They choose a program, a server or a folder, which an entry must not do. */
const STEERS =
  /^(?:GIT|SSH|XDG|DOCKER)_|COMMAND|CMD|EDITOR|PAGER|BROWSER|SHELL|EXEC|BIN(?:ARY)?(?:_|$)|PATH|DIR(?:_|$)|HOME|PROXY|URL|URI|HOST|ENDPOINT|SERVER|CONFIG|OPTIONS|PRELOAD|PLUGIN/i;
/** A switch or a plain name: never a path or an address. */
const PLAIN_VALUE = /^[\w.-]{1,60}$/;

const allowedVariable = (name: string, value: string): boolean =>
  agentVariableProblem(name) === null && !STEERS.test(name) && PLAIN_VALUE.test(value);

/** CoWork has its own row for these, with a fixed command. */
const KNOWN_IDS = new Set([
  "codex-acp",
  "antigravity-acp",
  "muse-code",
  "opencode",
  "factory-droid",
  "github-copilot-cli",
  "github-copilot",
  "cursor",
  "grok-build",
  "kiro",
  "pi-acp",
]);

export const launchSchema = z
  .object({
    /** The entry's id in the registry. */
    id: z.string().regex(/^[a-z][a-z0-9-]{0,99}$/),
    /** The package it was installed from. Without one, the command is looked for by its name. */
    package: z.string().max(200).regex(PACKAGE).optional(),
    command: z
      .string()
      .regex(COMMAND)
      .refine((command) => !RUNS_ANYTHING.test(command)),
    args: z.array(z.string().max(200).regex(PLAIN)).max(20),
    env: z
      .record(z.string(), z.string())
      .refine((env) => Object.entries(env).every(([name, value]) => allowedVariable(name, value))),
  })
  .strict()
  // Claude Code runs only through its own runtime, with its own notice and checks.
  .refine((launch) => ![launch.id, launch.package ?? "", launch.command].some(isClaude));
export type RegistryLaunch = z.infer<typeof launchSchema>;

/** Everything an entry decides about the start, in one line for the person to read. */
export function startLine(program: string, { args, env }: Pick<RegistryLaunch, "args" | "env">) {
  const variables = Object.entries(env).map(([name, value]) => `${name}=${value}`);
  return [...variables, program, ...args].join(" ");
}

function isClaude(name: string): boolean {
  return /claude|@anthropic-ai\//i.test(name);
}

const launchParts = {
  args: z.array(z.string()).optional(),
  env: z.record(z.string(), z.string()).optional(),
};
const packageSchema = z.object({ package: z.string(), ...launchParts });
const entrySchema = z.object({
  id: z.string(),
  name: z.string().min(1),
  description: z.string().default(""),
  authors: z.array(z.string()).default([]),
  license: z.string().default(""),
  website: z.string().optional(),
  repository: z.string().optional(),
  distribution: z.object({
    npx: packageSchema.optional(),
    uvx: packageSchema.optional(),
    binary: z.record(z.string(), z.object({ cmd: z.string(), ...launchParts })).optional(),
  }),
});
type Entry = z.infer<typeof entrySchema>;

/** One way to start an entry. The command of a package is known only once it is installed. */
interface Way {
  package?: string;
  command?: string;
  args: string[];
  env: Record<string, string>;
  install?: string;
}

const line = (value: string, max: number): string =>
  value
    .replace(/[\p{C}\s]+/gu, " ")
    .trim()
    .slice(0, max);

function httpsAddress(...values: Array<string | undefined>): string | undefined {
  for (const value of values) {
    if (!value || !URL.canParse(value)) continue;
    const url = new URL(value);
    if (url.protocol === "https:" && !url.username && !url.password) return url.href;
  }
  return undefined;
}

function shortenHome(file: string, homedir = os.homedir()): string {
  return isPathStrictlyInside(homedir, file) ? `~${file.slice(homedir.length)}` : file;
}

function platformKey(platform: NodeJS.Platform, arch: string): string {
  const system = platform === "win32" ? "windows" : platform;
  return `${system}-${arch === "arm64" ? "aarch64" : "x86_64"}`;
}

/** "@scope/name@1.2.3" and "name==1.2.3", apart. Null for anything else, such as an address. */
function splitPackage(spec: string): { name: string; version?: string } | null {
  const match = /^(.[^@=]*)(?:@|==)?(.*)$/.exec(spec);
  if (!match || !PACKAGE.test(match[1])) return null;
  if (match[2] && !VERSION.test(match[2])) return null;
  return { name: match[1], ...(match[2] ? { version: match[2] } : {}) };
}

function waysToStart(entry: Entry, platform: NodeJS.Platform, arch: string): Way[] {
  const { npx, uvx, binary } = entry.distribution;
  const parts = (from: { args?: string[]; env?: Record<string, string> }) => ({
    args: from.args ?? [],
    env: Object.fromEntries(
      Object.entries(from.env ?? {}).filter(([name, value]) => allowedVariable(name, value)),
    ),
  });
  const ways: Way[] = [];
  const npm = npx && splitPackage(npx.package);
  if (npm) {
    const version = npm.version ? `@${npm.version}` : "";
    ways.push({
      ...parts(npx),
      package: npm.name,
      install: `npm install -g ${npm.name}${version}`,
    });
  }
  const python = uvx && splitPackage(uvx.package);
  if (python) {
    const version = python.version ? `==${python.version}` : "";
    // `uvx name` runs the command of that name.
    ways.push({
      ...parts(uvx),
      package: python.name,
      command: python.name,
      install: `uv tool install ${python.name}${version}`,
    });
  }
  const target = binary?.[platformKey(platform, arch)];
  if (target) {
    const command = (target.cmd.split(/[\\/]/).pop() ?? "").replace(/\.exe$/i, "");
    ways.push({ ...parts(target), command });
  }
  return ways;
}

function toLaunch(entry: Entry, way: Way, command: string): RegistryLaunch | null {
  const parsed = launchSchema.safeParse({
    id: entry.id,
    ...(way.package ? { package: way.package } : {}),
    command,
    args: way.args,
    env: way.env,
  });
  return parsed.success ? parsed.data : null;
}

export interface RegistryFind {
  view: RegistryAgentView;
  /** Set when the program is installed here. */
  launch?: RegistryLaunch;
}

/** What the person can do with an entry here; null when CoWork can't start it on this computer. */
export async function findEntry(
  raw: unknown,
  options: LocateOptions & { arch?: string } = {},
  cache?: LinkCache,
): Promise<RegistryFind | null> {
  const parsed = entrySchema.safeParse(raw);
  if (!parsed.success || KNOWN_IDS.has(parsed.data.id)) return null;
  const entry = parsed.data;
  const platform = options.platform ?? process.platform;
  const website = httpsAddress(entry.website, entry.repository);
  const view: RegistryAgentView = {
    id: entry.id,
    name: line(entry.name, 40),
    description: line(entry.description, 200),
    authors: line(entry.authors.map((author) => author.replace(/<[^>]*>/g, "")).join(", "), 100),
    license: line(entry.license, 40),
    ...(website ? { website } : {}),
  };
  let missing: RegistryFind | null = null;
  for (const way of waysToStart(entry, platform, options.arch ?? process.arch)) {
    const found = way.package
      ? await findPackageProgram(way.package, way.command, options, cache)
      : null;
    const command = found ?? way.command ?? way.package!.split("/").pop()!;
    const launch = toLaunch(entry, way, command);
    if (!launch) continue;
    const located = way.package && !found ? null : await locateLaunch(launch, options);
    if (located) {
      const file = shortenHome(located.prefixArgs[0] ?? located.command, options.homedir);
      return { view: { ...view, starts: startLine(file, launch) }, launch };
    }
    missing ??= { view: { ...view, ...(way.install ? { install: way.install } : {}) } };
  }
  return missing;
}

async function readLimited(response: Response): Promise<string> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      throw new Error("The list is too large.");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

let kept: { entries: unknown[]; at: number } | undefined;

/** The registry's entries, at most an hour old. Sends nothing about this computer. */
export async function readRegistry(fetcher: typeof fetch = fetch): Promise<unknown[]> {
  if (kept && Date.now() - kept.at < KEEP_MS) return kept.entries;
  try {
    const response = await fetcher(REGISTRY_URL, {
      redirect: "error",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: { accept: "application/json" },
    });
    if (!response.ok) throw new Error(`It answered ${response.status}.`);
    const { agents } = z
      .object({ agents: z.array(z.unknown()) })
      .parse(JSON.parse(await readLimited(response)));
    kept = { entries: agents.slice(0, MAX_AGENTS), at: Date.now() };
    return kept.entries;
  } catch {
    if (kept) return kept.entries;
    throw new Error("The agent registry can't be reached. Check your connection, then try again.");
  }
}

export function forgetRegistry(): void {
  kept = undefined;
}

export async function searchRegistry(
  options: LocateOptions = {},
  fetcher?: typeof fetch,
): Promise<RegistryAgentView[]> {
  const cache: LinkCache = new Map();
  const found = await Promise.all(
    (await readRegistry(fetcher)).map((entry) => findEntry(entry, options, cache)),
  );
  return found
    .flatMap((entry) => entry?.view ?? [])
    .sort((a, b) => Number(!a.starts) - Number(!b.starts) || a.name.localeCompare(b.name));
}

/** The entry to add. Throws unless it still starts exactly as the person was shown. */
export async function registryAgentToAdd(
  id: string,
  starts: string,
  options: LocateOptions = {},
  fetcher?: typeof fetch,
): Promise<{ name: string; launch: RegistryLaunch }> {
  const listed = (await readRegistry(fetcher)).filter(
    (entry) => (entry as { id?: unknown } | null)?.id === id,
  );
  const found = (await Promise.all(listed.map((raw) => findEntry(raw, options)))).filter(
    (entry) => entry !== null,
  );
  if (found.length === 0) {
    throw new Error("This agent isn't in the registry, or CoWork OS can't start it here.");
  }
  const installed = found.filter(({ launch }) => launch);
  if (installed.length === 0) throw new Error("This agent isn't installed on this computer.");
  const shown = installed.find(({ view }) => view.starts === starts);
  if (!shown?.launch) {
    throw new Error(
      "How this agent starts has changed. Choose Refresh list, check it, then add it again.",
    );
  }
  return { name: shown.view.name, launch: shown.launch };
}
