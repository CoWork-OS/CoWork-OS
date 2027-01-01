import { isFilmProject } from "../../../shared/studio";
import type { StudioPageData } from "../../state/film-studio-store";
/**
 * Machines, renders, sign-ins on servers and clouds; the same view on its own page and as a tab
 * of a film. The page around it has the padding and the title.
 *
 * Props: StudioPageContext (studio-page.ts) and
 *   filmId, snapshot  null on its own page: then it shows the jobs of all films
 *   intent            what it was opened for (rent, or render with a shot); do it once and call
 *   onIntentDone      right away, so that coming back does not open it again
 *
 * Parts: AlertsList, RenderRow, MachineCard (GpuMeters), RentalRow, ServerAccounts, CloudKeys.
 * Dialogs: NewRenderDialog, RentDialog, EndMachineDialog, RentalPlanDialog, SignInDialog.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { ChevronDown, Plus } from "lucide-react";
import type {
  StudioProject,
  StudioJob,
  StudioMachine,
  StudioMachinesSnapshot,
} from "../../../shared/studio";
import { useStudioProjects, type StudioActions } from "../../state/film-studio-store";
import { ConfirmDialog } from "../ConfirmDialog";
import { AlertsList } from "./AlertsList";
import { ChangeQueue } from "./change-queue";
import { CloudKeys } from "./CloudKeys";
import { EndMachineDialog } from "./EndMachineDialog";
import { isJobOpen, seatOf } from "./film-model";
import { formatNumber, formatUsd } from "./format";
import { crewKey, MachineCard } from "./MachineCard";
import {
  ADDED_PRICE_NOTE,
  addedHourlyUsd,
  formatPrice,
  isRentalClosed,
  openPriceUnknown,
  jobsInOrder,
  MAX_CAP_USD,
  positiveNumber,
  runsAgain,
} from "./machine-model";
import { NewAddressDialog } from "./NewAddressDialog";
import { NewRenderDialog } from "./NewRenderDialog";
import {
  Button,
  Dialog,
  EmptyState,
  Field,
  InlineError,
  LoadingNote,
  Menu,
  Section,
} from "./primitives";
import { RentalPlanDialog } from "./RentalPlanDialog";
import { EarlierRentals, RentalRow } from "./RentalRow";
import { RenderRow } from "./RenderRow";
import { RentDialog } from "./RentDialog";
import { ServerAccounts } from "./ServerAccounts";
import { SignInDialog } from "./SignInDialog";
import type { MachinesIntent, StudioPageContext } from "./studio-page";
import { useFreshStart } from "./use-answer";
import "./machines.css";

export interface MachinesViewProps extends StudioPageContext {
  filmId: string | null;
  snapshot: StudioPageData | null;
  intent: MachinesIntent | null;
  onIntentDone: () => void;
}

type DialogKind =
  | { kind: "rent" }
  /** `repeatId`: a render that never started, to be filled in again. */
  | { kind: "render"; shotId: string | null; repeatId?: string }
  | { kind: "end"; rentalId: string }
  | { kind: "plan"; rentalId: string }
  | { kind: "limit" }
  | { kind: "address"; machineId: string }
  | { kind: "remove"; machineId: string }
  | { kind: "signin"; accountId?: string; machineId?: string };

/**
 * A dialog can be closed while its request is on its way. The id keeps the late answer from
 * closing another one that is open by then.
 */
type OpenDialog = DialogKind & { id: number };

const JOBS_SHOWN = 8;

