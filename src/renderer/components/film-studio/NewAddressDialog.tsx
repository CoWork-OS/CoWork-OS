/**
 * Rented servers rarely come back: a new one has another address. This keeps the machine with its
 * name, key file and project access, and points it to the new server, chosen from the person's
 * cloud account or typed in.
 */
import { useState } from "react";
import { RefreshCw } from "lucide-react";
import {
  describeGpuMachineError,
  parseGpuAddress,
  type GpuMachine,
  type GpuMachineInput,
} from "../../../shared/gpu-machines";
import {
  STUDIO_CLOUD_LABELS,
  STUDIO_CLOUDS,
  type StudioCloudAccount,
  type StudioCloudMachine,
  type StudioCloudMachines,
  type StudioMachine,
} from "../../../shared/studio";
import type { StudioActions } from "../../state/film-studio-store";
import { formatCount } from "../../utils/plural";
import { formatPrice } from "./machine-model";
import { Button, CloudIcon, Dialog, Field, InlineError, LoadingNote } from "./primitives";
import { ConnectCloud } from "./RentDialog";
import { useDialogActive, useFreshStart, useStudioAnswer } from "./use-answer";

export interface NewAddressDialogProps {
  machine: StudioMachine;
  clouds: readonly StudioCloudAccount[];
  actions: StudioActions;
  onClose: () => void;
  /** The machine has its new address and should be asked now. */
  onMoved: () => void;
}

export function NewAddressDialog({
  machine,
  clouds,
  actions,
  onClose,
  onMoved,
}: NewAddressDialogProps) {
  const connected = clouds.filter((account) => account.hasKey);
  const [connecting, setConnecting] = useState(false);
  const active = useDialogActive();
  const answer = useStudioAnswer(
    "machines.inClouds",
    connected.length > 0 ? { machineId: machine.id } : null,
    connected.map((account) => account.cloud).join(),
  );
  const key = `machine-address:${machine.id}`;
  useFreshStart(actions, key);
  const problem = actions.errorOf(key);
  const [chosen, setChosen] = useState<string | null>(null);
  const follow = async ({ cloud, instanceId }: StudioCloudMachine) => {
    setChosen(instanceId);
    const { ok } = await actions.request(key, "machines.follow", {
      machineId: machine.id,
      cloud,
      instanceId,
    });
    if (ok && active.current) onMoved();
  };

  return (
    <Dialog
      title={`New address for ${machine.name}`}
      description={`CoWork OS has it at ${machine.address}. Its name, key file and project access stay the same.`}
      onClose={onClose}
      notice={problem ? <InlineError>Nothing was changed. {problem}</InlineError> : undefined}
      footer={<Button onClick={onClose}>Cancel</Button>}
    >
      {machine.runningJobs > 0 && (
        <p className="fs-quiet">
          {formatCount(machine.runningJobs, "job")} may still run at the old address. CoWork OS
          can't follow that work on another server.
        </p>
      )}
      <section className="fs-address-part" aria-label="From your cloud account">
        {connecting ? (
          <ConnectCloud
            clouds={clouds.filter((account) => !account.hasKey).map(({ cloud }) => cloud)}
            actions={actions}
            onSaved={() => setConnecting(false)}
            onCancel={() => setConnecting(false)}
          />
        ) : (
          <>
            {connected.length > 0 && (
              <CloudMachines
                machine={machine}
                data={answer.data}
                error={answer.error}
                loading={answer.loading}
                pendingId={actions.isPending(key) ? chosen : null}
                onChoose={(found) => void follow(found)}
                onRetry={() => void answer.refresh()}
              />
            )}
            <div className="fs-row">
              {connected.length > 0 && (
                <Button
                  size="sm"
                  icon={RefreshCw}
                  pending={answer.reading}
                  onClick={() => void answer.refresh()}
                >
                  Look again
                </Button>
              )}
              {connected.length < STUDIO_CLOUDS.length && (
                <Button
                  size="sm"
                  variant={connected.length > 0 ? "plain" : undefined}
                  onClick={() => setConnecting(true)}
                >
                  {connected.length > 0 ? "Connect another company…" : "Find it in my account…"}
                </Button>
              )}
              {connected.length === 0 && (
                <span className="fs-quiet">Works with Lambda, Shadeform and Runpod.</span>
              )}
            </div>
          </>
        )}
      </section>
      {!connecting && <TypedAddress machine={machine} onMoved={onMoved} />}
    </Dialog>
  );
}

const namesOf = (answer: StudioCloudMachines) =>
  answer.searched.map((cloud) => STUDIO_CLOUD_LABELS[cloud]).join(" and ");

