import { ipcMain } from "electron";
import { IPC_CHANNELS } from "../../shared/types";
import {
  loadSecurityFindings,
  setSecurityFindingTriage,
  type SecurityFindingsDeps,
} from "../security-findings/security-findings-store";

/**
 * The security findings workbench: read an audit's findings.json (with its run.json and
 * triage.json) and record the person's decisions in triage.json. Inputs come from the
 * renderer, so the store checks the workspace, the path and every field itself.
 */
export function setupSecurityFindingsHandlers(deps: SecurityFindingsDeps): void {
  ipcMain.handle(IPC_CHANNELS.SECURITY_FINDINGS_LOAD, async (_, input: unknown) =>
    loadSecurityFindings(deps, (input ?? {}) as Record<string, unknown>),
  );
  ipcMain.handle(IPC_CHANNELS.SECURITY_FINDINGS_SET_TRIAGE, async (_, input: unknown) =>
    setSecurityFindingTriage(deps, (input ?? {}) as Record<string, unknown>),
  );
}
