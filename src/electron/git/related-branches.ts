import { randomUUID } from "node:crypto";
import { realpath } from "node:fs/promises";
import { hasLocalPreviewDevScript } from "../../shared/local-preview";
import { readCheckoutManifest } from "../preview/checkout-manifest";
import type { LocalPreviewProcessInfo } from "../../shared/local-preview";
import type {
  RelatedBranchDetails,
  RelatedBranchOption,
  RelatedBranchTarget,
  RelatedBranchesView,
} from "../../shared/related-branches";
import type { Task, WorktreeCandidate, Workspace } from "../../shared/types";
import type { AgentDaemon } from "../agent/daemon";
import type { SecureSettingsRepository } from "../database/SecureSettingsRepository";
import { redactSecrets } from "../memory/sensitive-content";
import type { LocalPreviewProcessService } from "../preview/LocalPreviewProcessService";
import {
  previewContentKey,
  resolvePreviewCheckout,
  type PreviewCheckout,
} from "../preview/preview-checkout";
import { assertTerminalShellAllowed } from "../terminal/terminal-shell-policy";
import { GitService } from "./GitService";
import { branchTestKey, mergedBranchEvidence } from "./related-branch-evidence";
import {
  linksKey,
  type BranchLinks,
  type BranchLink,
  type IntegrationProof,
} from "./related-branch-records";

export type BranchAccess = (taskId: string, capability: "view" | "manage") => Promise<unknown>;
type ActiveBranch = {
  task: Task;
  workspace: Workspace;
  repo: string;
  candidate: WorktreeCandidate;
  checkout: PreviewCheckout;
  details: RelatedBranchDetails;
  contentKey: string;
  fingerprint: string;
  testKey: string;
};
const changed = "One of the checkouts changed. Refresh both repositories before testing again.";
const unavailable =
  "This repository is no longer available to the task. Reopen its branch or unlink it.";
const safe = (message: string) => redactSecrets(message).text.slice(0, 600);
type EvidenceBranch = Awaited<ReturnType<typeof mergedBranchEvidence>>;

function assertPair(client: EvidenceBranch, api: EvidenceBranch, link: BranchLink) {
  if (
    client.repo !== link.primaryRepo ||
    api.repo !== link.repo ||
    api.repo === client.repo ||
    api.workspace.id !== link.workspaceId
  )
    throw new Error(changed);
}

function unavailableTarget(taskId: string): RelatedBranchTarget {
  return {
    taskId,
    workspaceId: "",
    project: "Unavailable repository",
    title: "",
    branch: "",
    status: "unavailable",
    message: unavailable,
  };
}

export function integrationStatus(
  proof: IntegrationProof | undefined,
  clientKey: string,
  apiKey: string,
): RelatedBranchTarget["status"] {
  if (!proof) return "pending";
  if (proof.clientKey !== clientKey || proof.apiKey !== apiKey) return "stale";
  return proof.passed ? "passed" : "failed";
}

export function previewForBranch(
  previews: readonly LocalPreviewProcessInfo[],
  branch: Pick<ActiveBranch, "details" | "contentKey">,
): RelatedBranchTarget["preview"] {
  const match = previews.find(
    (p) =>
      p.status === "ready" &&
      p.taskId === branch.details.taskId &&
      p.workspaceId === branch.details.workspaceId &&
      p.workspacePath === branch.details.checkout &&
      p.workingDirectory === branch.details.checkout,
  );
  if (
    !match ||
    match.host !== "127.0.0.1" ||
    !Number.isInteger(match.port) ||
    match.port < 1024 ||
    match.port > 65535
  )
    return undefined;
  const url = "http://127.0.0.1:" + match.port + "/";
  if (match.url !== url) return undefined;
  return {
    id: match.id,
    url,
    stale:
      !match.checkoutKey ||
      match.checkoutKey !== branch.contentKey ||
      match.branch !== branch.details.branch,
  };
}

/** Neither task gains access to the other folder. The client receives only
 * a loopback URL from a live API process the user has already started. */
