import { useTranslation } from "../i18n/useTranslation";
import { useModalDialog } from "./ModalDialog";
import { AlertTriangle, FolderOpen, Globe, ShieldAlert, Terminal } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "./FullAccessConfirmationDialog.css";

const ACKNOWLEDGEMENT_KEY = "cowork:full-access-confirmed:v1";
let confirmedThisSession = false;

export function hasConfirmedFullAccess(): boolean {
  try {
    return confirmedThisSession || window.localStorage.getItem(ACKNOWLEDGEMENT_KEY) === "true";
  } catch {
    return confirmedThisSession;
  }
}

export function confirmFullAccess(): void {
  confirmedThisSession = true;
  try {
    window.localStorage.setItem(ACKNOWLEDGEMENT_KEY, "true");
  } catch {
    // Keep the acknowledgement for this app session when storage is unavailable.
  }
}

export function FullAccessConfirmationDialog({
  onConfirm,
  onCancel,
}: {
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t, language } = useTranslation();
  const card = useRef<HTMLDivElement>(null);
  useModalDialog(card, onCancel);

  return (
    <div className="full-access-overlay" lang={language}>
      <div
        ref={card}
        tabIndex={-1}
        className="full-access-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="full-access-title"
        aria-describedby="full-access-description full-access-risk"
      >
        <div className="full-access-heading">
          <div className="full-access-heading-icon">
            <ShieldAlert size={24} aria-hidden="true" />
          </div>
          <div>
            <span className="full-access-eyebrow">{t("fullAccessConfirmation.eyebrow")}</span>
            <h2 id="full-access-title">{t("fullAccessConfirmation.title")}</h2>
          </div>
        </div>
        <p id="full-access-description">{t("fullAccessConfirmation.description")}</p>
        <div className="full-access-capabilities">
          <div>
            <span className="full-access-capability-icon">
              <FolderOpen size={20} aria-hidden="true" />
            </span>
            <section>
              <strong>{t("fullAccessConfirmation.filesTitle")}</strong>
              <p>{t("fullAccessConfirmation.filesDescription")}</p>
            </section>
          </div>
          <div>
            <span className="full-access-capability-icon">
              <Terminal size={20} aria-hidden="true" />
            </span>
            <section>
              <strong>{t("fullAccessConfirmation.terminalTitle")}</strong>
              <p>{t("fullAccessConfirmation.terminalDescription")}</p>
            </section>
          </div>
          <div>
            <span className="full-access-capability-icon">
              <Globe size={20} aria-hidden="true" />
            </span>
            <section>
              <strong>{t("fullAccessConfirmation.internetTitle")}</strong>
              <p>{t("fullAccessConfirmation.internetDescription")}</p>
            </section>
          </div>
        </div>
        <p id="full-access-risk">{t("fullAccessConfirmation.risk")}</p>
        <div className="full-access-actions">
          <button type="button" onClick={onCancel}>
            {t("fullAccessConfirmation.cancel")}
          </button>
          <button type="button" className="full-access-confirm" onClick={onConfirm}>
            <AlertTriangle size={16} aria-hidden="true" /> {t("fullAccessConfirmation.confirm")}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Require one explicit acknowledgement before applying a Full access selection. */
export function useFullAccessConfirmation() {
  const [pending, setPending] = useState<(() => void) | null>(null);
  const request = useCallback((fullAccess: boolean, apply: () => void) => {
    if (!fullAccess || hasConfirmedFullAccess()) apply();
    else setPending(() => apply);
  }, []);
  const cancel = useCallback(() => setPending(null), []);
  const confirm = useCallback(() => {
    if (!pending) return;
    confirmFullAccess();
    setPending(null);
    pending();
  }, [pending]);
  const dialog = pending
    ? createPortal(
        <FullAccessConfirmationDialog onConfirm={confirm} onCancel={cancel} />,
        document.body,
      )
    : null;
  return { request, dialog };
}
