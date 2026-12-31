import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { AgentHandoffPreview } from "../../../shared/agent-handoff";
import type { Task, TaskEvent } from "../../../shared/types";
import { parseUserMessageAttachmentMetadata } from "../../../shared/user-message-attachments";
import { GitService } from "../../git/GitService";
import { redactSecrets } from "../../memory/sensitive-content";
import { isSecretLikePath } from "../../turn-changes/turn-change-journal";
import { isPathStrictlyInside } from "../../utils/path-containment";
import type { AgentDaemon } from "../daemon";
import { summarizeContractForHandoff } from "../model-handoff-note";
import { effectiveEventType } from "../watchdog/watchdog-progress-judge";

export const hashText = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
export const summaryText = (value: unknown, max = 360) =>
  typeof value === "string"
    ? redactSecrets(value)
        .text.replace(/(?:\/Users\/|\/home\/)[^\s]+/g, "[local path]")
        .replace(/\s+/gu, " ")
        .trim()
        .slice(0, max)
    : "";

type PendingFile = { bytes?: Buffer; mode?: number };
export type HandoffFileMap = Map<string, PendingFile>;
const limit = 4 * 1024 * 1024;
const maxFiles = 50;
export function isPortablePath(name: string) {
  return (
    !!name &&
    !path.isAbsolute(name) &&
    !/[\u0000-\u001f\\]/.test(name) &&
    name
      .split("/")
      .every(
        (part) =>
          part !== "" &&
          part !== ".." &&
          part !== "." &&
          ![".git", ".cowork", ".cowork-worktrees"].includes(part.toLowerCase()),
      ) &&
    !isSecretLikePath(name) &&
    !redactSecrets(name).count
  );
}

async function filesFor(host: AgentDaemon, task: Task, folder: string, events: TaskEvent[]) {
  const names = new Set<string>();
  const pending = new Set<string>();
  let checkout: AgentHandoffPreview["checkout"];
  let fingerprint: string | undefined;
  const manager = host.getWorktreeManager();
  if (task.worktreePath || task.worktreeBranch) {
    const info = await manager.getWorktreeInfo(task.id);
    if (!info || task.worktreeStatus !== "active")
      throw new Error("Restore the task checkout before transferring its files.");
    const { candidate, paths } = await manager.inspectCandidate(info);
    const previous = candidate.history[0];
    checkout = {
      branch: info.branchName,
      head: candidate.head,
      target: candidate.baseBranch,
      earlierCheck: previous && {
        head: previous.head,
        at: previous.checkedAt,
        matched: previous.revision === candidate.revision && candidate.state === "passed",
      },
    };
    fingerprint = candidate.revision;
    for (const entry of candidate.pending) pending.add(entry);
    for (const entry of paths) names.add(entry);
  } else if (
    (await GitService.isGitRepo(folder)) &&
    (await fs.realpath(await GitService.getRepoRoot(folder))) === (await fs.realpath(folder))
  ) {
    const branch = await GitService.getCurrentBranch(folder);
    if (!branch || branch === "HEAD")
      throw new Error("Choose a local branch before transferring this checkout.");
    const state = await GitService.checkoutState(folder, branch);
    checkout = { branch, head: state.head, target: branch };
    for (const entry of state.pending) {
      pending.add(entry.path);
      if (entry.from) pending.add(entry.from);
    }
    fingerprint = hashText(JSON.stringify(state));
  }
  for (const event of events) {
    if (
      ![
        "file_created",
        "file_modified",
        "file_written",
        "artifact_created",
        "file_edited",
      ].includes(event.type)
    )
      continue;
    const raw = event.payload?.path || event.payload?.filePath;
    if (typeof raw === "string") names.add(path.isAbsolute(raw) ? path.relative(folder, raw) : raw);
  }
  const root = await fs.realpath(folder);
  const copies: HandoffFileMap = new Map();
  const files: AgentHandoffPreview["files"] = [];
  const omissions: string[] = [];
  let remaining = limit;
  const selected = [...new Set([...pending, ...names])].sort();
  for (const name of selected.slice(0, maxFiles)) {
    const changed = pending.has(name);
    if (!isPortablePath(name)) {
      omissions.push("Sensitive or unsupported path");
      continue;
    }
    const source = path.resolve(folder, name);
    try {
      if (!isPathStrictlyInside(folder, source)) throw new Error();
      host.assertTaskWorkspaceFilesystemAccess(task.id, source, "read", "handoff file");
      const stat = await fs.lstat(source).catch((e: NodeJS.ErrnoException) => {
        if (e.code === "ENOENT") return undefined;
        throw e;
      });
      if (!stat) {
        files.push({ path: name, version: "Deleted", deleted: true, pending: changed });
        if (changed) copies.set(name, {});
        continue;
      }
      if (
        !stat.isFile() ||
        stat.size > remaining ||
        !isPathStrictlyInside(root, await fs.realpath(source))
      )
        throw new Error();
      const bytes = await fs.readFile(source);
      if (
        bytes.length > remaining ||
        bytes.includes(0) ||
        redactSecrets(bytes.toString("utf8")).count
      ) {
        omissions.push("Binary, large or sensitive content");
        continue;
      }
      remaining -= bytes.length;
      files.push({ path: name, version: hashText(bytes), deleted: false, pending: changed });
      if (changed) copies.set(name, { bytes, mode: stat.mode & 0o777 });
    } catch {
      omissions.push("Unavailable, linked, oversized or restricted file");
    }
  }
  if (selected.length > maxFiles)
    omissions.push(String(selected.length - maxFiles) + " files beyond preview limit");
  return { files, omissions, checkout, copies, fingerprint };
}

