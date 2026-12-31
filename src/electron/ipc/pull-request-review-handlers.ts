import { ipcMain, type IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import type { GitHubProject } from "../../shared/github-work";
import { parsePullRequestUrl, type PullRequestRef } from "../../shared/pull-request-follow-up";
import {
  MAX_REVIEW_COMMENTS,
  MAX_REVIEW_TEXT,
  PULL_REQUEST_REVIEW_CHANNELS as C,
} from "../../shared/pull-request-review";
import type { PullRequestMergeResult } from "../../shared/pull-request-watch";
import { repositoryKey } from "../../shared/code-host";
import { runGlab } from "../git/gitlab";
import { GitLabReviewService } from "../git/gitlab-review";
import { PullRequestReviewService } from "../git/pull-request-review";
import { runGh } from "../git/pull-request-status";
import { RATE_LIMIT_CONFIGS, rateLimiter } from "../utils/rate-limiter";
import { UUIDSchema, validateInput } from "../utils/validation";

/** Sessions asked whether they opened a pull request, before it is merged. */
const MAX_OPENERS_ASKED = 8;

const target = z
  .object({ url: z.string().min(1).max(300), taskId: UUIDSchema.optional() })
  .strict();
const headSha = z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/);
const written = z.string().max(MAX_REVIEW_TEXT).regex(/\S/, "is empty");
const threadId = z.string().regex(/^[\w=+/-]{1,200}$/);
/** The account the window showed. It is only compared with the active one. */
const account = z.string().max(100);
const atCommit = target.extend({ headSha });
const merge = atCommit.extend({ account });
const review = merge.extend({
  event: z.enum(["COMMENT", "APPROVE", "REQUEST_CHANGES"]),
  body: z.string().max(MAX_REVIEW_TEXT),
  comments: z
    .array(
      z
        .object({
          path: z.string().min(1).max(4096),
          line: z.number().int().positive().max(100_000_000),
          side: z.enum(["LEFT", "RIGHT"]),
          body: written,
        })
        .strict(),
    )
    .max(MAX_REVIEW_COMMENTS),
});
const reply = target.extend({ threadId, body: written, account });
const resolve = target.extend({ threadId, resolved: z.boolean() });

/**
 * Reading and reviewing a pull request, for the owner in the app's own window. A window names a
 * pull request by its address; whether it may be read, its id and its lines are looked up here.
 */
export function setupPullRequestReviewHandlers(deps: {
  projects(): Promise<Pick<GitHubProject, "owner" | "repo" | "host">[]>;
  /** Whether a session opened this pull request, from its own events. */
  opened(taskId: string, pr: PullRequestRef): Promise<boolean>;
  /** Sessions that may have opened it. */
  sessionsOn(pr: PullRequestRef, branch?: string): Promise<string[]>;
  merge(
    openedBy: string | null,
    url: string,
    headSha: string,
    account: string,
  ): Promise<PullRequestMergeResult>;
  isOwner(event: IpcMainInvokeEvent): boolean;
  authorizeTask(
    event: IpcMainInvokeEvent,
    taskId: string,
    capability: "view" | "manage",
  ): Promise<unknown>;
}): void {
  const onGitHub = new PullRequestReviewService({ run: runGh });
  const onGitLab = new GitLabReviewService({ run: runGlab });
  const serviceFor = (pr: PullRequestRef) => (pr.host === "gitlab" ? onGitLab : onGitHub);

  /** One of the person's projects, or a pull request that a session of theirs opened. */
  async function permitted(
    event: IpcMainInvokeEvent,
    { url, taskId }: z.infer<typeof target>,
  ): Promise<PullRequestRef> {
    const pr = parsePullRequestUrl(url);
    if (!pr) throw new Error("Invalid pull request URL");
    const repository = repositoryKey(pr);
    if ((await deps.projects()).some((project) => repositoryKey(project) === repository)) return pr;
    if (taskId) {
      await deps.authorizeTask(event, taskId, "manage");
      if (await deps.opened(taskId, pr)) return pr;
    }
    throw new Error("This pull request isn't in one of your projects.");
  }

  /** The session that opened it still has a say in its merge, whoever asks for it. */
  async function openerOf(pr: PullRequestRef, taskId?: string): Promise<string | null> {
    const asked = new Set(taskId ? [taskId] : []);
    for (const id of await deps.sessionsOn(pr, serviceFor(pr).headBranch(pr))) asked.add(id);
    for (const id of [...asked].slice(0, MAX_OPENERS_ASKED))
      if (await deps.opened(id, pr)) return id;
    return null;
  }

  function handle<T extends z.infer<typeof target>>(
    channel: string,
    schema: z.ZodType<T>,
    perform: (pr: PullRequestRef, input: T) => Promise<unknown>,
  ) {
    rateLimiter.configure(channel, RATE_LIMIT_CONFIGS.standard);
    ipcMain.handle(channel, async (event, raw: unknown) => {
      if (!deps.isOwner(event)) throw new Error("Open this in the owner's desktop app.");
      if (!rateLimiter.check(channel)) throw new Error("Wait a moment, then try again.");
      const input = validateInput(schema, raw, "pull request request");
      return perform(await permitted(event, input), input);
    });
  }

  handle(C.READ, target, (pr) => serviceFor(pr).read(pr));
  handle(C.FILES, atCommit, (pr, input) => serviceFor(pr).files(pr, input.headSha));
  handle(C.SUBMIT, review, (pr, { headSha, event, body, comments, account }) =>
    serviceFor(pr).submit(pr, { headSha, event, body, comments }, account),
  );
  handle(C.REPLY, reply, (pr, input) =>
    serviceFor(pr).reply(pr, input.threadId, input.body, input.account),
  );
  handle(C.RESOLVE, resolve, (pr, input) =>
    serviceFor(pr).resolve(pr, input.threadId, input.resolved),
  );
  handle(C.MERGE, merge, async (pr, input) =>
    deps.merge(await openerOf(pr, input.taskId), pr.url, input.headSha, input.account),
  );
}
