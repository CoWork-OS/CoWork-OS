import { useTranslation } from "../../i18n/useTranslation";

/** At the top of a temporary session: it keeps no memory and is deleted once you leave it. */
export function TemporarySessionBadge() {
  const { language, t } = useTranslation();

  return (
    <div className="temporary-session-badge" role="note" lang={language}>
      <span className="temporary-session-badge-dot" aria-hidden="true" />
      {t("conversationPanel.temporaryBadge.text")}
    </div>
  );
}
