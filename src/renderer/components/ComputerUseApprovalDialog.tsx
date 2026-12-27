import { useState } from "react";
import type { ApprovalRequest } from "../../shared/types";
import type { Translator } from "../i18n/catalog";
import { useTranslation } from "../i18n/useTranslation";

function shortAccessLevel(level: unknown, t: Translator): string {
  if (level === "full_control") return t("settings.computerUse.fullControl");
  if (level === "click_only") return t("settings.computerUse.clickOnly");
  if (level === "view_only") return t("settings.computerUse.viewOnly");
  return "";
}

function formatAccessLevel(level: unknown, t: Translator): string {
  if (level === "full_control") return t("settings.computerUse.fullControlDetail");
  if (level === "click_only") return t("settings.computerUse.clickOnlyDetail");
  if (level === "view_only") return t("settings.computerUse.viewOnlyDetail");
  return level == null ? t("settings.computerUse.approvalUnknown") : String(level);
}

export function isComputerUseAppGrantApproval(approval: ApprovalRequest): boolean {
  return (
    approval.type === "computer_use" &&
    approval.details &&
    typeof approval.details === "object" &&
    (approval.details as { kind?: string }).kind === "computer_use_app_grant"
  );
}

interface ComputerUseApprovalDialogProps {
  approval: ApprovalRequest;
  onAllowSession: () => void;
  onDeny: () => void;
}

export function ComputerUseApprovalDialog({
  approval,
  onAllowSession,
  onDeny,
}: ComputerUseApprovalDialogProps) {
  const { t, language } = useTranslation();
  const [detailsOpen, setDetailsOpen] = useState(false);
  if (!isComputerUseAppGrantApproval(approval)) {
    return null;
  }
  const details = approval.details && typeof approval.details === "object" ? approval.details : {};
  const d = details as {
    appName?: string;
    bundleId?: string;
    requestedLevel?: string;
    reason?: string;
    riskClass?: string;
    sentinelWarning?: string;
  };

  const title = d.appName
    ? t("settings.computerUse.approvalTitleWithApp", { name: d.appName })
    : t("settings.computerUse.approvalTitleGeneric");
  const summary = [shortAccessLevel(d.requestedLevel, t), t("settings.computerUse.thisSessionOnly")]
    .filter(Boolean)
    .join(" · ");

  return (
    <div
      className="session-approval-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      lang={language}
    >
      <div className="session-approval-card session-approval-card--minimal session-approval-card--computer-use">
        <h3 className="session-approval-title">{title}</h3>
        <div className="session-approval-meta">
          <span className="session-approval-summary">{summary}</span>
          <button
            type="button"
            className="session-approval-link"
            aria-expanded={detailsOpen}
            onClick={() => setDetailsOpen((open) => !open)}
          >
            {detailsOpen
              ? t("settings.computerUse.hideDetails")
              : t("settings.computerUse.details")}
          </button>
        </div>

        {d.sentinelWarning ? (
          <p className="session-approval-sentinel-warning">{d.sentinelWarning}</p>
        ) : null}

        <div className="session-approval-details-panel" hidden={!detailsOpen}>
          <p className="session-approval-prompt">{approval.description}</p>
          <dl className="session-approval-details">
            {d.bundleId ? (
              <>
                <dt>{t("settings.computerUse.bundleId")}</dt>
                <dd>
                  <code className="session-approval-code">{d.bundleId}</code>
                </dd>
              </>
            ) : null}
            {d.requestedLevel ? (
              <>
                <dt>{t("settings.computerUse.requestedAccess")}</dt>
                <dd>{formatAccessLevel(d.requestedLevel, t)}</dd>
              </>
            ) : null}
            {d.riskClass ? (
              <>
                <dt>{t("settings.computerUse.category")}</dt>
                <dd>{d.riskClass.replace(/_/g, " ")}</dd>
              </>
            ) : null}
            {d.reason ? (
              <>
                <dt>{t("settings.computerUse.why")}</dt>
                <dd>{d.reason}</dd>
              </>
            ) : null}
          </dl>
          <p className="session-approval-footer-hint">
            {t("settings.computerUse.escLead")} <kbd className="session-approval-kbd">Esc</kbd>{" "}
            {t("settings.computerUse.escTail")}
          </p>
        </div>

        <div className="session-approval-actions">
          <button type="button" className="session-approval-btn-deny" onClick={onDeny}>
            {t("settings.computerUse.deny")}
          </button>
          <button type="button" className="session-approval-btn-allow" onClick={onAllowSession}>
            {t("settings.computerUse.allowSession")}
          </button>
        </div>
      </div>
    </div>
  );
}
