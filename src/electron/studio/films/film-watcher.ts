/** Looks at the frames and cuts of the film that is on screen, and tells the window about news. */
import { createLogger } from "../../utils/logger";

const logger = createLogger("StudioFilms");

export interface FilmWatcherDeps {
  /** Looks at the disk again. The same words mean that nothing changed. */
  scan: (filmId: string) => Promise<string>;
  changed: (filmId: string) => void;
  intervalMs: number;
}

export class FilmWatcher {
  private filmId: string | null = null;
  private timer: NodeJS.Timeout | undefined;
  private round = 0;
  private running: Promise<void> = Promise.resolve();
  /** What the window was told last, per film. */
  private readonly shown = new Map<string, string>();

  constructor(private readonly deps: FilmWatcherDeps) {}

  /** The window got what a scan with this answer would have found. */
  seen(filmId: string, found: string): void {
    this.shown.set(filmId, found);
  }

  watch(filmId: string | null): void {
    if (filmId === this.filmId) return;
    this.filmId = filmId;
    this.round += 1;
    clearTimeout(this.timer);
    // At once: frames may have come in while the page was hidden.
    if (filmId) this.next(filmId, this.round, 0);
  }

  forget(filmId: string): void {
    if (this.filmId === filmId) this.watch(null);
    this.shown.delete(filmId);
  }

  async stop(): Promise<void> {
    this.watch(null);
    await this.running;
  }

  private next(filmId: string, round: number, delay: number): void {
    this.timer = setTimeout(() => {
      this.running = this.look(filmId, round).finally(() => {
        // The next look starts after this one, so a slow drive never gets two at a time.
        if (round === this.round) this.next(filmId, round, this.deps.intervalMs);
      });
    }, delay);
    this.timer.unref?.();
  }

  private async look(filmId: string, round: number): Promise<void> {
    try {
      const now = await this.deps.scan(filmId);
      if (round !== this.round) return;
      const before = this.shown.get(filmId);
      if (before === now) return;
      this.shown.set(filmId, now);
      if (before !== undefined) this.deps.changed(filmId);
    } catch (error) {
      if (round === this.round) logger.debug("The film could not be looked at:", error);
    }
  }
}
