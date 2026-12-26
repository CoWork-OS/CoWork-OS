import type { WorkspacePermissions } from "../../shared/types";
import { isVisualAnalysisTool } from "../../shared/visual-consent";

/**
 * Whether a tool may reach the model provider although this view's network is off. True only
 * for `analyze_image` and `read_pdf_visual` in a verifier (access-profile-resolver.ts). It
 * lifts the network switch alone: consent, deny rules, file access and domain rules still
 * decide, and every other tool keeps the closed network.
 */
export function visualAnalysisMayUseNetwork(
  toolName: string,
  permissions: Pick<WorkspacePermissions, "accessVisualAnalysis"> | undefined,
): boolean {
  return permissions?.accessVisualAnalysis === true && isVisualAnalysisTool(toolName);
}
