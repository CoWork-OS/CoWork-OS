import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { generateKeyPairSync, sign, randomUUID } from "node:crypto";
import { mkdtempSync, writeFileSync, rmSync, unlinkSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import * as journal from "../connector-pause";
import { recordBinding } from "../affected-records";
import { pilotCaseKey } from "../pilot-case";
import {
  withExternalAction,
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
const open = () => new journal.ConnectorPauseStore(join(directory, "journal.sqlite"));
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
});
