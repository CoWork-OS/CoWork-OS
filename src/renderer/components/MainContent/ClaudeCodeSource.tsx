import { useState } from "react";
import { Check } from "lucide-react";
import {
  CLAUDE_CODE_EFFORT_LABELS,
  CLAUDE_CODE_MODEL_LABELS,
  type ClaudeCodeOptions,
} from "../../../shared/claude-code-runtime";
import { CLAUDE_CODE_EFFORTS, CLAUDE_CODE_MODELS } from "../../../shared/types";
import { ipcErrorMessage } from "../../utils/ipc-error-message";
import type { ClaudeCodeChoice } from "../ClaudeCodeComposer";

/** The person's own Claude Code as a source in the model picker: its models and reasoning. */
export function ClaudeCodeSource({
  choice,
  onPicked,
}: {
  choice: ClaudeCodeChoice;
  /** The model was taken; the picker can close. */
  onPicked: () => void;
}) {
  const [effort, setEffort] = useState(choice.options.effort);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const save = async (options: ClaudeCodeOptions, done?: () => void) => {
    setSaving(true);
    setError("");
    try {
      if (!choice.chosen) choice.onChoose(true);
      await choice.onOptionsChange(options);
      done?.();
    } catch (failure) {
      setEffort(choice.options.effort);
      setError(ipcErrorMessage(failure));
    } finally {
      setSaving(false);
    }
  };

  if (choice.problem && !choice.chosen) {
    return (
      <div className="msp-list">
        <div className="msp-empty" role="status">
          <p>{choice.problem}</p>
          {choice.onOpenSettings && (
            <button type="button" className="button-secondary" onClick={choice.onOpenSettings}>
              Open Claude Code settings
            </button>
          )}
        </div>
      </div>
    );
  }
  return (
    <>
      {choice.session && !choice.chosen && (
        <p className="msp-note">
          Your next message sends this conversation to the Claude Code on this computer.
        </p>
      )}
      {error && (
        <p className="msp-note msp-note-error" role="alert">
          {error}
        </p>
      )}
      <div className="msp-list" role="listbox" aria-label="Claude Code models">
        {[undefined, ...CLAUDE_CODE_MODELS].map((model) => {
          const selected = choice.chosen && choice.options.model === model;
          return (
            <button
              key={model ?? "default"}
              type="button"
              role="option"
              aria-selected={selected}
              className={`msp-model${selected ? " selected" : ""}`}
              disabled={saving}
              onClick={() => void save({ model, effort }, onPicked)}
            >
              <span className="msp-model-copy">
                <span className="msp-model-name">
                  {model ? CLAUDE_CODE_MODEL_LABELS[model] : "Default"}
                </span>
                {!model && (
                  <span className="msp-model-detail">Follows your own Claude Code settings</span>
                )}
              </span>
              {selected && <Check size={15} className="msp-model-check" aria-hidden="true" />}
            </button>
          );
        })}
      </div>
      <div className="msp-footer">
        <span className="msp-reasoning-label" id="msp-claude-code-reasoning">
          Reasoning depth
        </span>
        <div
          className="msp-reasoning-options"
          role="radiogroup"
          aria-labelledby="msp-claude-code-reasoning"
        >
          {[undefined, ...CLAUDE_CODE_EFFORTS].map((value) => (
            <button
              key={value ?? "default"}
              type="button"
              role="radio"
              aria-checked={value === effort}
              className={`msp-reasoning-option${value === effort ? " active" : ""}`}
              disabled={saving}
              onClick={() => {
                setEffort(value);
                // Before a model is picked, this only prepares the choice.
                if (choice.chosen) void save({ ...choice.options, effort: value });
              }}
            >
              {value ? CLAUDE_CODE_EFFORT_LABELS[value] : "Default"}
            </button>
          ))}
        </div>
      </div>
    </>
  );
}
