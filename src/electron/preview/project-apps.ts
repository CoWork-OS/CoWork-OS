import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import type { LocalPreviewTemplateId } from "../../shared/local-preview";
import { readCheckoutManifest } from "./checkout-manifest";

type Access = Parameters<typeof readCheckoutManifest>[0];
type Manager = "npm" | "pnpm" | "yarn" | "bun";
type Manifest = Record<string, unknown>;

export interface FoundApp {
  /** Folder below the root, with `/` between names; empty for the root. */
  folder: string;
  cwd: string;
  name: string;
  manager: Manager;
  templateId: LocalPreviewTemplateId;
  /** `${HOST}` and `${PORT}` stand for the address the preview service picks. */
  args: string[];
  command: string;
  installArgs: string[];
  /** None of the packages it names are in the checkout yet. */
  needsInstall: boolean;
}

const LOCKFILES: ReadonlyArray<[string, Manager]> = [
  ["pnpm-lock.yaml", "pnpm"],
  ["yarn.lock", "yarn"],
  ["bun.lock", "bun"],
  ["bun.lockb", "bun"],
  ["package-lock.json", "npm"],
];
const MAX_FOLDERS = 60;
const NOT_APPS = new Set(["node_modules", "dist", "build", "out", "coverage", "vendor"]);
/** They open a window or a phone app, so there is no page to show. */
const WITHOUT_PAGE = /^(electron|electron-vite|electron-forge|expo|react-native)$/;

/** Programs that take the address as options. Everything else gets it in HOST and PORT. */
const ADDRESS_OPTIONS: Record<string, { host: string; port: string }> = {
  next: { host: "--hostname", port: "--port" },
  ...Object.fromEntries(
    ["vite", "astro", "nuxt", "nuxi", "ng", "vue-cli-service", "rsbuild", "webpack-dev-server"].map(
      (program) => [program, { host: "--host", port: "--port" }],
    ),
  ),
};

const record = (value: unknown): Manifest =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Manifest) : {};

const exists = (file: string) =>
  stat(file).then(
    () => true,
    () => false,
  );

/** The script Run starts: `dev`, or else `start`. One that only calls another script is that one. */
function startScript(scripts: Manifest): { name: string; body: string } | null {
  const text = (name: string) => {
    const body = scripts[name];
    return typeof body === "string" ? body.trim() : "";
  };
  let name: string | undefined = ["dev", "start"].find(text);
  if (!name) return null;
  for (let step = 0; step < 3; step += 1) {
    const call: RegExpExecArray | null = /^(?:npm|pnpm|yarn|bun) run ([\w:.-]+)$/.exec(text(name));
    if (!call?.[1] || !text(call[1])) break;
    name = call[1];
  }
  return { name, body: text(name) };
}

/** Options reach the last command of a script, so only that one is looked at. */
function lastCommand(body: string): string[] {
  const words = (body.split(/&&|\|\||[;|&]/).at(-1) ?? "").trim().split(/\s+/);
  while (words[0] && (/^[A-Za-z_]\w*=/.test(words[0]) || /^(cross-env|npx|bunx)$/.test(words[0])))
    words.shift();
  return words;
}

function addressOptions(body: string): string[] {
  const [program, ...rest] = lastCommand(body);
  const options = program ? ADDRESS_OPTIONS[program] : undefined;
  if (!options) return [];
  const has = (...names: string[]) =>
    rest.some((word) => names.some((name) => word === name || word.startsWith(`${name}=`)));
  return [
    ...(has(options.host, "--host", "-H") ? [] : [options.host, "${HOST}"]),
    // A port the project chose stays. The preview service then finds the app there.
    ...(has(options.port, "-p") ? [] : [options.port, "${PORT}"]),
  ];
}

async function packageManager(manifest: Manifest, folders: string[]): Promise<Manager> {
  const named = /^(npm|pnpm|yarn|bun)@/.exec(String(manifest.packageManager ?? ""))?.[1];
  if (named) return named as Manager;
  for (const folder of folders)
    for (const [file, manager] of LOCKFILES) if (await exists(join(folder, file))) return manager;
  return "npm";
}

async function describeApp(
  host: Access,
  taskId: string,
  root: string,
  folder: string,
): Promise<FoundApp | null> {
  const names = folder ? folder.split("/") : [];
  const cwd = join(root, ...names);
  const manifest = record(await readCheckoutManifest(host, taskId, cwd).catch(() => undefined));
  const script = startScript(record(manifest.scripts));
  if (!script) return null;
  const packages = Object.keys({
    ...record(manifest.dependencies),
    ...record(manifest.devDependencies),
  });
  if (
    packages.some((name) => WITHOUT_PAGE.test(name)) ||
    WITHOUT_PAGE.test(lastCommand(script.body)[0] ?? "")
  )
    return null;
  // The app's own folder first, then those above it up to the checkout.
  const folders = names.map((_, index) => join(root, ...names.slice(0, names.length - index)));
  folders.push(root);
  const manager = await packageManager(manifest, folders);
  const options = addressOptions(script.body);
  const installed = await Promise.all(
    folders.flatMap((dir) => [exists(join(dir, "node_modules")), exists(join(dir, ".pnp.cjs"))]),
  );
  return {
    folder,
    cwd,
    name: typeof manifest.name === "string" && manifest.name ? manifest.name : folder || "App",
    manager,
    templateId: `${manager}-dev`,
    args: ["run", script.name, ...(manager === "npm" && options.length ? ["--"] : []), ...options],
    command: `${manager} run ${script.name}`,
    installArgs: ["install"],
    needsInstall: packages.length > 0 && !installed.includes(true),
  };
}

async function subfolders(root: string, folder = ""): Promise<string[]> {
  const entries = await readdir(join(root, folder), { withFileTypes: true }).catch(() => []);
  return entries
    .filter(
      (entry) => entry.isDirectory() && !entry.name.startsWith(".") && !NOT_APPS.has(entry.name),
    )
    .map((entry) => (folder ? `${folder}/${entry.name}` : entry.name))
    .sort();
}

/** The checkout's own app, or else those one folder below it and in `apps/`. */
export async function findProjectApps(
  host: Access,
  taskId: string,
  root: string,
): Promise<FoundApp[]> {
  const own = await describeApp(host, taskId, root, "");
  if (own) return [own];
  const folders = [...(await subfolders(root)), ...(await subfolders(root, "apps"))];
  const found = await Promise.all(
    folders.slice(0, MAX_FOLDERS).map((folder) => describeApp(host, taskId, root, folder)),
  );
  return found.filter((app): app is FoundApp => app !== null);
}
