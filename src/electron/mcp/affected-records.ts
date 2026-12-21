import { createHash, createPublicKey, randomUUID, verify } from "node:crypto";

import type { IncidentTrigger } from "../../shared/connector-pause";
import { isAbsolute, join } from "node:path";
import { z } from "zod";
import { pilotTools, type PilotTool } from "../../shared/pilot-report";
import { pilotCaseKey } from "./pilot-case";

// Only the operator's process configuration establishes trust. Never accept a
// verifier, path or receipt from a model, tool response, command output or DOM.
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const routeName = z.enum(["browser", "shell", "api", "native"]);
const config = z
  .object({
    workspaceId: z.string().min(1),
    routes: z.array(routeName).min(1).max(4).optional(),
    origin: z.string(),
    directory: z.string().refine(isAbsolute),
    publicKey: z.string().min(1).max(2048),
    accountId: z.string().trim().min(1).max(256),
    tool: z
      .string()
      .refine((t) => Object.hasOwn(pilotTools, t))
      .optional(),
  })
  .strict();
const target = z
  .object({
    type: z.string().regex(/^[A-Za-z0-9_][A-Za-z0-9_-]{0,254}$/),
    id: z.string().regex(/^[A-Za-z0-9_-]{1,255}$/),
  })
  .strict();
const v1 = z
  .object({
    version: z.literal(1),
    actionId: z.string().uuid(),
    route: routeName,
    origin: z.string(),
    accountId: z.string(),
    committedAt: z.number().int().safe().positive(),
    records: z.array(target).min(1).max(100),
  })
  .strict();
// Only the trusted destination compares a persisted intent to an independent
// read-back. The agent cannot turn arbitrary output into an incident.
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const v2 = v1.extend({
  version: z.literal(2),
  checkedAt: z.number().int().safe().positive(),
  records: z
    .array(
      target.extend({
        expectedDigest: digest,
        observedDigest: digest,
        closure: z
          .object({
            referenceDigest: digest,
            confirmed: z.boolean(),
            contradicted: z.boolean(),
            pending: z.boolean(),
          })
          .strict()
          .optional(),
      }),
    )
    .min(1)
    .max(100),
});
const manifest = z.discriminatedUnion("version", [v1, v2]);
type Finding = { position: number; kind: IncidentTrigger["kind"] };
type Policy = z.infer<typeof config>;
export type RecordBinding = { actionId: string; origin: string; pin: string };
export type RecordSet = {
  status: "waiting" | "invalid" | "confirmed" | "conflict";
  keys: string[];
  positions?: number[];
  actionId?: string;
  tool?: PilotTool;
  committedAt?: number;
  checkedAt?: number;
  findings?: Finding[];
  manifestDigest?: string;
};

function policy(workspaceId: string, route?: string, diagnostic?: { reason: string }) {
  const raw = process.env.COWORK_RECORD_AUDIT;
  if (!raw || !workspaceId) return;
  if (diagnostic)
    diagnostic.reason = "Invalid audit configuration. Check the origin, path and public key.";
  try {
    const policies = z
      .array(config)
      .max(100)
      .parse(JSON.parse(raw))
      .filter(
        (p) => p.workspaceId === workspaceId && (!p.routes || p.routes.some((r) => r === route)),
      );
    if (policies.length !== 1) {
      if (diagnostic)
        diagnostic.reason = policies.length
          ? "Multiple producers match. Configure one per workspace and route."
          : "No signed receipt producer for this workspace and route.";
      return;
    }
    const p = policies[0];
    const url = new URL(p.origin);
    if (
      url.origin !== p.origin ||
      !(url.protocol === "https:" || (url.protocol === "http:" && url.hostname === "127.0.0.1"))
    )
      return;
    if (
      !p.publicKey.startsWith("-----BEGIN PUBLIC KEY-----") ||
      createPublicKey(p.publicKey).asymmetricKeyType !== "ed25519"
    )
      return;
    return p;
  } catch {
    return;
  }
}
const pin = (p: Policy) =>
  hash(JSON.stringify([p.workspaceId, p.origin, p.accountId, p.tool, p.publicKey]));
// Keep paths, account identifiers, signing keys and origin pins inside the host.
export function auditConfiguration(workspaceId: string, route: string) {
  const diagnostic = { reason: "No signed receipt producer. Configure COWORK_RECORD_AUDIT." };
  const p = policy(workspaceId, route, diagnostic);
  if (!p) return { reason: diagnostic.reason };
  return { pin: pin(p), origin: p.origin, directory: p.directory };
}
function policyLookup() {
  const policies = new Map<string, (Policy & { pin: string }) | undefined>();
  return (workspaceId: string, serverId: string) => {
    const key = JSON.stringify([workspaceId, serverId]);
    if (!policies.has(key)) {
      const p = policy(workspaceId, serverId.slice("@agent/".length));
      policies.set(key, p ? { ...p, pin: pin(p) } : undefined);
    }
    return policies.get(key);
  };
}

