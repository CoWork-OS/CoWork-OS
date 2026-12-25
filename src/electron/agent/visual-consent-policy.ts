import { isVisualAnalysisTool } from "../../shared/visual-consent";

/** Visual analysis exports file pixels to the selected model provider. */
export function isVisualAnalysisConsentRequest(
  toolName: string | undefined,
  approvalType: string | null | undefined,
): boolean {
  return approvalType === "data_export" && isVisualAnalysisTool(toolName);
}

/**
 * Requests that send local content to the selected model provider and keep explicit consent
 * even in Full access: external child briefs, visual analysis and read_terminal (what the user's own
 * terminal tab printed, which can hold secrets redaction misses). A desktop task asks the
 * user; a headless task without an approval channel stays blocked.
 */
export function isExplicitExportConsentRequest(
  toolName: string | undefined,
  approvalType: string | null | undefined,
): boolean {
  return (
    isVisualAnalysisConsentRequest(toolName, approvalType) ||
    (approvalType === "data_export" && (toolName === "read_terminal" || toolName === "spawn_agent"))
  );
}
