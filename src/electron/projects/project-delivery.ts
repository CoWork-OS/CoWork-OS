import { createHash } from "node:crypto";
import path from "node:path";
import {
  applicationBelongsToRun,
  projectApplicationOperation,
  type ApplicationOperation,
} from "../../shared/application-execution";
import {
  projectDeliverySchema,
  SHA256_PATTERN,
  type ProjectDelivery,
  type ProjectEvidence,
  type ProjectFile,
  type ProjectReceipt,
} from "../../shared/project-delivery";
import type {
  Artifact,
  OrchestrationGraphNode,
  OrchestrationGraphRun,
  Task,
  TaskEvent,
  Workspace,
} from "../../shared/types";
import { WorkspaceArtifactEvidenceInspector } from "../sessions/WorkspaceArtifactEvidenceInspector";
import { documentArchiveEntries } from "../security/document-archive";

type FileCheck = Extract<ProjectDelivery, { kind: "file" }>;
const inspector = new WorkspaceArtifactEvidenceInspector();

export interface ProjectDeliveryHost {
  checkProjectFile?: (task: Task, spec: FileCheck) => Promise<ProjectFile>;
  getProjectReceipt?: (task: Task, source: string) => Promise<ProjectReceipt | undefined>;
}

const textExtensions =
  /\.(?:md|mdx|markdown|txt|rtf|json|jsonl|csv|tsv|xml|html?|css|js|jsx|ts|tsx|py|sql|ya?ml|toml|svg)$/i;

const officeParts = new Map([
  [".docx", "word/document.xml"],
  [".xlsx", "xl/workbook.xml"],
  [".pptx", "ppt/presentation.xml"],
]);

function matchesArchive(bytes: Buffer, extension: string) {
  if (!bytes.subarray(0, 4).equals(Buffer.from([80, 75, 3, 4]))) return false;
  try {
    const files = documentArchiveEntries(bytes);
    if (extension === ".zip") return files.size > 0;
    return files.has("[Content_Types].xml") && files.has(officeParts.get(extension)!);
  } catch {
    return false;
  }
}

/** Read the whole file through a single policy-checked descriptor. Never re-open a verified path. */
export function readProjectFile(workspace: Workspace, spec: FileCheck) {
  const snapshot = inspector.snapshot(workspace, spec.path);
  if (snapshot.status === "missing") throw new Error(`The expected file ${spec.path} is missing.`);
  if (snapshot.status !== "present" || !snapshot.data) {
    if (snapshot.status === "unavailable" && snapshot.reason === "too_large") {
      throw new Error("The file is larger than the 16 MB review limit.");
    }
    throw new Error(
      "Cannot verify this file with the task’s current workspace access. Check its location and permissions.",
    );
  }
  return { bytes: snapshot.data, sha256: snapshot.sha256, modifiedAtMs: snapshot.modifiedAtMs };
}

export function assertProjectFileContents(bytes: Buffer, spec: FileCheck) {
  if (!bytes.length) throw new Error(`${spec.path} is empty.`);
  if (textExtensions.test(spec.path) || spec.contains) {
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      if (text.includes("\0") || !text.trim()) throw new Error();
    } catch {
      throw new Error(`${spec.path} must contain readable UTF-8 text.`);
    }
    if (spec.contains && !text.includes(spec.contains)) {
      throw new Error(`${spec.path} is missing required text.`);
    }
    if (/\.json$/i.test(spec.path)) {
      try {
        JSON.parse(text);
      } catch {
        throw new Error(`${spec.path} contains invalid JSON.`);
      }
    }
  }
  const extension = path.extname(spec.path).toLowerCase();
  const validHeader =
    extension === ".pdf"
      ? bytes.subarray(0, 5).toString() === "%PDF-" && bytes.subarray(-1024).includes("%%EOF")
      : extension === ".zip" || officeParts.has(extension)
        ? matchesArchive(bytes, extension)
        : extension === ".png"
          ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
            bytes.subarray(-12).includes("IEND")
          : [".jpeg", ".jpg"].includes(extension)
            ? bytes[0] === 255 && bytes[1] === 216 && bytes.at(-2) === 255 && bytes.at(-1) === 217
            : true;
  if (!validHeader) throw new Error(`${spec.path} does not match the declared file format.`);
}

/** A file event records the bytes the task actually wrote, before any follow-up edit. */
export function captureProjectFileWrite(
  workspace: Workspace,
  expectedPath: string,
  type: string,
  payload: Record<string, unknown>,
  taskRunId: string,
): void {
  delete payload.projectWrite;
  const raw = payload.action === "rename" ? payload.to : payload.path;
  if (
    (type !== "file_created" && type !== "file_modified") ||
    typeof raw !== "string" ||
    payload.type === "directory" ||
    path.resolve(workspace.path, raw) !== path.resolve(workspace.path, expectedPath)
  )
    return;
  const snapshot = inspector.inspect(workspace, expectedPath);
  payload.projectWrite = {
    taskRunId,
    path: expectedPath,
    sha256: snapshot.status === "present" ? snapshot.sha256 : null,
  };
}

