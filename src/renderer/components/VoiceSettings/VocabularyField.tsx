import { useEffect, useState } from "react";
import { parseVocabularyText } from "../../../shared/dictation-vocabulary";
import { useTranslation } from "../../i18n/useTranslation";

/** One word or name per line; saved when the field loses focus. */
export function VocabularyField({
  words,
  disabled,
  onSave,
}: {
  words: string[];
  disabled?: boolean;
  onSave: (words: string[]) => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState(words.join("\n"));
  const joined = words.join("\n");
  // Follow the saved list (cleaned by the main process) unless it is being edited.
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (!editing) setText(joined);
  }, [joined, editing]);

  const commit = () => {
    setEditing(false);
    const next = parseVocabularyText(text);
    setText(next.join("\n"));
    if (next.join("\n") !== joined) onSave(next);
  };

  return (
    <textarea
      className="settings-textarea voice-vocabulary-field"
      aria-label={t("settings.voice.vocabularyAria")}
      placeholder={"Priya Raman\nCoWork OS\nKubernetes"}
      rows={5}
      value={text}
      disabled={disabled}
      spellCheck={false}
      onFocus={() => setEditing(true)}
      onChange={(event) => setText(event.target.value)}
      onBlur={commit}
    />
  );
}
