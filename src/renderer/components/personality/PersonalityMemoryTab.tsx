import "../memory/memory-knowledge.css";
import { renderRichTemplate } from "../../i18n/renderRichTemplate";
import { useTranslation } from "../../i18n/useTranslation";

interface PersonalityMemoryTabProps {
  /** Opens Settings > Memory on its "What CoWork knows" tab. */
  onOpenMemoryHub?: () => void;
}

/**
 * Facts about the user are edited in one place: Memory Hub > What CoWork knows, which
 * shows every fact with its source, scope and history. This tab points there instead of
 * keeping a second editor over the legacy profile store.
 */
export function PersonalityMemoryTab({ onOpenMemoryHub }: PersonalityMemoryTabProps) {
  const { t, language } = useTranslation();
  return (
    <div
      className="personality-memory-tab settings-section memory-personality-redirect"
      lang={language}
    >
      <h3>{t("settings.personality.memory.heading")}</h3>
      <p className="settings-description">
        {renderRichTemplate(t("settings.personality.memory.description"), {
          path: <strong>{t("settings.personality.memory.path")}</strong>,
        })}
      </p>
      {onOpenMemoryHub ? (
        <button type="button" className="button-primary" onClick={onOpenMemoryHub}>
          {t("settings.personality.memory.openButton")}
        </button>
      ) : (
        <p className="settings-form-hint">{t("settings.personality.memory.fallbackHint")}</p>
      )}
    </div>
  );
}
