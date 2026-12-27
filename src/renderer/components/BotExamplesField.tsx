import { useState } from "react";
import { FileUp, LoaderCircle, Plus, X } from "lucide-react";
import { getLanguage } from "../i18n";
import { translate } from "../i18n/catalog";
import { useTranslation } from "../i18n/useTranslation";
import {
  BOT_EXAMPLES_MAX,
  BOT_EXAMPLES_SUGGESTED,
  BOT_EXAMPLE_MAX_NOTE_LENGTH,
  BOT_EXAMPLE_MAX_TEXT_LENGTH,
  BOT_EXAMPLE_MAX_TITLE_LENGTH,
  type BotExampleDraft,
} from "../../shared/bot-examples";
import "./bot-examples-field.css";

let draftCounter = 0;
/** A local id for a new example; the store swaps it for a permanent one when saved. */
export function newBotExampleDraftId(): string {
  draftCounter += 1;
  return `new-${Date.now().toString(36)}-${draftCounter}`;
}

/** Drafts worth saving: those with text. */
export function savableBotExamples(examples: readonly BotExampleDraft[]): BotExampleDraft[] {
  return examples.filter((example) => example.text.trim().length > 0);
}

export interface BotExamplesFieldProps {
  examples: BotExampleDraft[];
  onChange: (examples: BotExampleDraft[]) => void;
  disabled?: boolean;
}

/** "Examples to match": finished work the bot's tasks should look like. */
export function BotExamplesField({ examples, onChange, disabled = false }: BotExamplesFieldProps) {
  const { t, language } = useTranslation();
  const [importing, setImporting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const full = examples.length >= BOT_EXAMPLES_MAX;
  const canImport = typeof window.electronAPI?.importBotExample === "function";

  const update = (index: number, patch: Partial<BotExampleDraft>) =>
    onChange(examples.map((example, i) => (i === index ? { ...example, ...patch } : example)));

  const add = (draft: Omit<BotExampleDraft, "id">) => {
    if (full) return;
    onChange([...examples, { ...draft, id: newBotExampleDraftId() }]);
  };

  const importFile = async () => {
    if (full || importing || !canImport) return;
    setImporting(true);
    setNotice(null);
    try {
      const result = await window.electronAPI.importBotExample();
      if (result.error) setNotice(result.error);
      else if (result.draft) {
        add(result.draft);
        if (result.truncated) {
          setNotice(
            translate(getLanguage(), "bots.examples.keptFirst", {
              max: BOT_EXAMPLE_MAX_TEXT_LENGTH.toLocaleString(),
            }),
          );
        }
      }
    } catch (cause) {
      setNotice(
        cause instanceof Error
          ? cause.message
          : translate(getLanguage(), "bots.examples.importFailed"),
      );
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="bot-form-field bot-examples-field" lang={language}>
      <span id="bot-examples-label">
        {t("bots.examples.heading")} <small>{t("bots.common.optional")}</small>
      </span>
      <small className="bot-form-hint">
        {t("bots.examples.hint", { count: BOT_EXAMPLES_SUGGESTED })}
      </small>
      {examples.length > 0 ? (
        <ol className="bot-examples-list" aria-labelledby="bot-examples-label">
          {examples.map((example, index) => (
            <li key={example.id ?? index} className="bot-example-card">
              <div className="bot-example-card-header">
                <input
                  className="bot-example-title"
                  aria-label={t("bots.examples.titleAria", { index: index + 1 })}
                  value={example.title}
                  onChange={(event) => update(index, { title: event.target.value })}
                  placeholder={t("bots.examples.placeholder", { index: index + 1 })}
                  maxLength={BOT_EXAMPLE_MAX_TITLE_LENGTH}
                  disabled={disabled}
                />
                <button
                  type="button"
                  className="bot-example-remove"
                  onClick={() => onChange(examples.filter((_, i) => i !== index))}
                  aria-label={t("bots.examples.removeAria", { index: index + 1 })}
                  disabled={disabled}
                >
                  <X size={14} />
                </button>
              </div>
              <textarea
                className="bot-example-text"
                aria-label={t("bots.examples.textAria", { index: index + 1 })}
                value={example.text}
                onChange={(event) => update(index, { text: event.target.value })}
                placeholder={t("bots.examples.textPlaceholder")}
                maxLength={BOT_EXAMPLE_MAX_TEXT_LENGTH}
                rows={5}
                disabled={disabled}
              />
              <input
                className="bot-example-note"
                aria-label={t("bots.examples.noteAria", { index: index + 1 })}
                value={example.note ?? ""}
                onChange={(event) => update(index, { note: event.target.value })}
                placeholder={t("bots.examples.notePlaceholder")}
                maxLength={BOT_EXAMPLE_MAX_NOTE_LENGTH}
                disabled={disabled}
              />
              {example.sourceName ? (
                <small className="bot-form-hint">
                  {t("bots.examples.from", { name: example.sourceName })}
                </small>
              ) : null}
            </li>
          ))}
        </ol>
      ) : null}
      <div className="bot-examples-actions">
        <button
          type="button"
          className="bot-form-secondary"
          onClick={() => add({ title: "", text: "" })}
          disabled={disabled || full}
        >
          <Plus size={14} />
          {t("bots.examples.paste")}
        </button>
        {canImport ? (
          <button
            type="button"
            className="bot-form-secondary"
            onClick={() => void importFile()}
            disabled={disabled || full || importing}
          >
            {importing ? <LoaderCircle className="spinning" size={14} /> : <FileUp size={14} />}
            {t("bots.examples.import")}
          </button>
        ) : null}
        {full ? (
          <small className="bot-form-hint">
            {t("bots.examples.limit", { count: BOT_EXAMPLES_MAX })}
          </small>
        ) : null}
      </div>
      {notice ? (
        <small className="bot-form-hint bot-examples-notice" role="status">
          {notice}
        </small>
      ) : null}
    </div>
  );
}
