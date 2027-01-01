/**
 * The one thing the agent code knows about rented machines. A session asks for prices, a machine,
 * more money or the end of its own machine through this; the engine that writes down, orders and
 * watches is `rental-service.ts`, the same as for the person. Nothing here asks the person: the
 * tools do that, and call `rent` and `extend` only after a yes.
 */
import type { GpuMachine } from "../../../shared/gpu-machines";
import type { StudioCloudId, StudioOffer, StudioRental } from "../../../shared/studio";
import type { CloudDisk } from "./providers/types";
import { budgetStopAt, budgetWarnAt, costOf } from "./policy";
import type {
  ExtensionQuote,
  RentalService,
  TaskRentalView,
  TaskRentInput,
  TaskRentQuote,
} from "./rental-service";
import type { TaskFiles, TaskLeft } from "./task-files";

export interface TaskOffers {
  offers: StudioOffer[];
  disks: Array<CloudDisk & { cloud: StudioCloudId }>;
  /** By cloud: the name of the key a machine would get, never a path. */
  sshKeys: Partial<Record<StudioCloudId, string>>;
  problems: string[];
}

export interface TaskBudget {
  rentalId: string;
  costUsd: number;
  budgetUsd: number;
  stopsAt: number;
  warnsAt: number;
}

export interface TaskEndCheck extends TaskLeft {
  /** Work of the person, a Studio agent or another session there. A session may not discard it. */
  others: string[];
  /** The machine could not be looked at, so nobody knows what would be lost. */
  unread?: boolean;
}

export interface TaskRentals {
  /** Whether any cloud has a key. Reads only CoWork's own settings. */
  hasKey(): boolean;
  offers(): Promise<TaskOffers>;
  quote(input: TaskRentInput): Promise<TaskRentQuote>;
  /** `consent` is what the session could do when the person was asked. */
  rent(
    input: TaskRentInput & { shownHourlyUsd: number; consent?: string },
  ): Promise<{ rental: StudioRental } | { priceChanged: { hourlyUsd: number } }>;
  list(taskId: string): Promise<StudioRental[]>;
  view(rentalId: string, taskId: string): Promise<TaskRentalView>;
  /** The machine in the person's list, once it has an address. */
  machine(rental: StudioRental): GpuMachine | undefined;
  quoteExtension(rentalId: string, taskId: string, budgetUsd: number): Promise<ExtensionQuote>;
  extend(
    rentalId: string,
    taskId: string,
    budgetUsd: number,
    shownUsd: number,
  ): Promise<StudioRental>;
  /**
   * Ends it if `mayEnd` agrees to what would be lost. Answers what was found when it did not.
   */
  end(
    rentalId: string,
    taskId: string,
    mayEnd: (found: TaskEndCheck) => boolean,
  ): Promise<{ ordered: boolean; found: TaskEndCheck }>;
  /**
   * What the session could do when the person agreed to this rental, if the machine is still the
   * one that was rented. It is stored with the rental, so it outlives a restart.
   */
  consentOn(machine: GpuMachine, taskId: string): string | undefined;
  /** From memory: what a machine this session rented may still spend. */
  budgetOn(machineId: string, taskId: string): TaskBudget | undefined;
  /** What the files in the session's folder are now; undefined for a machine it did not rent. */
  files(machine: GpuMachine, taskId: string): TaskFilesPort | undefined;
}

export interface TaskFilesPort {
  look: (folder: string, signal?: AbortSignal) => ReturnType<TaskFiles["look"]>;
  remember: (
    snapshot: Awaited<ReturnType<TaskFiles["look"]>>,
    names: Iterable<string>,
  ) => Promise<void>;
}

