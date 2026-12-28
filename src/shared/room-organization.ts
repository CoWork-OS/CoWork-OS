import { z } from "zod";

const id = z.string().uuid();
const label = z.string().trim().min(1).max(64);
const key = z
  .string()
  .min(40)
  .max(128)
  .regex(/^[A-Za-z0-9+/]+=*$/);
export const orgRef = z.object({ id, authority: key }).strict();
export const orgSelection = orgRef.extend({ device: z.string().min(1).max(256) });
export const orgRole = z.enum(["owner", "admin", "dispatcher", "worker", "observer"]);
export const orgMember = z
  .object({ key, box: z.string().min(100).max(1024), name: label, team: label, role: orgRole })
  .strict();
export const orgPolicy = z
  .object({
    maxHours: z.number().int().min(1).max(720),
    maxRooms: z.number().int().min(1).max(500),
    approval: z.boolean(),
    external: z.boolean(),
    delegation: z.boolean(),
    cloud: z.boolean(),
    crossTeam: z.boolean(),
  })
  .strict();
export const defaultOrgPolicy: z.infer<typeof orgPolicy> = {
  maxHours: 72,
  maxRooms: 50,
  approval: true,
  external: false,
  delegation: false,
  cloud: false,
  crossTeam: false,
};
const change = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("nominate"), key: key.optional() }).strict(),
  z.object({ kind: z.literal("acceptOwnership") }).strict(),
  z.object({ kind: z.literal("closeRoom"), room: id }).strict(),
  z.object({ kind: z.literal("add"), member: orgMember }).strict(),
  z.object({ kind: z.literal("remove"), key }).strict(),
  z.object({ kind: z.literal("policy"), policy: orgPolicy }).strict(),
  z.object({ kind: z.literal("state"), state: z.enum(["active", "paused", "closed"]) }).strict(),
]);
export const orgDocument = orgRef.extend({
  name: label,
  revision: z.number().int().positive(),
  nominee: key.optional(),
  members: z.array(orgMember).min(1).max(256),
  policy: orgPolicy,
  state: z.enum(["active", "paused", "closed"]),
  audit: z
    .array(z.object({ time: z.number(), actor: label, action: z.string().max(512) }))
    .max(500),
  rooms: z
    .array(
      z.object({
        id,
        name: label,
        expires: z.number(),
        keys: z.array(key).max(12),
        digest: z.string().length(64),
        closed: z.boolean(),
      }),
    )
    .max(500),
});
export const directoryView = z.object({
  self: key,
  authority: key,
  organizations: z.array(orgDocument),
});
export const orgOperation = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("list") }).strict(),
  z.object({ kind: z.literal("create"), name: label, team: label, owner: label }).strict(),
  z
    .object({ kind: z.literal("update"), id, revision: z.number().int().positive(), change })
    .strict(),
]);
export const orgLocal = z
  .object({
    device: z.string().min(1).max(256),
    authority: key.optional(),
    operation: orgOperation,
  })
  .strict();
export const permit = z
  .object({
    organization: orgRef,
    room: id,
    digest: z.string().length(64),
    revision: z.number().int().positive(),
    issued: z.number().int(),
    state: z.enum(["active", "paused", "closed"]),
    cloud: z.boolean(),
    approval: z.boolean(),
    signature: key,
  })
  .strict();
export type OrgDocument = z.infer<typeof orgDocument>;
export type OrgPermit = z.infer<typeof permit>;
export type OrgOperation = z.infer<typeof orgOperation>;
