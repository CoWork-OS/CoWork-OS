/**
 * All Studio windows share one main process. Record a start before its first write,
 * including uploads which never get their own job row. Once a job or turn is running,
 * the rental review sees it through its stored row. Reads and stops stay available.
 */
export class MachineActivity {
  private readonly writers = new Map<string, number>();
  private readonly readers = new Map<string, number>();
  private readonly checking = new Set<string>();

  async write<T>(machineId: string, work: () => Promise<T>): Promise<T> {
    if (this.checking.has(machineId)) {
      throw new Error(
        "CoWork OS is checking this machine before shutdown. Try again if it stays open.",
      );
    }
    this.writers.set(machineId, (this.writers.get(machineId) ?? 0) + 1);
    try {
      return await work();
    } finally {
      const left = this.writers.get(machineId)! - 1;
      if (left) this.writers.set(machineId, left);
      else this.writers.delete(machineId);
    }
  }

  /**
   * Files on their way to this computer. They block no check, but a machine that CoWork OS ends by
   * the clock waits for them.
   */
  async read<T>(machineId: string, work: () => Promise<T>): Promise<T> {
    this.readers.set(machineId, (this.readers.get(machineId) ?? 0) + 1);
    try {
      return await work();
    } finally {
      const left = this.readers.get(machineId)! - 1;
      if (left) this.readers.set(machineId, left);
      else this.readers.delete(machineId);
    }
  }

  isReading(machineId: string): boolean {
    return this.readers.has(machineId);
  }

  /** Never queue an old confirmation behind a transfer or another final review. */
  async finalCheck(machineId: string | undefined, check: () => Promise<void>): Promise<boolean> {
    if (machineId && (this.writers.has(machineId) || this.checking.has(machineId))) return false;
    if (machineId) this.checking.add(machineId);
    try {
      await check();
      return true;
    } finally {
      if (machineId) this.checking.delete(machineId);
    }
  }
}
