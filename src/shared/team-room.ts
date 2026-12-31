import { orgRef, orgSelection, permit } from "./room-organization";
import { z } from "zod";

export const ROOM = {
  identify: "room.identify",
  directory: "room.directory",
  authority: "room.authority",
  identity: "room.identity",
  install: "room.install",
  exchange: "room.exchange",
  command: "room.command",
  create: "room.create",
  list: "room.list",
  pauseOrg: "room.pauseOrg",
  stopOrg: "room.stopOrg",
  external: "room.external",
} as const;
export const roomId = z.string().uuid();
const label = z.string().trim().min(1).max(64);
const number = z.number().int().min(1).max(12);
const time = z.number().int().nonnegative().safe();
const body = z.string().trim().min(1).max(6000);
const encoded = z
  .string()
  .regex(/^[A-Za-z0-9+/]+=*$/)
  .max(16384);
const role = z.enum(["owner", "dispatcher", "worker", "observer"]);
export const profile = z
  .object({
    name: label,
    org: label,
    role,
    workspaceId: roomId,
    skills: z.array(label).max(20),
    gpu: z.boolean(),
  })
  .strict();
export const identity = z
  .object({
    key: encoded.max(128),
    box: encoded.max(1024),
  })
  .strict();
export const member = profile.merge(identity).extend({ slot: number });
export type Member = z.infer<typeof member>;
export const createRoom = z
  .object({
    name: label,
    replace: roomId.optional(),
    organization: orgSelection.optional(),
    hours: z
      .number()
      .int()
      .min(1)
      .max(24 * 30),
    external: z.boolean(),
    moderate: z.boolean().optional(),
    readersOnly: z.boolean().optional(),
    delegate: z.boolean(),
    members: z
      .array(profile.extend({ deviceId: z.string().min(1).max(256) }))
      .min(2)
      .max(12),
  })
  .strict();
export const charter = createRoom
  .omit({ hours: true, replace: true, organization: true })
  .extend({
    id: roomId,
    organization: orgRef.optional(),
    expires: time,
    members: z.array(member).min(2).max(12),
  })
  .strict();
export type Charter = z.infer<typeof charter>;
const ref = z.object({ id: roomId }).strict();
const jobFields = {
  text: body,
  target: number.optional(),
  skill: label.optional(),
  gpu: z.boolean().optional(),
  memory: z.number().nonnegative().max(65536).optional(),
  model: label.optional(),
  after: z.array(roomId).max(16).default([]),
  deadline: time.optional(),
  fields: z
    .array(z.string().regex(/^[a-zA-Z][\w-]{0,62}$/))
    .max(20)
    .default([]),
  mode: z.enum(["plan", "execute"]).default("plan"),
  checkpoint: roomId.optional(),
  standby: number.optional(),
  approval: z.boolean().optional(),
};
export const post = z
  .object({
    kind: z.literal("message"),
    text: body,
    target: number.optional(),
    reply: roomId.optional(),
    at: time.optional(),
    key: roomId.optional(),
  })
  .strict();
export const assign = z
  .object({
    kind: z.literal("assign"),
    ...jobFields,
    key: roomId.optional(),
    branch: z.boolean().optional(),
  })
  .strict();
const note = z.object({ kind: z.literal("checkpoint"), job: roomId, text: body }).strict();
const result = z.object({ kind: z.literal("result"), job: roomId, text: body }).strict();
const read = z
  .object({
    kind: z.literal("read"),
    query: z.string().max(120).optional(),
    thread: roomId.optional(),
  })
  .strict();
export const mediaLimit = 192 * 1024;
const attachment = z
  .object({
    kind: z.literal("attachment"),
    name: z.string().regex(/^[\p{L}\p{N}][\p{L}\p{N} _.-]{0,90}\.(png|jpe?g|webp|pdf)$/iu),
    text: encoded.max((mediaLimit * 4) / 3),
  })
  .strict();
const hook = z.object({ kind: z.literal("hook"), enabled: z.boolean() }).strict();
const file = z
  .object({
    kind: z.literal("document"),
    name: z.string().regex(/^[\p{L}\p{N}][\p{L}\p{N} _.-]{0,90}\.(md|txt|csv|json)$/iu),
    text: z.string().max(48000),
    parents: z.array(roomId).max(16),
  })
  .strict();
const grant = z
  .object({
    kind: z.literal("grant"),
    job: roomId,
    host: z.string().regex(/^[a-z0-9.-]{1,253}$/),
    cipher: encoded.max(512),
    expires: time,
  })
  .strict();
