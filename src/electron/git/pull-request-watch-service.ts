/**
 * Keeps watching the pull requests the person chose, whether or not their session is on screen.
 * The rules are in src/shared/pull-request-watch.ts; this reads GitHub on a timer, asks the
 * session to continue, tells the person, and merges when the person says so.
 */

import { createHash } from "crypto";
import {
  isReadyToMerge,
  parsePullRequestUrl,
  pullRequestHeadline,
  type PullRequestRef,
  type PullRequestStatus,
  type PullRequestStatusResult,
} from "../../shared/pull-request-follow-up";
import {
  askFailed,
  keepWatching,
  MAX_PULL_REQUEST_WATCHES,
  newPullRequestWatch,
  nextLookDelay,
  readStoredWatches,
  stepPullRequestWatch,
  watchMessage,
  type PullRequestMergeResult,
  type PullRequestWatch,
  type PullRequestWatchNotice,
  type WatchedSession,
} from "../../shared/pull-request-watch";
import { accountProblem } from "../../shared/pull-request-review";
import { createLogger } from "../utils/logger";
import { hostWords } from "../../shared/code-host";
import { acceptMergeRequest, gitLabAccount, runGlab } from "./gitlab";
import { activeAccount, type RunGh } from "./pull-request-status";

const logger = createLogger("PullRequestWatch");

/** Nothing is read while the app is still starting. */
const FIRST_LOOK_DELAY_MS = 20_000;
const MIN_DELAY_MS = 1_000;

export interface PullRequestWatchDeps {
  load(): unknown;
  save(value: { watches: PullRequestWatch[] }): boolean;
  /** Reads a pull request the session opened; throws for any other. */
  readOpened(taskId: string, url: string, force: boolean): Promise<PullRequestStatusResult>;
  /** Reads a pull request that the caller checked: when its watch began, or before its merge. */
  read(pr: PullRequestRef, options?: { force?: boolean }): Promise<PullRequestStatusResult>;
  /** What the session can take now; null when it was deleted or archived. */
  session(taskId: string): WatchedSession | null;
  ask(taskId: string, message: string, messageId: string): Promise<void>;
  tell(taskId: string, notice: PullRequestWatchNotice): void | Promise<void>;
  changed(watches: PullRequestWatch[]): void;
  /** A pull request was found merged, by whoever merged it. */
  merged?(taskId: string, status: PullRequestStatus): void;
  runGh: RunGh;
  runGlab?: RunGh;
  now?: () => number;
}

const keyOf = (pr: PullRequestRef) => pr.url.toLowerCase();

export class PullRequestWatchService {
  private readonly watches = new Map<string, PullRequestWatch>();
  private readonly due = new Map<string, number>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private looking = false;
  private started = false;
  private readonly merging = new Set<string>();

