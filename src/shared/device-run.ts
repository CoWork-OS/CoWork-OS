import { z } from "zod";

// One admission per participating host. The coordinator stores these references only.
export const DEVICE_RUN = {
  start: "deviceRun.start",
  get: "deviceRun.get",
  respond: "deviceRun.respond",
  pulse: "deviceRun.pulse",
  probe: "deviceRun.probe",
  exchange: "deviceRun.exchange",
  deliver: "deviceRun.deliver",
  describeFile: "deviceRun.describeFile",
  readChunk: "deviceRun.readChunk",
  receiveChunk: "deviceRun.receiveChunk",
  publishFolder: "deviceRun.publishFolder",
  release: "deviceRun.release",
  accept: "deviceRun.accept",
} as const;

export const deviceRunRef = z
  .object({
    runId: z.string().uuid(),
    workspaceId: z.string().uuid(),
  })
  .strict();

const question = z.object({
  id: z.string().regex(/^[a-z][a-z0-9_]*$/),
  question: z.string(),
  options: z.array(z.object({ label: z.string(), description: z.string() })),
});

export const deviceRunSnapshot = deviceRunRef.extend({
  taskId: z.string().uuid(),
  title: z.string(),
  status: z.enum([
    "pending",
    "queued",
    "planning",
    "executing",
    "paused",
    "blocked",
    "completed",
    "failed",
    "cancelled",
    "interrupted",
  ]),
  terminalStatus: z.string().optional(),
  failureClass: z.string().optional(),
  verificationVerdict: z.string().optional(),
  outcomeReason: z.string().optional(),
  providerStop: z.string().optional(),
  revision: z.number().int(),
  approvals: z.array(
    z.object({
      id: z.string().uuid(),
      description: z.string(),
      details: z.string(),
      command: z.string().optional(),
      cwd: z.string().optional(),
      revisionHash: z.string().regex(/^[a-f0-9]{64}$/),
    }),
  ),
  inputs: z.array(z.object({ id: z.string().uuid(), questions: z.array(question).min(1) })),
  reviewOnHost: z.boolean(),
});
export type DeviceRunSnapshot = z.infer<typeof deviceRunSnapshot>;
export type DeviceRunDecision =
  | { kind: "approval"; id: string; revisionHash: string; approved: boolean }
  | {
      kind: "input";
      id: string;
      answers: Record<string, { optionLabel?: string; otherText?: string }>;
    };

// These commands are only handled by the coordinating desktop, never exposed on its socket.
export const DEVICE_RUN_COORDINATOR = {
  recoveryKey: "deviceRun.recoveryKey",
  exportKit: "deviceRun.exportKit",
  verifyKit: "deviceRun.verifyKit",
  importKit: "deviceRun.importKit",
  enroll: "deviceRun.enroll",
  withdraw: "deviceRun.withdraw",
  catalog: "deviceRun.catalog",
  bucket: "deviceRun.bucket",
  restore: "deviceRun.restore",
  watch: "deviceRun.watch",
  inspect: "deviceRun.inspect",
  pause: "deviceRun.pause",
  resume: "deviceRun.resume",
  stop: "deviceRun.stop",
  forget: "deviceRun.forget",
} as const;
export const runOptions = z
  .object({
    migrate: z.boolean(),
    failover: z.literal(true).optional(),
    sync: z.boolean(),
    chunked: z.literal(true).optional(),
    folders: z.literal(true).optional(),
    incremental: z.literal(true).optional(),
  })
  .strict();
export type RunOptions = z.infer<typeof runOptions>;
const slot = z.number().int().min(1).max(12);
export const runParticipation = runOptions.extend({ slot });
export const deviceRunContext = runParticipation.extend({
  groupId: z.string().uuid(),
  continuedFrom: slot.optional(),
});
export type DeviceRunContext = z.infer<typeof deviceRunContext>;
export const handoff = z
  .object({
    prompt: z.string().min(1).max(16000),
    executionMode: z.enum(["plan", "execute"]),
    summary: z.string().max(4000),
    source: slot,
    sourceTaskId: z.string().uuid(),
  })
  .strict();
export const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const sharedFile = z
  .object({
    name: z
      .string()
      .max(96)
      .regex(/^[a-z0-9][a-z0-9_. -]*\.(md|txt|csv|json|tsv|yaml|yml|log)$/i),
    hash: digest,
    text: z.string().max(65536),
  })
  .strict();
export const fileBatch = z.array(sharedFile).max(16);
export type SharedFile = z.infer<typeof sharedFile>;
// Keep each encoded frame well under the Control Plane payload limit. Runs
// created before chunk support retain their original small text-only scope.
export const RUN_CHUNK_BYTES = 512 * 1024;
export const FLAT_FILE_BYTES = 256 * 1024 * 1024;
export const FLAT_OUTBOX_BYTES = 1024 * 1024 * 1024;
export const FOLDER_FILE_BYTES = 2 * 1024 ** 3;
export const FOLDER_OUTBOX_BYTES = 4 * 1024 ** 3;
export const RUN_FILE_BYTES = 8 * 1024 ** 3;
export const RUN_OUTBOX_BYTES = 16 * 1024 ** 3;
export function runLimits(folders: boolean, incremental: boolean) {
  if (!folders) return { file: FLAT_FILE_BYTES, total: FLAT_OUTBOX_BYTES };
  return incremental
    ? { file: RUN_FILE_BYTES, total: RUN_OUTBOX_BYTES }
    : { file: FOLDER_FILE_BYTES, total: FOLDER_OUTBOX_BYTES };
}
export const chunkHashes = z.array(digest).max(RUN_FILE_BYTES / RUN_CHUNK_BYTES);
export const reusePlan = z.object({ basis: digest, parts: chunkHashes }).strict();
export type ReusePlan = z.infer<typeof reusePlan>;
export const RUN_TREE_LIMIT = 1024;
export const folderSegment = z
  .string()
  .max(96)
  .regex(/^[\p{L}\p{N}_][\p{L}\p{N}\p{M}_. ()-]*$/u);
