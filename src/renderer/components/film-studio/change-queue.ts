/**
 * Changes to something the main process stores as a whole, such as the list of machines a crew
 * may use. Two quick changes must not each start from the same old state, or the second one
 * undoes the first. Notes send only what changes and use the order alone.
 */
export class ChangeQueue<T extends object> {
  /** Saved, but not in the state the window knows yet. */
  private saved: Partial<T> = {};
  private last: Promise<boolean> = Promise.resolve(true);
  private waiting = 0;

  /**
   * Sends one change after the ones before it, on top of what those saved. `known` is asked
   * when its turn comes. Answers what `send` answers: whether it was saved.
   */
  change(
    change: Partial<T>,
    known: () => T,
    send: (value: T) => Promise<boolean>,
  ): Promise<boolean> {
    this.waiting += 1;
    const work = this.last
      .then(async () => {
        const done = await send({ ...known(), ...this.saved, ...change });
        if (done) this.saved = { ...this.saved, ...change };
        return done;
      })
      .finally(() => {
        this.waiting -= 1;
      });
    this.last = work.catch(() => false);
    return work;
  }

  /** A newer state arrived. What it already holds is no longer laid over later ones. */
  seen(holds: <K extends keyof T>(key: K, value: T[K]) => boolean): void {
    for (const key of Object.keys(this.saved) as Array<keyof T>) {
      if (holds(key, this.saved[key] as T[typeof key])) delete this.saved[key];
    }
  }

  /** Waits for changes on their way and answers whether the last one was saved. */
  async settled(): Promise<boolean> {
    return this.waiting === 0 || this.last;
  }
}
