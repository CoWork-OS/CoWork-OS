import * as path from "node:path";

const PROTECTED_ROOTS = ["/", "/etc", "/usr", "/bin", "/sbin", "/System", "/Library"];

/** A folder of the system itself, which can't be a project. */
export const isProtectedWorkspaceRoot = (folder: string): boolean =>
  PROTECTED_ROOTS.includes(path.resolve(folder));