  constructor(private readonly deps: PullRequestWatchDeps) {}

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    for (const watch of readStoredWatches(this.deps.load())) {
      this.watches.set(keyOf(watch.pr), watch);
      this.due.set(keyOf(watch.pr), this.now() + FIRST_LOOK_DELAY_MS);
    }
    this.schedule();
  }

  stop(): void {
    this.started = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  list(): PullRequestWatch[] {
    return [...this.watches.values()].sort((a, b) => b.startedAt - a.startedAt);
  }

  /** Starts watching, or starts counting again on a watch that needed the person. */
  async watch(taskId: string, url: string): Promise<PullRequestWatch[]> {
    const pr = parsePullRequestUrl(url);
    if (!pr) throw new Error("Invalid pull request URL");
    if (!this.deps.session(taskId)) throw new Error("This session is archived.");
    const result = await this.deps.readOpened(taskId, pr.url, true);
    if (!result.ok) throw new Error(result.message);
    if (result.status.state === "merged" || result.status.state === "closed")
      throw new Error(`This pull request is already ${result.status.state}.`);
    const key = keyOf(pr);
    const current = this.watches.get(key);
    if (!current && this.watches.size >= MAX_PULL_REQUEST_WATCHES)
      throw new Error(`CoWork OS watches at most ${MAX_PULL_REQUEST_WATCHES} pull requests.`);
    const next =
      current?.taskId === taskId
        ? keepWatching(current, this.now())
        : newPullRequestWatch(taskId, pr, this.now());
    this.watches.set(key, next);
    await this.look(key, next, result);
    this.schedule();
    return this.list();
  }

  unwatch(url: string): PullRequestWatch[] {
    const pr = parsePullRequestUrl(url);
    if (pr && this.drop(keyOf(pr))) this.publish();
    this.schedule();
    return this.list();
  }

  /**
   * Merges for the person, only the commit they were shown, only as the account they were shown and
   * only while nothing stands in the way. The repository's own rules still apply: this never bypasses them. Without the session
   * that opened it, the caller has checked that the person may merge it from here.
   */
  async merge(
    openedBy: string | null,
    url: string,
    headSha: string,
    account: string,
  ): Promise<PullRequestMergeResult> {
    const pr = parsePullRequestUrl(url);
    if (!pr) throw new Error("Invalid pull request URL");
    const { name } = hostWords(pr);
    const key = keyOf(pr);
    const taskId = openedBy ?? this.watches.get(key)?.taskId ?? null;
    if (this.merging.has(key)) return { merged: false, message: "Already merging." };
    this.merging.add(key);
    let latest: PullRequestStatusResult | undefined;
    try {
      const before = taskId
        ? await this.deps.readOpened(taskId, pr.url, true)
        : await this.deps.read(pr, { force: true });
      if (!before.ok) return { merged: false, message: before.message };
      latest = before;
      const { status } = before;
      if (status.state === "merged") return this.merged(key, taskId, status);
      if (status.headSha !== headSha)
        return {
          merged: false,
          message: "It has a newer commit now. Look at it again, then merge.",
          newerCommit: true,
        };
      if (!isReadyToMerge(status))
        return {
          merged: false,
          message:
            status.mergeKnown === false && status.blockers.length === 0
              ? `${name} is still checking whether it can be merged. Try again in a moment.`
              : `Not merged: ${pullRequestHeadline(status)}.`,
        };
      const session = taskId ? this.deps.session(taskId) : null;
      if (session?.state === "busy" || session?.state === "waiting")
        return { merged: false, message: "The session is still working. Merge once it's done." };

      const glab = this.deps.runGlab ?? runGlab;
      // GitLab merges the way the project is set up; GitHub has to be told one of the ways.
      const method = pr.host === "gitlab" ? "merge" : await this.mergeMethod(pr);
      if (!method) return { merged: false, message: "Couldn't read how this repository merges." };
      // Last, so that as little time as possible passes before the merge.
      const active =
        pr.host === "gitlab"
          ? await gitLabAccount(glab)
          : (await activeAccount(this.deps.runGh)).account;
      const changed = accountProblem(account, active, pr);
      if (changed) return { merged: false, message: `${changed} Nothing was merged.` };
      const out =
        pr.host === "gitlab"
          ? (await acceptMergeRequest(glab, pr, headSha)).out
          : await this.deps.runGh([
              "pr",
              "merge",
              pr.url,
              `--${method}`,
              "--match-head-commit",
              headSha,
            ]);
      const after = await this.deps.read(pr, { force: true });
      if (after.ok) latest = after;
      if (after.ok && after.status.state === "merged")
        return this.merged(key, taskId, after.status);
      if (out.code === 0)
        return {
          merged: false,
          message: `${name} accepted it and hasn't finished yet. The status here will follow.`,
        };
      logger.warn(`Merging ${pr.owner}/${pr.repo}#${pr.number} was refused (exit ${out.code}).`);
      return {
        merged: false,
        message: `${name} refused the merge. The account ${account} may not be allowed to merge here, or a rule stopped it. Open it on ${name} to see.`,
      };
    } finally {
      this.merging.delete(key);
      // What stopped the merge shows in the list now, not at the next look.
      const watch = this.watches.get(key);
      if (watch && latest) {
        await this.look(key, watch, latest);
        this.schedule();
      }
    }
  }

  private merged(
    key: string,
    taskId: string | null,
    status: PullRequestStatus,
  ): PullRequestMergeResult {
    if (this.drop(key)) this.publish();
    if (taskId) this.deps.merged?.(taskId, status);
    return { merged: true };
  }

  private async mergeMethod(pr: PullRequestRef): Promise<"squash" | "merge" | "rebase" | null> {
    const out = await this.deps.runGh([
      "repo",
      "view",
      `${pr.owner}/${pr.repo}`,
      "--json",
      "squashMergeAllowed,mergeCommitAllowed,rebaseMergeAllowed,viewerDefaultMergeMethod",
    ]);
    if (out.code !== 0) return null;
    try {
      const repo = JSON.parse(out.stdout) as Record<string, unknown>;
      const allowed = {
        squash: repo.squashMergeAllowed === true,
        merge: repo.mergeCommitAllowed === true,
        rebase: repo.rebaseMergeAllowed === true,
      };
      const preferred = String(repo.viewerDefaultMergeMethod ?? "").toLowerCase();
      const methods = ["squash", "merge", "rebase"] as const;
      return (
        methods.find((method) => method === preferred && allowed[method]) ??
        methods.find((method) => allowed[method]) ??
        null
      );
    } catch {
      return null;
    }
  }

  /** Looks at one watch. Anything that changed it meanwhile (Stop, a new start) wins. */
  private async look(
    key: string,
    watch: PullRequestWatch,
    reading?: PullRequestStatusResult,
  ): Promise<void> {
    if (!this.deps.session(watch.taskId)) {
      if (this.drop(key)) this.publish();
      return;
    }
    const result = reading ?? (await this.deps.read(watch.pr));
    const session = this.deps.session(watch.taskId);
    if (this.watches.get(key) !== watch) return;
    if (!session) {
      if (this.drop(key)) this.publish();
      return;
    }
    const step = stepPullRequestWatch(watch, result, session, this.now());
    if (step.ended) {
      this.drop(key);
      this.publish();
      if (step.ended === "merged" && result.ok) this.deps.merged?.(watch.taskId, result.status);
    } else {
      // Stored before the message goes out: after a crash the session isn't asked twice.
      this.put(key, step.watch);
      if (step.ask) await this.askSession(key, watch, step.watch, step.ask);
    }
    if (step.tell) await this.tell(watch.taskId, step.tell);
  }

  private async askSession(
    key: string,
    before: PullRequestWatch,
    asked: PullRequestWatch,
    problems: PullRequestWatch["problems"],
  ): Promise<void> {
    const { taskId, pr } = asked;
    const messageId = `pull-request-watch-${createHash("sha256")
      .update(`${pr.url.toLowerCase()}\n${asked.askedAt}`)
      .digest("hex")
      .slice(0, 32)}`;
    try {
      await this.deps.ask(taskId, watchMessage(pr, problems), messageId);
      if (this.watches.get(key) === asked && asked.sendFailures > 0)
        this.put(key, {
          ...asked,
          sendFailures: 0,
          told: asked.told === "not_sent" ? undefined : asked.told,
        });
    } catch (error) {
      logger.warn(`Couldn't ask session ${taskId} to continue:`, error);
      if (this.watches.get(key) !== asked) return;
      const step = askFailed(before, asked);
      this.put(key, step.watch);
      if (step.tell) await this.tell(taskId, step.tell);
    }
  }

  private async tell(taskId: string, notice: PullRequestWatchNotice): Promise<void> {
    try {
      await this.deps.tell(taskId, notice);
    } catch (error) {
      logger.warn("Couldn't show a pull request notice:", error);
    }
  }

  private put(key: string, watch: PullRequestWatch): void {
    this.watches.set(key, watch);
    this.due.set(key, this.now() + nextLookDelay(watch, this.now()));
    this.publish();
  }

  private drop(key: string): boolean {
    this.due.delete(key);
    return this.watches.delete(key);
  }

  private publish(): void {
    const watches = this.list();
    try {
      if (!this.deps.save({ watches })) logger.warn("Pull request watches could not be saved.");
    } catch (error) {
      logger.warn("Pull request watches could not be saved:", error);
    }
    this.deps.changed(watches);
  }

  private schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.started || this.looking || this.due.size === 0) return;
    const wait = Math.max(MIN_DELAY_MS, Math.min(...this.due.values()) - this.now());
    this.timer = setTimeout(() => void this.lookAtDue(), wait);
    this.timer.unref?.();
  }

  /** One after the other: a watch is never worth a burst of requests. */
  async lookAtDue(): Promise<void> {
    if (this.looking) return;
    this.looking = true;
    try {
      const now = this.now();
      const due = [...this.due].filter(([, at]) => at <= now);
      for (const [key] of due) {
        const watch = this.watches.get(key);
        if (!this.started) return;
        if (!watch) continue;
        try {
          await this.look(key, watch);
        } catch (error) {
          logger.warn("A pull request could not be checked:", error);
          this.due.set(key, this.now() + 5 * 60_000);
        }
      }
    } finally {
      this.looking = false;
      this.schedule();
    }
  }
}
