import type { BrowserCookieJarListing, BrowserVaultItem } from "../../shared/browser-vault";
import { useCallback, useEffect, useState } from "react";
import { Cookie, KeyRound, Trash2 } from "lucide-react";
import type { BrowserImportableBrowser, BrowserImportPrepareResult } from "../../electron/preload";
import { getLanguage } from "../i18n";
import { translate } from "../i18n/catalog";
import { renderRichTemplate } from "../i18n/renderRichTemplate";
import { useTranslation } from "../i18n/useTranslation";

type Staged = Extract<BrowserImportPrepareResult, { success: true }>;

/**
 * Settings > Browser: bring cookies and saved logins in from another browser or a CSV file,
 * and cookies from a cookies.txt file (saved encrypted for Camofox, the in-app browser, or both).
 */
export function BrowserImportPanel({
  workspaceId,
  onNotice,
}: {
  workspaceId: string;
  onNotice: (message: string) => void;
}) {
  const { language, t } = useTranslation();
  const [browsers, setBrowsers] = useState<BrowserImportableBrowser[]>([]);
  const [canStore, setCanStore] = useState(true);
  const [browserId, setBrowserId] = useState("");
  const [profileId, setProfileId] = useState("");
  const [cookies, setCookies] = useState(true);
  const [passwords, setPasswords] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [staged, setStaged] = useState<Staged | null>(null);
  const [fileToken, setFileToken] = useState("");
  const [fileHoldsCookies, setFileHoldsCookies] = useState(false);
  const [logins, setLogins] = useState<BrowserVaultItem[]>([]);
  const [jars, setJars] = useState<BrowserCookieJarListing[]>([]);
  const [saveJar, setSaveJar] = useState(true);
  const [applyJar, setApplyJar] = useState(false);

  const api = window.electronAPI;
  const selected = browsers.find((browser) => browser.id === browserId);

  const loadLogins = useCallback(async () => {
    if (!workspaceId) return;
    const result = await api.listBrowserLogins?.({ workspaceId });
    setLogins(
      result?.items ??
        (result?.logins ?? []).map((login) => ({
          ...login,
          kind: "login",
          label: login.username,
          allowedOrigins: [login.origin],
          source: "local",
        })),
    );
    setJars(result?.cookieJars ?? []);
  }, [api, workspaceId]);

  useEffect(() => {
    let live = true;
    void api.browserImportDetect?.().then((result) => {
      if (!live || !result) return;
      setBrowsers(result.browsers);
      setCanStore(result.canStorePasswords);
      const first = result.browsers[0];
      if (first) {
        setBrowserId(first.id);
        setProfileId(first.profiles[0]?.id ?? "");
      }
    });
    return () => {
      live = false;
    };
  }, [api]);

  useEffect(() => {
    void loadLogins();
  }, [loadLogins]);

  // A prepared import is abandoned when this panel goes away.
  useEffect(() => {
    return () => {
      if (staged) void api.browserImportCancel?.({ token: staged.token });
    };
  }, [api, staged]);

  const prepare = async (request: Parameters<typeof api.browserImportPrepare>[0]) => {
    setBusy(true);
    setError("");
    try {
      const result = await api.browserImportPrepare(request);
      if (result.success) {
        setStaged(result);
      } else if (result.code !== "cancelled") {
        setError(result.error);
      }
    } finally {
      setBusy(false);
    }
  };

  const commit = async () => {
    if (!staged) return;
    setBusy(true);
    setError("");
    const token = staged.token;
    const cookiesFile = staged.kind === "cookies_txt";
    try {
      const result = await api.browserImportCommit({
        workspaceId,
        token,
        cookies: cookies || staged.logins === 0,
        passwords: passwords || staged.cookies === 0,
        ...(cookiesFile ? { saveToVault: saveJar && canStore, applyToBrowser: applyJar } : {}),
      });
      setStaged(null);
      if (!result.success) {
        if (result.code !== "cancelled") setError(result.error);
        return;
      }
      const languageAtEmit = getLanguage();
      if (cookiesFile) {
        onNotice(
          [
            result.cookiesSaved > 0
              ? translate(languageAtEmit, "browserWorkbench.import.noticeSavedCookies", {
                  count: result.cookiesSaved,
                })
              : "",
            result.cookies > 0
              ? translate(languageAtEmit, "browserWorkbench.import.noticeAddedCookies", {
                  count: result.cookies,
                })
              : "",
          ]
            .filter(Boolean)
            .join(". ") || translate(languageAtEmit, "browserWorkbench.import.noticeNoneImported"),
        );
      } else {
        const parts = [
          result.logins + result.loginsUpdated > 0
            ? translate(languageAtEmit, "browserWorkbench.import.savedLoginsCount", {
                count: result.logins + result.loginsUpdated,
              })
            : "",
          result.cookies > 0
            ? translate(languageAtEmit, "browserWorkbench.import.cookiesCount", {
                count: result.cookies,
              })
            : "",
        ].filter(Boolean);
        onNotice(
          parts.length === 0
            ? translate(languageAtEmit, "browserWorkbench.import.noticeImportedNothing")
            : translate(languageAtEmit, "browserWorkbench.import.noticeImported", {
                items:
                  parts.length > 1
                    ? translate(languageAtEmit, "browserWorkbench.import.joinTwo", {
                        first: parts[0],
                        second: parts[1],
                      })
                    : parts[0],
              }),
        );
      }
      void loadLogins();
      if (result.canDeleteFile) {
        setFileToken(token);
        setFileHoldsCookies(cookiesFile);
      }
    } finally {
      setBusy(false);
    }
  };

  const cancel = () => {
    if (staged) void api.browserImportCancel?.({ token: staged.token });
    setStaged(null);
  };

  const stagedCounts: string[] = [];
  if (staged) {
    if (staged.logins > 0) {
      stagedCounts.push(t("browserWorkbench.import.savedLoginsCount", { count: staged.logins }));
    }
    if (staged.cookies > 0) {
      stagedCounts.push(t("browserWorkbench.import.cookiesCount", { count: staged.cookies }));
    }
  }
  const stagedDetails =
    stagedCounts.length > 1
      ? t("browserWorkbench.import.joinTwo", {
          first: stagedCounts[0],
          second: stagedCounts[1],
        })
      : (stagedCounts[0] ?? "");

  return (
    <div className="settings-field" lang={language}>
      <label>{t("browserWorkbench.import.heading")}</label>
      <p className="settings-description">{t("browserWorkbench.import.description")}</p>

      {!staged && (
        <>
          {browsers.length > 0 && (
            <div className="browser-settings-row">
              <select
                aria-label={t("browserWorkbench.import.browserAria")}
                value={browserId}
                onChange={(event) => {
                  const next = browsers.find((browser) => browser.id === event.target.value);
                  setBrowserId(event.target.value);
                  setProfileId(next?.profiles[0]?.id ?? "");
                }}
              >
                {browsers.map((browser) => (
                  <option key={browser.id} value={browser.id}>
                    {browser.name}
                  </option>
                ))}
              </select>
              {selected && selected.profiles.length > 1 && (
                <select
                  aria-label={t("browserWorkbench.import.profileAria")}
                  value={profileId}
                  onChange={(event) => setProfileId(event.target.value)}
                >
                  {selected.profiles.map((profile) => (
                    <option key={profile.id} value={profile.id}>
                      {profile.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}
          {browsers.length > 0 && (
            <div className="browser-settings-row">
              <label>
                <input
                  type="checkbox"
                  checked={cookies}
                  onChange={(event) => setCookies(event.target.checked)}
                />{" "}
                {t("browserWorkbench.import.cookies")}
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={passwords && canStore && selected?.kind !== "firefox"}
                  disabled={!canStore || selected?.kind === "firefox"}
                  onChange={(event) => setPasswords(event.target.checked)}
                />{" "}
                {t("browserWorkbench.import.savedLogins")}
              </label>
              <button
                type="button"
                className="settings-button small"
                disabled={busy || !workspaceId || !selected || (!cookies && !passwords)}
                onClick={() =>
                  void prepare({
                    workspaceId,
                    kind: "browser",
                    browserId,
                    profileId,
                    cookies,
                    passwords: passwords && canStore && selected?.kind !== "firefox",
                  })
                }
              >
                {busy ? t("browserWorkbench.import.reading") : t("browserWorkbench.import.review")}
              </button>
            </div>
          )}
          {browsers.length === 0 && (
            <p className="settings-description">{t("browserWorkbench.import.noBrowsers")}</p>
          )}
          <div className="browser-settings-row">
            <button
              type="button"
              className="settings-button small"
              disabled={busy || !workspaceId || !canStore}
              onClick={() => void prepare({ workspaceId, kind: "csv" })}
            >
              {t("browserWorkbench.import.importCsv")}
            </button>
            <button
              type="button"
              className="settings-button small"
              disabled={busy || !workspaceId}
              onClick={() => {
                setSaveJar(true);
                setApplyJar(false);
                void prepare({ workspaceId, kind: "cookies_txt" });
              }}
            >
              {t("browserWorkbench.import.importCookiesTxt")}
            </button>
          </div>
          {!canStore && (
            <p className="settings-description">{t("browserWorkbench.import.noSecureStorage")}</p>
          )}
          {selected?.kind === "firefox" && (
            <p className="settings-description">{t("browserWorkbench.import.firefox")}</p>
          )}
        </>
      )}

      {staged && (
        <div className="browser-import-review">
          <p>
            {renderRichTemplate(t("browserWorkbench.import.ready"), {
              source: <strong>{staged.source}</strong>,
              details: stagedDetails,
            })}
          </p>
          {staged.sampleSites.length > 0 && (
            <p className="settings-description">
              {t("browserWorkbench.import.including", {
                sites: staged.sampleSites.join(", "),
                more:
                  staged.logins + staged.cookies > staged.sampleSites.length
                    ? ` ${t("browserWorkbench.import.andMore")}`
                    : "",
              })}
            </p>
          )}
          {staged.kind === "cookies_txt" && (
            <div className="browser-settings-row">
              <label>
                <input
                  type="checkbox"
                  checked={saveJar && canStore}
                  disabled={!canStore}
                  onChange={(event) => setSaveJar(event.target.checked)}
                />{" "}
                {t("browserWorkbench.import.saveEncrypted")}
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={applyJar}
                  onChange={(event) => setApplyJar(event.target.checked)}
                />{" "}
                {t("browserWorkbench.import.alsoSignIn")}
              </label>
            </div>
          )}
          <div className="browser-settings-row">
            <button
              type="button"
              className="settings-button small"
              disabled={
                busy || (staged.kind === "cookies_txt" && !(saveJar && canStore) && !applyJar)
              }
              onClick={() => void commit()}
            >
              {t("browserWorkbench.import.import")}
            </button>
            <button type="button" className="settings-button small" onClick={cancel}>
              {t("browserWorkbench.common.cancel")}
            </button>
          </div>
        </div>
      )}

      {fileToken && (
        <div className="browser-import-review">
          <p>
            {fileHoldsCookies
              ? t("browserWorkbench.import.cookiesFilePlain")
              : t("browserWorkbench.import.passwordFilePlain")}
          </p>
          <div className="browser-settings-row">
            <button
              type="button"
              className="settings-button small"
              onClick={() =>
                void api.browserImportDeleteFile?.({ token: fileToken }).then((result) => {
                  setFileToken("");
                  if (result?.deleted)
                    onNotice(
                      translate(
                        getLanguage(),
                        fileHoldsCookies
                          ? "browserWorkbench.import.cookiesFileDeleted"
                          : "browserWorkbench.import.passwordFileDeleted",
                      ),
                    );
                })
              }
            >
              {t("browserWorkbench.import.deleteFile")}
            </button>
            <button
              type="button"
              className="settings-button small"
              onClick={() => setFileToken("")}
            >
              {t("browserWorkbench.import.keepIt")}
            </button>
          </div>
        </div>
      )}

      {error && (
        <p className="settings-description" role="alert">
          {error}
        </p>
      )}

      {logins.length > 0 && (
        <div className="browser-saved-logins">
          <label>
            {t("browserWorkbench.import.savedPasswordsHeading", { count: logins.length })}
          </label>
          <ul className="browser-settings-list">
            {logins.slice(0, 200).map((login) => (
              <li key={login.id}>
                <KeyRound size={13} aria-hidden="true" />
                <span>
                  {new URL(login.origin).host}
                  {login.kind !== "login"
                    ? ` · ${
                        login.kind === "payment"
                          ? t("browserWorkbench.import.paymentCard")
                          : t("browserWorkbench.import.address")
                      }`
                    : login.username
                      ? ` · ${login.username}`
                      : ""}
                </span>
                <button
                  type="button"
                  aria-label={t("browserWorkbench.import.removeSaved", {
                    kind: login.kind,
                    origin: login.origin,
                  })}
                  onClick={() =>
                    void api.removeBrowserLogin?.({ workspaceId, id: login.id }).then(loadLogins)
                  }
                >
                  <Trash2 size={13} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {jars.length > 0 && (
        <div className="browser-saved-logins">
          <label>{t("browserWorkbench.import.savedCookiesCamofox", { count: jars.length })}</label>
          <ul className="browser-settings-list">
            {jars.map((jar) => (
              <li key={jar.id}>
                <Cookie size={13} aria-hidden="true" />
                <span className="browser-settings-list-main">
                  <strong>{jar.label}</strong>
                  <span>
                    {t("browserWorkbench.import.jarMeta", {
                      counts:
                        jar.cookies === 1
                          ? t("browserWorkbench.import.cookieCountOne", { count: jar.cookies })
                          : t("browserWorkbench.import.cookieCountMany", { count: jar.cookies }),
                      sites: jar.sites.slice(0, 3).join(", "),
                      more: jar.sites.length > 3 ? ` ${t("browserWorkbench.import.andMore")}` : "",
                      date: new Date(jar.createdAt).toLocaleDateString(),
                    })}
                  </span>
                </span>
                <button
                  type="button"
                  aria-label={t("browserWorkbench.import.removeJar", { label: jar.label })}
                  onClick={() =>
                    void api.removeBrowserCookieJar?.({ workspaceId, id: jar.id }).then(loadLogins)
                  }
                >
                  <Trash2 size={13} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {logins.length + jars.length > 0 && (
        <div className="browser-saved-logins">
          <button
            type="button"
            className="settings-button small"
            onClick={() => void api.clearBrowserLogins?.({ workspaceId }).then(loadLogins)}
          >
            {t("browserWorkbench.import.removeAll")}
          </button>
        </div>
      )}
    </div>
  );
}
