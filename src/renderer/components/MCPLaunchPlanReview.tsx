import { ModalDialog } from "./ModalDialog";
import { useTranslation } from "../i18n/useTranslation";
export interface MCPLaunchPlan {
  entryId: string;
  name: string;
  publisher?: string;
  transport: "stdio" | "sse" | "websocket" | "streamable-http";
  command?: string;
  args: string[];
  envKeys: string[];
  url?: string;
}

export interface MCPLaunchPlanPreview {
  approvalToken: string;
  expiresAt: number;
  plan: MCPLaunchPlan;
}

export function MCPLaunchPlanReview({
  plan,
  expiresAt,
  action,
  busy = false,
  disabled = false,
  onApprove,
  onCancel,
}: {
  plan: MCPLaunchPlan;
  expiresAt: number;
  action: "install" | "update";
  busy?: boolean;
  disabled?: boolean;
  onApprove: () => void;
  onCancel: () => void;
}) {
  const { language, t } = useTranslation();
  const approval =
    action === "install"
      ? t("settings.mcp.launchPlan.approveInstall")
      : t("settings.mcp.launchPlan.approveUpdate");
  const heading =
    action === "install"
      ? t("settings.mcp.launchPlan.reviewInstallHeading")
      : t("settings.mcp.launchPlan.reviewUpdateHeading");
  const intro =
    action === "install"
      ? t("settings.mcp.launchPlan.installIntro", { name: plan.name })
      : t("settings.mcp.launchPlan.updateIntro", { name: plan.name });
  const busyLabel =
    action === "install"
      ? t("settings.mcp.launchPlan.busyInstall")
      : t("settings.mcp.launchPlan.busyUpdate");

  return (
    <div className="mcp-modal-overlay" onClick={onCancel} lang={language}>
      <ModalDialog
        onClose={onCancel}
        className="mcp-modal registry-details-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mcp-launch-review-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mcp-modal-header">
          <h3 id="mcp-launch-review-title">{heading}</h3>
          <button
            className="mcp-modal-close"
            aria-label={t("settings.mcp.launchPlan.cancel")}
            onClick={onCancel}
          >
            ×
          </button>
        </div>
        <div className="mcp-modal-content">
          <p>
            <strong>{intro}</strong>
          </p>
          <div className="registry-details-section">
            <div className="registry-detail-row">
              <span className="registry-detail-label">
                {t("settings.mcp.launchPlan.publisher")}
              </span>
              <span className="registry-detail-value">
                {plan.publisher || t("settings.mcp.launchPlan.publisherUnknown")}
              </span>
            </div>
            <div className="registry-detail-row">
              <span className="registry-detail-label">
                {t("settings.mcp.launchPlan.transport")}
              </span>
              <span className="registry-detail-value">{plan.transport}</span>
            </div>
            {plan.command && (
              <div className="registry-details-command">
                <span className="registry-detail-label">
                  {t("settings.mcp.launchPlan.command")}
                </span>
                <code>{plan.command}</code>
              </div>
            )}
            <div className="registry-details-command">
              <span className="registry-detail-label">
                {t("settings.mcp.launchPlan.arguments")}
              </span>
              {plan.args.length > 0 ? (
                <ol>
                  {plan.args.map((arg, index) => (
                    <li key={`${index}-${arg}`}>
                      <code>{arg}</code>
                    </li>
                  ))}
                </ol>
              ) : (
                <code>{t("settings.mcp.launchPlan.argumentsNone")}</code>
              )}
            </div>
            {plan.envKeys.length > 0 && (
              <div className="registry-details-env">
                <span className="registry-detail-label">
                  {t("settings.mcp.launchPlan.environmentKeys")}
                </span>
                <ul>
                  {plan.envKeys.map((key) => (
                    <li key={key}>
                      <code>{key}</code> {t("settings.mcp.launchPlan.envValuesOnHost")}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {plan.url && (
              <div className="registry-detail-row">
                <span className="registry-detail-label">
                  {t("settings.mcp.launchPlan.serverUrl")}
                </span>
                <code>{plan.url}</code>
              </div>
            )}
          </div>
          <p className="settings-hint">
            {t("settings.mcp.launchPlan.expiresHint", {
              time: new Date(expiresAt).toLocaleTimeString(language === "es-ES" ? "es-ES" : "en"),
            })}
          </p>
          <div className="registry-details-actions">
            <button className="button-secondary" onClick={onCancel} disabled={busy}>
              {t("settings.mcp.launchPlan.cancelButton")}
            </button>
            <button className="button-primary" onClick={onApprove} disabled={disabled || busy}>
              {busy ? busyLabel : approval}
            </button>
          </div>
        </div>
      </ModalDialog>
    </div>
  );
}