export function MachinesView({
  machines,
  actions,
  filmId,
  snapshot,
  intent,
  onIntentDone,
  openSettings,
}: MachinesViewProps) {
  const { data, error, loading, refresh } = machines;
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [openJobId, setOpenJobId] = useState<string | null>(null);
  /** A render to go to as soon as it is in the list. */
  const [wantedJobId, setWantedJobId] = useState<string | null>(null);
  const rendersRef = useRef<HTMLDivElement>(null);
  const opened = useRef(0);
  const open = useCallback((next: DialogKind) => {
    opened.current += 1;
    setDialog({ ...next, id: opened.current });
  }, []);

  const done = useRef(onIntentDone);
  done.current = onIntentDone;
  useEffect(() => {
    if (!intent) return;
    open(intent);
    done.current();
  }, [intent, open]);

  const dialogId = dialog?.id;
  const close = () => setDialog((current) => (current?.id === dialogId ? null : current));
  const endMachine = useCallback((rentalId: string) => open({ kind: "end", rentalId }), [open]);
  const planMachine = useCallback((rentalId: string) => open({ kind: "plan", rentalId }), [open]);
  const signInOn = useCallback((machineId: string) => open({ kind: "signin", machineId }), [open]);
  const moveMachine = useCallback(
    (machineId: string) => open({ kind: "address", machineId }),
    [open],
  );
  const removeMachine = useCallback(
    (machineId: string) => open({ kind: "remove", machineId }),
    [open],
  );
  const [removeError, setRemoveError] = useState<string | null>(null);
  const prepareAgain = useCallback(
    (job: StudioJob) => open({ kind: "render", shotId: job.shotId, repeatId: job.id }),
    [open],
  );
  const toggleJob = useCallback(
    (jobId: string) => setOpenJobId((current) => (current === jobId ? null : jobId)),
    [],
  );
  const editMachines = useCallback(
    () => openSettings({ tab: "integrations", sub: "gpu" }),
    [openSettings],
  );
  const showJob = useCallback((jobId: string) => {
    setOpenJobId(jobId);
    setWantedJobId(jobId);
  }, []);
  const latest = useRef({ dialog, openJobId });
  latest.current = { dialog, openJobId };
  /** Goes on to the new run, unless the person has turned to something else meanwhile. */
  const showAgain = useCallback(
    (from: string, jobId: string) => {
      if (latest.current.openJobId === from && !latest.current.dialog) showJob(jobId);
    },
    [showJob],
  );

  const allJobs = snapshot?.jobs ?? data?.jobs;
  const jobs = useMemo(() => jobsInOrder(allJobs ?? []), [allJobs]);
  const jobIds = useMemo(() => new Set(jobs.map((job) => job.id)), [jobs]);
  useEffect(() => {
    if (!wantedJobId || !jobIds.has(wantedJobId)) return;
    setWantedJobId(null);
    const row = Array.from(
      rendersRef.current?.querySelectorAll<HTMLElement>("[data-job-id]") ?? [],
    ).find((element) => element.dataset.jobId === wantedJobId);
    row?.scrollIntoView({ block: "nearest" });
    row?.querySelector<HTMLElement>(".fs-render-open")?.focus({ preventScroll: true });
  }, [jobIds, wantedJobId]);
  const rentals = data?.rentals ?? [];
  const available = data?.machines.filter((machine) => !machine.startBlocked) ?? [];
  const rentalId = dialog?.kind === "end" || dialog?.kind === "plan" ? dialog.rentalId : null;
  const selected = rentals.find((rental) => rental.id === rentalId);
  const machineId =
    dialog?.kind === "address" || dialog?.kind === "remove" ? dialog.machineId : null;
  const added = data?.machines.find((machine) => machine.id === machineId && !machine.rentalId);
  const remove = async (id: string) => {
    close();
    setRemoveError(null);
    try {
      await window.electronAPI.removeGpuMachine(id);
      await refresh();
    } catch (reason) {
      setRemoveError(reason instanceof Error ? reason.message : String(reason));
    }
  };
  // A shared or recovered machine need not have an originating project. Apply
  // the current project's rules to its dialogs, as for a new rental.
  const allowFrameCompletion = !snapshot || isFilmProject(snapshot.film);
  const chosen =
    selected && !allowFrameCompletion ? { ...selected, canEndWhenDone: false } : selected;

  return (
    <div className="fs-machines">
      {error && (
        <InlineError onRetry={() => void refresh()}>
          {data ? "These readings may be out of date. " : ""}
          {error}
        </InlineError>
      )}
      {removeError && (
        <InlineError onDismiss={() => setRemoveError(null)}>
          The machine was not removed. {removeError}
        </InlineError>
      )}
      {loading && <LoadingNote>Loading machines…</LoadingNote>}
      {data && (
        <AlertsList
          alerts={data.alerts}
          rentals={rentals}
          jobIds={jobIds}
          actions={actions}
          onEnd={endMachine}
          onPlan={planMachine}
          onShowRender={showJob}
          onAddress={moveMachine}
        />
      )}
      {allJobs && (
        <Renders
          listRef={rendersRef}
          jobs={jobs}
          snapshot={snapshot}
          data={data}
          actions={actions}
          openJobId={openJobId}
          onToggle={toggleJob}
          onAgain={showAgain}
          onPrepare={snapshot ? prepareAgain : undefined}
          onNew={snapshot ? () => open({ kind: "render", shotId: null }) : undefined}
        />
      )}
      {data && (
        <>
          <MachineList
            data={data}
            snapshot={snapshot}
            actions={actions}
            onRent={() => open({ kind: "rent" })}
            onLimit={() => open({ kind: "limit" })}
            onEnd={endMachine}
            onPlan={planMachine}
            onSignIn={signInOn}
            onEdit={editMachines}
            onAddress={moveMachine}
            onRemove={removeMachine}
          />
          <ServerAccounts
            accounts={data.accounts}
            hasMachines={available.length > 0}
            actions={actions}
            onSignIn={(accountId) => open({ kind: "signin", accountId })}
          />
          <CloudKeys clouds={data.clouds} actions={actions} />
          <EarlierRentals rentals={rentals.filter(isRentalClosed)} actions={actions} />
        </>
      )}

      {dialog?.kind === "rent" && data && (
        <RentDialog
          key={dialog.id}
          snapshot={data}
          filmId={filmId}
          allowFrameCompletion={allowFrameCompletion}
          actions={actions}
          onClose={close}
        />
      )}
      {dialog?.kind === "render" && snapshot && (
        <NewRenderDialog
          key={dialog.id}
          snapshot={snapshot}
          machines={data}
          shotId={dialog.shotId}
          repeat={jobs.find((job) => job.id === dialog.repeatId)}
          actions={actions}
          onClose={close}
          onStarted={(jobId) => {
            if (latest.current.dialog?.id !== dialog.id) return;
            setDialog(null);
            setOpenJobId(jobId);
          }}
        />
      )}
      {dialog?.kind === "end" && chosen && !isRentalClosed(chosen) && (
        <EndMachineDialog
          key={dialog.id}
          rental={chosen}
          version={jobsVersion(data, chosen.machineId)}
          actions={actions}
          onClose={close}
        />
      )}
      {dialog?.kind === "plan" && chosen && !isRentalClosed(chosen) && (
        <RentalPlanDialog key={dialog.id} rental={chosen} actions={actions} onClose={close} />
      )}
      {dialog?.kind === "address" && data && added && (
        <NewAddressDialog
          key={dialog.id}
          machine={added}
          clouds={data.clouds}
          actions={actions}
          onClose={close}
          onMoved={() => {
            close();
            void refresh();
            // The name of the request on its card, which then says that it connects.
            void actions.request(`machine-check:${added.id}`, "machines.check", {
              machineId: added.id,
            });
          }}
        />
      )}
      {dialog?.kind === "remove" && added && (
        <ConfirmDialog
          title={`Remove ${added.name} from the list?`}
          message={
            (added.runningJobs > 0
              ? "CoWork OS can no longer follow its jobs or bring their files back. "
              : "") +
            "CoWork OS forgets its address and settings. If the machine still runs at its provider, it goes on costing money until you end it there."
          }
          confirmLabel="Remove"
          danger
          onConfirm={() => void remove(added.id)}
          onCancel={close}
        />
      )}
      {dialog?.kind === "limit" && data && (
        <MonthLimitDialog
          key={dialog.id}
          limitUsd={data.monthLimitUsd}
          actions={actions}
          onClose={close}
        />
      )}
      {dialog?.kind === "signin" && data && (
        <SignInDialog
          key={dialog.id}
          account={data.accounts.find((account) => account.id === dialog.accountId)}
          machines={chosenFirst(available, dialog.machineId)}
          accounts={data.accounts}
          actions={actions}
          onClose={close}
        />
      )}
    </div>
  );
}

