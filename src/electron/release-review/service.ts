import { randomUUID } from "node:crypto";
import {
  DEFAULT_RELEASE_CRITERIA,
  type ReleaseApply,
  type ReleaseBoard,
  type ReviewRecipe,
  type ReviewPacketInput,
  type ReviewPacket,
  type ReleaseInvitation,
} from "../../shared/release-review";
import type { TaskEventReplayRepository } from "../database/repository-facades";
import type { SecureSettingsRepository } from "../database/SecureSettingsRepository";
import type { BranchAccess } from "../git/related-branches";
import type { TaskPullRequestIndex } from "../git/task-pull-requests";
import { redactSecrets } from "../memory/sensitive-content";
import { summaryText, hashText } from "../agent/handoff/snapshot";
import type { ReviewAttention } from "../../shared/review-attention";
import { reviewAttention } from "./attention";
import { compareExports } from "./comparison";
import {
  type StoredReview,
  record,
  reconcile,
  codeBinding,
  exportBinding,
  noteBinding,
  codeProblem,
  requestBinding,
} from "./decisions";
import { dependencies, type DependencySources } from "./dependencies";
import type { ReleaseFiles } from "./files";
import { observedEffects } from "./receipts";
import { assessRemote } from "./remote";
import {
  parsePullRequestUrl,
  type PullRequestStatusResult,
} from "../../shared/pull-request-follow-up";

interface Sources extends DependencySources {
  settings: SecureSettingsRepository;
  pullRequests: TaskPullRequestIndex;
  files: ReleaseFiles;
  events: TaskEventReplayRepository;
}
export interface Access {
  authorize: BranchAccess;
  by: string;
}

const stale = "The release changed. Refresh and inspect the new evidence before continuing.";
class ReviewReadConflict extends Error {}
const key = (id: string) => `release-review:${id}` as const;
const recipes = "release-review-recipes";

export class ReleaseReviewService {
  private readonly acting = new Set<string>();
  constructor(private readonly sources: Sources) {}

  private read(taskId: string): StoredReview {
    const row = this.sources.settings.loadWithStatus<StoredReview>(key(taskId), {
      recordBaseline: false,
    });
    if (row.status === "not_found")
      return {
        seq: 0,
        draft: { criteria: { ...DEFAULT_RELEASE_CRITERIA }, note: "", destination: "" },
        history: [],
        invitations: [],
      };
    if (row.status !== "success" || !row.data?.draft)
      throw new Error("Cannot read the saved release decisions on this computer.");
    return row.data;
  }

  private persist(taskId: string, state: StoredReview) {
    this.sources.settings.update<StoredReview>(key(taskId), (current) => {
      if ((current?.seq ?? 0) !== state.seq) throw new ReviewReadConflict(stale);
      return { ...state, seq: state.seq + 1 };
    });
    state.seq++;
  }

  private async current(taskId: string, access: Access) {
    // Work, the release dialog and another window can all discover a stale file
    // at once. Let one reader record the withdrawal and the others read it back.
    // Only the inspection may retry. A user's action still needs its exact version.
    try {
      return await this.inspectCurrent(taskId, access);
    } catch (error) {
      if (!(error instanceof ReviewReadConflict)) throw error;
      return this.inspectCurrent(taskId, access);
    }
  }

  private async inspectCurrent(taskId: string, access: Access) {
    await access.authorize(taskId, "manage");
    const { host, files, settings, pullRequests, events } = this.sources;
    const task = host.getTask(taskId);
    if (!task || task.agentConfig?.temporary || task.source === "side_chat" || !task.worktreeBranch)
      throw new Error("Choose a saved branch session for release review.");
    const state = this.read(taskId);
    const draft = state.draft;
    const [{ evidence, identities }, input, output, requests, receipts] = await Promise.all([
      dependencies(this.sources, task, access.authorize, state),
      files.inspect(access.authorize, draft.inputId),
      files.inspect(access.authorize, draft.outputId),
      pullRequests.list(taskId),
      events.findByTaskIdAndTypes(taskId, ["tool_receipt_recorded"], 100),
    ]);
    const activeReading =
      state.reading?.status &&
      (!requests.some((r) => r.url === draft.pullRequest) ||
        draft.pullRequest !== state.reading.status.url)
        ? { at: state.reading.at, error: "The PR is no longer linked to this task." }
        : state.reading;
    const board: ReleaseBoard = {
      taskId,
      version: "",
      draft,
      ...evidence,
      inputs: { input: input?.file, output: output?.file },
      accepted: state.accepted,
      comparison: state.comparison,
      comparisonCurrent: false,
      note: state.note,
      recipe: state.recipe,
      currentText: "",
      localReady: false,
      outstanding: [],
      requests,
      remote: assessRemote(activeReading, evidence.patch, identities, draft.criteria, Date.now()),
      history: state.history,
      invitations: state.invitations,
      deliveryRecords: state.deliveryRecords,
      recipes: settings.load<{ items: ReviewRecipe[] }>(recipes)?.items ?? [],
      deployment: "Unknown · no current deployment receipt",
      delivery: "Unknown · no matching delivery receipt",
    };
    const previous = state.history;
    reconcile(board, state);
    const observed = observedEffects(board, receipts, Date.now());
    if (observed) {
      state.deliveryRecords = board.deliveryRecords;
      record(
        state,
        "Delivery verified",
        observed.source + " · " + observed.id + " · " + new Date(observed.checkedAt).toISOString(),
      );
    }
    if (state.history !== previous) {
      this.persist(taskId, state);
      reconcile(board, state);
    } else if (this.read(taskId).seq !== state.seq) {
      throw new ReviewReadConflict(stale);
    }
    return { board, state, input, output };
  }