export class RelatedBranchService {
  private readonly busy = new Set<string>();
  private readonly active = new Map<string, string>();
  constructor(
    private readonly host: AgentDaemon,
    private readonly settings: Pick<SecureSettingsRepository, "loadWithStatus" | "update">,
    private readonly previews: Pick<LocalPreviewProcessService, "list" | "health">,
  ) {}

  private records(taskId: string): BranchLinks {
    const row = this.settings.loadWithStatus<BranchLinks>(linksKey(taskId), {
      recordBaseline: false,
    });
    if (row.status === "not_found") return { targets: [] };
    if (row.status !== "success" || !row.data || !Array.isArray(row.data.targets)) {
      throw new Error("The saved links could not be read. Reopen the desktop app.");
    }
    return row.data;
  }

  private async task(taskId: string, access: BranchAccess, mode: "view" | "manage" | "evidence") {
    await access(taskId, mode === "evidence" ? "view" : mode);
    const task = await this.host.getTaskById(taskId);
    if (
      !task ||
      task.id !== taskId ||
      (task.worktreeStatus !== "active" && mode !== "evidence") ||
      !task.worktreePath ||
      !task.worktreeBranch ||
      task.agentConfig?.secondOpinion
    )
      throw new Error(unavailable);
    const workspace = this.host.getWorkspaceById(task.workspaceId);
    if (!workspace || workspace.isTemp || workspace.id !== task.workspaceId)
      throw new Error(unavailable);
    return { task, workspace };
  }

  private async branch(
    taskId: string,
    access: BranchAccess,
    mode: "view" | "manage" = "view",
  ): Promise<ActiveBranch> {
    return this.activeBranch(await this.task(taskId, access, mode));
  }

  private async activeBranch({
    task,
    workspace,
  }: {
    task: Task;
    workspace: Workspace;
  }): Promise<ActiveBranch> {
    const taskId = task.id;
    const checkout = await resolvePreviewCheckout(this.host, workspace, task);
    const { candidate, contentKey, fingerprint } = checkout;
    if (!candidate || !contentKey || !fingerprint || !task.worktreeBranch)
      throw new Error(unavailable);
    const manager = this.host.getWorktreeManager();
    const recipe = manager.getSetupRecipe(workspace.id);
    // Compare canonical base repositories as well as workspace IDs. A second
    // workspace pointing to the same repository is not a second API.
    const base = (await GitService.listWorktrees(checkout.root))[0];
    if (!base) throw new Error(unavailable);
    const repo = await realpath(base.path);
    const testKey = branchTestKey(contentKey, fingerprint, recipe, candidate.history[0]);
    const details: RelatedBranchDetails = {
      taskId,
      workspaceId: workspace.id,
      project: workspace.name,
      title: task.title,
      branch: task.worktreeBranch,
      revision: candidate.revision,
      head: candidate.head,
      checkout: checkout.root,
      state: candidate.state,
      changedFiles: checkout.changedFiles ?? 0,
      setupFiles: recipe?.copyFiles?.length || 0,
      setupCommand: recipe?.setupCommand ? safe(recipe.setupCommand) : undefined,
    };
    return {
      task,
      workspace,
      repo,
      checkout,
      candidate,
      details,
      contentKey,
      fingerprint,
      testKey,
    };
  }

  async options(taskId: string, access: BranchAccess): Promise<RelatedBranchOption[]> {
    const primary = await this.branch(taskId, access);
    const linked = new Set(this.records(taskId).targets.map((link) => link.workspaceId));
    const choices: RelatedBranchOption[] = [];
    for (const workspace of this.host.listWorkspaces()) {
      if (workspace.isTemp || workspace.id === primary.workspace.id || linked.has(workspace.id))
        continue;
      const rows = await this.host.getWorktreeManager().listForWorkspace(workspace.id);
      for (const row of rows) {
        if (row.status !== "active" || row.workspaceId !== workspace.id || row.repositories)
          continue;
        try {
          const { task } = await this.task(row.taskId, access, "view");
          if (
            task.workspaceId !== workspace.id ||
            task.worktreePath !== row.worktreePath ||
            task.worktreeBranch !== row.branchName
          )
            continue;
          this.host.assertTaskWorkspaceFilesystemAccess(
            task.id,
            row.worktreePath,
            "read",
            "related checkout",
          );
          choices.push({
            taskId: task.id,
            workspaceId: workspace.id,
            project: workspace.name,
            title: task.title,
            branch: row.branchName,
          });
        } catch {
          // Unavailable branches must not leak names through the chooser.
        }
      }
    }
    return choices;
  }

