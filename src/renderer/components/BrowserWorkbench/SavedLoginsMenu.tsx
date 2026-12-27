import { Fragment, useEffect, useRef, useState } from "react";
import { KeyRound } from "lucide-react";
import type {
  BrowserVaultCommand,
  BrowserVaultItem,
  BrowserVaultManagerStatus,
} from "../../../shared/browser-vault";
import { getLanguage } from "../../i18n";
import { translate, type CatalogStringKey } from "../../i18n/catalog";
import { useTranslation } from "../../i18n/useTranslation";

const detectionMessages: Record<
  NonNullable<BrowserVaultManagerStatus["detectionError"]>,
  CatalogStringKey
> = {
  permission_denied: "browserWorkbench.savedLogins.detectionPermissionDenied",
  timed_out: "browserWorkbench.savedLogins.detectionTimedOut",
  cli_failed: "browserWorkbench.savedLogins.detectionCliFailed",
};

/** 1Password's listing does not advertise whether an item has an authenticator. */
export function savedVerificationCodeCommand(item: BrowserVaultItem): BrowserVaultCommand | null {
  return item.kind === "login" &&
    (item.hasOtp === true || (item.source !== "local" && item.hasOtp !== false))
    ? { action: "enter_code", handle: item.id }
    : null;
}

export function SavedLoginsMenu({
  workspaceId,
  taskId,
  sessionId,
  currentUrl,
  onNotice,
}: {
  workspaceId?: string;
  taskId: string;
  sessionId: string;
  currentUrl: string;
  onNotice: (message: string) => void;
}) {
  const { language, t } = useTranslation();
  const [items, setItems] = useState<BrowserVaultItem[]>([]);
  const [sources, setSources] = useState<BrowserVaultManagerStatus[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    setOpen(false);
    setItems([]);
    setSources([]);
  }, [workspaceId, currentUrl, taskId, sessionId]);
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setBusy(true);
    void window.electronAPI
      .browserVaultCommand(taskId, { action: "list", session_id: sessionId })
      .then((result) => {
        if (!cancelled) {
          setItems(Array.isArray(result.items) ? (result.items as BrowserVaultItem[]) : []);
          setSources(
            Array.isArray(result.sources) ? (result.sources as BrowserVaultManagerStatus[]) : [],
          );
        }
      })
      .catch(() => {
        if (!cancelled) {
          onNotice(translate(getLanguage(), "browserWorkbench.savedLogins.loadFailed"));
        }
      })
      .finally(() => {
        if (!cancelled) setBusy(false);
      });
    const close = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener("pointerdown", close);
    return () => {
      cancelled = true;
      window.removeEventListener("pointerdown", close);
    };
  }, [open, taskId, sessionId]);
  if (!workspaceId || !/^https?:/i.test(currentUrl)) return null;
  const run = async (command: BrowserVaultCommand) => {
    setOpen(false);
    try {
      const result = await window.electronAPI.browserVaultCommand(taskId, {
        ...command,
        session_id: sessionId,
      });
      const languageAtEmit = getLanguage();
      onNotice(
        result.success
          ? command.action === "unlock"
            ? translate(languageAtEmit, "browserWorkbench.savedLogins.unlockedNotice")
            : command.action === "lock"
              ? translate(languageAtEmit, "browserWorkbench.savedLogins.lockedNotice")
              : translate(languageAtEmit, "browserWorkbench.savedLogins.actionComplete")
          : result.error === "user_declined"
            ? translate(languageAtEmit, "browserWorkbench.savedLogins.actionCancelled")
            : translate(languageAtEmit, "browserWorkbench.savedLogins.actionFailed"),
      );
    } catch {
      onNotice(translate(getLanguage(), "browserWorkbench.savedLogins.actionUnavailable"));
    }
  };
  return (
    <div className="browser-workbench-profile-menu" ref={rootRef} lang={language}>
      <button
        type="button"
        className="browser-workbench-icon-btn"
        title={t("browserWorkbench.savedLogins.title")}
        aria-label={t("browserWorkbench.savedLogins.title")}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <KeyRound size={16} strokeWidth={2.2} aria-hidden="true" />
      </button>
      {open && (
        <div className="browser-workbench-tab-menu browser-workbench-profile-popover" role="menu">
          <div className="browser-workbench-profile-heading">
            <strong>{t("browserWorkbench.savedLogins.title")}</strong>
            <span>{t("browserWorkbench.savedLogins.subtitle")}</span>
          </div>
          {busy && <span role="status">{t("browserWorkbench.savedLogins.loading")}</span>}
          {items.map((item) => {
            const codeCommand = savedVerificationCodeCommand(item);
            return (
              <Fragment key={item.id}>
                <button
                  type="button"
                  role="menuitem"
                  disabled={busy}
                  onClick={() => void run({ action: "fill", handle: item.id })}
                >
                  {item.kind === "login"
                    ? item.username || item.label
                    : item.kind === "payment"
                      ? item.label
                      : t("browserWorkbench.savedLogins.savedAddress")}{" "}
                  · {item.source}
                </button>
                {codeCommand && (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={busy}
                    onClick={() => void run(codeCommand)}
                  >
                    {t("browserWorkbench.savedLogins.verificationCodeFor", {
                      name: item.username || item.label,
                      source: item.source,
                    })}
                  </button>
                )}
              </Fragment>
            );
          })}
          <button
            type="button"
            role="menuitem"
            disabled={busy}
            onClick={() => void run({ action: "save_login" })}
          >
            {t("browserWorkbench.savedLogins.enterLogin")}
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={busy}
            onClick={() => void run({ action: "enter_code" })}
          >
            {t("browserWorkbench.savedLogins.enterCode")}
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={busy}
            onClick={() => void run({ action: "save_item", kind: "address" })}
          >
            {t("browserWorkbench.savedLogins.addAddress")}
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={busy}
            onClick={() => void run({ action: "save_item", kind: "payment" })}
          >
            {t("browserWorkbench.savedLogins.addPayment")}
          </button>
          {sources.map(
            ({ source, detectionError }) =>
              detectionError && (
                <span key={source} role="status">
                  {t("browserWorkbench.savedLogins.cliStatus", {
                    manager: source === "onepassword" ? "1Password" : "Bitwarden",
                    message: t(detectionMessages[detectionError]),
                  })}
                </span>
              ),
          )}
          {sources
            .filter((source) => source.installed)
            .map((source) => (
              <button
                type="button"
                role="menuitem"
                disabled={busy}
                key={source.source}
                onClick={() =>
                  void run({ action: source.unlocked ? "lock" : "unlock", source: source.source })
                }
              >
                {source.unlocked
                  ? t("browserWorkbench.common.lock")
                  : t("browserWorkbench.common.unlock")}{" "}
                {source.source === "onepassword" ? "1Password" : "Bitwarden"}
              </button>
            ))}
        </div>
      )}
    </div>
  );
}
