import path from "node:path";
import type { ReleaseFile } from "../../shared/release-review";
import type { Artifact, Task, Workspace } from "../../shared/types";
import type { AgentDaemon } from "../agent/daemon";
import type { ArtifactRepository } from "../database/repository-facades";
import type { BranchAccess } from "../git/related-branches";
import { WorkspaceArtifactEvidenceInspector } from "../sessions/WorkspaceArtifactEvidenceInspector";
import { isSecretLikePath } from "../turn-changes/turn-change-journal";
import { redactSecrets } from "../memory/sensitive-content";
import { summaryText } from "../agent/handoff/snapshot";
import { GitService } from "../git/GitService";
import { SEVERAL_REPOSITORIES } from "../git/repository-checkouts";
import { isPathStrictlyInside } from "../utils/path-containment";
import { isAccessPathWithin } from "../security/access-profile-paths";
import { checkedMerge } from "./code";

const inspector = new WorkspaceArtifactEvidenceInspector({ maxBytes: 4 * 1024 * 1024 });
const csv = (name: string) =>
  name.toLowerCase().endsWith(".csv") && !isSecretLikePath(name) && !redactSecrets(name).count;
export interface InspectedReleaseFile {
  file: ReleaseFile;
  artifact?: Artifact;
  resolvedPath?: string;
  bytes?: Buffer;
}

export class ReleaseFiles {
  constructor(
    private readonly host: AgentDaemon,
    private readonly artifacts: ArtifactRepository,
  ) {}

  async find(access: BranchAccess, query = ""): Promise<ReleaseFile[]> {
    const seen = new Set<string>();
    const available: ReleaseFile[] = [];
    const rows = await this.artifacts.findRecent(300, { query: query.trim() || ".csv" });
    for (const row of rows) {
      if (!csv(row.path) || seen.has(row.path) || available.length >= 60) continue;
      try {
        await access(row.taskId, "view");
        const task = this.host.getTask(row.taskId);
        if (
          !task ||
          task.workspaceId !== row.workspaceId ||
          task.agentConfig?.temporary ||
          task.source === "side_chat"
        )
          continue;
        this.host.assertTaskWorkspaceFilesystemAccess(row.taskId, row.path, "read", "release file");
        seen.add(row.path);
        available.push({
          artifactId: row.id,
          name: path.basename(row.path),
          workspace: summaryText(row.workspaceName, 80),
          task: summaryText(row.taskTitle, 100),
          registered: row.sha256,
        });
      } catch {
        continue;
      }
    }
    return available;
  }

  /** After promotion a clean branch can disappear or remain on disk with old
   * bytes. Follow tracked files to the exact reviewed local target in both
   * cases. An unrelated Library output stays tied to its original location. */
  private async mergedLocation(task: Task, original: string) {
    if (
      !task.worktreePath ||
      !["merged", "cleaned"].includes(task.worktreeStatus || "") ||
      !isPathStrictlyInside(task.worktreePath, original)
    )
      return;
    const info = await this.host.getWorktreeManager().getWorktreeInfo(task.id);
    if (!info || path.resolve(info.worktreePath) !== path.resolve(task.worktreePath))
      throw new Error("Missing original checkout.");
    if (info.repositories) throw new Error(SEVERAL_REPOSITORIES);
    const { check, repo } = checkedMerge(this.host, task, info);
    const name = path.relative(info.worktreePath, original);
    const target = path.resolve(repo, name);
    const workspace = this.host.getBaseWorkspaceForTask(task.id);
    if (
      workspace.id !== task.workspaceId ||
      !isPathStrictlyInside(repo, target) ||
      !isAccessPathWithin(workspace.path, target)
    )
      throw new Error("Outside the merged project.");
    this.host.assertTaskBaseWorkspaceFilesystemAccess(task.id, target, "read", "merged export");
    // Ignored outputs do not move with Git. They may only be read at the
    // original location with the normal session access check below.
    if (!(await GitService.reviewRegularFile(repo, check.head, name.split(path.sep).join("/"))))
      return;
    const [branch, head] = await Promise.all([
      GitService.getCurrentBranch(repo),
      GitService.getHeadCommit(repo),
    ]);
    return {
      workspace,
      target,
      branch: info.baseBranch,
      current: branch === info.baseBranch && head === check.head,
    };
  }