  async link(taskId: string, relatedTaskId: string, revision: string, access: BranchAccess) {
    const [client, api] = await Promise.all([
      this.branch(taskId, access, "manage"),
      this.branch(relatedTaskId, access, "manage"),
    ]);
    if (client.candidate.revision !== revision) throw new Error(changed);
    if (client.repo === api.repo || client.workspace.id === api.workspace.id) {
      throw new Error("Choose a task in a separate repository.");
    }
    const link: BranchLink = {
      taskId: relatedTaskId,
      workspaceId: api.workspace.id,
      repo: api.repo,
      primaryRepo: client.repo,
    };
    this.settings.update<BranchLinks>(linksKey(taskId), (current) => {
      const targets = current?.targets ?? [];
      if (targets.some((t) => t.repo === api.repo || t.workspaceId === api.workspace.id)) {
        throw new Error(
          "This repository is already linked. Unlink it before choosing another branch.",
        );
      }
      return { ...current, targets: [...targets, link] };
    });
  }

  async unlink(taskId: string, relatedTaskId: string, access: BranchAccess) {
    await access(taskId, "manage");
    if (this.busy.has(taskId)) throw new Error("Wait for the running check to finish.");
    this.settings.update<BranchLinks>(
      linksKey(taskId),
      (current) =>
        current && {
          ...current,
          targets: current.targets.filter((t) => t.taskId !== relatedTaskId),
        },
    );
  }

  private async script(client: ActiveBranch): Promise<string | undefined> {
    const root = client.details.checkout;
    if (!(await GitService.hasTrackedManifest(root))) return;
    const pkg = await readCheckoutManifest(this.host, client.task.id, root);
    if (
      !pkg ||
      typeof pkg !== "object" ||
      !("scripts" in pkg) ||
      !pkg.scripts ||
      typeof pkg.scripts !== "object"
    )
      return;
    const scripts = pkg.scripts as Record<string, unknown>;
    if (typeof scripts["test:integration"] !== "string" || !scripts["test:integration"].trim())
      return;
    const lines = ["pretest:integration", "test:integration", "posttest:integration"]
      .filter((name) => typeof scripts[name] === "string")
      .map((name) => name + " · " + scripts[name])
      .join("\n");
    if (lines.length > 2000 || redactSecrets(lines).count) return;
    return lines;
  }

  private async pair(
    client: ActiveBranch,
    link: BranchLink,
    access: BranchAccess,
    mode: "view" | "manage",
  ) {
    const api = await this.branch(link.taskId, access, mode);
    assertPair(client, api, link);
    const preview = previewForBranch(this.previews.list(api.workspace.id), api);
    const script = await this.script(client).catch(() => undefined);
    const canStartPreview =
      !preview &&
      hasLocalPreviewDevScript(
        await readCheckoutManifest(this.host, api.task.id, api.details.checkout).catch(
          () => undefined,
        ),
      );
    let blocked: string | undefined;
    if ([client, api].some((b) => b.candidate.pending.length || b.candidate.behind)) {
      blocked = "Prepare pending changes and update both branches before testing.";
    } else if ([client, api].some((b) => b.candidate.state === "blocked")) {
      blocked = "Finish both tasks before testing the integration.";
    } else if (!script) {
      blocked =
        "Define test:integration in the client’s tracked package.json. It receives --api-url.";
    } else if (!preview) {
      blocked = canStartPreview
        ? "Start Local preview to supply a loopback API URL."
        : "Define a dev script in the API checkout’s package.json to start a local preview.";
    } else if (preview.stale) {
      blocked = "Restart Local preview on the current API checkout.";
    }
    const command = preview ? "npm run test:integration -- --api-url " + preview.url : "";
    const plan =
      !blocked && preview && script
        ? {
            command,
            script,
            binding: previewContentKey([
              client.testKey,
              api.testKey,
              client.candidate.revision,
              api.candidate.revision,
              preview.id,
              command,
              script,
            ]),
          }
        : undefined;
    return { client, api, plan, preview, blocked, canStartPreview };
  }

