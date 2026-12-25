import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { WorkspacePermissions } from "../../../shared/types";
import { isAccessPathWithin } from "../../security/access-profile-paths";
import { createLogger } from "../logger";
import { isPathStrictlyInside } from "../path-containment";
import { getUserDataDir } from "../user-data-dir";

const log = createLogger("LuatexFontCache");

/**
 * LuaTeX indexes every installed font before it sets the first page, and each
 * compile starts with an empty private cache, so it did that every time.
 *
 * The app builds the index once, from the fixed document below and in a
 * sandbox that reads no workspace, and keeps it in its data folder. A compile
 * gets its own checked copy in its scratch folder. The stored files hold Lua
 * code that LuaTeX runs, so nothing a user's document wrote is ever copied
 * back, and the sandbox gets no rule for the stored cache.
 */
const WARM_UP_DOCUMENT = String.raw`\documentclass{article}
\begin{document}
Text \textbf{bold} \textit{italic} \texttt{code}
\end{document}
`;
const WARM_UP_NAME = "font-cache.tex";

/** Raise this when the warm-up document or the stored layout changes. */
const CACHE_FORMAT = 1;
/** The folder LuaTeX creates below TEXMFCACHE. */
const CACHE_FOLDER = "luatex-cache";
const MANIFEST = "manifest.json";
const FONT_INDEX = /(^|[\\/])luaotfload-names\.lu[ac](\.gz)?$/;
const MAX_CACHE_BYTES = 256 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 1024 * 1024;
const ABANDONED_BUILD_MS = 60 * 60 * 1000;
const SYSTEM_FONTS = "/System/Library/Fonts";

type ManifestFile = { path: string; size: number; sha256: string };

/** Runs a command in a sandbox and rejects when it fails. */
export type SandboxedCommand = (
  command: string,
  args: string[],
) => Promise<{ stdout?: string | Buffer }>;

export type LuatexFontCacheParams = {
  /** The private folder of one compile, used as its TEXMFCACHE. */
  scratchPath: string;
  /** What this compile may read, besides its scratch folder. */
  permissions: Pick<WorkspacePermissions, "accessWorkspaceRoots" | "accessFilesystemRules">;
  /** Runs in the sandbox of this compile, before its document does. */
  run: SandboxedCommand;
  /**
   * Compiles `sourceName` in `buildPath` with LuaLaTeX, in a sandbox of its
   * own that reads no workspace. `buildPath` is its TEXMFCACHE.
   */
  buildIn: (buildPath: string, sourceName: string) => Promise<void>;
};

const builds = new Map<string, Promise<void>>();
/** Not tried again until the app restarts, so a failure doesn't slow every compile. */
const failedBuilds = new Set<string>();

function sha256(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

function overlaps(left: string, right: string): boolean {
  return isAccessPathWithin(left, right) || isAccessPathWithin(right, left);
}

function errorCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | undefined)?.code;
}

/** The TeX program and the file lists that `mktexlsr` and `tlmgr` rewrite. */
async function findTexFiles(run: SandboxedCommand): Promise<string[]> {
  const lines = async (command: string, args: string[]) =>
    String((await run(command, args)).stdout || "")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => path.isAbsolute(line));
  const [engine] = await lines("which", ["lualatex"]);
  const fileLists = await lines("kpsewhich", ["-all", "ls-R"]);
  if (!engine || fileLists.length === 0) return [];
  return Promise.all([engine, ...fileLists].map((file) => fs.realpath(file)));
}

/**
 * True when this compile sees the same fonts as the build does. A profile that
 * hides TeX or system fonts must not get their names from the cache, and one
 * that opens a personal font folder needs an index that includes it.
 */
function seesDefaultFonts(
  permissions: LuatexFontCacheParams["permissions"],
  texFiles: string[],
): boolean {
  const home = process.env.HOME || os.homedir();
  const hiddenByDefault = [
    path.join(home, "Library", "Fonts"),
    path.join(home, "Library", "texmf"),
    path.join(home, "Library", "texlive"),
    "/Library/Fonts",
    "/Network/Library/Fonts",
  ];
  const readByDefault = [SYSTEM_FONTS, ...texFiles.map((file) => path.dirname(file))];
  const rules = permissions.accessFilesystemRules || [];
  const granted = [
    ...(permissions.accessWorkspaceRoots || []),
    ...rules.filter((rule) => rule.access !== "deny").map((rule) => rule.path),
  ];
  const denied = rules.filter((rule) => rule.access === "deny").map((rule) => rule.path);
  return (
    !granted.some((grant) => hiddenByDefault.some((folder) => overlaps(grant, folder))) &&
    !denied.some((denial) => readByDefault.some((folder) => overlaps(denial, folder)))
  );
}

