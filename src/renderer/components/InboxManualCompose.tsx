import { useState } from "react";
import { Send, X } from "lucide-react";
import { useTranslation } from "../i18n/useTranslation";

export type ManualComposeMode = "reply" | "reply_all" | "forward";
export interface ManualComposeDraft {
  mode: ManualComposeMode;
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  body: string;
}

export function splitMailboxRecipients(value: string): string[] {
  return value
    .split(/[,\n;]/)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

/** Keep keystrokes local to the form instead of reconciling the mailbox and reader. */
export function InboxManualCompose({
  initialDraft,
  busy,
  onModeChange,
  onClose,
  onSend,
}: {
  initialDraft: ManualComposeDraft;
  busy: boolean;
  onModeChange: (mode: ManualComposeMode) => void;
  onClose: () => void;
  onSend: (draft: ManualComposeDraft) => void;
}) {
  const { t, language } = useTranslation();
  const [draft, setDraft] = useState(initialDraft);
  const update = (field: keyof Omit<ManualComposeDraft, "mode">, value: string) =>
    setDraft((current) => ({ ...current, [field]: value }));
  const canSend =
    !busy &&
    Boolean(draft.body.trim()) &&
    splitMailboxRecipients(draft.to).length +
      splitMailboxRecipients(draft.cc).length +
      splitMailboxRecipients(draft.bcc).length >
      0;
  const modeLabel = (mode: ManualComposeMode): string =>
    mode === "reply_all"
      ? t("inbox.compose.replyAll")
      : mode === "forward"
        ? t("inbox.compose.forward")
        : t("inbox.compose.reply");
  return (
    <div className="ibx-compose" aria-busy={busy} lang={language}>
      <div className="ibx-compose-head">
        <div className="ibx-segmented" role="group" aria-label={t("inbox.compose.modeAria")}>
          {(["reply", "reply_all", "forward"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={draft.mode === mode}
              disabled={busy}
              onClick={() => onModeChange(mode)}
            >
              {modeLabel(mode)}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="ibx-icon-btn"
          aria-label={t("inbox.common.close")}
          title={t("inbox.common.close")}
          disabled={busy}
          onClick={onClose}
        >
          <X size={14} />
        </button>
      </div>
      <label className="ibx-compose-field">
        <span>{t("inbox.compose.to")}</span>
        <input
          aria-label={t("inbox.compose.to")}
          value={draft.to}
          readOnly={busy}
          onChange={(event) => update("to", event.target.value)}
        />
      </label>
      <div className="ibx-compose-split">
        <label className="ibx-compose-field">
          <span>{t("inbox.compose.cc")}</span>
          <input
            aria-label={t("inbox.compose.cc")}
            value={draft.cc}
            readOnly={busy}
            onChange={(event) => update("cc", event.target.value)}
          />
        </label>
        <label className="ibx-compose-field">
          <span>{t("inbox.compose.bcc")}</span>
          <input
            aria-label={t("inbox.compose.bcc")}
            value={draft.bcc}
            readOnly={busy}
            onChange={(event) => update("bcc", event.target.value)}
          />
        </label>
      </div>
      <label className="ibx-compose-field">
        <span>{t("inbox.compose.subject")}</span>
        <input
          aria-label={t("inbox.compose.subject")}
          value={draft.subject}
          readOnly={busy}
          onChange={(event) => update("subject", event.target.value)}
        />
      </label>
      <textarea
        aria-label={t("inbox.compose.messageAria")}
        placeholder={t("inbox.compose.bodyPlaceholder")}
        className={draft.mode === "forward" ? "is-tall" : undefined}
        value={draft.body}
        readOnly={busy}
        onChange={(event) => update("body", event.target.value)}
      />
      <div className="ibx-compose-foot">
        <div className="ibx-compose-foot-actions">
          <button
            type="button"
            className="ibx-btn ibx-btn--ghost"
            disabled={busy}
            onClick={onClose}
          >
            {t("inbox.common.cancel")}
          </button>
          <button
            type="button"
            className="ibx-btn ibx-btn--primary"
            disabled={!canSend}
            onClick={() => onSend(draft)}
          >
            <Send size={13} />
            {draft.mode === "forward" ? t("inbox.compose.forward") : t("inbox.common.send")}
          </button>
        </div>
      </div>
    </div>
  );
}
