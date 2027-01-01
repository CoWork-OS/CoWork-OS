/**
 * Keys of the companies that rent out GPUs. The person makes a key on the company's page and
 * pastes it here; it goes to the main process once and never comes back.
 *
 *   CloudKeys      the row of companies on the machines page
 *   CloudSshKey    the SSH key that new machines of one company are reached with
 *   CloudKeyForm   link, field and button for one company; also in "Rent a GPU"
 */
import { useEffect, useState } from "react";
import { ChevronDown, ExternalLink } from "lucide-react";
import {
  STUDIO_CLOUD_KEY_PAGES,
  STUDIO_CLOUD_LABELS,
  type StudioCloudAccount,
  type StudioCloudId,
  type StudioSshKeyCandidate,
} from "../../../shared/studio";
import { studioRequest, type StudioActions } from "../../state/film-studio-store";
import { ConfirmDialog } from "../ConfirmDialog";
import {
  Button,
  Chip,
  CloudIcon,
  Field,
  InlineError,
  Menu,
  RelativeTime,
  Section,
} from "./primitives";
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

const OWN_KEY = "CoWork OS's own key";
const fileName = (file: string) => file.split(/[\\/]/).at(-1) || file;

export function CloudSshKey({
  account: { cloud, sshKey },
  candidates,
  actions,
}: {
  account: StudioCloudAccount;
  /** Key files of the machines in Settings. */
  candidates: readonly StudioSshKeyCandidate[];
  actions: StudioActions;
}) {
  const label = STUDIO_CLOUD_LABELS[cloud];
  const key = `cloud-ssh-key:${cloud}`;
  const problem = actions.errorOf(key);
  const pending = actions.isPending(key);
  const choose = (from: "own" | "file" | { machineId: string }) =>
    void actions.request(key, "clouds.setSshKey", { cloud, from });
  const known = candidates.some(({ file }) => file === sshKey?.file);
  return (
    <>
      <div className="fs-cloud-ssh-key">
        <span className="fs-quiet">SSH key for new machines</span>
        <Menu
          label={`SSH key for new machines at ${label}`}
          title={sshKey?.file ?? "Made by CoWork OS for rented machines"}
          triggerClassName="fs-button quiet sm"
          align="start"
          disabled={pending}
          items={[
            {
              id: "own",
              label: OWN_KEY,
              hint: `Registered at ${label} by CoWork OS`,
              checked: !sshKey,
              onSelect: () => choose("own"),
            },
            ...candidates.map(({ machineId, machineName, file }) => ({
              id: machineId,
              label: fileName(file),
              hint: `The key of ${machineName}`,
              checked: file === sshKey?.file,
              onSelect: () => choose({ machineId }),
            })),
            {
              id: "file",
              label: "Choose a key file…",
              hint: `${label} has to know it already`,
              checked: sshKey !== undefined && !known,
              separated: true,
              onSelect: () => choose("file"),
            },
          ]}
        >
          {pending
            ? "Checking…"
            : sshKey
              ? sshKey.name && sshKey.name !== fileName(sshKey.file)
                ? `${fileName(sshKey.file)}, known there as ${sshKey.name}`
                : fileName(sshKey.file)
              : OWN_KEY}
          <ChevronDown size={12} aria-hidden="true" />
        </Menu>
      </div>
      {problem && <InlineError>{problem}</InlineError>}
    </>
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
  const [candidates, setCandidates] = useState<readonly StudioSshKeyCandidate[]>([]);
  const connected = clouds.some(({ hasKey }) => hasKey);
  useEffect(() => {
    if (!connected) return;
    let current = true;
    // Without the list a file can still be chosen.
    studioRequest("clouds.sshKeys", {}).then(
      (found) => current && setCandidates(found),
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [connected]);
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
              {hasKey && (
                <CloudSshKey account={account} candidates={candidates} actions={actions} />
              )}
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