  private result(
    client: EvidenceBranch,
    api: EvidenceBranch,
    link: BranchLink,
  ): RelatedBranchTarget {
    const proof = link.proof;
    const status = integrationStatus(proof, client.testKey, api.testKey);
    const running = Boolean(link.pendingRun && link.pendingRun === this.active.get(client.task.id));
    return {
      taskId: api.task.id,
      workspaceId: api.workspace.id,
      project: api.workspace.name,
      title: api.task.title,
      branch: api.task.worktreeBranch!,
      revision: api.checkout.revision,
      status,
      running,
      currentRevision:
        status === "passed" || status === "failed" ? client.checkout.revision : undefined,
      checkedAt: proof?.checkedAt,
      lastResult: proof && {
        clientHead: proof.clientHead,
        apiHead: proof.apiHead,
        passed: proof.passed,
        exitCode: proof.exitCode,
      },
      message: running
        ? "Waiting for the integration test to finish."
        : status === "stale"
          ? "A checkout, setup or its checks changed. Run the integration again."
          : proof?.message ||
            (link.pendingRun
              ? "No result was recorded for the last run."
              : "These branches have not been tested together."),
    };
  }

  /** Release evidence reads both repositories independently. It never grants access
   * to a closed checkout for operations, preview startup or integration testing. */
  async evidence(taskId: string, revision: string, access: BranchAccess, hasVisual: boolean) {
    const read = async (owner: { task: Task; workspace: Workspace }) => {
      return owner.task.worktreeStatus === "active"
        ? this.activeBranch(owner)
        : mergedBranchEvidence(this.host, owner.task, owner.workspace);
    };
    const owner = await this.task(taskId, access, "evidence");
    const links = this.records(taskId).targets;
    if (owner.task.worktreeStatus !== "active" && !hasVisual && !links.length)
      return { checkout: undefined, targets: [] };
    const client = await read(owner);
    if (client.checkout.revision !== revision) throw new Error(changed);
    const targets = await Promise.all(
      links.map(async (link) => {
        try {
          const api = await read(await this.task(link.taskId, access, "evidence"));
          assertPair(client, api, link);
          return this.result(client, api, link);
        } catch {
          return unavailableTarget(link.taskId);
        }
      }),
    );
    return { checkout: client.checkout, targets };
  }

  async list(taskId: string, access: BranchAccess): Promise<RelatedBranchesView> {
    const client = await this.branch(taskId, access);
    const targets = await Promise.all(
      this.records(taskId).targets.map(async (link): Promise<RelatedBranchTarget> => {
        try {
          const { api, preview, plan, blocked, canStartPreview } = await this.pair(
            client,
            link,
            access,
            "view",
          );
          const result = this.result(client, api, link);
          return {
            ...result,
            ...api.details,
            details: api.details,
            canStartPreview,
            preview,
            plan,
            blocked: result.running ? undefined : blocked,
          };
        } catch {
          return unavailableTarget(link.taskId);
        }
      }),
    );
    return { primary: client.details, targets };
  }