  async get(taskId: string, access: Access) {
    return (await this.current(taskId, access)).board;
  }

  /** Whether decisions were saved for this session. Its checkout is part of their evidence. */
  started(taskId: string): boolean {
    return this.read(taskId).seq > 0;
  }

  /** Receive only a status that the task's PR index actually read. An older cached
   * success cannot overwrite newer evidence or silently reinstate an approval. */
  observePullRequest(taskId: string, url: string, result: PullRequestStatusResult) {
    const state = this.read(taskId);
    const pr = state.draft.pullRequest;
    if (
      !pr ||
      url.toLowerCase() !== pr.toLowerCase() ||
      (result.ok && result.status.url.toLowerCase() !== pr.toLowerCase())
    )
      return;
    const at = result.ok ? result.status.fetchedAt : Date.now();
    if (state.reading && at <= state.reading.at) return;
    state.reading = result.ok
      ? { at, status: result.status }
      : { at, error: summaryText(result.message) };
    if (state.draft.criteria.remote !== "local" && state.note && !state.note.withdrawn) {
      const patch = state.accepted;
      const source = parsePullRequestUrl(pr);
      const remote = assessRemote(
        state.reading,
        patch && {
          head: patch.head,
          target: patch.target,
          branch: patch.check.branch,
          baseBranch: patch.check.baseBranch,
        },
        source ? [source.owner + "/" + source.repo] : [],
        state.draft.criteria,
        Date.now(),
      );
      if (!remote.checksPassed || (state.draft.criteria.remote === "merged" && !remote.merged)) {
        state.note.withdrawn = { at: Date.now(), reason: remote.summary };
        record(state, "Draft approval withdrawn", remote.summary);
      }
    }
    this.persist(taskId, state);
  }

  attention(ids: string[], access: Access): Promise<ReviewAttention[]> {
    return reviewAttention(
      ids,
      this.sources,
      access,
      (id) => this.started(id),
      (id) => this.get(id, access),
    );
  }

  private async exclusive<T>(id: string, action: () => Promise<T>) {
    if (this.acting.has(id)) throw new Error("Finish the current review action first.");
    this.acting.add(id);
    try {
      return await action();
    } finally {
      this.acting.delete(id);
    }
  }

