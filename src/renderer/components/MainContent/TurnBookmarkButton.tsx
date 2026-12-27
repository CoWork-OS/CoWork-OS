import { useTranslation } from "../../i18n/useTranslation";
import { Bookmark, BookmarkCheck } from "lucide-react";

/** On your message: bookmark this turn, to jump back to it from the session's "…" menu. */
export function TurnBookmarkButton({
  active,
  onToggle,
}: {
  active: boolean;
  onToggle: () => void;
}) {
  const { language, t } = useTranslation();

  const label = active
    ? t("conversationPanel.bookmark.remove")
    : t("conversationPanel.bookmark.add");
  return (
    <button
      type="button"
      className={`message-action-btn turn-bookmark-btn${active ? " active" : ""}`}
      aria-label={label}
      aria-pressed={active}
      title={label}
      lang={language}
      onClick={onToggle}
    >
      {active ? (
        <BookmarkCheck size={14} aria-hidden="true" />
      ) : (
        <Bookmark size={14} aria-hidden="true" />
      )}
    </button>
  );
}