/** The sign-in form starts with the first machine of its list. */
function chosenFirst(machines: readonly StudioMachine[], id: string | undefined): StudioMachine[] {
  return [...machines].sort((a, b) => Number(b.id === id) - Number(a.id === id));
}

/** Changes when the jobs of a machine change in a way that matters for ending it. */
function jobsVersion(
  snapshot: StudioMachinesSnapshot | null | undefined,
  machineId: string | undefined,
): string {
  const machine = snapshot?.machines.find((item) => item.id === machineId);
  return JSON.stringify([
    machineId,
    machine?.runningJobs,
    machine?.reachable,
    snapshot?.jobs
      .filter((job) => job.machineId === machineId)
      .map((job) => [job.id, job.state, job.sync.state]),
  ]);
}

// ---- Renders ---------------------------------------------------------------------------------

interface RendersProps {
  listRef: RefObject<HTMLDivElement | null>;
  jobs: readonly StudioJob[];
  snapshot: StudioPageData | null;
  data: StudioMachinesSnapshot | null;
  actions: StudioActions;
  openJobId: string | null;
  onToggle: (jobId: string) => void;
  onAgain: (from: string, jobId: string) => void;
  /** Both absent outside a film. */
  onPrepare?: (job: StudioJob) => void;
  onNew?: () => void;
}

