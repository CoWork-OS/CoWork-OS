import { useState } from "react";
import type { ClaudeCodeOptions } from "../../shared/claude-code-runtime";
import { ModelDropdown, type ModelDropdownProps } from "./MainContent/ModelDropdown";

/**
 * The model menu of a session that runs in Claude Code. It changes that session's own model and
 * reasoning, and picking one of CoWork's models there takes the session out of Claude Code. Its
 * plan limits are in the ring below.
 */
export function ClaudeCodeSessionDropdown({
  options,
  onOptionsChange,
  ...dropdown
}: Omit<ModelDropdownProps, "claudeCode"> & {
  options: ClaudeCodeOptions;
  /** Saves the choice for the next message; rejects when it could not be saved. */
  onOptionsChange: (options: ClaudeCodeOptions) => Promise<void>;
}) {
  const [error, setError] = useState("");
  /** What was just picked, until it is saved, so a second quick pick builds on the first. */
  const [draft, setDraft] = useState<ClaudeCodeOptions | null>(null);
  return (
    <ModelDropdown
      {...dropdown}
      claudeCode={{
        chosen: true,
        problem: null,
        // The main process takes the session out of Claude Code when a model is picked.
        onChoose: () => {},
        options: draft ?? options,
        onOptionsChange: (next) => {
          setError("");
          setDraft(next);
          const settle = () => setDraft((current) => (current === next ? null : current));
          return onOptionsChange(next).then(settle, (failure: unknown) => {
            settle();
            setError("Could not save the choice. Try again.");
            throw failure;
          });
        },
        session: { error },
      }}
    />
  );
}
