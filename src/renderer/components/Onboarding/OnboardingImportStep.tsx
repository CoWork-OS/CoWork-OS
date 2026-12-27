import { useState } from "react";
import type { AgentImportResult } from "../../../shared/types";
import { useTranslation } from "../../i18n/useTranslation";
import { AgentImportPanel } from "../AgentImport/AgentImportPanel";

/**
 * Onboarding step shown before provider setup when a Hermes Agent, OpenClaw, Claude Code or
 * Cursor setup exists on this machine: the same preview-then-import list as Settings > Import.
 */
export function OnboardingImportStep({
  workspaceId,
  onFinish,
}: {
  workspaceId?: string | null;
  onFinish: (imported: boolean) => void;
}) {
  const [result, setResult] = useState<AgentImportResult | null>(null);
  const { t, language } = useTranslation();
  return (
    <div className="onboarding-import-step">
      {/* AgentImportPanel is shared with Settings > Import and marks its own language. */}
      <AgentImportPanel compact workspaceId={workspaceId || undefined} onImported={setResult} />
      <div className="onboarding-actions">
        <button
          type="button"
          lang={language}
          className={`onboarding-btn ${result ? "onboarding-btn-primary" : "onboarding-btn-secondary"}`}
          onClick={() => onFinish(Boolean(result && result.imported > 0))}
        >
          {result ? t("onboarding.controls.continueStep") : t("onboarding.controls.skipForNow")}
        </button>
      </div>
    </div>
  );
}
