import { useTranslation } from "../../i18n/useTranslation";
import { translate } from "../../i18n/catalog";
import { ListTodo, MessageCircle, Sparkles } from "lucide-react";
import type { InteractionModeSelection } from "../../../shared/interaction-mode";
import type { SupportedLanguage } from "../../i18n";

export function interactionModeLabel(
  selection: InteractionModeSelection,
  language: SupportedLanguage = "en",
): string {
  if (selection.mode === "chat") return translate(language, "conversationPanel.modePicker.ask");
  return selection.executionOverride === "plan"
    ? translate(language, "conversationPanel.modePicker.plan")
    : translate(language, "conversationPanel.modePicker.do");
}

export function InteractionModePicker({
  selection,
  onChange,
  open,
  onToggle,
}: {
  selection: InteractionModeSelection;
  onChange: (selection: InteractionModeSelection) => void;
  open: boolean;
  onToggle: () => void;
}) {
  const { language, t } = useTranslation();

  const isDo = selection.mode === "smart" && !selection.executionOverride;
  const isPlan = selection.mode === "smart" && selection.executionOverride === "plan";
  const isAsk = selection.mode === "chat";
  const Icon = isAsk ? MessageCircle : isPlan ? ListTodo : Sparkles;
  return (
    <>
      <button
        type="button"
        className="input-status-mode menu-tooltip-target"
        onClick={onToggle}
        title={t("conversationPanel.modePicker.appliesToNextMessage")}
        aria-haspopup="menu"
        aria-expanded={open}
        lang={language}
      >
        <Icon size={12} aria-hidden />
        {interactionModeLabel(selection, language)}
      </button>
      {open && (
        <div
          className="input-status-mode-dropdown"
          role="menu"
          aria-label={t("conversationPanel.modePicker.workMode")}
          lang={language}
        >
          <button
            type="button"
            role="menuitemradio"
            aria-checked={isDo}
            className={`input-status-mode-option ${isDo ? "active" : ""}`}
            title={t("conversationPanel.modePicker.doTitle")}
            onClick={() => onChange({ mode: "smart" })}
          >
            <Sparkles size={14} aria-hidden />
            {t("conversationPanel.modePicker.do")}
          </button>
          <button
            type="button"
            role="menuitemradio"
            aria-checked={isAsk}
            className={`input-status-mode-option ${isAsk ? "active" : ""}`}
            title={t("conversationPanel.modePicker.askTitle")}
            onClick={() => onChange({ mode: "chat" })}
          >
            <MessageCircle size={14} aria-hidden />
            {t("conversationPanel.modePicker.ask")}
          </button>
          <button
            type="button"
            role="menuitemradio"
            aria-checked={isPlan}
            className={`input-status-mode-option ${isPlan ? "active" : ""}`}
            title={t("conversationPanel.modePicker.planTitle")}
            onClick={() => onChange({ mode: "smart", executionOverride: "plan" })}
          >
            <ListTodo size={14} aria-hidden />
            {t("conversationPanel.modePicker.plan")}
          </button>
        </div>
      )}
    </>
  );
}
