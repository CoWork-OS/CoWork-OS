import { z } from "zod";
import type { OrchestrationGraphNode, Task } from "./types";
import { classifyRunOutcome } from "./run-outcome";

/** These checks are executable. Descriptions and human review guidance stay separate. */
export const PROJECT_PATH_MAX = 1_024;
export const PROJECT_MATCH_MAX = 512;
export const PROJECT_SOURCE_MAX = 256;
export const SHA256_PATTERN = /^[a-f0-9]{64}$/;

export const projectFilePathSchema = z
  .string()
  .trim()
  .min(1)
  .max(PROJECT_PATH_MAX)
  .refine(
    (path) =>
      !/[\\:\x00-\x1f\x7f]/.test(path) &&
      path
        .split("/")
        .every((part) => part.length && part !== "." && part !== ".." && part === part.trim()),
    "Use an exact file path inside the project folder, such as reports/brief.md.",
  );
const contains = z.string().trim().max(PROJECT_MATCH_MAX).optional();
const version = z.literal(1);
export const projectDeliverySchema = z.discriminatedUnion("kind", [
  z.object({ version, kind: z.literal("text"), contains }).strict(),
  z.object({ version, kind: z.literal("file"), path: projectFilePathSchema, contains }).strict(),
  z
    .object({
      version,
      kind: z.literal("external_receipt"),
      source: z
        .string()
        .trim()
        .max(PROJECT_SOURCE_MAX)
        .regex(
          /^(?:application:[A-Za-z0-9._/-]+|mcp:[^:\r\n]+:[A-Za-z0-9._/-]+)$/,
          "Name the receipt source, such as mcp:Linear:create_issue or application:calendar.create.",
        ),
    })
    .strict(),
]);
export type ProjectDelivery = z.infer<typeof projectDeliverySchema>;

export function requireProjectDelivery(value: unknown, taskLabel: string): ProjectDelivery {
  const parsed = projectDeliverySchema.safeParse(value);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path.at(-1);
    const reason =
      field === "path"
        ? "Enter the exact output path inside the project folder."
        : field === "source"
          ? "Specify the external receipt source as mcp:server:tool or application:capability."
          : field === "contains"
            ? "Shorten the required text."
            : "Review and choose an output type before starting work.";
    throw new Error(`${taskLabel} needs an output check. ${reason}`);
  }
  return parsed.data;
}

export function projectDeliveryDescription(delivery: ProjectDelivery): string {
  if (delivery.kind === "external_receipt") return `Verified receipt from ${delivery.source}`;
  const what = delivery.kind === "file" ? `File at ${delivery.path}` : "Text in the final answer";
  return delivery.contains ? `${what} containing ${JSON.stringify(delivery.contains)}` : what;
}

export type ProjectReceipt = {
  source: string;
  receiptId: string;
  checkedAt: number;
  expiresAt?: number;
};

export type ProjectFile = { path: string; artifactId: string; sha256: string };
export type ProjectEvidence = {
  version: 1;
  taskId: string;
  taskRunId: string;
  runId: string;
  taskKey: string;
} & (
  | { kind: "text"; sha256: string }
  | ({ kind: "file" } & ProjectFile)
  | ({ kind: "external_receipt" } & ProjectReceipt)
);

/** A legacy "completed" row or copied metadata alone cannot certify this plan step. */
export function hasProjectEvidence(
  node: Pick<OrchestrationGraphNode, "key" | "metadata" | "status" | "taskId" | "output">,
  runId: string,
  task: Task | undefined,
  expected: unknown = node.metadata?.delivery,
): boolean {
  const evidence = node.metadata?.projectEvidence as ProjectEvidence | undefined;
  const delivery = projectDeliverySchema.safeParse(expected);
  const owner = task?.agentConfig?.workspaceProjectTask;
  if (
    !delivery.success ||
    !task ||
    node.status !== "completed" ||
    node.taskId !== task.id ||
    (task.runId ?? task.id) !== task.id ||
    !owner?.projectId ||
    owner.runId !== runId ||
    owner.key !== node.key ||
    (node.metadata?.projectId !== undefined && owner.projectId !== node.metadata.projectId) ||
    !classifyRunOutcome(task).canAdvance ||
    evidence?.version !== 1 ||
    evidence.taskKey !== node.key ||
    evidence.taskId !== task.id ||
    evidence.taskRunId !== (task.runId ?? task.id) ||
    evidence.runId !== runId
  )
    return false;
  const spec = delivery.data;
  if (evidence.kind === "file") {
    return (
      spec.kind === "file" &&
      evidence.path === spec.path &&
      Boolean(evidence.artifactId) &&
      SHA256_PATTERN.test(evidence.sha256)
    );
  }
  if (evidence.kind === "external_receipt") {
    return (
      spec.kind === "external_receipt" &&
      spec.source === evidence.source &&
      Boolean(evidence.receiptId) &&
      Number.isFinite(evidence.checkedAt) &&
      (evidence.expiresAt === undefined || evidence.expiresAt > Date.now())
    );
  }
  return (
    evidence.kind === "text" &&
    spec.kind === "text" &&
    SHA256_PATTERN.test(evidence.sha256) &&
    Boolean(task.resultSummary?.trim()) &&
    task.resultSummary === node.output &&
    (!spec.contains || Boolean(task.resultSummary?.includes(spec.contains)))
  );
}

/** The original output is immutable. A reviewer can separately accept a later version. */
export interface ProjectRevision {
  projectId: string;
  runId: string;
  taskKey: string;
  taskId: string;
  artifactId: string;
  path: string;
  sha256: string;
}

export interface ProjectAcceptance {
  reviewedSha256: string;
  acceptedAt: number;
}

export interface ProjectPreview {
  reviewedSha256: string;
  check: string;
  issue?: string;
  changed: boolean;
  history: ProjectAcceptance[];
  /** A changed file first returns just the new digest. Opening it requires an explicit request. */
  content?: { bytes: Uint8Array; reviewId: string };
}

export interface ProjectPreviewRequest extends ProjectRevision {
  /** If the original is gone, explicitly choose the replacement digest to inspect. */
  reviewSha256?: string;
}

export interface ProjectAcceptRequest extends ProjectRevision {
  reviewId: string;
  reviewedSha256: string;
}
