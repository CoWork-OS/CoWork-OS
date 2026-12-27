import type { InteractionModeSelection } from "../../../shared/interaction-mode";
import { useTranslation } from "../../i18n/useTranslation";

interface CalmModeToggleProps {
  selection: InteractionModeSelection;
  onChange: (selection: InteractionModeSelection) => void;
  disabled?: boolean;
}

/**
 * Two-way switch between conversation-only help ("Ask") and task work ("Do").
 * "Do" keeps any execution override the user already picked through the
 * advanced mode menu.
 */
export function CalmModeToggle({ selection, onChange, disabled }: CalmModeToggleProps) {
  const { t, language } = useTranslation();
  const isAsk = selection.mode === "chat";
  return (
    <div
      className="calm-segmented calm-mode-toggle"
      role="radiogroup"
      aria-label={t("conversationPanel.modePicker.workMode")}
      lang={language}
    >
      <button
        type="button"
        role="radio"
        aria-checked={isAsk}
        className={isAsk ? "active" : ""}
        disabled={disabled}
        onClick={() => onChange({ mode: "chat" })}
        title={t("conversationPanel.modePicker.askTitle")}
      >
        {t("conversationPanel.modePicker.ask")}
      </button>
      <button
        type="button"
        role="radio"
        aria-checked={!isAsk}
        className={!isAsk ? "active" : ""}
        disabled={disabled}
        onClick={() => {
          if (isAsk) onChange({ mode: "smart" });
        }}
        title={t("conversationPanel.modePicker.doTitle")}
      >
        {t("conversationPanel.modePicker.do")}
      </button>
    </div>
  );
}
