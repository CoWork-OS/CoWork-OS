/** Name and job of an agent: the form parts of "Add agent" and the dialog that edits them. */
import { useState } from "react";
import {
  STUDIO_PROFILES,
  type StudioProjectKind,
  describeHandleProblem,
  STUDIO_LIMITS,
  type StudioSeat,
} from "../../../shared/studio";
import type { StudioActions } from "../../state/film-studio-store";
import { CREW_ROLES, hasRole, toggleRole, type CrewRole } from "./crew-model";
import { Button, Dialog, Field, InlineError } from "./primitives";
import "./crew.css";

/** What a name becomes while it is typed: `@Light Two` is `light-two`. */
export const asHandle = (text: string): string =>
  text
    .replace(/^@/, "")
    .toLowerCase()
    .replace(/[\s_]+/g, "-")
    .slice(0, STUDIO_LIMITS.handle);

export function AgentFields({
  kind = "film",
  handle,
  role,
  handleError,
  onHandle,
  onRole,
  onPickRole,
}: {
  kind?: StudioProjectKind;
  handle: string;
  role: string;
  handleError: string | null;
  onHandle: (handle: string) => void;
  onRole: (role: string) => void;
  /** A job was put in with its button. */
  onPickRole?: (role: CrewRole) => void;
}) {
  const roles: readonly CrewRole[] =
    kind === "film"
      ? CREW_ROLES
      : STUDIO_PROFILES[kind].roles.map(([id, text]) => ({
          id,
          label: id[0].toUpperCase() + id.slice(1),
          text,
          handle: id,
        }));
  return (
    <>
      <Field
        label="Name"
        hint="The others write to it with this name."
        error={handleError}
        className="fs-handle-field"
      >
        {(control) => (
          <span className="fs-handle-input">
            <span aria-hidden="true">@</span>
            <input
              {...control}
              className="fs-input"
              value={handle}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => onHandle(asHandle(event.target.value))}
            />
          </span>
        )}
      </Field>
      <Field label={kind === "film" ? "What it does in this film" : "Project role"} optional>
        {(control) => (
          <>
            <div className="fs-row" role="group" aria-label="Common jobs">
              {roles.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  className="fs-receiver"
                  aria-pressed={hasRole(role, entry)}
                  title={entry.text}
                  onClick={() => {
                    if (!hasRole(role, entry)) onPickRole?.(entry);
                    onRole(toggleRole(role, entry).slice(0, STUDIO_LIMITS.role));
                  }}
                >
                  {entry.label}
                </button>
              ))}
            </div>
            <textarea
              {...control}
              className="fs-input"
              rows={3}
              maxLength={STUDIO_LIMITS.role}
              value={role}
              placeholder="Every agent reads this, so they know whom to ask for what."
              onChange={(event) => onRole(event.target.value)}
            />
          </>
        )}
      </Field>
    </>
  );
}

export function EditAgentDialog({
  seat,
  kind,
  taken,
  actions,
  onClose,
}: {
  seat: StudioSeat;
  kind?: StudioProjectKind;
  /** Names of the other agents. */
  taken: readonly string[];
  actions: StudioActions;
  onClose: () => void;
}) {
  const [handle, setHandle] = useState(seat.handle);
  const [role, setRole] = useState(seat.role);
  const key = `seat-update:${seat.id}`;
  const problem = describeHandleProblem(handle, taken);
  const error = actions.errorOf(key);
  const close = () => {
    actions.clearError(key);
    onClose();
  };
  const save = async () => {
    if (problem) return;
    const answer = await actions.request(key, "seats.update", {
      filmId: seat.filmId,
      seatId: seat.id,
      handle,
      role: role.trim(),
    });
    if (answer.ok) onClose();
  };
  return (
    <Dialog
      title={`Edit @${seat.handle}`}
      description={seat.runtimeLabel}
      dirty={handle !== seat.handle || role !== seat.role}
      onClose={close}
      onSubmit={() => void save()}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button
            type="submit"
            variant="primary"
            disabled={problem !== null}
            pending={actions.isPending(key)}
          >
            Save
          </Button>
        </>
      }
    >
      <AgentFields
        kind={kind}
        handle={handle}
        role={role}
        handleError={problem}
        onHandle={setHandle}
        onRole={setRole}
      />
      {error && <InlineError>{error}</InlineError>}
    </Dialog>
  );
}
