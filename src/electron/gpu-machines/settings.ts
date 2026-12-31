/**
 * The GPU machines the person added, kept in encrypted settings storage: addresses, key file
 * paths and trusted host keys. Private keys stay in their own files and are read only by ssh.
 */
import { randomUUID } from "crypto";
import { isValidSshHostKey } from "../../shared/ssh-host-key";
import {
  describeGpuMachineError,
  MAX_GPU_MACHINES,
  normalizeGpuMachine,
  type GpuMachine,
  type GpuMachineInput,
} from "../../shared/gpu-machines";
import { SecureSettingsRepository } from "../database/SecureSettingsRepository";
import { createLogger } from "../utils/logger";

const log = createLogger("GpuMachines");
const CATEGORY = "gpu-machines";

export class GpuMachineSettingsManager {
  private static cached: GpuMachine[] | null = null;

  /** The machines that can be used now; none while settings storage cannot be read. */
  static list(): GpuMachine[] {
    if (!this.cached && !SecureSettingsRepository.isInitialized()) return [];
    try {
      return this.load();
    } catch (error) {
      log.error("Failed to load GPU machines:", error);
      return [];
    }
  }

  /** Fails when the stored list cannot be read, so a change never replaces an unread list. */
  private static load(): GpuMachine[] {
    if (!this.cached) {
      const stored = SecureSettingsRepository.getInstance().loadWithStatus<{
        machines?: unknown;
      }>(CATEGORY);
      // Not cached on failure: a keychain that is locked now may open later.
      if (stored.status !== "success" && stored.status !== "not_found") {
        throw new Error("The saved GPU machines can't be read right now.");
      }
      const machines = Array.isArray(stored.data?.machines) ? stored.data.machines : [];
      this.cached = machines
        .map(normalizeGpuMachine)
        .filter((machine): machine is GpuMachine => machine !== null)
        .slice(0, MAX_GPU_MACHINES);
    }
    return this.cached.slice();
  }

  static get(id: string): GpuMachine | undefined {
    return this.list().find((machine) => machine.id === id);
  }

  /** Adds a machine, or changes the one with the given id. */
  static save(input: GpuMachineInput): GpuMachine {
    return this.write(input, false);
  }

  /** Only for a rental the provider listed again. Its jobs still refer to the original id. */
  static restoreRental(input: GpuMachineInput & { id: string }): GpuMachine {
    return this.write(input, true);
  }

  private static write(input: GpuMachineInput, restoring: boolean): GpuMachine {
    const problem = describeGpuMachineError(input);
    if (problem) throw new Error(problem);
    const machines = this.load();
    const existing = input.id ? machines.find((machine) => machine.id === input.id) : undefined;
    if (restoring && existing) throw new Error("That GPU machine is already in the list.");
    if (input.id && !existing && !restoring)
      throw new Error("That GPU machine is no longer in the list.");
    const id = restoring ? input.id : (existing?.id ?? randomUUID());
    const next = normalizeGpuMachine({ ...input, id });
    if (!next || next.id !== id) throw new Error("The GPU machine could not be saved.");
    const sameName = (machine: GpuMachine) =>
      machine.id !== next.id && machine.name.toLowerCase() === next.name.toLowerCase();
    if (machines.some(sameName)) throw new Error(`There is already a machine named ${next.name}.`);
    // A trusted key belongs to one address: a different one has to be trusted again.
    if (existing?.hostKey && existing.host === next.host && existing.port === next.port) {
      next.hostKey = existing.hostKey;
    }
    if (!existing && machines.length >= MAX_GPU_MACHINES) {
      throw new Error(`You can add up to ${MAX_GPU_MACHINES} GPU machines.`);
    }
    this.store(
      existing
        ? machines.map((machine) => (machine.id === next.id ? next : machine))
        : [...machines, next],
    );
    return next;
  }

  static trustHostKey(id: string, publicKey: string): void {
    if (!isValidSshHostKey(publicKey)) throw new Error("That is not a valid SSH host key.");
    const machines = this.load();
    if (!machines.some((machine) => machine.id === id)) {
      throw new Error("That GPU machine is no longer in the list.");
    }
    this.store(
      machines.map((machine) => (machine.id === id ? { ...machine, hostKey: publicKey } : machine)),
    );
  }

  static remove(id: string): void {
    this.store(this.load().filter((machine) => machine.id !== id));
  }

  static clearCache(): void {
    this.cached = null;
  }

  private static store(machines: GpuMachine[]): void {
    if (!SecureSettingsRepository.getInstance().save(CATEGORY, { machines })) {
      throw new Error("The GPU machine was not saved: secure storage refused the write.");
    }
    this.cached = machines;
  }
}