const revoke = z.object({ kind: z.literal("revoke"), grant: roomId }).strict();
const pin = z.object({ kind: z.literal("pin"), message: roomId, pinned: z.boolean() }).strict();
const moderate = z
  .object({ kind: z.literal("moderate"), message: roomId, allow: z.boolean() })
  .strict();
const access = z.object({ kind: z.literal("access"), enabled: z.boolean() }).strict();
const wait = z
  .object({
    kind: z.literal("wait"),
    after: roomId.optional(),
    query: z.string().max(120).optional(),
    timeout: z.number().int().min(100).max(10000).default(5000),
  })
  .strict();
const receiptQuery = z.object({ kind: z.literal("receiptQuery"), message: roomId }).strict();
const pause = z.object({ kind: z.literal("pause"), paused: z.boolean() }).strict();
const decision = z
  .object({ kind: z.literal("decision"), job: roomId, allow: z.boolean() })
  .strict();
const reservation = z.object({ kind: z.literal("reserve"), job: roomId }).strict();
const allocation = z
  .object({ kind: z.literal("allocate"), job: roomId, target: number, resume: roomId.optional() })
  .strict();
const cancelPost = z.object({ kind: z.literal("unschedule"), message: roomId }).strict();
const mark = z.object({ kind: z.literal("mark"), subscribe: z.boolean().optional() }).strict();
const halt = z.object({ kind: z.literal("stop") }).strict();
export const command = z.discriminatedUnion("kind", [
  post,
  assign,
  note,
  result,
  read,
  file,
  attachment,
  grant,
  revoke,
  hook,
  z.object({ kind: z.literal("cloud"), action: z.enum(["enable", "disable", "verify"]) }).strict(),
  z.object({ kind: z.literal("mirror") }).strict(),
  z.object({ kind: z.literal("checkDomain"), slot: number }).strict(),
  pin,
  pause,
  decision,
  cancelPost,
  mark,
  moderate,
  access,
  wait,
  receiptQuery,
  halt,
]);
export type Command = z.infer<typeof command>;
export const request = ref.extend({ command });
export const usage = z.object({ tokens: time, cost: z.number().nonnegative().finite() }).strict();
export const presence = z
  .object({
    slot: number,
    at: time,
    freeGiB: z.number().nonnegative(),
    cores: time,
    busy: time,
    model: z.string().max(180),
  })
  .strict();
export type Presence = z.infer<typeof presence>;
const job = assign.omit({ key: true, branch: true }).extend({
  target: number,
  commit: z
    .string()
    .regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/)
    .optional(),
  branch: label.optional(),
});
export type Job = z.infer<typeof job>;
const progress = z
  .object({
    kind: z.literal("progress"),
    job: roomId,
    stage: z.enum([
      "acknowledged",
      "running",
      "completed",
      "failed",
      "expired",
      "blocked",
      "cancelled",
    ]),
    task: roomId.optional(),
    waiting: z
      .enum(["approval", "external event", "input", "verification", "resume", "attention"])
      .optional(),
    text: body.optional(),
    usage: usage.optional(),
  })
  .strict();
const receipt = z.object({ kind: z.literal("receipt"), message: roomId }).strict();
export const eventData = z.discriminatedUnion("kind", [
  post.omit({ key: true }).extend({ text: z.string().min(1).max(40000) }),
  job,
  note,
  result,
  progress,
  receipt,
  file,
  attachment,
  grant,
  revoke,
  pin,
  pause,
  decision,
  reservation,
  allocation,
  access,
  halt,
]);
export type Data = z.infer<typeof eventData>;
export const event = z
  .object({
    id: roomId,
    room: roomId,
    from: number,
    seq: time.min(1),
    time,
    origin: z.enum(["person", "agent", "external", "system"]),
    data: eventData,
    signature: encoded.max(128),
  })
  .strict();