export function recordBinding(
  workspaceId: string,
  route?: z.infer<typeof routeName>,
): RecordBinding | undefined {
  const p = policy(workspaceId, route);
  if (p) return { origin: p.origin, pin: pin(p), actionId: randomUUID() };
}

function recordKey(p: Policy, { id, type }: z.infer<typeof target>) {
  const tool = p.tool as PilotTool | undefined;
  if (!tool)
    return hash(
      JSON.stringify(["external-record.v1", p.workspaceId, p.origin, p.accountId, type, id]),
    );
  if (tool === "jira.update_issue" && (type !== "issue" || !/^\d+$/.test(id))) return;
  if (tool === "zendesk.update_ticket" && type !== "ticket") return;
  if (tool === "salesforce.update_record" && ![15, 18].includes(id.length)) return;
  return pilotCaseKey(
    p.workspaceId,
    {
      id: "audit",
      name: "audit",
      transport: "stdio",
      enabled: true,
      env: { COWORK_PILOT_ACCOUNT_ID: p.accountId },
    },
    tool,
    { id, sysId: id, table: type, object: type, objectType: type },
  );
}
// A destination publishes one complete manifest atomically after commit.
// The signature covers the exact UTF-8 bytes encoded in the envelope.
function readManifest(
  p: Policy,
  actionId: string,
  route: string,
  started: number,
  raw: string | null | undefined,
): RecordSet {
  if (raw === undefined) return { status: "waiting", keys: [] };
  try {
    const envelope = JSON.parse(raw ?? "");
    if (
      typeof envelope?.payload !== "string" ||
      typeof envelope.signature !== "string" ||
      !/^[A-Za-z0-9_-]+$/.test(envelope.payload) ||
      !/^[A-Za-z0-9_-]{86}$/.test(envelope.signature)
    )
      throw new Error();
    const bytes = Buffer.from(envelope.payload, "base64url");
    if (!verify(null, bytes, p.publicKey, Buffer.from(envelope.signature, "base64url")))
      throw new Error();
    const m = manifest.parse(JSON.parse(bytes.toString("utf8")));
    if (
      m.actionId !== actionId ||
      m.origin !== p.origin ||
      m.accountId !== p.accountId ||
      m.route !== route ||
      m.committedAt < started ||
      m.committedAt > Date.now()
    )
      throw new Error();
    if (m.version === 2 && (m.checkedAt < m.committedAt || m.checkedAt > Date.now()))
      throw new Error();
    const findings: Finding[] = [];
    const keys = new Map<string, number>();
    for (const [index, entry] of m.records.entries()) {
      const key = recordKey(p, entry);
      if (!key) throw new Error();
      if (m.version === 2) {
        // A single record cannot have two competing final comparisons.
        if (keys.has(key)) throw new Error();
        const { expectedDigest, observedDigest, closure } = m.records[index];
        if (expectedDigest !== observedDigest)
          findings.push({ position: index + 1, kind: "record_mismatch" });
        else if (closure && (!closure.confirmed || closure.contradicted || closure.pending))
          findings.push({ position: index + 1, kind: "closure_contradiction" });
      }
      if (!keys.has(key)) keys.set(key, index + 1);
    }
    return {
      status: "confirmed",
      keys: [...keys.keys()],
      positions: [...keys.values()],
      actionId,
      tool: p.tool as PilotTool | undefined,
      committedAt: m.committedAt,
      ...(m.version === 2
        ? { checkedAt: m.checkedAt, findings, manifestDigest: hash(envelope.payload) }
        : {}),
    };
  } catch {
    return { status: "invalid", keys: [] };
  }
}

export type BoundCall = {
  actionId: string;
  pin: string;
  result: string | null;
  serverId: string;
  started: number;
};
export type PendingCall = BoundCall & { workspaceId: string; callId: string };
export type ManifestContents = string | null | undefined;
// Share policy binding and signature checks between asynchronous review and
// the synchronous transport boundary. Only journal-bound UUIDs name files.
export function receiptLookup() {
  const lookup = policyLookup();
  return (workspaceId: string, row: BoundCall) => {
    const p = lookup(workspaceId, row.serverId);
    if (!p || p.pin !== row.pin || !z.string().uuid().safeParse(row.actionId).success) return;
    return {
      directory: p.directory,
      file: join(p.directory, row.actionId + ".json"),
      verify: (contents: ManifestContents) =>
        readManifest(p, row.actionId, row.serverId.slice("@agent/".length), row.started, contents),
    };
  };
}