/** Changes when TeX, its packages, the system fonts or macOS change. */
async function fingerprint(texFiles: string[]): Promise<string> {
  const entries: string[] = [`format ${CACHE_FORMAT}`, `${os.platform()} ${os.release()}`];
  const add = async (file: string) => {
    const stat = await fs.lstat(file);
    entries.push(JSON.stringify([file, stat.size, stat.mtimeMs]));
    return stat;
  };
  const addFolder = async (folder: string): Promise<void> => {
    let names: string[];
    try {
      names = (await fs.readdir(folder)).sort();
    } catch (error) {
      if (errorCode(error) === "ENOENT") return;
      throw error;
    }
    for (const name of names) {
      const file = path.join(folder, name);
      if ((await add(file)).isDirectory()) await addFolder(file);
    }
  };
  for (const file of texFiles) await add(file);
  await addFolder(SYSTEM_FONTS);
  return sha256(entries.join("\n"));
}

/** Reads one regular file without following a link in its last segment. */
async function readRegularFile(file: string, maxBytes: number): Promise<Buffer> {
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > maxBytes) throw new Error(`Unexpected cache file: ${file}`);
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

async function readManifest(entryPath: string): Promise<ManifestFile[]> {
  const content = await readRegularFile(path.join(entryPath, MANIFEST), MAX_MANIFEST_BYTES);
  const files = (JSON.parse(content.toString("utf8")) as { files?: unknown }).files;
  if (!Array.isArray(files) || files.length === 0) throw new Error("Cache manifest has no files");
  let total = 0;
  for (const file of files as Partial<ManifestFile>[]) {
    if (
      typeof file?.path !== "string" ||
      typeof file.sha256 !== "string" ||
      !Number.isSafeInteger(file.size) ||
      !isPathStrictlyInside(entryPath, path.resolve(entryPath, file.path))
    ) {
      throw new Error("Cache manifest is not valid");
    }
    total += file.size as number;
  }
  if (total > MAX_CACHE_BYTES) throw new Error("Cache is too large");
  return files as ManifestFile[];
}

/** Checks the bytes it writes, so a file that changes meanwhile is caught too. */
async function copyEntry(entryPath: string, scratchPath: string): Promise<void> {
  const target = path.join(scratchPath, CACHE_FOLDER);
  const files = await readManifest(entryPath);
  await fs.rm(target, { recursive: true, force: true });
  try {
    for (const file of files) {
      const content = await readRegularFile(path.join(entryPath, file.path), file.size);
      if (content.length !== file.size || sha256(content) !== file.sha256) {
        throw new Error(`Cache file does not match its checksum: ${file.path}`);
      }
      const copy = path.join(target, file.path);
      await fs.mkdir(path.dirname(copy), { recursive: true });
      await fs.writeFile(copy, content, { flag: "wx", mode: 0o600 });
    }
  } catch (error) {
    await fs.rm(target, { recursive: true, force: true });
    throw error;
  }
}

/** Moves what the build wrote into `stagingPath`, with a checksum per file. */
async function collectBuild(buildPath: string, stagingPath: string): Promise<void> {
  const source = path.join(buildPath, CACHE_FOLDER);
  const files: ManifestFile[] = [];
  let total = 0;
  const collect = async (relativeFolder: string): Promise<void> => {
    const entries = await fs.readdir(path.join(source, relativeFolder), { withFileTypes: true });
    for (const entry of entries) {
      const relative = path.join(relativeFolder, entry.name);
      if (entry.isDirectory()) {
        await collect(relative);
      } else if (entry.isFile()) {
        const content = await readRegularFile(path.join(source, relative), MAX_CACHE_BYTES);
        total += content.length;
        if (total > MAX_CACHE_BYTES) throw new Error("LuaTeX wrote too large a font cache");
        const stored = path.join(stagingPath, relative);
        await fs.mkdir(path.dirname(stored), { recursive: true, mode: 0o700 });
        await fs.writeFile(stored, content, { flag: "wx", mode: 0o600 });
        files.push({ path: relative, size: content.length, sha256: sha256(content) });
      }
    }
  };
  await collect("");
  if (!files.some((file) => FONT_INDEX.test(file.path))) {
    throw new Error("LuaTeX did not write a font index");
  }
  await fs.writeFile(path.join(stagingPath, MANIFEST), JSON.stringify({ files }), {
    flag: "wx",
    mode: 0o600,
  });
}