export type RoomEvent = z.infer<typeof event>;
export const exchange = ref.extend({
  permit: permit.optional(),
  cursor: z.array(time).max(12),
  events: z.array(event).max(64),
  live: presence,
  proof: encoded.max(128),
});
export type Exchange = z.infer<typeof exchange>;
export const view = z.object({
  links: z.array(z.string()).max(12).optional(),
  charter,
  slot: number,
  events: z.array(event),
  online: z.array(presence),
  stopped: z.boolean(),
  pending: time,
  externalEnabled: z.boolean().optional(),
  mirror: z.object({ time, count: time }).optional(),
  canMirror: z.boolean().optional(),
  management: z
    .object({
      state: z.enum(["active", "paused", "closed", "offline"]),
      approval: z.boolean(),
      cloud: z.boolean(),
      revision: z.number(),
    })
    .optional(),
  bucket: z
    .object({
      label: z.string(),
      enabled: z.boolean(),
      busy: z.boolean(),
      failed: z.boolean(),
      count: z.number(),
      time: z.number().optional(),
    })
    .optional(),
  domainChecks: z.array(z.object({ slot: number, matched: z.boolean(), time })).optional(),
  hook: z.object({ origin: z.string(), enabled: z.boolean() }).optional(),
  held: z.array(z.object({ id: roomId, text: body, reply: roomId.optional() })).optional(),
  paused: z.boolean().optional(),
  unread: time.optional(),
  subscribed: z.boolean().optional(),
  scheduled: z.array(z.object({ id: roomId, at: time, text: body })).optional(),
});
export type RoomView = z.infer<typeof view>;
export const listing = z.array(
  z.union([
    z.object({
      id: roomId,
      name: label,
      unavailable: z.literal(true),
      stopped: z.literal(false),
      unread: time,
    }),
    z.object({
      id: roomId,
      name: label,
      slot: number,
      org: label,
      expires: time,
      stopped: z.boolean(),
      unread: time.optional(),
    }),
  ]),
);
export function heads(events: RoomEvent[], name: string) {
  const versions = events.filter((e) => e.data.kind === "document" && e.data.name === name);
  const old = new Set(versions.flatMap((e) => (e.data.kind === "document" ? e.data.parents : [])));
  return versions.filter((e) => !old.has(e.id));
}
export function ownership(events: RoomEvent[], job: string) {
  const initial = events.find((e) => e.id === job)?.data;
  if (initial?.kind !== "assign" || !initial.standby) return;
  // Only the designated backup can allocate this job. Use its first signed
  // decision, even when a relay delivers other authors' records out of order.
  const decision = events.find(
    (e) =>
      e.from === initial.standby &&
      e.data.kind === "allocate" &&
      e.data.job === job &&
      (e.data.target === initial.target || e.data.target === initial.standby),
  )?.data;
  return decision?.kind === "allocate" ? decision : undefined;
}
export function effectiveJob(events: RoomEvent[], id: string, job: Job): Job {
  if (!job.standby) return job;
  const decision = ownership(events, id);
  if (!decision || decision.target === job.target) return job;
  return { ...job, target: decision.target, checkpoint: decision.resume ?? job.checkpoint };
}
export function approvalFor(events: RoomEvent[], id: string) {
  const d = events.find(
    (e) => e.from === 1 && e.data.kind === "decision" && e.data.job === id,
  )?.data;
  return d?.kind === "decision" ? d.allow : undefined;
}
export function latest(events: RoomEvent[], job: string) {
  const original = events.find((e) => e.id === job)?.data;
  const assignment = original?.kind === "assign" ? effectiveJob(events, job, original) : undefined;
  const state = events
    .filter(
      (e) =>
        assignment?.kind === "assign" &&
        e.from === assignment.target &&
        e.data.kind === "progress" &&
        e.data.job === job,
    )
    .sort((a, b) => b.seq - a.seq)[0]?.data;
  if (state?.kind !== "progress") return;
  if (assignment?.standby && !ownership(events, job) && state.stage === "completed")
    return { ...state, stage: "running" as const, waiting: "verification" as const };
  return state;
}
export function validOutput(job: Job, text: string) {
  if (!job.fields.length) return !!text.trim();
  try {
    const parsed: unknown = JSON.parse(text);
    return (
      !!parsed &&
      typeof parsed === "object" &&
      !Array.isArray(parsed) &&
      job.fields.every(
        (k) =>
          Object.hasOwn(parsed, k) && typeof (parsed as Record<string, unknown>)[k] === "string",
      )
    );
  } catch {
    return false;
  }
}
// A three-way line merge is only automatic where edits have an unambiguous base.
export function mergeText(base: string, left: string, right: string) {
  if (left === base || left === right) return right;
  if (right === base) return left;
  const [a, b, c] = [base, left, right].map((v) => v.split("\n"));
  if (b.length !== a.length || c.length !== a.length) return undefined;
  const lines: string[] = [];
  for (const [i, line] of a.entries()) {
    if (b[i] !== line && c[i] !== line && b[i] !== c[i]) return undefined;
    lines.push(b[i] === line ? c[i] : b[i]);
  }
  return lines.join("\n");
}
