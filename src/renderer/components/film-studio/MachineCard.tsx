/**
 * One machine: what it is, what its cards do, what it costs, and whether a film's crew may use
 * it. A rented one also shows its plan and how to end it; one with an unknown host key shows the
 * fingerprint before anything is sent to it.
 */
import { memo, useState } from "react";
import {
  Ellipsis,
  KeyRound,
  LogIn,
  MapPin,
  Power,
  RefreshCw,
  Settings2,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import {
  STUDIO_CLOUD_LABELS,
  rentalPriceUnknown,
  type StudioProject,
  type StudioMachine,
  type StudioRental,
} from "../../../shared/studio";
import { useStudioNow, type StudioActions } from "../../state/film-studio-store";
import { formatCount } from "../../utils/plural";
import { unpricedRental } from "./film-model";
import { formatDuration, formatNumber, formatUsd, UNKNOWN, type StudioTone } from "./format";
import { GpuMeters, LoadLine } from "./GpuMeters";
import {
  describeCards,
  describeRental,
  endsItself,
  formatPrice,
  isRentalClosed,
  plannedEndAt,
} from "./machine-model";
import {
  Button,
  Chip,
  CopyButton,
  InlineError,
  Menu,
  RelativeTime,
  StatusDot,
  Switch,
  type MenuItem,
} from "./primitives";

export interface MachineCardProps {
  machine: StudioMachine;
  /** Its open rental, when CoWork rented it. */
  rental: StudioRental | undefined;
  /** Shows the switch that lets the crew of this film start renders here. */
  film: StudioProject | null;
  actions: StudioActions;
  onEnd: (rentalId: string) => void;
  onPlan: (rentalId: string) => void;
  /** Lets the crew of the film use it, or no longer. */
  onCrew: (machineId: string, allowed: boolean) => void;
  onSignIn: (machineId: string) => void;
  onEdit: () => void;
  /** Both only for a machine the person added; a rented one follows its provider. */
  onAddress: (machineId: string) => void;
  onRemove: (machineId: string) => void;
}

/** The name of the request that lets a film's crew use a machine. */
export const crewKey = (filmId: string, machineId: string) => `machine-crew:${filmId}:${machineId}`;

export const MachineCard = memo(function MachineCard({
  machine,
  rental,
  film,
  actions,
  onEnd,
  onPlan,
  onCrew,
  onSignIn,
  onEdit,
  onAddress,
  onRemove,
}: MachineCardProps) {
  const checkKey = `machine-check:${machine.id}`;
  const allowKey = crewKey(film?.id ?? "", machine.id);
  const checking = actions.isPending(checkKey);
  /** Checked by hand: then the time of the reading is the answer, however new it is. */
  const [checked, setChecked] = useState(false);
  const error = actions.errorOf(checkKey) ?? actions.errorOf(allowKey);
  const check = async () => {
    const answer = await actions.request(checkKey, "machines.check", { machineId: machine.id });
    setChecked(answer.ok);
  };
  const cards = describeCards(machine.gpus);
  const reachable = machine.reachable === "yes";
  const canEnd = rental && !isRentalClosed(rental) && rental.state !== "ending";

  const items: MenuItem[] = [
    {
      id: "check",
      label: "Read it now",
      icon: RefreshCw,
      disabled: checking,
      onSelect: () => void check(),
    },
    {
      id: "signin",
      label: "Add a sign-in…",
      hint: "Claude Code or Codex on this machine",
      icon: LogIn,
      onSelect: () => onSignIn(machine.id),
    },
    { id: "edit", label: "Edit in Settings", icon: Settings2, onSelect: onEdit },
  ];
  const added = !machine.rentalId;
  if (added) {
    items.push(
      {
        id: "address",
        label: "Change address…",
        hint: "When its server was replaced",
        icon: MapPin,
        onSelect: () => onAddress(machine.id),
      },
      {
        id: "remove",
        label: "Remove from the list…",
        icon: Trash2,
        separated: true,
        onSelect: () => onRemove(machine.id),
      },
    );
  }
  if (canEnd) {
    items.push(
      {
        id: "plan",
        label: "Change planned end…",
        icon: SlidersHorizontal,
        separated: true,
        onSelect: () => onPlan(rental.id),
      },
      {
        id: "end",
        label: "End machine…",
        icon: Power,
        danger: true,
        onSelect: () => onEnd(rental.id),
      },
    );
  }

  return (
    <article className="fs-machine" aria-label={machine.name}>
      <header className="fs-machine-head">
        <StatusDot tone={reachTone(machine)} />
        <h3 className="fs-truncate" title={`${machine.name} · ${machine.address}`}>
          {machine.name}
        </h3>
        <span className="fs-quiet fs-truncate" title={cards || machine.address}>
          {cards || machine.address}
        </span>
        <span className="fs-machine-price fs-num">
          {unpricedRental(machine) || (rental && rentalPriceUnknown(rental))
            ? "Rate unknown"
            : machine.hourlyUsd === undefined
              ? ""
              : `${formatPrice(machine.hourlyUsd)}/h`}
        </span>
        <Menu label={`More for ${machine.name}`} items={items}>
          <Ellipsis size={16} aria-hidden="true" />
        </Menu>
      </header>

      <MachineStates machine={machine} checking={checking} checked={checked} />
      {machine.reachable === "needs_trust" && <HostKey machine={machine} actions={actions} />}
      {machine.reachable === "no" && (
        <InlineError
          onRetry={() => void check()}
          retryLabel={checking ? "Trying…" : "Try again"}
          actions={
            added && (
              <>
                <Button size="sm" variant="plain" onClick={() => onRemove(machine.id)}>
                  Remove…
                </Button>
                <Button size="sm" onClick={() => onAddress(machine.id)}>
                  New address…
                </Button>
              </>
            )
          }
        >
          {machine.name} does not answer. {machine.error}{" "}
          {machine.runningJobs > 0 && "Jobs on it may still run. "}
          {machine.hourlyUsd || machine.rentalId ? "It may still cost money." : ""}
        </InlineError>
      )}
      {error && <InlineError>{error}</InlineError>}

      {machine.gpus.length > 0 && (
        <div className="fs-machine-readings">
          <GpuMeters gpus={machine.gpus} stale={!reachable} />
          <figure className="fs-machine-history">
            <LoadLine history={machine.history} />
            <figcaption>Mean load, last 60 readings</figcaption>
          </figure>
        </div>
      )}
      {reachable && machine.gpus.length === 0 && (
        <p className="fs-quiet">No NVIDIA card was found on this machine.</p>
      )}

      {(rental || film) && (
        <footer className="fs-machine-foot">
          {rental && <RentalPlan rental={rental} />}
          {rental && canEnd && (
            <Button size="sm" onClick={() => onEnd(rental.id)}>
              End machine…
            </Button>
          )}
          {film && (
            <Switch
              checked={film.crewMachineIds.includes(machine.id)}
              pending={actions.isPending(allowKey)}
              title={`Lets the agents of ${film.name} start and stop jobs on ${machine.name}. They can never rent or end a machine.`}
              onChange={(allowed) => onCrew(machine.id, allowed)}
            >
              Crew may use it
            </Switch>
          )}
        </footer>
      )}
    </article>
  );
});

function reachTone(machine: StudioMachine): StudioTone {
  if (machine.reachable === "no") return "error";
  if (machine.reachable === "needs_trust") return "attention";
  if (machine.reachable === "unknown") return "neutral";
  return machine.runningJobs > 0 ? "working" : "success";
}

/** One line of facts. What is not known is left out, except whether it answers at all. */
function MachineStates({
  machine,
  checking,
  checked,
}: {
  machine: StudioMachine;
  checking: boolean;
  checked: boolean;
}) {
  const now = useStudioNow();
  const { reachable, checkedAt, idleSince } = machine;
  const facts = [
    machine.diskFreeGb !== undefined && `${formatNumber(Math.round(machine.diskFreeGb))} GB free`,
    machine.load1 !== undefined &&
      `CPU load ${machine.load1.toFixed(1)}${machine.cpuCount ? ` of ${machine.cpuCount}` : ""}`,
    machine.memoryUsedMb !== undefined &&
      machine.memoryTotalMb !== undefined &&
      `RAM ${Math.round(machine.memoryUsedMb / 1024)} / ${Math.round(machine.memoryTotalMb / 1024)} GB`,
  ].filter(Boolean);
  return (
    <div className="fs-machine-states">
      <span role="status" className={checking ? undefined : "fs-visually-hidden"}>
        {checking ? (reachable === "yes" ? "Reading…" : "Connecting…") : ""}
      </span>
      {reachable === "unknown" && !checking && <span>Not read yet</span>}
      {reachable === "needs_trust" && <span>Waits for you to trust its key</span>}
      {reachable === "yes" && (
        <span>
          {machine.runningJobs > 0
            ? `${formatCount(machine.runningJobs, "job")} running`
            : "No job running"}
        </span>
      )}
      {idleSince !== undefined && (
        <Chip tone="warning" title="No card has worked and no job has run since then">
          Idle for {formatDuration((now - idleSince) / 1_000)}
        </Chip>
      )}
      {facts.map((fact) => (
        <span key={String(fact)} className="fs-num">
          {fact}
        </span>
      ))}
      {checkedAt !== undefined &&
        !checking &&
        (checked || reachable !== "yes" || now - checkedAt > 120_000) && (
          <span>
            Last reading <RelativeTime at={checkedAt} />
          </span>
        )}
    </div>
  );
}

function HostKey({ machine, actions }: { machine: StudioMachine; actions: StudioActions }) {
  const review = machine.hostKeyReview;
  const fingerprint = review?.fingerprint;
  const key = `machine-trust:${machine.id}`;
  const error = actions.errorOf(key);
  const changed = review?.issue === "changed";
  return (
    <div className="fs-host-key" data-tone={changed ? "error" : "attention"}>
      <KeyRound size={16} aria-hidden="true" />
      <div>
        <p>
          {changed
            ? "This address shows a different key than before. That is normal after renting a new machine at the same address, and a warning sign if it is the machine you used earlier."
            : "This is the first connection to this machine. Trust its key only if the fingerprint is the one your provider or the machine itself shows."}
        </p>
        {fingerprint ? (
          <>
            <p className="fs-row">
              <span className="fs-mono">
                {review.keyType} {fingerprint}
              </span>
              <CopyButton text={fingerprint} label="Copy fingerprint" />
            </p>
            <Button
              size="sm"
              pending={actions.isPending(key)}
              onClick={() =>
                void actions.request(key, "machines.trust", { machineId: machine.id, fingerprint })
              }
            >
              Trust this machine
            </Button>
          </>
        ) : (
          <p>The key could not be read. {machine.error}</p>
        )}
        {error && <InlineError>{error}</InlineError>}
      </div>
    </div>
  );
}

/** What a rental has cost, what it may cost, and when it ends. */
export function RentalPlan({ rental }: { rental: StudioRental }) {
  const now = useStudioNow();
  const state = describeRental(rental);
  const byItself = endsItself(rental.cloud);
  const endsAt = rental.task?.stopsAt ?? plannedEndAt(rental);
  const left = (endsAt - now) / 1_000;
  const over = rental.costUsd >= rental.capUsd;
  return (
    <div className="fs-rental-plan">
      {rentalPriceUnknown(rental) ? (
        <span data-tone="warning">Cost unknown</span>
      ) : (
        <span className="fs-num" data-tone={over ? "error" : undefined}>
          <strong>{Number.isFinite(rental.costUsd) ? formatUsd(rental.costUsd) : UNKNOWN}</strong>
          {/* Nobody stops a Lambda machine at its limit, so there it is only a plan, unless a
              session rented it: then CoWork OS does. */}
          {byItself || rental.task ? " of at most " : ", spending alert "}
          {formatUsd(rental.capUsd)}
        </span>
      )}
      {!isRentalClosed(rental) && rental.state !== "ending" && (
        <span
          className="fs-num"
          data-tone={left <= 0 ? "error" : left < 1_200 ? "warning" : undefined}
          title={new Date(endsAt).toLocaleString()}
        >
          {left <= 0
            ? `Planned end was ${formatDuration(-left)} ago`
            : rental.task
              ? `The session's budget ends it in ${formatDuration(left)}`
              : !byItself && !rental.endOnTime
                ? `Planned end in ${formatDuration(left)}, not automatic`
                : endsAt < rental.endsAt
                  ? `Ends in ${formatDuration(left)}, when ${formatUsd(rental.capUsd)} is used up`
                  : `Ends in ${formatDuration(left)}`}
        </span>
      )}
      {/* Of a session's machine this only means "after the session", which its alert says. */}
      {rental.endWhenDone &&
        !rental.task &&
        !isRentalClosed(rental) &&
        rental.state !== "ending" && (
          <span>
            Ends when all frames are here
            {rental.notDoneBecause && !rental.lateBecause && `. Not yet: ${rental.notDoneBecause}`}
          </span>
        )}
      {rental.lateBecause && !isRentalClosed(rental) && rental.state !== "ending" && (
        <span data-tone="warning">Not ended yet: {rental.lateBecause}</span>
      )}
      {rental.state === "ready" ? (
        <span>
          {STUDIO_CLOUD_LABELS[rental.cloud]} · {rental.region}
        </span>
      ) : (
        <>
          <Chip tone={state.tone}>{state.label}</Chip>
          <span className="fs-rental-detail">{state.detail}</span>
        </>
      )}
    </div>
  );
}
