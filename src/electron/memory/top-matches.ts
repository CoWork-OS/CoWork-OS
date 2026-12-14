/** Keep the same winners as a stable descending sort followed by slice(0, limit).
 * Compact in batches so most rows need only a score comparison. Equal scores
 * after a full batch always lose to the earlier entries at the cutoff. */
export class TopMatches<T> {
  private readonly matches: Array<{ value: T; score: number }> = [];
  private cutoff = -Infinity;

  private readonly limit: number;

  constructor(limit: number) {
    this.limit = Math.max(0, Math.trunc(limit) || 0);
  }

  add(value: T, score: number): void {
    if (score <= this.cutoff || this.limit <= 0) return;
    this.matches.push({ value, score });
    if (this.matches.length >= this.limit * 2) this.sorted();
  }

  sorted(): ReadonlyArray<{ value: T; score: number }> {
    this.matches.sort((a, b) => b.score - a.score);
    if (this.matches.length > this.limit) {
      this.matches.length = this.limit;
      this.cutoff = this.matches[this.limit - 1].score;
    }
    return this.matches;
  }
}