  async inspect(access: BranchAccess, id?: string): Promise<InspectedReleaseFile | undefined> {
    if (!id) return;
    const file: ReleaseFile = {
      artifactId: id,
      name: "Unavailable CSV",
      workspace: "",
      task: "",
      registered: "",
    };
    try {
      const artifact = await this.artifacts.findById(id);
      if (!artifact || !csv(artifact.path)) throw new Error();
      await access(artifact.taskId, "view");
      const task = this.host.getTask(artifact.taskId);
      const workspace = this.host.getEffectiveWorkspaceForTask(artifact.taskId);
      if (
        !task ||
        task.agentConfig?.temporary ||
        task.source === "side_chat" ||
        !workspace ||
        task.workspaceId !== workspace.id
      )
        throw new Error();
      const merged = await this.mergedLocation(task, artifact.path);
      if (!merged)
        this.host.assertTaskWorkspaceFilesystemAccess(
          artifact.taskId,
          artifact.path,
          "read",
          "release file",
        );
      file.name = path.basename(artifact.path);
      file.workspace = summaryText(workspace.name, 80);
      file.task = summaryText(task.title, 100);
      file.registered = artifact.sha256;
      if (merged) {
        file.mergedInto = merged.branch;
        if (!merged.current) {
          file.reason =
            "Open the checked commit on " + merged.branch + " or review the new release.";
          return { file };
        }
      }
      const resolvedPath = merged?.target ?? artifact.path;
      const snapshot = inspector.snapshot(merged?.workspace ?? workspace, resolvedPath);
      if (snapshot.status !== "present" || !snapshot.data) {
        file.reason =
          snapshot.status === "unavailable" && snapshot.reason === "too_large"
            ? "Use a CSV under 4 MB."
            : "Missing, linked or unavailable. Choose the saved file again.";
        return { file };
      }
      file.hash = snapshot.sha256;
      return { file, artifact, resolvedPath, bytes: snapshot.data };
    } catch {
      file.reason = "You no longer have access to this CSV. Select another one.";
      return { file };
    }
  }

  async add(taskId: string, file: string) {
    const task = this.host.getTask(taskId);
    const workspace = this.host.getEffectiveWorkspaceForTask(taskId);
    if (
      !task ||
      task.agentConfig?.temporary ||
      !workspace ||
      task.workspaceId !== workspace.id ||
      !csv(file)
    )
      throw new Error("Choose a CSV in this task's working folder.");
    this.host.assertTaskWorkspaceFilesystemAccess(taskId, file, "read", "release file");
    return this.register(taskId, workspace, file);
  }

  private async register(taskId: string, workspace: Workspace, file: string) {
    const snapshot = inspector.inspect(workspace, file);
    if (snapshot.status !== "present")
      throw new Error("Choose a regular CSV under 4 MB in this task's working folder.");
    const existing = await this.artifacts.findLatestByPath(file);
    if (existing && existing.taskId === taskId && existing.sha256 === snapshot.sha256)
      return existing.id;
    return (
      await this.artifacts.create({
        taskId,
        path: file,
        mimeType: "text/csv",
        sha256: snapshot.sha256,
        size: snapshot.size,
        createdAt: Date.now(),
      })
    ).id;
  }

  /** Stage a versioned artifact only on an explicit local attachment request. The ordinary
   * composer rechecks both workspace permissions and this exact hash before storing bytes. */
  async accepted(access: BranchAccess, outputId: string, expected: string, destination: string) {
    const target = this.host.getWorkspaceById(destination);
    if (!target?.permissions.write) throw new Error("Choose a project that accepts attachments.");
    const result = await this.inspect(access, outputId);
    if (!result?.artifact || !result.bytes || result.file.hash !== expected)
      throw new Error("The approved export changed. Check the files again.");
    const { artifact } = result;
    if (!result.file.mergedInto && artifact.sha256 === expected)
      return { artifactId: artifact.id, sha256: expected };
    await access(artifact.taskId, "manage");
    const id =
      result.file.mergedInto && result.resolvedPath
        ? await this.register(
            artifact.taskId,
            this.host.getBaseWorkspaceForTask(artifact.taskId),
            result.resolvedPath,
          )
        : await this.add(artifact.taskId, artifact.path);
    if ((await this.artifacts.findById(id))?.sha256 !== expected)
      throw new Error("The export changed as it was attached.");
    return { artifactId: id, sha256: expected };
  }
}