export function progressFrom(events: TaskEvent[]) {
  const commands = new Map<string, string>();
  const progress: string[] = [];
  const attachments: string[] = [];
  for (const { type, payload } of events) {
    if (!payload) continue;
    if (type === "user_message" || type === "task_created") {
      for (const item of parseUserMessageAttachmentMetadata(
        payload.attachments || payload.images,
      )) {
        const name = summaryText(path.basename(item.filename || item.filePath || "Attachment"), 90);
        attachments.push(
          (isSecretLikePath(name) ? "Sensitive file" : name) +
            " · omitted, reattach manually if needed",
        );
      }
    }
    const id = String(payload.toolUseId || payload.toolCallId || payload.id || "");
    const tool = String(payload.tool || payload.toolName || payload.name || "");
    if (type === "tool_call" && tool === "run_command") {
      const value = summaryText(payload.input?.command || payload.toolInput?.command, 180);
      if (id && value) commands.set(id, value);
    } else if (type === "tool_result" && (tool === "run_command" || commands.has(id))) {
      const code = payload.result?.exitCode ?? payload.exitCode;
      progress.push(
        (commands.get(id) || "Command") +
          " · " +
          (typeof code === "number" ? "exit " + code : "exit unknown"),
      );
    } else if (type === "worktree_checked" && payload.worktreeCheck) {
      const proof = payload.worktreeCheck;
      progress.push(
        summaryText(proof.command) +
          " · " +
          summaryText(proof.message) +
          " · " +
          String(proof.head).slice(0, 8),
      );
    } else if (
      [
        "step_completed",
        "verification_passed",
        "verification_failed",
        "worktree_committed",
      ].includes(type)
    ) {
      const text = summaryText(payload.description || payload.step?.description || payload.message);
      if (text) progress.push(text);
    }
  }
  return { progress: progress.slice(-6), attachments: [...new Set(attachments)].slice(0, 20) };
}

export async function takeSnapshot(host: AgentDaemon, task: Task) {
  const workspace = host.getEffectiveWorkspaceForTask(task.id);
  if (!workspace) throw new Error("Choose an available folder first.");
  host.assertTaskWorkspaceFilesystemAccess(task.id, workspace.path, "read", "handoff location");
  // The text-only session projection drops image metadata. Read the bounded source events so
  // a missing attachment is named as omitted. Never read or resolve the attachment itself.
  const events = (
    await host.readTaskReviewEvents(
      task.id,
      [
        "task_created",
        "file_created",
        "file_modified",
        "file_written",
        "artifact_created",
        "file_edited",
        "user_message",
        "step_completed",
        "verification_passed",
        "verification_failed",
        "worktree_committed",
        "worktree_checked",
        "tool_call",
        "tool_result",
      ],
      200,
    )
  ).map((event) => ({ ...event, type: effectiveEventType(event) as TaskEvent["type"] }));
  const contract = host.getWorkSessionContractService().getForTask(task.id);
  const summary = contract
    ? summarizeContractForHandoff(contract.aggregate, Date.now())
    : undefined;
  const { copies, fingerprint, ...refs } = await filesFor(host, task, workspace.path, events);
  const { progress, attachments } = progressFrom(events);
  const command =
    task.agentConfig?.compareCheckCommand ||
    task.agentConfig?.worktreeCheckCommand ||
    task.successCriteria?.command;
  const tests = [
    command,
    ...(task.successCriteria?.filePaths || []).map((p) => "File present · " + p),
  ]
    .map((t) => summaryText(t))
    .filter(Boolean);
  if (!progress.length && task.resultSummary) progress.push(summaryText(task.resultSummary));
  const p = workspace.permissions;
  const preview: AgentHandoffPreview = {
    taskId: task.id,
    revision: "",
    goal: summaryText(task.userPrompt || task.rawPrompt || task.prompt, 4000),
    constraints: summary?.active.map((e) => summaryText(e.kind + " · " + e.statement)) || [],
    superseded: summary?.reversed.map((s) => summaryText(s)) || [],
    remaining: [
      ...(summary?.pendingWaits.map((w) => summaryText(w.reason)) || []),
      ...(summary?.requirements
        .filter((r) => r.status !== "satisfied")
        .map((r) => summaryText(r.description)) || []),
    ],
    tests,
    progress,
    attachments,
    ...refs,
    profile: task.agentConfig?.accessProfileId || p.accessProfileId || "Workspace default",
    rules:
      [
        p.accessSandboxMode,
        p.accessApprovalPolicy,
        p.accessNetworkMode && "network " + p.accessNetworkMode,
      ]
        .filter(Boolean)
        .join(" · ") || "Workspace restrictions",
  };
  return { preview, workspace, copies, fingerprint };
}
