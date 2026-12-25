import { isGpuToolName } from "../../shared/gpu-machines";
import { isVisualAnalysisTool } from "../../shared/visual-consent";

/** Visual analysis exports file pixels to the selected model provider. */
export function isVisualAnalysisConsentRequest(
  toolName: string | undefined,
  approvalType: string | null | undefined,
): boolean {
  return approvalType === "data_export" && isVisualAnalysisTool(toolName);
}

/** Using a GPU machine the user added: commands there, and copies to and from it. */
export function isGpuMachineConsentRequest(
  toolName: string | undefined,
  approvalType: string | null | undefined,
): boolean {
  return approvalType === "external_service" && isGpuToolName(toolName ?? "");
}

/**
 * Requests that keep explicit consent even in Full access. Some send local content to the
 * selected model provider: external child briefs, visual analysis and read_terminal (what the
 * user's own terminal tab printed, which can hold secrets redaction misses). The GPU machine
 * tools copy workspace files to another computer the user may pay for by the hour, and run
 * commands there; they ask once per task and machine. A desktop task asks the user; a headless
 * task without an approval channel stays blocked.
 */
export function isExplicitExportConsentRequest(
  toolName: string | undefined,
  approvalType: string | null | undefined,
): boolean {
  return (
    isVisualAnalysisConsentRequest(toolName, approvalType) ||
    isGpuMachineConsentRequest(toolName, approvalType) ||
    (approvalType === "data_export" && (toolName === "read_terminal" || toolName === "spawn_agent"))
  );
}