/** Removes caches of earlier TeX or font versions and builds that were cut off. */
async function removeOldEntries(cacheRoot: string, currentKey: string): Promise<void> {
  for (const name of await fs.readdir(cacheRoot)) {
    const entry = path.join(cacheRoot, name);
    const old =
      (/^[0-9a-f]{64}$/.test(name) && name !== currentKey) ||
      (name.startsWith("build-") &&
        Date.now() - (await fs.lstat(entry)).mtimeMs > ABANDONED_BUILD_MS);
    if (old) await fs.rm(entry, { recursive: true, force: true });
  }
}

async function buildEntry(
  cacheRoot: string,
  key: string,
  buildIn: LuatexFontCacheParams["buildIn"],
): Promise<void> {
  await fs.mkdir(cacheRoot, { recursive: true, mode: 0o700 });
  // Not the shared temp folder: a shell command in a workspace without a
  // filesystem scope may write there, and what is built here gets trusted.
  const workPath = path.join(cacheRoot, `build-${randomUUID()}`);
  const buildPath = path.join(workPath, "tex");
  const stagingPath = path.join(workPath, "entry");
  try {
    await fs.mkdir(buildPath, { recursive: true, mode: 0o700 });
    await fs.writeFile(path.join(buildPath, WARM_UP_NAME), WARM_UP_DOCUMENT);
    await buildIn(buildPath, WARM_UP_NAME);
    await fs.mkdir(stagingPath, { mode: 0o700 });
    await collectBuild(buildPath, stagingPath);
    try {
      await fs.rename(stagingPath, path.join(cacheRoot, key));
    } catch (error) {
      // Another CoWork process finished the same build first; use that one.
      if (errorCode(error) !== "ENOTEMPTY" && errorCode(error) !== "EEXIST") throw error;
    }
  } finally {
    await fs.rm(workPath, { recursive: true, force: true });
  }
  await removeOldEntries(cacheRoot, key).catch((error) =>
    log.warn("Could not remove an old LuaTeX font cache:", error),
  );
}

/**
 * Puts a copy of the font cache in the scratch folder of a compile, building
 * the cache first when there is none for the installed TeX and fonts. Never
 * throws: without a copy, LuaTeX builds its own index as it would anyway.
 */
export async function prepareLuatexFontCache(params: LuatexFontCacheParams): Promise<boolean> {
  try {
    const texFiles = await findTexFiles(params.run);
    if (texFiles.length === 0 || !seesDefaultFonts(params.permissions, texFiles)) return false;
    const cacheRoot = path.join(getUserDataDir(), "cache", "luatex-fonts");
    const key = await fingerprint(texFiles);
    const entryPath = path.join(cacheRoot, key);

    if (!builds.has(entryPath)) {
      try {
        await copyEntry(entryPath, params.scratchPath);
        return true;
      } catch (error) {
        if (errorCode(error) !== "ENOENT")
          log.warn("Rebuilding a broken LuaTeX font cache:", error);
      }
    }
    if (failedBuilds.has(entryPath)) return false;

    let build = builds.get(entryPath);
    if (!build) {
      build = (async () => {
        await fs.rm(entryPath, { recursive: true, force: true });
        await buildEntry(cacheRoot, key, params.buildIn);
      })();
      builds.set(entryPath, build);
      const done = () => builds.delete(entryPath);
      build.then(done, () => {
        failedBuilds.add(entryPath);
        done();
      });
    }
    await build;
    await copyEntry(entryPath, params.scratchPath);
    return true;
  } catch (error) {
    log.warn("Compiling without the LuaTeX font cache:", error);
    return false;
  }
}
