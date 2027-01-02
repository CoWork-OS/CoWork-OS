import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dispatchExternal, withExternalAction } from "../../agent/runtime/external-action";
import { MCPServerConnection } from "../client/MCPServerConnection";
import * as pause from "../connector-pause";
import { incidentTrigger, updateTarget } from "../incident-trigger";
import { parseWriteReceipt } from "../write-preview";
import type { MCPTransportRequestOptions } from "../types";
import { allowSlowReplies } from "./helpers/slow-replies";

const workspaceId = "support";
const name = "jira.update_issue";
const args = { id: "OPS-38", fields: { summary: "private summary" } };
const source = "jira:issue:OPS-38";
const scope = { workspaceId, taskId: "trigger", attemptId: "attempt" };
const config = { id: "jira", transport: "stdio" as const, enabled: true, name: "Jira" };
function reply() {
  return {
    content: [],
    structuredContent: {
      status: "created",
      receipt: {
        status: "contradicted",
        checkedAt: Date.now(),
        summary: "different",
        evidence: [{ source, claim: "failed check" }],
      },
    },
  };
}

// Each commit waits for the disk several times, which can outlast the journal's 500 ms.
const openJournal = (file: string) => allowSlowReplies(new pause.ConnectorPauseStore(file));

describe("automatic workspace containment", () => {
  let dir: string, file: string, store: pause.ConnectorPauseStore;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "incident-trigger-"));
    file = join(dir, "pause.db");
    store = openJournal(file);
    vi.spyOn(pause, "connectorPauseStore").mockImplementation(() => store);
  });
  afterEach(() => {
    store.close();
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });
  function connection(respond: () => unknown, required = true, dispatch = true) {
    const client = new MCPServerConnection(config);
    const sendRequest = vi.fn(
      async (_method: string, _params: unknown, options: MCPTransportRequestOptions) =>
        dispatch ? options.dispatch!(respond) : respond(),
    );
    Object.assign(client, {
      status: "connected",
      tools: [{ name, _meta: { "cowork.requireWriteReceipt": required } }],
      transport: { sendRequest },
    });
    return client;
  }
  it.each(["shell", "api", "native", "browser"] as const)(
    "holds an active %s handoff and stale consent after resume",
    async (route) => {
      const desktop = openJournal(file);
      try {
        const send = vi.fn();
        await withExternalAction(
          { workspaceId, taskId: "other", route, tool: "action" },
          async () => {
            dispatchExternal(send);
            await connection(reply).callTool(name, args, scope);
            const [active] = desktop.status(workspaceId).pauses;
            expect(active).toMatchObject({
              actor: "CoWork OS",
              reason: "incident",
              trigger: { kind: "record_mismatch", tool: name },
            });
            const incident = (await desktop.incident({ workspaceId }))!;
            expect(incident.entries[0]).toMatchObject({
              member: active.trigger?.member,
              taskId: scope.taskId,
              attemptId: scope.attemptId,
              atPause: "returned",
            });
            expect(incident.entries[1]).toMatchObject({ taskId: "other", atPause: "in_flight" });
            expect(JSON.stringify(incident)).not.toMatch(/OPS-38|private summary|failed check/);
            expect(() => dispatchExternal(send)).toThrow(/paused/);
            desktop.resume(active, "operator");
            expect(() => dispatchExternal(send)).toThrow(/changed/);
          },
        );
        expect(send).toHaveBeenCalledOnce();
        await withExternalAction({ workspaceId, taskId: "new", route, tool: "action" }, async () =>
          dispatchExternal(send),
        );
        expect(send).toHaveBeenCalledTimes(2);
      } finally {
        desktop.close();
      }
    },
  );

  it("preserves narrower manual pauses and invalidates an open resume for each distinct in-flight incident", async () => {
    const first = Promise.withResolvers<ReturnType<typeof reply>>();
    const second = Promise.withResolvers<ReturnType<typeof reply>>();
    const started = Promise.withResolvers<void>();
    const a = connection(() => first.promise).callTool(name, args, scope);
    const b = connection(() => {
      started.resolve();
      return second.promise;
    }).callTool(name, args, { ...scope, taskId: "second" });
    await started.promise;
    store.pause({ workspaceId, serverId: "crm", reason: "maintenance" }, "operator", []);
    first.resolve(reply());
    await a;
    const [old, manual] = store.status(workspaceId).pauses;
    second.resolve(reply());
    await b;
    const [current] = store.status(workspaceId).pauses;
    expect(current.revision).toBeGreaterThan(old.revision);
    expect(() => store.resume(old, "operator")).toThrow(/changed/);
    expect((await store.incident({ workspaceId }))?.entries[0].taskId).toBe("second");
    store.resume(current, "operator");
    expect(store.status(workspaceId).pauses).toEqual([manual]);
  });

  it("upgrades a prior journal, preserving manual history and retaining only one trigger across reopens", async () => {
    store.pause({ workspaceId, reason: "maintenance" }, "operator", []);
    store.close();
    const db = new DatabaseSync(file);
    db.exec("DROP TRIGGER clear_incident_trigger; DROP TABLE incident_triggers;");
    db.close();
    store = openJournal(file);
    const [manual] = store.status(workspaceId).pauses;
    expect(manual.trigger).toBeUndefined();
    store.resume(manual, "operator");
    await connection(reply).callTool(name, args, scope);
    store.close();
    store = openJournal(file);
    const [active] = store.status(workspaceId).pauses;
    expect(active.revision).toBe(3);
    expect(active.trigger?.kind).toBe("record_mismatch");
    expect((await store.incident({ workspaceId }))?.previous).toBe(manual.revision);
    await expect(connection(reply).callTool(name, args, scope)).rejects.toThrow(/paused/);
    expect(store.revision()).toBe(3);
  });

  it("ignores unscoped, unadvertised, preview and undispatched results", async () => {
    await connection(reply).callTool(name, args);
    await connection(reply, false).callTool(name, args, scope);
    await connection(reply).callTool(name, args, { ...scope, preview: true });
    await connection(reply, true, false).callTool(name, args, scope);
    expect(store.revision()).toBe(0);
  });

  it("requires current evidence for a business contradiction on the same record", () => {
    const target = updateTarget(name, args);
    const { receipt } = reply().structuredContent;
    const valid = {
      ...receipt,
      expiresAt: receipt.checkedAt + 60000,
      evidence: [...receipt.evidence, { source: "jira:case-closure:OPS-38", claim: "recurrence" }],
      result: {
        kind: "record",
        resources: [],
        unmetCriteria: ["recurrence"],
        summary: "review",
        data: {
          contract: "case-closure.v1",
          technicalStatus: "verified",
          businessStatus: "contradicted",
          referenceDigest: "1".repeat(64),
        },
      },
    };
    const check = (patch: Record<string, unknown>) => {
      const response = {
        content: [],
        structuredContent: { status: "created", receipt: { ...valid, ...patch } },
      };
      return incidentTrigger(target, response, parseWriteReceipt(response), receipt.checkedAt);
    };
    expect(check({})?.kind).toBe("closure_contradiction");
    expect(check({ expiresAt: receipt.checkedAt })).toBeUndefined();
    expect(check({ evidence: receipt.evidence })).toBeUndefined();
    expect(check({ result: { ...valid.result, unmetCriteria: [] } })).toBeUndefined();
    for (const data of [
      { referenceDigest: "" },
      { technicalStatus: "unavailable" },
      { businessStatus: "verified" },
    ])
      expect(
        check({ result: { ...valid.result, data: { ...valid.result.data, ...data } } }),
      ).toBeUndefined();
  });

  it("leaves a long-running triggering call first even past the lookback and prunes its metadata only after resume", async () => {
    const day = 86400000;
    // The journal worker has an independent clock. Age its durable rows instead.
    const advance = (days: number) => {
      store.close();
      const db = new DatabaseSync(file);
      try {
        db.prepare("UPDATE changes SET at=at-?").run(days * day);
        db.prepare("UPDATE calls SET started=started-?").run(days * day);
      } finally {
        db.close();
      }
      store = openJournal(file);
    };
    await connection(async () => {
      // The transport releases its handoff lock before the remote reply arrives.
      await Promise.resolve();
      const db = new DatabaseSync(file);
      try {
        db.prepare("UPDATE calls SET started=started-?").run(2 * day);
      } finally {
        db.close();
      }
      return reply();
    }).callTool(name, args, scope);
    const [active] = store.status(workspaceId).pauses;
    expect((await store.incident({ workspaceId }))?.entries[0].member).toBe(active.trigger?.member);
    const other = () =>
      connection(reply).callTool(name, args, { workspaceId: "other", preview: true });
    advance(35);
    await other();
    expect((await store.incident({ workspaceId }))?.incident.trigger).toEqual(active.trigger);
    store.resume(active, "operator");
    advance(32);
    await other();
    expect(await store.incident({ workspaceId })).toBeNull();
    const db = new DatabaseSync(file);
    try {
      expect(db.prepare("SELECT count(*) n FROM incident_triggers").get()?.n).toBe(0);
    } finally {
      db.close();
    }
  });

  it("rejects stale, misbound and non-mutating receipts", () => {
    const target = updateTarget(name, args);
    const current = reply();
    const { receipt } = current.structuredContent;
    const start = receipt.checkedAt;
    for (const content of [
      { status: "unknown" },
      { status: "already_exists" },
      { status: "blocked" },
      { dispatched: false },
      { receipt: { ...receipt, checkedAt: start - 1 } },
      { receipt: { ...receipt, checkedAt: start + 1000000 } },
      { receipt: { ...receipt, status: "verified" } },
      { receipt: { ...receipt, status: "unavailable" } },
      { receipt: { ...receipt, evidence: [] } },
      {
        receipt: { ...receipt, evidence: [{ source: "jira:issue:OPS-39", claim: "wrong target" }] },
      },
      {
        receipt: {
          ...receipt,
          result: {
            kind: "record",
            summary: "x",
            resources: [],
            data: { contract: "case-closure.v1", technicalStatus: "not_sent" },
          },
        },
      },
    ]) {
      const response = {
        content: [],
        structuredContent: { ...current.structuredContent, ...content },
      };
      expect(incidentTrigger(target, response, parseWriteReceipt(response), start)).toBeUndefined();
    }
    expect(
      incidentTrigger(target, { ...current, isError: true }, parseWriteReceipt(current), start),
    ).toBeUndefined();
    expect(updateTarget("untrusted.update_issue", args)).toBeUndefined();
  });
});