  async apply({ taskId, version, action }: ReleaseApply, access: Access) {
    return this.exclusive(taskId, async () => {
      const { board, state, input, output } = await this.current(taskId, access);
      if (version !== board.version) throw new Error(stale);
      const { patch, draft } = board;
      const at = Date.now();
      switch (action.kind) {
        case "configure": {
          const next = action.draft;
          if (next.inputId && next.inputId === next.outputId)
            throw new Error("Choose a different export and source.");
          if (next.pullRequest && !board.requests.some((r) => r.url === next.pullRequest))
            throw new Error("Choose a PR opened by this session.");
          if (next.pullRequest !== draft.pullRequest) state.reading = undefined;
          const recipe =
            next.recipeId === state.recipe?.id
              ? state.recipe
              : board.recipes.find((r) => r.id === next.recipeId);
          if (next.recipeId && !recipe) throw new Error("Refresh the saved review list first.");
          if (
            recipe &&
            Object.entries(recipe.criteria).some(
              ([field, val]) =>
                JSON.stringify(next.criteria[field as keyof typeof next.criteria]) !==
                JSON.stringify(val),
            )
          )
            throw new Error("Detach the saved review before changing its required criteria.");
          state.recipe = recipe;
          if (/\d/u.test(next.note))
            throw new Error(
              "Keep numbers in the checked sentence. Use the introduction for context.",
            );
          for (const id of [next.inputId, next.outputId]) {
            if (id && !(await this.sources.files.inspect(access.authorize, id))?.file.hash)
              throw new Error("Select an available source and export.");
          }
          state.draft = next;
          record(
            state,
            "Release details saved",
            next.destination ? "Destination · " + next.destination : "Local review",
          );
          break;
        }
        case "accept": {
          const problem = codeProblem(board);
          if (problem || !patch?.check) throw new Error(problem || "Run a check first.");
          const hunks = [...new Set(action.hunks)];
          if (
            hunks.length !== patch.hunks.length ||
            !patch.hunks.every((h) => hunks.includes(h.id))
          )
            throw new Error("Review all sections of the patch before accepting it.");
          if (
            board.reviews.some(
              (r) => r.revision === patch.revision && r.status === "done" && r.verdict !== "agrees",
            ) &&
            !action.response?.trim()
          )
            throw new Error("Record how you resolved the independent reviewer’s concerns.");
          state.accepted = {
            at,
            by: access.by,
            response: action.response?.trim(),
            binding: codeBinding(board),
            revision: patch.revision,
            head: patch.head,
            target: patch.target,
            hunks,
            check: patch.check,
            reviews: board.reviews.filter((r) => r.revision === patch.revision),
            visual: board.visual,
            integration: board.integration,
          };
          record(
            state,
            "Code review accepted",
            patch.head.slice(0, 8) + " · " + hunks.length + " sections · " + access.by,
          );
          break;
        }
        case "check": {
          if (
            !input?.bytes ||
            !output?.bytes ||
            !input.file.hash ||
            !output.file.hash ||
            !patch?.head
          )
            throw new Error("Choose an available input and export and refresh the branch.");
          if (
            (input.resolvedPath ?? input.artifact?.path) ===
            (output.resolvedPath ?? output.artifact?.path)
          )
            throw new Error("The source and export refer to the same file.");
          state.comparison = compareExports(input.bytes, output.bytes, draft.criteria, {
            at,
            binding: exportBinding(board),
            head: patch.head,
            input: input.file.hash,
            output: output.file.hash,
          });
          record(
            state,
            state.comparison.passed ? "Export verified" : "Export needs attention",
            input.file.hash.slice(0, 8) +
              " → " +
              output.file.hash.slice(0, 8) +
              " · " +
              (state.comparison.claim || state.comparison.issues[0]),
          );
          break;
        }
        case "approve": {
          if (board.outstanding.length || !board.comparison?.passed || !patch)
            throw new Error(board.outstanding[0] || "Review the evidence first.");
          state.note = {
            at,
            by: access.by,
            binding: noteBinding(board),
            destination: draft.destination,
            text: board.currentText,
            input: board.comparison.input,
            output: board.comparison.output,
            head: patch.head,
          };
          record(
            state,
            "Draft approved locally",
            access.by + " · " + draft.destination + " · no message sent",
          );
          break;
        }
        case "withdraw": {
          if (!state.note || state.note.withdrawn) throw new Error("No current draft approval.");
          state.note.withdrawn = { at, reason: "Withdrawn by " + access.by };
          record(state, "Draft approval withdrawn", access.by);
          break;
        }
        case "refresh-remote": {
          if (!draft.pullRequest || !board.requests.some((r) => r.url === draft.pullRequest))
            throw new Error("Select a PR from this session first.");
          const result = await this.sources.pullRequests.status(taskId, draft.pullRequest, true);
          state.reading = result.ok
            ? { at: result.status.fetchedAt, status: result.status }
            : { at, error: summaryText(result.message) };
          record(
            state,
            "Read GitHub status",
            result.ok
              ? "PR #" +
                  result.status.number +
                  " · " +
                  result.status.state +
                  " · " +
                  (result.status.headSha?.slice(0, 8) || "unknown commit")
              : "Unknown",
          );
          break;
        }
        case "save-recipe": {
          if (!board.localReady || !patch?.check)
            throw new Error("Approve a current draft before saving this review.");
          const recipe: ReviewRecipe = {
            id: randomUUID(),
            name: action.name,
            criteria: board.draft.criteria,
            command: summaryText(patch.check.command, 500),
            commandHash: hashText(patch.check.command),
            dependencies: board.integration.map((t) => ({
              workspaceId: t.workspaceId,
              project: summaryText(t.project),
            })),
            visualSteps: board.visual.map((v) => ({
              route: v.route,
              gesture: v.gesture,
              expected: v.expected,
            })),
          };
          this.sources.settings.update<{ items: ReviewRecipe[] }>(recipes, (prev) => ({
            items: [recipe, ...(prev?.items ?? []).filter((r) => r.name !== recipe.name)].slice(
              0,
              40,
            ),
          }));
          record(
            state,
            "Saved review criteria",
            recipe.name + " · excludes files, recipients and approvals",
          );
          break;
        }
        case "reply":
        case "revoke": {
          const invitation = state.invitations.find((inv) => inv.id === action.invitationId);
          if (!invitation || invitation.revoked) throw new Error("This invitation is closed.");
          if (action.kind === "revoke") {
            invitation.revoked = true;
            record(
              state,
              invitation.reply ? "Request marked resolved" : "Invitation closed",
              invitation.by,
            );
          } else {
            if (
              invitation.reply ||
              action.binding !== invitation.binding ||
              invitation.binding !== requestBinding(board, invitation.scope)
            )
              throw new Error("This reply is for an old revision or has already been imported.");
            invitation.reply = { text: action.text, at };
            record(
              state,
              "Change requested",
              invitation.by + " · " + invitation.scope + " · accepted by " + access.by,
            );
          }
          break;
        }
      }
      this.persist(taskId, state);
      return this.get(taskId, access);
    });
  }