function Renders(props: RendersProps) {
  return props.snapshot ? <RenderList {...props} /> : <RendersOfAllFilms {...props} />;
}

/** Only this page needs the names of all films. */
function RendersOfAllFilms(props: RendersProps) {
  const films = useStudioProjects(false).data;
  const names = useMemo(() => new Map(films?.map((film) => [film.id, film.name])), [films]);
  return <RenderList {...props} filmNames={names} />;
}

function RenderList({
  listRef,
  jobs,
  snapshot,
  data,
  actions,
  openJobId,
  onToggle,
  onAgain,
  onPrepare,
  onNew,
  filmNames,
}: RendersProps & { filmNames?: ReadonlyMap<string, string> }) {
  const [all, setAll] = useState(false);
  const movie = !!snapshot && isFilmProject(snapshot.film);
  const running = jobs.filter(isJobOpen).length;
  const limit = Math.max(JOBS_SHOWN, running);
  const shown = all ? jobs : jobs.filter((job, index) => index < limit || job.id === openJobId);
  const allBlocked =
    data?.machines.length && data.machines.every((machine) => machine.startBlocked)
      ? "No machine can start a job right now."
      : undefined;
  const machineOf = (machineId: string) =>
    data?.machines.find((machine) => machine.id === machineId);
  return (
    <Section
      title={movie ? "Renders" : "Linux jobs"}
      note={jobs.length > 0 ? `${running} running` : undefined}
      actions={
        onNew && (
          <Button size="sm" icon={Plus} onClick={onNew} disabled={!!allBlocked} title={allBlocked}>
            {movie ? "New render" : "New job"}
          </Button>
        )
      }
    >
      {jobs.length === 0 ? (
        <p className="fs-quiet">
          {onNew
            ? !movie
              ? "Run a command on a Linux machine, follow the log and retrieve files here."
              : "None yet. A render goes on when CoWork OS is closed, and its frames come back to the shot."
            : "None in the last day. Open a project to start one."}
        </p>
      ) : (
        <div ref={listRef}>
          <ul className="fs-list" aria-label={movie ? "Renders" : "Linux jobs"}>
            {shown.map((job) => (
              <RenderRow
                key={job.id}
                job={job}
                shotCode={snapshot?.shots.find((shot) => shot.id === job.shotId)?.code}
                seat={snapshot ? (seatOf(snapshot, job.seatId) ?? removedSeat(job)) : null}
                filmName={filmNames?.get(job.filmId)}
                hourlyUsd={machineOf(job.machineId)?.hourlyUsd}
                // Nothing is said about it before the machines are read.
                machineGone={data !== null && !machineOf(job.machineId)}
                startBlocked={machineOf(job.machineId)?.startBlocked}
                again={runsAgain(job, jobs)}
                actions={actions}
                open={job.id === openJobId}
                onToggle={onToggle}
                onAgain={onAgain}
                onPrepare={onPrepare}
              />
            ))}
          </ul>
          {jobs.length > limit && (
            <Button size="sm" variant="plain" onClick={() => setAll((current) => !current)}>
              {all ? "Show fewer" : `Show all ${jobs.length}`}
            </Button>
          )}
        </div>
      )}
    </Section>
  );
}

const REMOVED = { handle: "removed-agent", color: 0 };

/** An agent that left the crew must not turn into "You". */
const removedSeat = (job: StudioJob) => (job.seatId ? REMOVED : null);

// ---- Machines --------------------------------------------------------------------------------

