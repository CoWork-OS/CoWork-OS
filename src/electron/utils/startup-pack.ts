import fs from "node:fs";
import Module from "node:module";
import path from "node:path";

/**
 * Loads the app's own startup code from one file. The npm and source installs keep every
 * module as a loose file, and antivirus software checks each one as it is opened: about
 * 1 ms per file, for some 1,800 files. `scripts/build-startup-pack.mjs` writes the pack
 * after the build. Module paths, `__dirname` and stack traces stay the same, and a file
 * that is missing from the pack or differs from it loads as usual.
 *
 * Layout: 4-byte header length (little endian), JSON header, then the UTF-8 sources.
 */
export const STARTUP_PACK_NAME = "startup-pack.bin";

/** Module path relative to the pack's folder, with forward slashes -> [offset, bytes]. */
type PackIndex = Record<string, [number, number]>;

interface CommonJsLoader {
  _extensions: Record<string, (module: CompilableModule, filename: string) => void>;
}
interface CompilableModule {
  _compile(source: string, filename: string): void;
}

export function readStartupPack(packPath: string): ((filename: string) => string | null) | null {
  let fd: number;
  let builtAt: number;
  let index: PackIndex;
  let sources: number;
  try {
    // Stays open: modules are read when they are required, so the pack never sits in memory.
    fd = fs.openSync(packPath, "r");
  } catch {
    return null; // A build without a pack.
  }
  const readAt = (position: number, bytes: number): string | null => {
    const buffer = Buffer.allocUnsafe(bytes);
    let done = 0;
    while (done < bytes) {
      const count = fs.readSync(fd, buffer, done, bytes - done, position + done);
      if (count === 0) return null;
      done += count;
    }
    return buffer.toString("utf8");
  };
  try {
    const { mtimeMs, size } = fs.fstatSync(fd);
    builtAt = mtimeMs;
    const length = Buffer.alloc(4);
    if (fs.readSync(fd, length, 0, 4, 0) !== 4) throw new Error("The startup pack is empty.");
    sources = 4 + length.readUInt32LE(0);
    if (sources > size) throw new Error("The startup pack is cut short.");
    index = JSON.parse(readAt(4, sources - 4) ?? "") as PackIndex;
  } catch {
    fs.closeSync(fd);
    return null; // A damaged pack.
  }
  const root = path.dirname(packPath);
  // npm writes the files of an install in any order, and nobody rebuilds them there.
  const installed = root.split(path.sep).includes("node_modules");
  return (filename) => {
    const entry = index[path.relative(root, filename).split(path.sep).join("/")];
    if (!entry) return null;
    const [offset, bytes] = entry;
    // A file that was rebuilt or edited after the pack loads from disk.
    const stat = fs.statSync(filename);
    if (stat.size !== bytes || (!installed && stat.mtimeMs > builtAt)) return null;
    return readAt(sources + offset, bytes);
  };
}

export function installStartupPack(packPath: string): boolean {
  const read = readStartupPack(packPath);
  if (!read) return false;
  const extensions = (Module as unknown as CommonJsLoader)._extensions;
  const loadFile = extensions[".js"];
  extensions[".js"] = (module, filename) => {
    const source = read(filename);
    if (source === null) loadFile(module, filename);
    else module._compile(source, filename);
  };
  return true;
}
