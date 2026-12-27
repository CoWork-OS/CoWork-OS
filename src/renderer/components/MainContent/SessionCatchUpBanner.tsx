import { useTranslation } from "../../i18n/useTranslation";
import { X } from "lucide-react";
import { conversationPanelCopy } from "../../i18n/conversation-panels";

/** "N new replies since you were last here", with a jump to the first and a close button. */
export function SessionCatchUpBanner({
  count,
  onJump,
  onDismiss,
}: {
  count: number;
  onJump: () => void;
  onDismiss: () => void;
}) {
  const { language, t } = useTranslation();
  const copy = conversationPanelCopy[language].catchUp;
  return (
    <div className="session-catch-up" role="status" lang={language}>
      <span className="session-catch-up-text">{copy.text(count)}</span>
      <button type="button" className="session-catch-up-jump" onClick={onJump}>
        {t("conversationPanel.catchUp.jumpToFirst")}
      </button>
      <button
        type="button"
        className="session-catch-up-close"
        aria-label={t("conversationPanel.catchUp.dismiss")}
        onClick={onDismiss}
      >
        <X size={13} aria-hidden="true" />
      </button>
    </div>
  );
}