function MachineList({
  data,
  snapshot,
  actions,
  onRent,
  onLimit,
  onEnd,
  onPlan,
  onSignIn,
  onEdit,
  onAddress,
  onRemove,
}: {
  data: StudioMachinesSnapshot;
  snapshot: StudioPageData | null;
  actions: StudioActions;
  onRent: () => void;
  onLimit: () => void;
  onEnd: (rentalId: string) => void;
  onPlan: (rentalId: string) => void;
  onSignIn: (machineId: string) => void;
  onEdit: () => void;
  onAddress: (machineId: string) => void;
  onRemove: (machineId: string) => void;
}) {
  const open = data.rentals.filter((rental) => !isRentalClosed(rental));
  // Keep the provider's end status and price visible without suggesting a failed SSH retry.
  // One that only waits for its last work still answers, so it keeps its card.
  const ready = new Set(open.filter(({ state }) => state === "ready").map(({ id }) => id));
  const available = data.machines.filter(
    (machine) => !machine.startBlocked || (machine.rentalId && ready.has(machine.rentalId)),
  );
  const machineIds = new Set(available.map((machine) => machine.id));
  const loose = open.filter((rental) => !rental.machineId || !machineIds.has(rental.machineId));
  const empty = available.length === 0 && loose.length === 0;
  const film = snapshot?.film ?? null;
  const allowCrew = useCrewMachines(film, actions);
  return (
    <Section
      title="Machines"
      note={empty ? undefined : formatNumber(available.length + loose.length)}
      actions={
        <>
          <Menu
            label="Add your own machine"
            title="Add your own machine"
            triggerClassName="fs-button plain sm"
            items={[
              {
                id: "own",
                label: "Add your own in Settings…",
                hint: "A workstation or server you reach over SSH",
                onSelect: onEdit,
              },
              {
                id: "limit",
                label:
                  data.monthLimitUsd === undefined
                    ? "Set a monthly limit…"
                    : "Change the monthly limit…",
                hint: "The most rented machines may cost in a month",
                separated: true,
                onSelect: onLimit,
              },
            ]}
          >
            Set up
            <ChevronDown size={12} aria-hidden="true" />
          </Menu>
          <Button size="sm" onClick={onRent}>
            Rent a GPU…
          </Button>
        </>
      }
    >
      <p className="fs-quiet">
        Machines, sign-ins, rentals and spending are shared across projects.{" "}
        {film && "The crew switch grants job access only to " + film.name + "."}
      </p>
      <Spending data={data} open={open.length} />
      {empty ? (
        <EmptyState
          title="No machines yet"
          actions={
            <>
              <Button onClick={onEdit}>Add your own in Settings</Button>
              <Button onClick={onRent}>Rent a GPU…</Button>
            </>
          }
        >
          Connect a Linux server over SSH, or rent a machine through your own cloud account.
        </EmptyState>
      ) : (
        <ul className="fs-list fs-machine-list" aria-label="Machines">
          {loose.map((rental) => (
            <li key={rental.id}>
              <RentalRow rental={rental} onEnd={onEnd} onPlan={onPlan} />
            </li>
          ))}
          {available.map((machine) => (
            <li key={machine.id}>
              <MachineCard
                machine={machine}
                rental={open.find(
                  (rental) => rental.machineId === machine.id || rental.id === machine.rentalId,
                )}
                film={film}
                actions={actions}
                onEnd={onEnd}
                onPlan={onPlan}
                onCrew={allowCrew}
                onSignIn={onSignIn}
                onEdit={onEdit}
                onAddress={onAddress}
                onRemove={onRemove}
              />
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

/**
 * Lets the crew of a film use a machine, or no longer. The main process stores the whole list,
 * so quick changes go one after another, each on top of the one before.
 */
function useCrewMachines(
  film: StudioProject | null,
  actions: StudioActions,
): (machineId: string, allowed: boolean) => void {
  const queue = useRef<{ filmId: string; changes: ChangeQueue<Record<string, boolean>> } | null>(
    null,
  );
  const latest = useRef({ film, request: actions.request });
  latest.current = { film, request: actions.request };
  const allowedIds = film?.crewMachineIds;
  useEffect(() => {
    if (!allowedIds) return;
    queue.current?.changes.seen((id, allowed) => allowedIds.includes(id) === allowed);
  }, [allowedIds]);
  return useCallback((machineId, allowed) => {
    const { film: current } = latest.current;
    if (!current) return;
    const filmId = current.id;
    if (queue.current?.filmId !== filmId) queue.current = { filmId, changes: new ChangeQueue() };
    let known = current.crewMachineIds;
    void queue.current.changes.change(
      { [machineId]: allowed },
      () => {
        const now = latest.current.film;
        if (now?.id === filmId) known = now.crewMachineIds;
        return crewRecord(known);
      },
      async (machines) => {
        const machineIds = Object.keys(machines).filter((id) => machines[id]);
        const key = crewKey(filmId, machineId);
        const { request } = latest.current;
        return (await request(key, "films.crewMachines", { filmId, machineIds })).ok;
      },
    );
  }, []);
}

const crewRecord = (ids: readonly string[]): Record<string, boolean> =>
  Object.fromEntries(ids.map((id) => [id, true]));

/** What machines cost. Hidden for people who never rented one and named no price. */
function Spending({ data, open }: { data: StudioMachinesSnapshot; open: number }) {
  const added = addedHourlyUsd(data.machines);
  const rents = open > 0 || data.monthUsd > 0 || data.monthLimitUsd !== undefined;
  const unknown = data.rentals.some(openPriceUnknown);
  if (!rents) {
    return added > 0 ? (
      <p className="fs-spending fs-num">
        <AddedPrice usd={added} />
      </p>
    ) : null;
  }
  const month = new Date().toLocaleDateString("en-GB", { month: "long" });
  const limit = data.monthLimitUsd;
  return (
    <p className="fs-spending fs-num">
      {unknown ? (
        <strong>Rental rate unknown</strong>
      ) : (
        <span>
          <strong>{formatUsd(data.runningHourlyUsd)}</strong> an hour{" "}
          {added > 0 ? "for what is rented here" : "now"}
        </span>
      )}
      {added > 0 && <AddedPrice usd={added} />}
      <span>
        {unknown && !data.todayUsd
          ? "Today’s total unknown"
          : `${unknown ? "At least " : ""}${formatUsd(data.todayUsd)} today`}
      </span>
      <span data-tone={limit !== undefined && data.monthUsd >= limit ? "error" : undefined}>
        {unknown && !data.monthUsd
          ? limit === undefined
            ? `${month} total unknown`
            : `${month} limit ${formatUsd(limit)}`
          : `${unknown ? "At least " : ""}${formatUsd(data.monthUsd)} in ${month}${limit === undefined ? "" : ` of at most ${formatUsd(limit)}`}`}
      </span>
      {open > 1 && <span>{open} rented machines</span>}
    </p>
  );
}

/** Beside the rentals and not in their sum: CoWork does not know when those are switched on. */
const AddedPrice = ({ usd }: { usd: number }) => (
  <span title={ADDED_PRICE_NOTE}>
    <strong>{formatPrice(usd)}</strong> an hour for machines you added
  </span>
);

function MonthLimitDialog({
  limitUsd,
  actions,
  onClose,
}: {
  limitUsd: number | undefined;
  actions: StudioActions;
  onClose: () => void;
}) {
  const [text, setText] = useState(limitUsd === undefined ? "" : String(limitUsd));
  const [checked, setChecked] = useState(false);
  const key = "month-limit";
  useFreshStart(actions, key);
  const usd = positiveNumber(text, MAX_CAP_USD);
  const none = text.trim() === "";
  const problem = actions.errorOf(key);
  const save = async () => {
    setChecked(true);
    if (!none && usd === null) return;
    const answer = await actions.request(key, "machines.monthLimit", { usd: none ? null : usd });
    if (answer.ok) onClose();
  };
  return (
    <Dialog
      size="sm"
      title="Monthly limit"
      description="CoWork OS rents no machine that could pass it. It ends none that already runs."
      onClose={onClose}
      onSubmit={() => void save()}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" pending={actions.isPending(key)}>
            {none ? "Save without a limit" : "Save limit"}
          </Button>
        </>
      }
    >
      <Field
        label="US dollars in a month"
        hint="Leave it empty for no limit."
        error={checked && !none && usd === null ? "Use an amount such as 200." : null}
      >
        {(control) => (
          <input
            {...control}
            className="fs-input fs-num"
            inputMode="decimal"
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        )}
      </Field>
      {problem && <InlineError>The limit was not changed. {problem}</InlineError>}
    </Dialog>
  );
}