export function verifyProjectFile(
  task: Task,
  workspace: Workspace,
  spec: FileCheck,
  artifacts: Artifact[],
  events: TaskEvent[],
): ProjectFile {
  if (workspace.id !== task.workspaceId) throw new Error("The project workspace changed.");
  const { bytes, sha256 } = readProjectFile(workspace, spec);
  assertProjectFileContents(bytes, spec);
  const candidates: Array<{ id: string; at: number; sha256?: string }> = [];
  for (const artifact of artifacts) {
    if (
      artifact.taskId === task.id &&
      (!task.runId || task.runId === task.id) &&
      path.resolve(workspace.path, artifact.path) === path.resolve(workspace.path, spec.path)
    ) {
      candidates.push({ id: artifact.id, at: artifact.createdAt, sha256: artifact.sha256 });
    }
  }
  for (const event of events) {
    const write = event.payload?.projectWrite as
      | { path?: string; sha256?: string; taskRunId?: string }
      | undefined;
    if (
      event.taskId === task.id &&
      write?.path === spec.path &&
      write.taskRunId === (task.runId ?? task.id) &&
      ["file_created", "file_modified"].includes(event.legacyType ?? event.type)
    ) {
      candidates.push({ id: event.id, at: event.timestamp, sha256: write.sha256 });
    }
  }
  // Prefer the last event if the same millisecond contains more than one write.
  const recorded = candidates
    .filter(({ at }) => at >= task.createdAt && (!task.completedAt || at <= task.completedAt))
    .sort((a, b) => a.at - b.at)
    .at(-1);
  if (!recorded?.id) throw new Error(`No write to ${spec.path} was recorded for this task.`);
  if (recorded.sha256 !== sha256) throw new Error(`${spec.path} changed after the task wrote it.`);
  return { path: spec.path, sha256, artifactId: recorded.id };
}

export function applicationReceipt(
  task: Task,
  source: string,
  operations: ApplicationOperation[],
  now = Date.now(),
): ProjectReceipt | undefined {
  const op = operations
    .filter(
      (entry) =>
        applicationBelongsToRun(entry, task) &&
        source === `application:${entry.request.capability}`,
    )
    .sort((a, b) => a.createdAt - b.createdAt)
    .at(-1);
  const proof = op?.verificationResult;
  if (
    !op ||
    !proof ||
    !Number.isFinite(op.createdAt) ||
    op.createdAt < task.createdAt ||
    proof.checkedAt < op.createdAt ||
    proof.status !== "verified" ||
    !proof.evidence.length ||
    projectApplicationOperation(op, now).status !== "complete"
  )
    return;
  return {
    source,
    receiptId: op.id,
    checkedAt: proof.checkedAt,
    ...(proof.expiresAt !== undefined ? { expiresAt: proof.expiresAt } : {}),
  };
}

export function connectorReceipt(
  task: Task,
  source: string,
  events: TaskEvent[],
): ProjectReceipt | undefined {
  const event = events.findLast(
    (event) =>
      event.taskId === task.id &&
      event.payload?.taskRunId === (task.runId ?? task.id) &&
      (event.legacyType ?? event.type) === "tool_receipt_recorded" &&
      event.payload?.source === source,
  );
  if (
    event?.payload?.status !== "verified" ||
    event.payload.observed !== true ||
    event.timestamp < task.createdAt ||
    (task.completedAt !== undefined && event.timestamp > task.completedAt)
  )
    return;
  return {
    source,
    receiptId: event.id,
    checkedAt: event.payload.checkedAt,
    ...(event.payload.expiresAt !== undefined ? { expiresAt: event.payload.expiresAt } : {}),
  };
}

export async function checkProjectDelivery(
  run: OrchestrationGraphRun,
  node: OrchestrationGraphNode,
  task: Task,
  host: ProjectDeliveryHost,
): Promise<ProjectEvidence> {
  const parsed = projectDeliverySchema.safeParse(node.metadata?.delivery);
  if (!parsed.success) throw new Error("Review the plan and choose an output check for this task.");
  const binding = task.agentConfig?.workspaceProjectTask;
  if (
    !binding ||
    // The graph creates its own worker, whose first execution has runId === task.id.
    // A follow-up can have a valid result of its own without certifying that step.
    (task.runId ?? task.id) !== task.id ||
    task.workspaceId !== run.workspaceId ||
    binding.runId !== run.id ||
    binding.key !== node.key ||
    binding.projectId !== run.metadata?.projectId ||
    (node.taskId && node.taskId !== task.id)
  ) {
    throw new Error("The output belongs to a different project task.");
  }
  const spec = parsed.data;
  const base = {
    version: 1 as const,
    runId: run.id,
    taskId: task.id,
    taskRunId: task.runId ?? task.id,
    taskKey: node.key,
  };
  if (spec.kind === "text") {
    const text = task.resultSummary;
    if (!text?.trim() || (spec.contains && !text.includes(spec.contains))) {
      throw new Error("The final answer is missing the requested text.");
    }
    return { ...base, kind: spec.kind, sha256: createHash("sha256").update(text).digest("hex") };
  }
  if (spec.kind === "file") {
    const file = await host.checkProjectFile?.(task, spec);
    if (!file?.artifactId || file.path !== spec.path || !SHA256_PATTERN.test(file.sha256)) {
      throw new Error(`No verified file was delivered at ${spec.path}.`);
    }
    return { ...base, kind: spec.kind, ...file };
  }
  const receipt = await host.getProjectReceipt?.(task, spec.source);
  const now = Date.now();
  if (
    !receipt?.receiptId ||
    receipt.source !== spec.source ||
    !Number.isFinite(receipt.checkedAt) ||
    receipt.checkedAt < task.createdAt ||
    receipt.checkedAt > Math.min(task.completedAt ?? now, now) ||
    (receipt.expiresAt !== undefined &&
      (!Number.isFinite(receipt.expiresAt) || receipt.expiresAt <= now))
  ) {
    throw new Error(`No current verified receipt from ${spec.source} was recorded for this task.`);
  }
  return { ...base, kind: spec.kind, ...receipt };
}