  async check(taskId: string, relatedTaskId: string, binding: string, access: BranchAccess) {
    if (this.busy.has(taskId) || this.busy.has(relatedTaskId))
      throw new Error("This branch is already in a test.");
    this.busy.add(taskId);
    this.busy.add(relatedTaskId);
    try {
      const client = await this.branch(taskId, access, "manage");
      const link = this.records(taskId).targets.find((t) => t.taskId === relatedTaskId);
      if (!link) throw new Error("Link this API branch before testing it.");
      const { api, preview, plan, blocked } = await this.pair(client, link, access, "manage");
      if (!plan || !preview || plan.binding !== binding) throw new Error(blocked || changed);
      assertTerminalShellAllowed(client.workspace, client.task);
      this.host.assertTaskWorkspaceFilesystemAccess(
        taskId,
        client.details.checkout,
        "write",
        "integration check",
      );
      const pendingRun = randomUUID();
      this.active.set(taskId, pendingRun);
      this.settings.update<BranchLinks>(linksKey(taskId), (state) => {
        if (!state?.targets.some((t) => t.taskId === relatedTaskId)) throw new Error(changed);
        return {
          ...state,
          targets: state.targets.map((target) =>
            target.taskId === relatedTaskId ? { ...target, proof: undefined, pendingRun } : target,
          ),
        };
      });
      const proof: IntegrationProof = {
        clientKey: client.testKey,
        apiKey: api.testKey,
        clientHead: client.details.head,
        apiHead: api.details.head,
        passed: false,
        checkedAt: Date.now(),
        message: "The integration did not finish.",
      };
      let checkingRunId: string | undefined;
      const assertSame = async () => {
        const current = await this.branch(taskId, access, "manage");
        const target = await this.branch(relatedTaskId, access, "manage");
        const live = previewForBranch(this.previews.list(target.workspace.id), target);
        if (
          current.testKey !== client.testKey ||
          target.testKey !== api.testKey ||
          current.task.runId !== checkingRunId ||
          target.task.runId !== api.task.runId ||
          live?.id !== preview.id ||
          live.url !== preview.url ||
          live.stale ||
          (await this.script(current)) !== plan.script ||
          !(await this.previews.health(live.id)).ok
        ) {
          throw new Error(changed);
        }
        assertTerminalShellAllowed(current.workspace, current.task);
      };
      try {
        const { runReviewCommand } = await import("./worktree-review-command");
        const result = await this.host.withWorktreeCheck(client.task, async (checking) => {
          checkingRunId = checking.runId || checking.id;
          const approved = await this.host.requestApproval(
            taskId,
            "run_command",
            `Run ${plan.command} for client ${client.details.head.slice(0, 8)} against API ${api.details.head.slice(0, 8)}?`,
            {
              command: plan.command,
              cwd: client.details.checkout,
              source: "related_branch",
              script: plan.script,
              clientHead: client.details.head,
              apiHead: api.details.head,
              apiBranch: api.details.branch,
            },
            {
              requireExplicitApproval: true,
              allowAutoApprove: false,
              noStandingApproval: true,
              askInFullAccess: true,
            },
          );
          if (!approved) throw new Error("Integration test was not approved.");
          await assertSame();
          const outcome = await runReviewCommand(
            this.host,
            checking,
            client.details.checkout,
            plan.command,
            assertSame,
          );
          await assertSame();
          return outcome;
        });
        proof.exitCode = result.exitCode;
        proof.passed = result.success && result.exitCode === 0;
        proof.message = proof.passed ? "Client integration passed · exit 0" : safe(result.message);
      } catch (error) {
        proof.message = safe(
          error instanceof Error ? error.message : "The integration could not finish.",
        );
      }
      proof.checkedAt = Date.now();
      const last = client.candidate.history[0];
      const current = await this.branch(taskId, access, "manage");
      const currentApi = await this.branch(relatedTaskId, access, "manage");
      if (
        current.task.runId !== checkingRunId ||
        current.testKey !== client.testKey ||
        currentApi.testKey !== api.testKey ||
        currentApi.task.runId !== api.task.runId ||
        current.candidate.state === "blocked"
      ) {
        proof.passed = false;
        proof.message = changed;
      }
      this.settings.update<BranchLinks>(linksKey(taskId), (state) => {
        if (!state?.targets.some((t) => t.taskId === relatedTaskId && t.pendingRun === pendingRun))
          throw new Error(changed);
        const continuity =
          checkingRunId &&
          current.task.runId === checkingRunId &&
          last?.revision === client.candidate.revision &&
          current.fingerprint === client.fingerprint &&
          current.testKey === client.testKey
            ? {
                integrationRunId: checkingRunId,
                checkedRunId: last.runId,
                revision: last.revision,
                fingerprint: client.fingerprint,
              }
            : undefined;
        return {
          ...state,
          continuity,
          targets: state.targets.map((target) =>
            target.taskId === relatedTaskId ? { ...target, pendingRun: undefined, proof } : target,
          ),
        };
      });
    } finally {
      this.active.delete(taskId);
      this.busy.delete(taskId);
      this.busy.delete(relatedTaskId);
    }
  }
}
