import { useEffect, useRef, useState } from "react";
import { UserRound } from "lucide-react";
import { getLanguage } from "../../i18n";
import { translate, type CatalogStringKey } from "../../i18n/catalog";
import { useTranslation } from "../../i18n/useTranslation";

type BrowserDataType = "cookies" | "cache" | "storage" | "history";

const RANGES: Array<{ labelKey: CatalogStringKey; ms: number }> = [
  { labelKey: "browserWorkbench.profileMenu.rangeLastHour", ms: 60 * 60_000 },
  { labelKey: "browserWorkbench.profileMenu.rangeLast24Hours", ms: 24 * 60 * 60_000 },
  { labelKey: "browserWorkbench.profileMenu.rangeLast7Days", ms: 7 * 24 * 60 * 60_000 },
  { labelKey: "browserWorkbench.profileMenu.rangeAllTime", ms: 0 },
];

/**
 * The workspace's browser profile: clear browsing data, sign out of all sites,
 * open the page in the system browser, Settings > Browser.
 */
export function ProfileMenu({
  workspaceId,
  currentUrl,
  onOpenExternal,
  onOpenSettings,
  onNotice,
}: {
  workspaceId?: string;
  currentUrl: string;
  onOpenExternal: (url: string) => void;
  onOpenSettings?: () => void;
  onNotice: (message: string) => void;
}) {
  const { language, t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [types, setTypes] = useState<Record<BrowserDataType, boolean>>({
    history: true,
    cookies: false,
    cache: true,
    storage: false,
  });
  const [range, setRange] = useState(RANGES[3].ms);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const siteOrigin = (() => {
    try {
      const url = new URL(currentUrl);
      return /^https?:$/.test(url.protocol) ? url.origin : null;
    } catch {
      return null;
    }
  })();
  // Electron reports an undecided permission as "denied" to pages, so a site that
  // checks before asking never asks: notifications can be allowed here instead.
  const [notifications, setNotifications] = useState<"ask" | "allow" | "block">("ask");
  useEffect(() => {
    if (!open || !workspaceId || !siteOrigin) return;
    let cancelled = false;
    void window.electronAPI
      .listBrowserSitePermissions?.({ workspaceId })
      .then((entries) => {
        if (cancelled) return;
        const entry = (entries || []).find(
          (candidate) =>
            candidate.origin === siteOrigin && candidate.permission === "notifications",
        );
        setNotifications(
          entry?.decision === "allow" || entry?.decision === "block" ? entry.decision : "ask",
        );
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [open, siteOrigin, workspaceId]);
  const updateNotifications = (value: "ask" | "allow" | "block") => {
    if (!workspaceId || !siteOrigin) return;
    setNotifications(value);
    const request =
      value === "ask"
        ? window.electronAPI.resetBrowserSitePermission?.({
            workspaceId,
            origin: siteOrigin,
            permission: "notifications",
          })
        : window.electronAPI.setBrowserSitePermission?.({
            workspaceId,
            origin: siteOrigin,
            permission: "notifications",
            decision: value,
          });
    void request
      ?.then(() => onNotice(translate(getLanguage(), "browserWorkbench.profileMenu.reloadNotice")))
      .catch(() => undefined);
  };

  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
        setClearing(false);
      }
    };
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [open]);

  const clearData = async (selected: BrowserDataType[], since?: number) => {
    if (!workspaceId || selected.length === 0) return;
    const result = await window.electronAPI
      .clearBrowserData?.({ workspaceId, types: selected, since })
      .catch(() => null);
    onNotice(
      result?.success
        ? translate(getLanguage(), "browserWorkbench.profileMenu.dataCleared")
        : translate(getLanguage(), "browserWorkbench.profileMenu.clearFailed"),
    );
    setOpen(false);
    setClearing(false);
  };

  return (
    <div className="browser-workbench-profile-menu" ref={rootRef} lang={language}>
      <button
        type="button"
        className="browser-workbench-icon-btn"
        title={t("browserWorkbench.profileMenu.title")}
        aria-label={t("browserWorkbench.profileMenu.title")}
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <UserRound size={16} strokeWidth={2.2} aria-hidden="true" />
      </button>
      {open && (
        <div className="browser-workbench-tab-menu browser-workbench-profile-popover" role="menu">
          <div className="browser-workbench-profile-heading">
            <strong>{t("browserWorkbench.profileMenu.heading")}</strong>
            <span>{t("browserWorkbench.profileMenu.description")}</span>
          </div>
          {clearing ? (
            <div className="browser-workbench-clear-data">
              {(Object.keys(types) as BrowserDataType[]).map((type) => (
                <label key={type}>
                  <input
                    type="checkbox"
                    checked={types[type]}
                    onChange={(event) =>
                      setTypes((current) => ({ ...current, [type]: event.target.checked }))
                    }
                  />
                  {type === "history"
                    ? t("browserWorkbench.profileMenu.typeHistory")
                    : type === "cookies"
                      ? t("browserWorkbench.profileMenu.typeCookies")
                      : type === "cache"
                        ? t("browserWorkbench.profileMenu.typeCache")
                        : t("browserWorkbench.profileMenu.typeStorage")}
                </label>
              ))}
              <label>
                {t("browserWorkbench.profileMenu.timeRange")}
                <select value={range} onChange={(event) => setRange(Number(event.target.value))}>
                  {RANGES.map((entry) => (
                    <option key={entry.labelKey} value={entry.ms}>
                      {t(entry.labelKey)}
                    </option>
                  ))}
                </select>
              </label>
              {range ? (
                <span className="browser-workbench-clear-data-note">
                  {t("browserWorkbench.profileMenu.clearNote")}
                </span>
              ) : null}
              <div className="browser-workbench-notice-actions">
                <button type="button" onClick={() => setClearing(false)}>
                  {t("browserWorkbench.common.cancel")}
                </button>
                <button
                  type="button"
                  className="is-primary"
                  onClick={() =>
                    void clearData(
                      (Object.keys(types) as BrowserDataType[]).filter((type) => types[type]),
                      range ? Date.now() - range : undefined,
                    )
                  }
                >
                  {t("browserWorkbench.profileMenu.clearData")}
                </button>
              </div>
            </div>
          ) : (
            <>
              {siteOrigin && workspaceId && (
                <label className="browser-workbench-site-setting">
                  {t("browserWorkbench.profileMenu.notificationsFrom", {
                    host: new URL(siteOrigin).host,
                  })}
                  <select
                    value={notifications}
                    onChange={(event) =>
                      updateNotifications(event.target.value as "ask" | "allow" | "block")
                    }
                  >
                    <option value="ask">{t("browserWorkbench.common.ask")}</option>
                    <option value="allow">{t("browserWorkbench.common.allow")}</option>
                    <option value="block">{t("browserWorkbench.common.block")}</option>
                  </select>
                </label>
              )}
              <button type="button" role="menuitem" onClick={() => setClearing(true)}>
                {t("browserWorkbench.profileMenu.clearBrowsingData")}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  if (
                    window.confirm(
                      translate(getLanguage(), "browserWorkbench.profileMenu.signOutConfirm"),
                    )
                  ) {
                    void clearData(["cookies", "storage"]);
                  }
                }}
              >
                {t("browserWorkbench.profileMenu.signOutAll")}
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={!/^https?:/i.test(currentUrl)}
                onClick={() => {
                  onOpenExternal(currentUrl);
                  setOpen(false);
                }}
              >
                {t("browserWorkbench.profileMenu.openSystemBrowser")}
              </button>
              {onOpenSettings && (
                <>
                  <div className="browser-workbench-tab-menu-separator" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onOpenSettings();
                      setOpen(false);
                    }}
                  >
                    {t("browserWorkbench.profileMenu.browserSettings")}
                  </button>
                </>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