/** What the accounts say about the old address; null when they can't tell. */
export function describePresent(answer: StudioCloudMachines, address: string): string | null {
  const { present } = answer;
  switch (present.state) {
    case "running":
      return `${STUDIO_CLOUD_LABELS[present.cloud]} still lists it at this address, so it may go on costing money. It can need a few minutes to start.`;
    case "stopped":
      return `${STUDIO_CLOUD_LABELS[present.cloud]} lists it as switched off.`;
    case "broken":
      return `${STUDIO_CLOUD_LABELS[present.cloud]} reports a problem with it. It may not come back, and it may still cost money until you end it there.`;
    case "gone":
      return `${namesOf(answer)} lists no machine at ${address}. If you rented it with this account, it is closed and no longer costs money.`;
    case "unknown":
      return null;
  }
}

export function CloudMachines({
  machine,
  data,
  error,
  loading,
  pendingId,
  onChoose,
  onRetry,
}: {
  machine: Pick<StudioMachine, "address">;
  data: StudioCloudMachines | null;
  error: string | null;
  loading: boolean;
  pendingId: string | null;
  onChoose: (machine: StudioCloudMachine) => void;
  onRetry: () => void;
}) {
  const present = data && describePresent(data, machine.address);
  return (
    <>
      {error && <InlineError onRetry={onRetry}>Your machines can't be read. {error}</InlineError>}
      {data?.problems.map((problem) => (
        <InlineError key={problem.cloud}>
          {STUDIO_CLOUD_LABELS[problem.cloud]}: {problem.message}
        </InlineError>
      ))}
      {loading && <LoadingNote>Looking for your machines…</LoadingNote>}
      {present && <p>{present}</p>}
      {data && data.searched.length > 0 && data.machines.length === 0 && (
        <p className="fs-quiet">
          No other machine with an SSH address runs there. After you start one, look again.
        </p>
      )}
      {data && data.machines.length > 0 && (
        <ul className="fs-list" aria-label="Machines in your account">
          {data.machines.map((found) => {
            const name = found.name || found.title || "Unnamed machine";
            const facts = [found.name && found.title, found.region, found.address].filter(Boolean);
            return (
              <li key={`${found.cloud}:${found.instanceId}`} className="fs-plain-row">
                <CloudIcon cloud={found.cloud} size={20} />
                <span className="fs-plain-row-main">
                  <span className="fs-truncate">{name}</span>
                  <span className="fs-quiet fs-truncate">{facts.join(" · ")}</span>
                </span>
                {found.hourlyUsd !== undefined && (
                  <span className="fs-num">{formatPrice(found.hourlyUsd)}/h</span>
                )}
                {found.address ? (
                  <Button
                    size="sm"
                    aria-label={`Use ${name}`}
                    pending={pendingId === found.instanceId}
                    disabled={pendingId !== null}
                    onClick={() => onChoose(found)}
                  >
                    Use this one
                  </Button>
                ) : (
                  <span className="fs-quiet">Starting…</span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

/**
 * The port belonged to the old server: an address without one means 22. A saved key file stays,
 * because the one in a provider's command is often only an example.
 */
export function withTypedAddress(
  { hostKey: _key, port: _port, ...kept }: GpuMachine,
  typed: NonNullable<ReturnType<typeof parseGpuAddress>>,
): GpuMachineInput {
  return { ...kept, ...typed, identityFile: kept.identityFile ?? typed.identityFile };
}

/** Saved through the same request as in Settings, the one place that takes a typed address. */
function TypedAddress({ machine, onMoved }: { machine: StudioMachine; onMoved: () => void }) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const active = useDialogActive();
  const save = async () => {
    if (saving || !text.trim()) return;
    const typed = parseGpuAddress(text);
    if (!typed) {
      setError("Use an address such as 203.0.113.5 or ubuntu@203.0.113.5.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const listed = await window.electronAPI.listGpuMachines();
      const saved = listed.find((one) => one.id === machine.id);
      if (!saved) throw new Error("This machine is no longer in the list.");
      const next = withTypedAddress(saved, typed);
      const wrong = describeGpuMachineError(next);
      if (wrong) throw new Error(wrong);
      const other = listed.find(
        (one) =>
          one.id !== machine.id &&
          one.host.toLowerCase() === typed.host.toLowerCase() &&
          (one.port ?? 22) === (typed.port ?? 22),
      );
      if (other) throw new Error(`${other.name} already has this address.`);
      await window.electronAPI.saveGpuMachine(next);
      if (active.current) onMoved();
    } catch (reason) {
      if (active.current) setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (active.current) setSaving(false);
    }
  };
  return (
    <form
      className="fs-address-part"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <Field
        label="Or enter the new address"
        error={error}
        hint="Paste the address or the whole ssh command from your provider's page."
      >
        {(control) => (
          <input
            {...control}
            className="fs-input fs-mono"
            autoComplete="off"
            spellCheck={false}
            placeholder="ubuntu@203.0.113.5"
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setError(null);
            }}
          />
        )}
      </Field>
      <div className="fs-row">
        <Button type="submit" variant="primary" pending={saving} disabled={!text.trim()}>
          Use this address
        </Button>
      </div>
    </form>
  );
}
