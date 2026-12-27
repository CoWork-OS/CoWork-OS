import { AlertTriangle, ExternalLink, RotateCw, ShieldOff, Unplug } from "lucide-react";
import type { BrowserTab } from "./browser-tabs-model";
import type { CatalogStringKey, Translator } from "../../i18n/catalog";
import { useTranslation } from "../../i18n/useTranslation";

type BrowserTabNoticeProps = {
  tab: BrowserTab;
  onRetry: () => void;
  onReloadCrashed: () => void;
  onGoBack: () => void;
  onOpenExternal: (url: string) => void;
  onOpenAccessSettings?: () => void;
};

const POLICY_DETAIL_KEYS: Record<string, CatalogStringKey> = {
  profile_domain_denied: "browserWorkbench.tabNotice.policy.profileDomainDenied",
  profile_domain_not_allowed: "browserWorkbench.tabNotice.policy.profileDomainNotAllowed",
  profile_network_disabled: "browserWorkbench.tabNotice.policy.profileNetworkDisabled",
  workspace_network_disabled: "browserWorkbench.tabNotice.policy.workspaceNetworkDisabled",
  blocked_domain: "browserWorkbench.tabNotice.policy.blockedDomain",
  domain_not_in_admin_allowlist: "browserWorkbench.tabNotice.policy.domainNotInAdminAllowlist",
  admin_default_deny: "browserWorkbench.tabNotice.policy.adminDefaultDeny",
  internal_address_blocked: "browserWorkbench.tabNotice.policy.internalAddressBlocked",
  legacy_guardrail_domain_denied: "browserWorkbench.tabNotice.policy.legacyGuardrailDomainDenied",
};

function describeBrowserBlock(
  t: Translator,
  reason: string,
  detail?: string,
): {
  title: string;
  body: string;
} {
  if (reason === "local_preview") {
    return {
      title: t("browserWorkbench.tabNotice.localPreviewTitle"),
      body: t("browserWorkbench.tabNotice.localPreviewBody"),
    };
  }
  if (reason === "scheme") {
    return {
      title: t("browserWorkbench.tabNotice.schemeTitle"),
      body: detail
        ? t("browserWorkbench.tabNotice.schemeBody", { scheme: detail })
        : t("browserWorkbench.tabNotice.schemeBodyGeneric"),
    };
  }
  const policyKey = detail ? POLICY_DETAIL_KEYS[detail] : undefined;
  return {
    title: t("browserWorkbench.tabNotice.blockedTitle"),
    body: policyKey ? t(policyKey) : t("browserWorkbench.tabNotice.blockedFallback"),
  };
}

function isWebUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

/** Blocked, failed and crashed pages, shown inside the tab instead of a silent no-op. */
export function BrowserTabNotice({
  tab,
  onRetry,
  onReloadCrashed,
  onGoBack,
  onOpenExternal,
  onOpenAccessSettings,
}: BrowserTabNoticeProps) {
  const { language, t } = useTranslation();
  if (tab.crashed) {
    return (
      <div className="browser-workbench-notice" role="alert" lang={language}>
        <div className="browser-workbench-notice-card">
          <Unplug className="browser-workbench-notice-icon" size={22} aria-hidden="true" />
          <h3>
            {tab.crashed === "clean-exit"
              ? t("browserWorkbench.tabNotice.crashedCleanExit")
              : t("browserWorkbench.tabNotice.crashed")}
          </h3>
          <p>{t("browserWorkbench.tabNotice.crashedBody", { reason: tab.crashed })}</p>
          <div className="browser-workbench-notice-actions">
            <button type="button" className="is-primary" onClick={onReloadCrashed}>
              <RotateCw size={14} aria-hidden="true" />
              {t("browserWorkbench.common.reload")}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (tab.blocked) {
    const { title, body } = describeBrowserBlock(t, tab.blocked.reason, tab.blocked.detail);
    const blockedUrl = tab.blocked.url;
    return (
      <div className="browser-workbench-notice" role="alert" lang={language}>
        <div className="browser-workbench-notice-card">
          <ShieldOff className="browser-workbench-notice-icon" size={22} aria-hidden="true" />
          <h3>{title}</h3>
          <p>{body}</p>
          <code className="browser-workbench-notice-url" title={blockedUrl}>
            {blockedUrl}
          </code>
          <div className="browser-workbench-notice-actions">
            {tab.blocked.reason === "local_preview" && (
              <button type="button" className="is-primary" onClick={onRetry}>
                {t("browserWorkbench.tabNotice.allowAndOpen")}
              </button>
            )}
            {tab.canGoBack && (
              <button type="button" onClick={onGoBack}>
                {t("browserWorkbench.tabNotice.goBack")}
              </button>
            )}
            {tab.blocked.reason === "policy" && onOpenAccessSettings && (
              <button type="button" onClick={onOpenAccessSettings}>
                {t("browserWorkbench.tabNotice.accessSettings")}
              </button>
            )}
            {isWebUrl(blockedUrl) && tab.blocked.reason !== "local_preview" && (
              <button type="button" onClick={() => onOpenExternal(blockedUrl)}>
                <ExternalLink size={14} aria-hidden="true" />
                {t("browserWorkbench.tabNotice.openInBrowser")}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (tab.loadError) {
    const failedUrl = tab.loadError.url;
    return (
      <div className="browser-workbench-notice" role="alert" lang={language}>
        <div className="browser-workbench-notice-card">
          <AlertTriangle className="browser-workbench-notice-icon" size={22} aria-hidden="true" />
          <h3>{t("browserWorkbench.tabNotice.loadErrorTitle")}</h3>
          <p>{tab.loadError.description}</p>
          <code className="browser-workbench-notice-url" title={failedUrl}>
            {failedUrl}
          </code>
          <div className="browser-workbench-notice-actions">
            <button type="button" className="is-primary" onClick={onRetry}>
              <RotateCw size={14} aria-hidden="true" />
              {t("browserWorkbench.tabNotice.tryAgain")}
            </button>
            {tab.canGoBack && (
              <button type="button" onClick={onGoBack}>
                {t("browserWorkbench.tabNotice.goBack")}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return null;
}
