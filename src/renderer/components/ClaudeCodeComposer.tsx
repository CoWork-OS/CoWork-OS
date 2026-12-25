import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import type { ClaudeCodeState } from "../../shared/claude-code-runtime";
import { summarizeClaudeCodeLimits } from "../claude-code/limits-text";
import { LLMProviderIcon } from "./llm-provider-icons";
import "./claude-code.css";

export interface ClaudeCodeChoice {
  chosen: boolean;
  /** Why it can't be chosen now; null when it can. */
  problem: string | null;
  onChoose: (chosen: boolean) => void;
}

/** The row under the models: this session runs in the person's own Claude Code instead. */
export function ClaudeCodeOption({
  choice,
  onPicked,
}: {
  choice: ClaudeCodeChoice;
  onPicked: () => void;
}) {
  return (
    <button
      type="button"
      className={`claude-code-option${choice.chosen ? " selected" : ""}`}
      aria-pressed={choice.chosen}
      disabled={Boolean(choice.problem) && !choice.chosen}
      onClick={() => {
        choice.onChoose(!choice.chosen);
        onPicked();
      }}
    >
      <LLMProviderIcon provider="claude-code" />
      <span className="claude-code-option-copy">
        <strong>Claude Code</strong>
        <span>
          {choice.problem ??
            "Run this session in the Claude Code installed on this computer, with its own sign-in."}
        </span>
      </span>
      {choice.chosen && <Check size={15} aria-hidden="true" />}
    </button>
  );
}

/** In a Claude Code session: what runs it, and how much of the plan is used when known. */
export function ClaudeCodeRuntimeChip({
  state,
  onOpenSettings,
}: {
  state: ClaudeCodeState | null;
  onOpenSettings?: () => void;
}) {
  // A limit's reset time passes without any event, so look again now and then.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, [state]);

  const summary = state ? summarizeClaudeCodeLimits(state.limits, now) : null;
  const title = [
    "This session runs in your own Claude Code. The model can't be switched here.",
    summary ? `${summary.text}. Reported by Claude Code; it may lag.` : "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <button
      type="button"
      className={`claude-code-chip${summary?.tone === "warning" ? " warning" : ""}`}
      title={title}
      aria-label={summary ? `Claude Code, ${summary.text}` : "Claude Code"}
      onClick={onOpenSettings}
      disabled={!onOpenSettings}
    >
      <LLMProviderIcon provider="claude-code" size={14} />
      {summary ? (
        <span className="claude-code-chip-limit">{summary.text}</span>
      ) : (
        <span className="claude-code-chip-name">Claude Code</span>
      )}
    </button>
  );
}
