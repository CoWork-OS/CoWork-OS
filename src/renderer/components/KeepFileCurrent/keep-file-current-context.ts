import { createContext, useContext } from "react";
import type { KeptCurrentFile } from "../../../shared/keep-file-current";

/**
 * Offered by the session view so file menus inside it can set a file to be kept current.
 * Outside a session (no provider) file menus don't offer it.
 */
export interface KeepFileCurrentContextValue {
  /** Whether this file can be kept current: a file inside the session's workspace. */
  canKeepCurrent: (path: string) => boolean;
  /** The routine keeping this file current, if any. */
  keptCurrent: (path: string) => KeptCurrentFile | null;
  open: (path: string) => void;
}

export const KeepFileCurrentContext = createContext<KeepFileCurrentContextValue | null>(null);

export function useKeepFileCurrent(): KeepFileCurrentContextValue | null {
  return useContext(KeepFileCurrentContext);
}