  /** Return exactly the bytes inspected while reconciling the approval. Reopening
   * the path after that decision would risk exporting a subsequent edit. */
  async exportCopy(input: { taskId: string; version: string }, access: Access) {
    return this.exclusive(input.taskId, async () => {
      const { board, output } = await this.current(input.taskId, access);
      if (
        board.version !== input.version ||
        !board.localReady ||
        !board.note ||
        !output?.bytes ||
        output.file.hash !== board.note.output
      )
        throw new Error(stale);
      return { sha256: board.note.output, bytes: Uint8Array.from(output.bytes) };
    });
  }

  async artifact(input: { taskId: string; version: string; workspaceId: string }, access: Access) {
    return this.exclusive(input.taskId, async () => {
      const board = await this.get(input.taskId, access);
      if (
        board.version !== input.version ||
        !board.localReady ||
        !board.draft.outputId ||
        !board.note
      )
        throw new Error(stale);
      return this.sources.files.accepted(
        access.authorize,
        board.draft.outputId,
        board.note.output,
        input.workspaceId,
      );
    });
  }

  async share(input: ReviewPacketInput, access: Access): Promise<ReviewPacket> {
    return this.exclusive(input.taskId, async () => {
      const { taskId, by, scope } = input;
      const { board, state } = await this.current(taskId, access);
      if (input.version !== board.version || !board.patch?.ready) throw new Error(stale);
      const { patch } = board;
      let text = "";
      if (scope === "patch") {
        const parts = patch.hunks.filter((h) => input.hunks.includes(h.id));
        if (!parts.length || parts.length !== input.hunks.length)
          throw new Error("Choose current patch sections.");
        text = parts.map((h) => h.path + "\n" + h.text).join("\n");
      } else if (scope === "evidence") {
        if (!board.comparisonCurrent || !board.comparison?.passed)
          throw new Error("Check the customer files first.");
        text = [
          "Candidate " + patch.head,
          "Test exit " + patch.check?.exitCode,
          "Export " + board.comparison.output,
          board.comparison.claim,
        ].join("\n");
      } else {
        if (!board.localReady) throw new Error("Approve the draft locally first.");
        text = board.currentText;
      }
      if (redactSecrets(text).count || text.length > 90_000)
        throw new Error("Choose a smaller selection with no sensitive content.");
      const invitation: ReleaseInvitation = {
        id: randomUUID(),
        scope,
        by,
        binding: requestBinding(board, scope),
        issuedAt: Date.now(),
      };
      if (input.issue) {
        state.invitations = [invitation, ...state.invitations];
        if (state.invitations.length > 50) {
          const discard = state.invitations.findLastIndex((i) => i.revoked);
          if (discard === -1)
            throw new Error("Close a previous invitation before creating another.");
          state.invitations.splice(discard, 1);
        }
        record(state, "Prepared limited review", scope + " · " + by + " · not sent");
        this.persist(taskId, state);
      }
      return { invitation, subject: "Review " + scope + " · " + patch.head.slice(0, 8), text };
    });
  }
}
