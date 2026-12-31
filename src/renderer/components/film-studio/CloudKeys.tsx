/**
 * Keys of the companies that rent out GPUs. The person makes a key on the company's page and
 * pastes it here; it goes to the main process once and never comes back.
 *
 *   CloudKeys      the row of companies on the machines page
 *   CloudKeyForm   link, field and button for one company; also in "Rent a GPU"
 */
import { useState } from "react";
import { ExternalLink } from "lucide-react";
import {
  STUDIO_CLOUD_KEY_PAGES,
  STUDIO_CLOUD_LABELS,
  type StudioCloudAccount,
  type StudioCloudId,
} from "../../../shared/studio";
import type { StudioActions } from "../../state/film-studio-store";
import { ConfirmDialog } from "../ConfirmDialog";
import { Button, Chip, CloudIcon, Field, InlineError, RelativeTime, Section } from "./primitives";
import { openPage } from "./RentalRow";
import { useFreshStart } from "./use-answer";

export function CloudKeyForm({
  cloud,
  actions,
  onSaved,
  onCancel,
}: {
  cloud: StudioCloudId;
  actions: StudioActions;
  onSaved: () => void;
  onCancel?: () => void;
}) {
  const [value, setValue] = useState("");
  const label = STUDIO_CLOUD_LABELS[cloud];
  const key = `cloud-key:${cloud}`;
  useFreshStart(actions, key);
  const save = async () => {
    if (!value.trim()) return;
    const answer = await actions.request(key, "clouds.saveKey", { cloud, key: value.trim() });
    if (!answer.ok) return;
    setValue("");
    onSaved();
  };
  return (
    <form
      className="fs-key-form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <Field
        label={`API key of ${label}`}
        error={actions.errorOf(key)}
        hint="It is stored encrypted on this computer. Agents never see it."
      >
        {(control) => (
          <input
            {...control}
            className="fs-input fs-mono"
            type="password"
            autoComplete="off"
            spellCheck={false}
            autoFocus
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
        )}
      </Field>
      <div className="fs-row">
        <Button
          type="submit"
          variant="primary"
          pending={actions.isPending(key)}
          disabled={!value.trim()}
        >
          Connect {label}
        </Button>
        {onCancel && <Button onClick={onCancel}>Cancel</Button>}
        <Button
          variant="plain"
          icon={ExternalLink}
          onClick={() => openPage(STUDIO_CLOUD_KEY_PAGES[cloud])}
        >
          Create a key on {label}'s page
        </Button>
      </div>
    </form>
  );
}

export function CloudKeys({
  clouds,
  actions,
}: {
  clouds: readonly StudioCloudAccount[];
  actions: StudioActions;
}) {
  const [editing, setEditing] = useState<StudioCloudId | null>(null);
  const [removing, setRemoving] = useState<StudioCloudId | null>(null);
  return (
    <Section title="Clouds">
      <ul className="fs-list">
        {clouds.map((account) => {
          const { cloud, hasKey, error } = account;
          const label = STUDIO_CLOUD_LABELS[cloud];
          const removeKey = `cloud-remove:${cloud}`;
          const problem = actions.errorOf(removeKey);
          return (
            <li key={cloud}>
              <div className="fs-plain-row">
                <CloudIcon cloud={cloud} size={20} />
                <span className="fs-plain-row-main">
                  <span>{label}</span>
                  <span className="fs-quiet fs-truncate">
                    {account.endsItself
                      ? "Can end a machine at a planned time"
                      : "Ends a machine only when you or CoWork OS ask"}
                  </span>
                </span>
                {hasKey && account.checkedAt !== undefined && !error && (
                  <span className="fs-quiet">
                    Checked <RelativeTime at={account.checkedAt} />
                  </span>
                )}
                <Chip tone={error ? "error" : hasKey ? "success" : "neutral"}>
                  {error ? "Problem" : hasKey ? "Connected" : "No key"}
                </Chip>
                <span className="fs-plain-row-actions">
                  {hasKey && (
                    <Button
                      size="sm"
                      variant="plain"
                      aria-label={`Remove the key of ${label}`}
                      pending={actions.isPending(removeKey)}
                      onClick={() => setRemoving(cloud)}
                    >
                      Remove
                    </Button>
                  )}
                  <Button
                    size="sm"
                    aria-expanded={editing === cloud}
                    aria-label={hasKey ? `Replace the key of ${label}` : `Connect ${label}`}
                    onClick={() => setEditing((current) => (current === cloud ? null : cloud))}
                  >
                    {hasKey ? "Replace key" : "Connect"}
                  </Button>
                </span>
              </div>
              {error && <p className="fs-plain-row-note">{error}</p>}
              {problem && <InlineError>{problem}</InlineError>}
              {editing === cloud && (
                <CloudKeyForm
                  cloud={cloud}
                  actions={actions}
                  onSaved={() => setEditing(null)}
                  onCancel={() => setEditing(null)}
                />
              )}
            </li>
          );
        })}
      </ul>
      {removing && (
        <ConfirmDialog
          title={`Remove the key of ${STUDIO_CLOUD_LABELS[removing]}?`}
          message={`Machines rented there go on running and costing money, and CoWork OS can't see or end them without a key.`}
          confirmLabel="Remove key"
          danger
          onConfirm={() => {
            void actions.request(`cloud-remove:${removing}`, "clouds.removeKey", {
              cloud: removing,
            });
            setRemoving(null);
          }}
          onCancel={() => setRemoving(null)}
        />
      )}
    </Section>
  );
}
