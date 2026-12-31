import { useContext, useEffect, useId, useRef } from "react";
import {
  SKILL_DRAFT_LIMITS,
  type SkillDraft,
  type SkillDraftEdits,
  type SkillDraftInput,
  type SkillDraftReason,
} from "../../../shared/skill-drafts";
import type { SkillDraftAction } from "../../hooks/useSkillDrafts";
import { setSkillDraftEdit, useSkillDraftEdit } from "../../state/skill-draft-edit-store";
import { SkillDraftInstructions } from "./SkillDraftInstructions";
import { SkillDraftsContext } from "./skill-drafts-context";
import "./skill-draft.css";

/** One draft's card, fed from SkillDraftsContext. */
export function ConnectedSkillDraftCard({ draftId }: { draftId: string }) {
  const state = useContext(SkillDraftsContext);
  const draft = state?.drafts.get(draftId);
  if (!state || !draft) return null;
  return (
    <SkillDraftCard
      draft={draft}
      busy={state.busy[draftId]}
      error={state.errors[draftId]}
      onSave={(edits) => void state.save(draft, edits)}
      onDecline={() => void state.decline(draft)}
    />
  );
}

interface SkillDraftCardProps {
  draft: SkillDraft;
  busy: SkillDraftAction | undefined;
  error: string | undefined;
  onSave: (edits?: SkillDraftEdits) => void;
  onDecline: () => void;
}

/**
 * "Save this as a skill?": what would be saved and why it is offered, with Save, Edit and Not
 * now. A saved draft stays as one line; a declined one is gone.
 */
export function SkillDraftCard({ draft, busy, error, onSave, onDecline }: SkillDraftCardProps) {
  const edit = useSkillDraftEdit(draft.id);
  const editButton = useRef<HTMLButtonElement>(null);
  const nameField = useRef<HTMLInputElement>(null);
  // Set by the buttons, so a card that comes back into view does not take the focus.
  const moveFocus = useRef(false);
  const editing = edit !== null;
  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    (editing ? nameField.current : editButton.current)?.focus({ preventScroll: true });
  }, [editing]);

  if (draft.status === "declined") return null;
  if (draft.status === "saved") {
    return (
      <p className="skill-draft-saved" role="status">
        Saved “{draft.name}”. Tasks in this project can use it.
      </p>
    );
  }

  const isBusy = Boolean(busy);
  const switchTo = (next: SkillDraftEdits | null) => {
    moveFocus.current = true;
    setSkillDraftEdit(draft.id, next);
  };
  return (
    <section className="skill-draft" aria-label="Save this as a skill?" aria-busy={isBusy}>
      <header className="skill-draft-header">Save this as a skill?</header>
      <div className="skill-draft-body">
        {edit ? (
          <SkillDraftFields
            edit={edit}
            disabled={isBusy}
            nameRef={nameField}
            onChange={(next) => setSkillDraftEdit(draft.id, next)}
          />
        ) : (
          <>
            <h4 className="skill-draft-name">{draft.name}</h4>
            <p className="skill-draft-when">{draft.whenToUse}</p>
            <p className="skill-draft-reason">{reasonText(draft.reason)}</p>
            <SkillDraftInstructions text={draft.instructions} />
          </>
        )}
        {draft.inputs && (
          <p className="skill-draft-reason">Asks for: {draft.inputs.map(inputText).join("; ")}</p>
        )}
        {draft.readUntrusted && (
          <p className="skill-draft-caution">
            This task read content from outside. Check the steps before you save.
          </p>
        )}
        {error && (
          <p className="skill-draft-error" role="alert">
            {error}
          </p>
        )}
        <div className="skill-draft-actions">
          {edit ? (
            <button
              type="button"
              className="skill-draft-quiet"
              disabled={isBusy}
              onClick={() => switchTo(null)}
            >
              Cancel
            </button>
          ) : (
            <>
              <button
                type="button"
                className="skill-draft-quiet"
                disabled={isBusy}
                onClick={onDecline}
              >
                Not now
              </button>
              <button
                ref={editButton}
                type="button"
                className="skill-draft-quiet"
                disabled={isBusy}
                onClick={() =>
                  switchTo({
                    name: draft.name,
                    whenToUse: draft.whenToUse,
                    instructions: draft.instructions,
                  })
                }
              >
                Edit
              </button>
            </>
          )}
          <button
            type="button"
            className="skill-draft-save"
            disabled={isBusy || (edit !== null && !isComplete(edit))}
            onClick={() => onSave(edit ?? undefined)}
          >
            {busy === "save" ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </section>
  );
}

function SkillDraftFields({
  edit,
  disabled,
  nameRef,
  onChange,
}: {
  edit: SkillDraftEdits;
  disabled: boolean;
  nameRef: React.RefObject<HTMLInputElement | null>;
  onChange: (edit: SkillDraftEdits) => void;
}) {
  const id = useId();
  return (
    <div className="skill-draft-fields">
      <label htmlFor={`${id}-name`}>Name</label>
      <input
        ref={nameRef}
        id={`${id}-name`}
        type="text"
        value={edit.name}
        maxLength={SKILL_DRAFT_LIMITS.nameMaxChars}
        disabled={disabled}
        onChange={(event) => onChange({ ...edit, name: event.target.value })}
      />
      <label htmlFor={`${id}-when`}>When to use it</label>
      <textarea
        id={`${id}-when`}
        rows={2}
        value={edit.whenToUse}
        maxLength={SKILL_DRAFT_LIMITS.whenToUseMaxChars}
        disabled={disabled}
        onChange={(event) => onChange({ ...edit, whenToUse: event.target.value })}
      />
      <label htmlFor={`${id}-instructions`}>Instructions</label>
      <textarea
        id={`${id}-instructions`}
        className="skill-draft-instructions-field"
        rows={10}
        value={edit.instructions}
        maxLength={SKILL_DRAFT_LIMITS.instructionsMaxChars}
        disabled={disabled}
        onChange={(event) => onChange({ ...edit, instructions: event.target.value })}
      />
    </div>
  );
}

function isComplete(edit: SkillDraftEdits): boolean {
  return Boolean(edit.name.trim() && edit.whenToUse.trim() && edit.instructions.trim());
}

/** One value the skill asks for, with everything about it that gets saved. */
function inputText(input: SkillDraftInput): string {
  const { name, type, description, required, defaultValue, options, other } = input;
  return [
    description ? `${name} (${description})` : name,
    // Text and a choice speak for themselves.
    ...(type && type !== "string" && !(type === "select" && options) ? [type] : []),
    ...(options ? [`one of ${options.join(" / ")}`] : []),
    ...(defaultValue ? [`usually ${defaultValue}`] : []),
    ...(required ? ["required"] : []),
    ...(other ?? []),
  ].join(", ");
}

function reasonText(reason: SkillDraftReason): string {
  switch (reason.kind) {
    case "repeated":
      return `You asked for this ${reason.count} times.`;
    case "corrected":
      return `From your correction: “${reason.correction}”`;
    case "agent":
      return "The agent suggested this while working.";
  }
}