export const folderPath = z
  .string()
  .max(512)
  .refine((value) => {
    const segments = value.split("/");
    return segments.length <= 16 && segments.every((part) => folderSegment.safeParse(part).success);
  });

export const fileRevision = z
  .object({
    name: z
      .string()
      .max(96)
      .regex(
        /^[\p{L}\p{N}][\p{L}\p{N}\p{M}_. ()-]*\.(md|txt|csv|json|tsv|yaml|yml|log|xml|jsonl|rtf|pdf|docx|xlsx|pptx|odt|ods|odp|png|jpe?g|gif|webp|heic|avif|bmp|tiff?|wav|mp3|m4a|flac|ogg|mp4|mov|webm|mkv|avi|zip|gz|tar|tgz|7z|bz2|xz|zst|parquet|arrow|feather|npy|npz|bin|dat|glb|stl)$/iu,
      ),
    hash: digest,
    size: z.number().int().min(0).max(RUN_FILE_BYTES),
    tree: z.object({ parent: folderPath, hash: digest }).strict().optional(),
  })
  .strict();
export type FileRevision = z.infer<typeof fileRevision>;
export const folderRevision = z
  .object({
    name: folderSegment,
    hash: digest,
    directories: z.array(folderPath).min(1).max(RUN_TREE_LIMIT),
    entries: z
      .array(fileRevision.omit({ tree: true }).extend({ parent: folderPath }))
      .max(RUN_TREE_LIMIT),
  })
  .strict();
export type FolderRevision = z.infer<typeof folderRevision>;
export const chunkOffset = z.number().int().min(0).max(RUN_FILE_BYTES);
export const fileChunk = z
  .object({
    offset: chunkOffset,
    hash: digest,
    data: z
      .string()
      .min(1)
      .max(4 * Math.ceil(RUN_CHUNK_BYTES / 3)),
  })
  .strict();
export type FileChunk = z.infer<typeof fileChunk>;
export const chunkReceipt = z
  .object({
    offset: chunkOffset,
    complete: z.boolean(),
    reused: chunkOffset.optional(),
    lowSpace: z.literal(true).optional(),
  })
  .strict();

export const exchange = z.object({
  taskId: z.string().uuid(),
  status: deviceRunSnapshot.shape.status,
  eligible: z.boolean(),
  files: fileBatch,
  revisions: z.array(fileRevision).max(16).optional(),
  folders: z.array(folderRevision).max(16).optional(),
  skipped: z.boolean(),
});
export const watchMember = z
  .object({
    deviceId: z.string().min(1).max(256),
    workspaceId: z.string().uuid(),
    executionMode: handoff.shape.executionMode,
    prompt: handoff.shape.prompt,
  })
  .strict();
const bucketLabel = z.string().min(1).max(700);
export const recoveryBox = z
  .string()
  .length(392)
  .regex(/^[A-Za-z0-9+/]+$/);
export const enrollment = z.object({ ticket: digest, bucket: bucketLabel }).strict();
export const MAX_STANDBYS = 8;
export const standbyKeys = z
  .array(recoveryBox)
  .min(1)
  .max(MAX_STANDBYS)
  .refine((keys) => new Set(keys).size === keys.length);
export const watchRun = runOptions.extend({
  standby: z.union([recoveryBox, standbyKeys]).optional(),
  coordinationBucket: bucketLabel.optional(),
  bucket: bucketLabel.optional(),
  hours: z.number().int().min(1).max(720).default(24),
  runId: z.string().uuid(),
  members: z.array(watchMember).min(2).max(12),
});
const count = z.number().int().nonnegative();
export const runProgress = z.object({
  continuity: enrollment
    .extend({
      startedAt: count,
      revision: count,
      term: count,
      standbyWorkers: count.max(12).optional(),
      standbys: z
        .array(
          z.object({
            slot: count.max(MAX_STANDBYS + 1),
            recovered: z
              .string()
              .regex(/^[a-f0-9]{12}$/)
              .optional(),
            workers: count.max(12).optional(),
          }),
        )
        .max(2 * (MAX_STANDBYS + 1))
        .optional(),
      role: z.enum(["leader", "standby", "unavailable", "ended"]),
    })
    .optional(),
  cloud: z
    .object({
      label: bucketLabel,
      uploaded: count,
      downloaded: count,
      reused: count,
      saved: count,
      pending: count,
      restoring: z.boolean(),
    })
    .optional(),
  hours: z.number().int().min(1).max(720).optional(),
  state: z.enum(["active", "paused", "finished", "stopped"]),
  transfer: z
    .object({
      bytes: chunkOffset,
      total: chunkOffset,
      index: z.number().int().optional(),
      count: z.number().int().optional(),
    })
    .optional(),
  sentBytes: z.number().int().nonnegative().optional(),
  reusedBytes: z.number().int().nonnegative().optional(),
  delivered: z.number().int().nonnegative(),
  notice: z.string(),
  recovery: z.array(z.string()).optional(),
  moves: z.array(
    z.object({
      offline: z.literal(true).optional(),
      from: slot,
      to: slot,
      runId: z.string().uuid(),
      confirmed: z.boolean(),
    }),
  ),
});
export type RunProgress = z.infer<typeof runProgress>;
export const runFolder = (id: string) => `CoWork-Runs/${id}`;
