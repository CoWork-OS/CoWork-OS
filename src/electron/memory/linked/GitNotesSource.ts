/**
 * A linked Git repository (docs/linked-memory-design.md §2.2, step 2): cloned shallowly into
 * CoWork's own folder under the profile, indexed with `LocalNotesSource` folder semantics
 * (`.git` is skipped as a hidden folder), and kept equal to the remote branch.
 *
 * The first `warm` clones; after that the checkout is pulled when the source starts, on
 * Refresh, and when a search finds the last pull older than `LINKED_GIT_PULL_INTERVAL_MS`
 * (in the background, so a search never waits on the network). A failed pull keeps the old
 * checkout searchable and shows the error. Messages never carry URL credentials.
 */
import type { LinkedMemorySourceKind } from "../../../shared/linked-memory-types";
import { createLogger } from "../../utils/logger";
import { runMemoryRepoGit, type GitRunner } from "../repo/memory-repo-git";
import {
  LINKED_GIT_PULL_INTERVAL_MS,
  cloneLinkedGitRepo,
  linkedCheckoutPathProblem,
  linkedGitBranchProblem,
  linkedGitCheckoutDir,
  linkedGitErrorMessage,
  linkedGitRemoteProblem,
  pullLinkedGitRepo,
  removeLinkedGitCheckout,
} from "./linked-git";
import {
  LocalNotesSource,
  type LinkedNotesSource,
  type LinkedSearchHit,
  type LinkedSourceSnapshot,
} from "./LocalNotesSource";

const logger = createLogger("LinkedMemoryGit");

export interface GitNotesSourceOptions {
  id: string;
  name: string;
  remoteUrl: string;
  branch?: string;
  /** The folder holding all checkouts (`linkedMemoryCheckoutRoot()` in production). */
  checkoutRoot: string;
  git?: GitRunner;
  pullIntervalMs?: number;
  /** Tests only: accept a local fixture remote, as `MemoryRepoService` does. */
  allowLocalRemotesForTests?: boolean;
  now?: () => number;
}

export class GitNotesSource implements LinkedNotesSource {
  readonly id: string;
  readonly name: string;
  readonly kind: LinkedMemorySourceKind = "git";
  /** CoWork's checkout folder of this source. */
  readonly checkoutDir: string;
  private readonly inner: LocalNotesSource;
  private readonly git: GitRunner;
  private readonly now: () => number;
  private readonly interval: number;
  private cloned = false;
  private cloneError: string | undefined;
  private syncError: string | undefined;
  private lastPulledAt: number | null = null;
  private lastAttemptAt: number | null = null;
  private syncing: Promise<void> | null = null;
  private disposed = false;

  constructor(private readonly options: GitNotesSourceOptions) {
    this.id = options.id;
    this.name = options.name;
    this.checkoutDir = linkedGitCheckoutDir(options.checkoutRoot, options.id);
    this.git = options.git ?? runMemoryRepoGit;
    this.now = options.now ?? Date.now;
    this.interval = options.pullIntervalMs ?? LINKED_GIT_PULL_INTERVAL_MS;
    this.inner = new LocalNotesSource({
      id: options.id,
      name: options.name,
      kind: "git",
      path: this.checkoutDir,
      // The checkout changes only through a pull here, which rescans afterwards.
      watch: false,
      now: this.now,
      pathProblem: () => linkedCheckoutPathProblem(this.checkoutDir, options.checkoutRoot),
    });
  }

  snapshot(): LinkedSourceSnapshot {
    if (!this.cloned) {
      return {
        state: this.cloneError ? "error" : "cloning",
        ...(this.cloneError ? { problem: this.cloneError } : {}),
        files: 0,
        sections: 0,
        truncated: false,
        lastIndexedAt: null,
        lastPulledAt: this.lastPulledAt,
      };
    }
    return {
      ...this.inner.snapshot(),
      lastPulledAt: this.lastPulledAt,
      ...(this.syncError ? { syncError: this.syncError } : {}),
    };
  }

  /** Clone (first time) or pull without waiting. */
  warm(): void {
    void this.sync(false).catch(() => undefined);
  }

  /** Pull now (or retry the clone), then rescan; waits for the result. */
  async refresh(): Promise<LinkedSourceSnapshot> {
    await this.sync(true);
    return this.snapshot();
  }

  async search(text: string, limit: number): Promise<LinkedSearchHit[]> {
    if (!this.cloned) {
      throw new Error(`${this.name}: ${this.cloneError ?? "the repository is still being cloned"}`);
    }
    if (this.lastAttemptAt === null || this.now() - this.lastAttemptAt > this.interval) {
      this.warm();
    }
    return this.inner.search(text, limit);
  }

  async readSection(file: string, index: number) {
    if (!this.cloned) return null;
    return this.inner.readSection(file, index);
  }

  /** A repository is never pinned in prompts. */
  async readPinnedText(): Promise<null> {
    return null;
  }

  /** Stop; waits for a clone or pull in flight so the checkout can be deleted after. */
  async dispose(): Promise<void> {
    this.disposed = true;
    await this.syncing?.catch(() => undefined);
    await this.inner.dispose();
  }

  // ---------------------------------------------------------------------------

  private sync(force: boolean): Promise<void> {
    if (this.disposed) return Promise.resolve();
    if (!this.syncing) {
      this.syncing = this.runSync(force).finally(() => {
        this.syncing = null;
      });
    }
    return this.syncing;
  }

  private async runSync(force: boolean): Promise<void> {
    const root = this.options.checkoutRoot;
    const hasCheckout = (await linkedCheckoutPathProblem(this.checkoutDir, root)) === null;
    if (!hasCheckout) {
      await this.clone();
      return;
    }
    this.cloned = true;
    const fresh = this.lastAttemptAt !== null && this.now() - this.lastAttemptAt < this.interval;
    if (!force && fresh) {
      await this.inner.refresh();
      return;
    }
    this.lastAttemptAt = this.now();
    try {
      await pullLinkedGitRepo(this.git, this.checkoutDir);
      this.lastPulledAt = this.now();
      this.syncError = undefined;
    } catch (error) {
      this.syncError = linkedGitErrorMessage(error);
      logger.warn(`Pulling linked repository ${this.name} failed: ${this.syncError}`);
    }
    if (!this.disposed) await this.inner.refresh();
  }

  private async clone(): Promise<void> {
    const { remoteUrl, branch, checkoutRoot } = this.options;
    if (!this.options.allowLocalRemotesForTests) {
      const problem = linkedGitRemoteProblem(remoteUrl) ?? linkedGitBranchProblem(branch);
      if (problem) {
        this.cloneError = problem;
        return;
      }
    }
    this.cloned = false;
    this.cloneError = undefined;
    this.lastAttemptAt = this.now();
    try {
      // A half-finished clone from an earlier attempt is CoWork's own folder: start clean.
      await removeLinkedGitCheckout(checkoutRoot, this.id);
      await cloneLinkedGitRepo(this.git, {
        url: remoteUrl,
        branch,
        dir: this.checkoutDir,
        allowLocalRemotesForTests: this.options.allowLocalRemotesForTests,
      });
      this.lastPulledAt = this.now();
      this.syncError = undefined;
      this.cloned = true;
    } catch (error) {
      this.cloneError = linkedGitErrorMessage(error);
      logger.warn(`Cloning linked repository ${this.name} failed: ${this.cloneError}`);
      await removeLinkedGitCheckout(checkoutRoot, this.id).catch(() => undefined);
      return;
    }
    if (this.disposed) return;
    await this.inner.refresh();
  }
}
