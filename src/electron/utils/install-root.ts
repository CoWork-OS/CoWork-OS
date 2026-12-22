import * as fs from "fs";
import * as path from "path";

/** The names this package is published under. */
const PACKAGE_NAMES = new Set(["cowork-os", "@cowork-os/cowork-os"]);

let installRoot: string | undefined;

/**
 * The folder that holds CoWork's own `resources/` and `connectors/` when it does not run as a
 * packaged desktop app: a checkout, an npm install, or a command-line or server package.
 *
 * Not the working directory: `cowork run` starts in the user's project, where a `resources/skills`
 * or `connectors` folder belongs to that project and is not part of CoWork.
 */
export function getInstallRoot(): string {
  if (installRoot) return installRoot;
  let directory = __dirname;
  for (;;) {
    if (isCoworkPackage(path.join(directory, "package.json"))) break;
    const parent = path.dirname(directory);
    // Without its package.json (an unusual bundle), keep the old lookup.
    if (parent === directory) return process.cwd();
    directory = parent;
  }
  installRoot = directory;
  return directory;
}

function isCoworkPackage(packageJsonPath: string): boolean {
  try {
    return PACKAGE_NAMES.has(JSON.parse(fs.readFileSync(packageJsonPath, "utf8")).name);
  } catch {
    return false;
  }
}
