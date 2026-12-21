import { createHash, createPublicKey, randomUUID, verify } from "node:crypto";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { z } from "zod";
import { pilotTools, type PilotTool } from "../../shared/pilot-report";
import { pilotCaseKey } from "./pilot-case";

// Only the operator's process configuration establishes trust. Never accept a
// verifier, path or receipt from a model, tool response, command output or DOM.
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const config = z
  .object({
    workspaceId: z.string().min(1),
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
const manifest = z
  .object({
    version: z.literal(1),
    actionId: z.string().uuid(),
    route: z.enum(["browser", "shell", "api"]),
    origin: z.string(),
    accountId: z.string(),
    committedAt: z.number().int().safe().positive(),
    records: z.array(target).min(1).max(100),
  })
  .strict();
type Policy = z.infer<typeof config>;
export type RecordBinding = { actionId: string; origin: string; pin: string };
export type RecordSet = {
  status: "waiting" | "invalid" | "confirmed" | "conflict";
  keys: string[];
  positions?: number[];
  actionId?: string;
  tool?: PilotTool;
  committedAt?: number;
};

function policy(workspaceId: string) {
  const raw = process.env.COWORK_RECORD_AUDIT;
  if (!raw || !workspaceId) return;
  try {
    const policies = z
      .array(config)
      .max(100)
      .parse(JSON.parse(raw))
      .filter((p) => p.workspaceId === workspaceId);
    if (policies.length !== 1) return;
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
export function recordBinding(workspaceId: string): RecordBinding | undefined {
  const p = policy(workspaceId);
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
const maxSize = 65536;
async function readFileBounded(file: string) {
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > maxSize || !stat.size) throw new Error("Invalid audit file");
    const buffer = Buffer.alloc(stat.size);
    if ((await handle.read(buffer, 0, buffer.length, 0)).bytesRead !== stat.size)
      throw new Error("Incomplete audit file");
    return buffer.toString("utf8");
  } finally {
    await handle.close();
  }
}

// A destination publishes one complete manifest atomically after commit.
// The signature covers the exact UTF-8 bytes encoded in the envelope.
async function readManifest(
  p: Policy,
  actionId: string,
  route: string,
  started: number,
): Promise<RecordSet> {
  try {
    const envelope = JSON.parse(await readFileBounded(join(p.directory, actionId + ".json")));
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
    const keys = new Map<string, number>();
    for (const [index, entry] of m.records.entries()) {
      const key = recordKey(p, entry);
      if (!key) throw new Error();
      if (!keys.has(key)) keys.set(key, index + 1);
    }
    return {
      status: "confirmed",
      keys: [...keys.keys()],
      positions: [...keys.values()],
      actionId,
      tool: p.tool as PilotTool | undefined,
      committedAt: m.committedAt,
    };
  } catch (error) {
    return {
      status: (error as NodeJS.ErrnoException).code === "ENOENT" ? "waiting" : "invalid",
      keys: [],
    };
  }
}

export type BoundCall = {
  actionId: string;
  pin: string;
  result: string | null;
  serverId: string;
  started: number;
};
export async function collectRecords(
  workspaceId: string,
  ids: string[],
  lookup: (
    id: string,
    receipt?: { actionId: string; encoded: string },
  ) => Promise<BoundCall | undefined>,
) {
  const p = policy(workspaceId);
  const out = new Map<string, RecordSet>();
  for (const id of ids) {
    const row = await lookup(id);
    if (!row) continue;
    let saved: RecordSet | undefined = row.result ? JSON.parse(row.result) : undefined;
    if (saved?.status !== "conflict" && p && pin(p) === row.pin) {
      const found = await readManifest(
        p,
        row.actionId,
        row.serverId.slice("@agent/".length),
        row.started,
      );
      if (found.status === "confirmed") {
        // Concurrent readers cannot replace an accepted result. Two different
        // valid manifests for a call are a conflict, never a union or a guess.
        const encoded = JSON.stringify(found);
        const current = await lookup(
          id,
          row.result !== encoded ? { actionId: row.actionId, encoded } : undefined,
        );
        if (current?.result) saved = JSON.parse(current.result);
      } else if (!saved) saved = found;
    }
    out.set(id, saved ?? { status: "waiting", keys: [] });
  }
  return out;
}
