import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { generateKeyPairSync, sign, randomUUID } from "node:crypto";
import { mkdtempSync, writeFileSync, rmSync, unlinkSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import * as journal from "../connector-pause";
import { recordBinding } from "../affected-records";
import { pilotCaseKey } from "../pilot-case";
import { allowSlowReplies } from "./helpers/slow-replies";
import {
  withExternalAction,
  externalFetch,
  auditedRequest,
  auditShellEnvironment,
  browserActionBinding,
  dispatchExternal,
} from "../../agent/runtime/external-action";
const origin = "https://crm.example",
  workspaceId = "sales",
  accountId = "tenant",
  tool = "jira.update_issue";
const signer = generateKeyPairSync("ed25519");
const config = {
  workspaceId,
  origin,
  accountId,
  tool,
  publicKey: signer.publicKey.export({ format: "pem", type: "spki" }),
};
let directory: string, store: journal.ConnectorPauseStore;
const open = () =>
  allowSlowReplies(new journal.ConnectorPauseStore(join(directory, "journal.sqlite")));
function configure(extra = {}) {
  vi.stubEnv("COWORK_RECORD_AUDIT", JSON.stringify([{ ...config, directory, ...extra }]));
}
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "record-fixture-"));
  store = open();
  vi.spyOn(journal, "connectorPauseStore").mockImplementation(() => store);
  configure();
});
afterEach(() => {
  store.close();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(directory, { recursive: true, force: true });
});
async function prepare(returned = true) {
  const audit = recordBinding(workspaceId)!;
  const call = store.track(
    { workspaceId, serverId: "@agent/shell", tool: "run_command", audit },
    0,
    () => undefined,
  );
  call.dispatch(() => true);
  call.finish(returned);
  store.pause({ workspaceId, reason: "incident" }, "operator", []);
  const entry = (await store.incident({ workspaceId }))!.entries[0];
  const file = join(directory, audit.actionId + ".json");
  const manifest = {
    version: 1,
    origin,
    route: "shell",
    actionId: audit.actionId,
    accountId,
    committedAt: Date.now(),
    records: [{ id: "1842", type: "issue" }],
  };
  const deliver = (extra = {}, key = signer.privateKey) => {
    const bytes = Buffer.from(JSON.stringify({ ...manifest, ...extra }));
    writeFileSync(
      file,
      JSON.stringify({
        payload: bytes.toString("base64url"),
        signature: sign(null, bytes, key).toString("base64url"),
      }),
    );
  };
  const read = async () => (await store.affectedRecords(workspaceId, [entry.id])).get(entry.id);
  return { entry, deliver, read, file };
}
describe("destination-attested affected records", () => {
  it("binds a delayed receipt even after restart and never counts a duplicated record twice", async () => {
    const { entry, deliver, read, file } = await prepare(false);
    expect((await read())?.status).toBe("waiting");
    store.close();
    store = open();
    deliver({
      records: [
        { type: "issue", id: "1842" },
        { type: "issue", id: "001842" },
      ],
    });
    const expected = pilotCaseKey(
      workspaceId,
      {
        id: "jira",
        name: "Jira",
        enabled: true,
        transport: "stdio",
        env: { COWORK_PILOT_ACCOUNT_ID: accountId },
      },
      tool,
      { id: "1842" },
    );
    expect(await read()).toMatchObject({
      status: "confirmed",
      keys: [expected],
      positions: [1],
      actionId: expect.any(String),
    });
    expect((await store.affectedRecords("other", [entry.id])).size).toBe(0);
    unlinkSync(file);
    store.close();
    store = open();
    expect(await read()).toMatchObject({
      status: "confirmed",
      keys: [expected],
      positions: [1],
      actionId: expect.any(String),
    });
    expect((await store.incident({ workspaceId }))!.entries[0].state).toBe("unknown");
    const db = new DatabaseSync(join(directory, "journal.sqlite"));
    try {
      db.prepare("DELETE FROM calls WHERE id=?").run(entry.id);
      expect(db.prepare("SELECT count(*) n FROM affected_records").get()?.n).toBe(0);
    } finally {
      db.close();
    }
  });
  it("refuses forged, stale, cross-route, cross-account and partial manifests", async () => {
    const { read, deliver, file } = await prepare();
    deliver({}, generateKeyPairSync("ed25519").privateKey);
    expect(await read()).toEqual({ status: "invalid", keys: [] });
    for (const different of [
      { actionId: randomUUID() },
      { accountId: "other" },
      { route: "api" },
      { origin: "https://bad.example" },
      { committedAt: 1 },
      { committedAt: Date.now() + 100000 },
      { records: [] },
      {
        records: [
          { id: "123", type: "issue" },
          { id: "OPS-42", type: "issue" },
        ],
      },
      { records: [{ type: "ticket", id: "123" }] },
      { records: Array(101).fill({ type: "issue", id: "123" }) },
    ]) {
      deliver(different);
      expect(await read()).toEqual({ status: "invalid", keys: [] });
    }
    writeFileSync(file, " ".repeat(65537));
    expect((await read())?.status).toBe("invalid");
    if (process.platform !== "win32") {
      unlinkSync(file);
      symlinkSync(join(directory, "journal.sqlite"), file);
      expect((await read())?.status).toBe("invalid");
    }
  });
  it("pins the operator configuration at dispatch and withholds conflicting evidence across reopens", async () => {
    const { deliver, read } = await prepare();
    configure({ tool: "zendesk.update_ticket" });
    deliver();
    expect((await read())?.status).toBe("waiting");
    configure();
    expect((await read())?.status).toBe("confirmed");
    deliver({ records: [{ id: "999", type: "issue" }] });
    expect(await read()).toEqual({ status: "conflict", keys: [] });
    store.close();
    store = open();
    deliver();
    expect((await read())?.status).toBe("conflict");
  });
  it("sends no id to another origin, to a read or to unrelated concurrent tasks", async () => {
    const run = (route: "browser" | "api" | "shell", fn: () => Promise<string | undefined>) =>
      withExternalAction({ workspaceId, route, taskId: route, tool: route }, fn);
    const name = "X-CoWork-Action-Id";
    const [api, shell, browser] = await Promise.all([
      run("api", async () => {
        const init = { method: "PATCH", headers: { [name]: "forged" } };
        const first = auditedRequest(new URL(origin), init);
        expect(
          new Headers(auditedRequest(new URL("https://elsewhere.example"), first).headers).has(
            name,
          ),
        ).toBe(false);
        expect(
          new Headers(auditedRequest(new URL(origin), { ...init, method: "GET" }).headers).has(
            name,
          ),
        ).toBe(false);
        expect(auditShellEnvironment()).toBeUndefined();
        return dispatchExternal(() => new Headers(first.headers).get(name) ?? undefined);
      }),
      run("shell", async () => {
        await Promise.resolve();
        return dispatchExternal(() => auditShellEnvironment()?.COWORK_ACTION_ID);
      }),
      run("browser", async () => {
        expect(browserActionBinding(() => "https://elsewhere.example")).toBeUndefined();
        return dispatchExternal(() => browserActionBinding(() => origin)?.actionId);
      }),
    ]);
    expect(new Set([api, shell, browser]).size).toBe(3);
    for (const id of [api, shell, browser]) expect(id).toMatch(/^[a-f0-9-]{36}$/);
    expect(recordBinding("other")).toBeUndefined();
    configure({ origin: "http://crm.example" });
    expect(recordBinding(workspaceId)).toBeUndefined();
  });
  it("uses separate trusted origins per route and rejects ambiguous configuration", () => {
    const api = { ...config, directory, routes: ["api", "browser"] };
    const native = { ...config, directory, routes: ["native"], origin: "https://pages.example" };
    vi.stubEnv("COWORK_RECORD_AUDIT", JSON.stringify([api, native]));
    expect(recordBinding(workspaceId, "api")?.origin).toBe(origin);
    expect(recordBinding(workspaceId, "browser")?.origin).toBe(origin);
    expect(recordBinding(workspaceId, "native")?.origin).toBe(native.origin);
    expect(recordBinding(workspaceId, "shell")).toBeUndefined();
    vi.stubEnv("COWORK_RECORD_AUDIT", JSON.stringify([api, native, native]));
    expect(recordBinding(workspaceId, "native")).toBeUndefined();
    expect(recordBinding(workspaceId, "api")?.origin).toBe(origin);
  });

  it("strips supplied headers and scopes native mutations to the trusted origin", async () => {
    const seen: RequestInit[] = [];
    vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => {
      seen.push(init);
      return Response.json({});
    });
    try {
      await withExternalAction(
        { workspaceId, route: "native", tool: "notion_action" },
        async () => {
          const headers = { "X-CoWork-Action-Id": "forged", Authorization: "fixture" };
          await externalFetch(new Request(origin, { method: "POST", headers }));
          await externalFetch(origin, { method: "GET", headers });
          await externalFetch("https://elsewhere.example", { method: "POST", headers });
        },
      );
      const ids = seen.map((init) => new Headers(init.headers).get("X-CoWork-Action-Id"));
      expect(ids).toEqual([expect.stringMatching(/^[a-f0-9-]{36}$/), null, null]);
      expect(new Headers(seen[0].headers).get("authorization")).toBe("fixture");
      expect(seen[0].redirect).toBe("error");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  const expectedDigest = "1".repeat(64),
    observedDigest = "2".repeat(64);
  const mismatch = { type: "issue", id: "1842", expectedDigest, observedDigest };
  function activeCall(route: "native" | "api" | "browser" | "shell") {
    const audit = recordBinding(workspaceId, route)!;
    const call = store.track(
      { workspaceId, serverId: "@agent/" + route, tool: "action", taskId: route, audit },
      store.revision(),
      () => undefined,
    );
    call.dispatch(() => true);
    const committedAt = Date.now();
    const publish = (patch = {}, key = signer.privateKey) => {
      const bytes = Buffer.from(
        JSON.stringify({
          version: 2,
          route,
          origin,
          actionId: audit.actionId,
          accountId,
          committedAt,
          checkedAt: Date.now(),
          records: [mismatch],
          ...patch,
        }),
      );
      writeFileSync(
        join(directory, audit.actionId + ".json"),
        JSON.stringify({
          payload: bytes.toString("base64url"),
          signature: sign(null, bytes, key).toString("base64url"),
        }),
      );
    };
    return { publish, call, committedAt };
  }
  it.each(["native", "api", "browser", "shell"] as const)(
    "contains %s once even after a timeout, resume and cold restart",
    async (route) => {
      const { call, publish } = activeCall(route);
      const desktop = open();
      try {
        publish();
        call.finish(false);
        const [pause] = desktop.status(workspaceId).pauses;
        expect(pause.trigger?.kind).toBe("record_mismatch");
        const incident = (await desktop.incident({ workspaceId }))!;
        expect(incident.entries[0]).toMatchObject({
          state: "unknown",
          serverId: "@agent/" + route,
          member: pause.trigger?.member,
        });
        const ids = [incident.entries[0].id];
        const saved = (await desktop.affectedRecords(workspaceId, ids)).get(ids[0]);
        expect(saved?.findings).toEqual([{ position: 1, kind: "record_mismatch" }]);
        expect(JSON.stringify(saved)).not.toContain(expectedDigest);
        expect(JSON.stringify(saved)).not.toContain(observedDigest);
        expect(desktop.status("unrelated").pauses).toEqual([]);
        desktop.resume(pause, "operator");
        store.close();
        store = open();
        store.startRecordMonitor(() => []);
        await store.affectedRecords(workspaceId, ids);
        expect(store.revision()).toBe(2);
        expect(store.status(workspaceId).pauses).toEqual([]);
      } finally {
        desktop.close();
      }
    },
  );

  it.each([false, true])(
    "publishes one automatic pause when two workers import the same late comparison (lock held: %s)",
    async (held) => {
      const { call, publish } = activeCall("api");
      call.finish(false);
      store.pause({ workspaceId, reason: "maintenance" }, "operator", []);
      const id = (await store.incident({ workspaceId }))!.entries[0].id;
      const other = open();
      const writer = new DatabaseSync(join(directory, "journal.sqlite"));
      try {
        publish();
        if (held) writer.exec("BEGIN IMMEDIATE");
        const imports = Promise.all([
          store.affectedRecords(workspaceId, [id]),
          other.affectedRecords(workspaceId, [id]),
        ]);
        imports.catch(() => undefined);
        if (held) {
          await new Promise((resolve) => setTimeout(resolve, 400));
          writer.exec("ROLLBACK");
        }
        const sets = await imports;
        for (const result of sets)
          expect(result.get(id)?.findings?.[0]?.kind).toBe("record_mismatch");
        const [pause] = store.status(workspaceId).pauses;
        expect(pause.revision).toBe(2);
        expect(pause.trigger?.kind).toBe("record_mismatch");
        other.resume(pause, "operator");
        store.startRecordMonitor(() => []);
        expect(store.revision()).toBe(3);
        expect(store.status(workspaceId).pauses).toEqual([]);
      } finally {
        writer.close();
        other.close();
      }
    },
  );

  it("detects a late closure failure before another agent's next handoff and blocks stale resume", async () => {
    const waiting = store.track(
      { workspaceId, serverId: "mail", tool: "send" },
      0,
      () => undefined,
    );
    const { call, publish } = activeCall("browser");
    call.finish(true);
    const send = vi.fn();
    const matched = { ...mismatch, observedDigest: expectedDigest };
    publish({
      records: [
        matched,
        {
          ...matched,
          id: "1843",
          closure: {
            referenceDigest: "3".repeat(64),
            confirmed: true,
            pending: true,
            contradicted: false,
          },
        },
      ],
    });
    expect(() => waiting.dispatch(send)).toThrow(/paused/);
    expect(send).not.toHaveBeenCalled();
    const [pause] = store.status(workspaceId).pauses;
    expect(pause.trigger?.kind).toBe("closure_contradiction");
    const id = (await store.incident({ workspaceId }))!.entries[0].id;
    expect((await store.affectedRecords(workspaceId, [id])).get(id)?.findings).toEqual([
      { position: 2, kind: "closure_contradiction" },
    ]);
    store.resume(pause, "operator");
    const late = activeCall("native");
    late.call.finish(true);
    store.pause({ workspaceId, reason: "incident" }, "operator", []);
    const [manual] = store.status(workspaceId).pauses;
    late.publish();
    expect(() => store.resume(manual, "operator")).toThrow(/changed/);
    expect(store.status(workspaceId).pauses[0].trigger?.kind).toBe("record_mismatch");
  });

  it("ignores incomplete, replayed, forged and misbound comparisons until a complete signed receipt arrives", async () => {
    const { call, publish, committedAt } = activeCall("api");
    call.finish(true);
    const check = () => {
      const next = store.track({ workspaceId, tool: "write", serverId: "crm" }, 0, () => undefined);
      next.finish(false);
      expect(store.revision()).toBe(0);
    };
    publish({}, generateKeyPairSync("ed25519").privateKey);
    check();
    for (const patch of [
      { checkedAt: committedAt - 1 },
      { checkedAt: Date.now() + 100000 },
      { route: "native" },
      { actionId: randomUUID() },
      { accountId: "other" },
      { origin: "https://wrong.example" },
      { records: [mismatch, { ...mismatch, id: "01842" }] },
      { records: [mismatch, { ...mismatch, id: "1843", observedDigest: "short" }] },
      { records: [{ ...mismatch, closure: { contradicted: true } }] },
      { records: [{ ...mismatch, kind: "record_mismatch" }] },
    ]) {
      publish(patch);
      check();
    }
    publish();
    store.startRecordMonitor(() => []);
    expect(store.revision()).toBe(1);
  });

  it("accepts a signed matching comparison and current positive closure without a pause", async () => {
    const { call, publish } = activeCall("shell");
    publish({
      records: [
        {
          ...mismatch,
          observedDigest: expectedDigest,
          closure: {
            confirmed: true,
            pending: false,
            contradicted: false,
            referenceDigest: "9".repeat(64),
          },
        },
      ],
    });
    call.finish(true);
    expect(store.revision()).toBe(0);
    store.pause({ workspaceId, reason: "maintenance" }, "operator", []);
    const id = (await store.incident({ workspaceId }))!.entries[0].id;
    expect((await store.affectedRecords(workspaceId, [id])).get(id)?.findings).toEqual([]);
  });
});
