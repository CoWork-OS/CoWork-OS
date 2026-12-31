/**
 * How many different renders the cached rows may come from before they are all drawn again.
 * Lower keeps less memory, higher redraws the rows less often.
 */
export const MAX_FEED_ROW_SCOPES = 12;

/**
 * Drawn feed rows, kept until what they show changes.
 *
 * A row's click handlers keep everything the render that drew it could see: the events, the
 * timeline, the task. Rows settle one at a time, so without a limit a long session keeps one old
 * copy of all of that per row. Once the rows come from too many renders, `startScope` drops them,
 * and the current render draws them all again.
 */
export class FeedRowNodeCache<TNode> {
  private readonly rows = new Map<string, { signature: string; node: TNode; scope: number }>();
  private scope = 0;

  constructor(private readonly maxScopes: number = MAX_FEED_ROW_SCOPES) {}

  /** Call once per render, before any row is read. */
  startScope(): void {
    this.scope += 1;
    if (this.scopeCount() > this.maxScopes) this.rows.clear();
  }

  read(key: string, signature: string, draw: () => TNode): TNode {
    const cached = this.rows.get(key);
    if (cached?.signature === signature) return cached.node;
    const node = draw();
    this.rows.set(key, { signature, node, scope: this.scope });
    return node;
  }

  keepOnly(keys: ReadonlySet<string>): void {
    for (const key of this.rows.keys()) {
      if (!keys.has(key)) this.rows.delete(key);
    }
  }

  /** The number of different renders the cached rows come from. */
  scopeCount(): number {
    return new Set(Array.from(this.rows.values(), (row) => row.scope)).size;
  }
}
