/**
 * Rented machines in the person's list of GPU machines, where jobs, transfers and agents find
 * them. A machine is added when its provider reports an address, and taken off when it is gone.
 */
import {
  describeGpuMachineError,
  MAX_GPU_MACHINES,
  type GpuMachine,
} from "../../../shared/gpu-machines";
import type { GpuMachineSettingsManager } from "../../gpu-machines/settings";
import { createLogger } from "../../utils/logger";
import { isClosed, type RentalEntry } from "./policy";
import type { InstanceAddress } from "./providers/types";

const log = createLogger("StudioRentals");

export type RentalMachineSettings = Pick<
  typeof GpuMachineSettingsManager,
  "list" | "get" | "save" | "restoreRental" | "trustHostKey" | "remove"
>;

export class RentedMachines {
  constructor(
    private readonly settings: RentalMachineSettings,
    private readonly identityFile: string,
  ) {}

  /** Fails before money is spent when the machine could not be added to the list later. */
  checkRoom(name: string, entries: readonly RentalEntry[], identityFile?: string): void {
    const problem = describeGpuMachineError({
      name,
      host: "127.0.0.1",
      identityFile: identityFile ?? this.identityFile,
    });
    if (problem) throw new Error(problem);
    const machines = this.settings.list();
    const coming = entries.filter(({ rental }) => !isClosed(rental.state) && !rental.machineId);
    const names = [...machines, ...coming.map(({ rental }) => rental)].map((one) => one.name);
    if (names.some((one) => one.toLowerCase() === name.toLowerCase())) {
      throw new Error(`There is already a machine named ${name}.`);
    }
    if (machines.length + coming.length >= MAX_GPU_MACHINES) {
      throw new Error(
        `You can have up to ${MAX_GPU_MACHINES} GPU machines. Remove one in Settings first.`,
      );
    }
  }

  /** Adds the machine or follows a new address. Undefined when the person took it off the list. */
  save(
    { rental, notes }: RentalEntry,
    address: InstanceAddress,
    baseFolder: string | undefined,
  ): GpuMachine | undefined {
    const { settings } = this;
    const identityFile = notes.identityFile ?? this.identityFile;
    let machine = rental.machineId ? settings.get(rental.machineId) : undefined;
    const restoreId =
      !machine && notes.restoreMachineId === rental.machineId ? rental.machineId : undefined;
    if (rental.machineId && !machine && !restoreId) return undefined;
    if (!rental.machineId) {
      // Saved just before a crash, so the row never learned its id.
      machine = settings
        .list()
        .find(
          (one) =>
            one.identityFile === identityFile &&
            one.host === address.host &&
            (one.port ?? 22) === address.port,
        );
    }
    const moved = !sameAddress(notes.address, address);
    if (machine && !moved && machine.hourlyUsd === rental.hourlyUsd) return machine;
    const { hostKey: _trusted, ...kept } = machine ?? {
      name: this.freeName(rental.name),
      identityFile,
      baseFolder,
    };
    // An address the person changed by hand stays until the provider reports a new one.
    const at = moved || !machine ? address : machine;
    const input = {
      ...kept,
      host: at.host,
      port: at.port,
      user: at.user,
      hourlyUsd: rental.hourlyUsd,
    };
    const saved = restoreId
      ? settings.restoreRental({ ...input, id: restoreId })
      : settings.save(input);
    // Installed by the provider at the first start. Should the machine show another key, ssh
    // refuses it and the person is asked, as for any machine.
    if (notes.hostKey && !saved.hostKey) settings.trustHostKey(saved.id, notes.hostKey);
    return settings.get(saved.id) ?? saved;
  }

  /** Takes machines that no longer exist off the list. */
  dropEnded(entries: readonly RentalEntry[]): void {
    const listed = new Set(this.settings.list().map((machine) => machine.id));
    // An address that was handed on at once can have brought its entry to the next rental.
    for (const { rental } of entries) {
      if (!isClosed(rental.state) && rental.machineId) listed.delete(rental.machineId);
    }
    for (const { rental } of entries) {
      if (rental.state !== "ended" || !rental.machineId || !listed.has(rental.machineId)) continue;
      try {
        this.settings.remove(rental.machineId);
      } catch (error) {
        log.warn("An ended machine could not be taken off the list:", error);
      }
    }
  }

  private freeName(wanted: string): string {
    const taken = new Set(this.settings.list().map((machine) => machine.name.toLowerCase()));
    let name = wanted;
    for (let number = 2; taken.has(name.toLowerCase()); number++) {
      name = `${wanted.slice(0, 54)} ${number}`;
    }
    return name;
  }
}

export function sameAddress(one: InstanceAddress | undefined, other: InstanceAddress): boolean {
  return one?.host === other.host && one.port === other.port && one.user === other.user;
}
