/**
 * Reads from a drive that may not answer. A network drive that went away, or a disk that sleeps,
 * can hold a read for minutes, and each such read holds one of the few threads that the whole
 * app reads files with. So nobody waits longer than a moment, and one thing is never asked for
 * again while the last question about it is still open.
 */

/** The answer, or null when it takes longer than `ms`. The work itself goes on. */
export async function within<T>(work: Promise<T>, ms: number): Promise<{ value: T } | null> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  try {
    return await Promise.race([work.then((value) => ({ value })), late]);
  } finally {
    clearTimeout(timer);
  }
}

export class PatientReads {
  private readonly late = new Map<string, Promise<void>>();

  constructor(
    private readonly waitMs: number,
    /** An answer came after its caller had gone on without it, or the read failed by then. */
    private readonly answered: (key: string) => void,
  ) {}

  /** Null when there is no answer yet; `answered` tells when it is worth asking again. */
  async soon<T>(key: string, read: () => Promise<T>): Promise<{ value: T } | null> {
    if (this.late.has(key)) return null;
    const work = read();
    const answer = await within(work, this.waitMs);
    if (answer || this.late.has(key)) return answer;
    const done = () => {
      this.late.delete(key);
      this.answered(key);
    };
    this.late.set(key, work.then(done, done));
    return null;
  }

  isLate(key: string): boolean {
    return this.late.has(key);
  }

  /** For what can wait: resolves once nothing asked about this is without an answer. */
  async settled(key: string): Promise<void> {
    await this.late.get(key);
  }
}