export function createTaskRentals(deps: {
  rentals: RentalService;
  files: TaskFiles;
  machine: (id: string) => GpuMachine | undefined;
  /** The rounds that watch a rental have to run before anything is rented. */
  start: () => Promise<void>;
  now: () => number;
}): TaskRentals {
  const { rentals, files } = deps;
  const started = async <T>(work: () => Promise<T>): Promise<T> => {
    await deps.start();
    return work();
  };

  const look = async (rentalId: string, taskId: string): Promise<TaskEndCheck> => {
    const { rental } = await rentals.taskRental(rentalId, taskId);
    const nothing: TaskEndCheck = { running: [], files: [], others: [] };
    if (!rental.machineId) return nothing;
    const machine = deps.machine(rental.machineId);
    const [left, { others, unread }] = await Promise.all([
      machine ? files.left(rentalId, machine, taskId).catch(() => null) : null,
      rentals.othersOn(rentalId, taskId),
    ]);
    return {
      ...(left ?? nothing),
      others: [...others, ...(left?.others ?? [])],
      ...(left && !unread ? {} : { unread: true }),
    };
  };

  return {
    hasKey: () => rentals.hasKey(),
    offers: () =>
      started(async () => {
        const [{ offers, problems }, disks] = await Promise.all([
          rentals.offers(),
          // Renting works without a disk, so a list that fails must not hide the offers.
          rentals.disks().catch(() => null),
        ]);
        const clouds = [...new Set(offers.map((offer) => offer.cloud))];
        const names = await Promise.all(clouds.map((cloud) => rentals.sshKeyLabel(cloud)));
        return {
          offers,
          disks: disks ?? [],
          sshKeys: Object.fromEntries(clouds.map((cloud, index) => [cloud, names[index]])),
          problems: [
            ...problems.map(({ message }) => message),
            ...(disks ? [] : ["The disks of your account could not be read."]),
          ],
        };
      }),
    quote: (input) => started(() => rentals.quoteForTask(input)),
    rent: (input) => started(() => rentals.rentForTask(input)),
    list: (taskId) => rentals.ofTask(taskId),
    view: (rentalId, taskId) => rentals.taskRental(rentalId, taskId),
    machine: ({ machineId }) => (machineId ? deps.machine(machineId) : undefined),
    quoteExtension: (rentalId, taskId, budgetUsd) =>
      started(() => rentals.quoteExtension(rentalId, taskId, budgetUsd)),
    extend: (rentalId, taskId, budgetUsd, shownUsd) =>
      started(() => rentals.extendForTask(rentalId, taskId, budgetUsd, shownUsd)),
    end: (rentalId, taskId, mayEnd) =>
      started(async () => {
        let found: TaskEndCheck = { running: [], files: [], others: [] };
        const ordered = await rentals.endForTask(rentalId, taskId, async () => {
          found = await look(rentalId, taskId);
          return mayEnd(found);
        });
        return { ordered, found };
      }),
    consentOn: (machine, taskId) => rentals.consentOn(machine, taskId),
    budgetOn(machineId, taskId) {
      const entry = rentals.rentedForTask(machineId, taskId);
      const now = deps.now();
      const stopsAt = entry && budgetStopAt(entry, now);
      if (!entry || stopsAt === undefined) return undefined;
      return {
        rentalId: entry.rental.id,
        costUsd: costOf(entry, now),
        budgetUsd: entry.rental.capUsd,
        stopsAt,
        warnsAt: budgetWarnAt(entry.rental, stopsAt),
      };
    },
    files(machine, taskId) {
      const rentalId = rentals.rentedForTask(machine.id, taskId)?.rental.id;
      if (!rentalId) return undefined;
      return {
        look: (folder, signal) => files.look(machine, taskId, folder, signal),
        remember: (snapshot, names) => files.remember(rentalId, snapshot, names),
      };
    },
  };
}

let current: TaskRentals | null = null;

/** Set while the Studio runs: in the app, never in a headless run. */
export function setTaskRentals(rentals: TaskRentals | null): void {
  current = rentals;
}

export function getTaskRentals(): TaskRentals | null {
  return current;
}
