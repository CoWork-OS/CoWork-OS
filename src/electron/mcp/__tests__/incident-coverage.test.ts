import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { auditConfiguration } from "../affected-records";
import { mcpReadReviewRoute } from "../configuration-authority";
import { ConnectorPauseStore } from "../connector-pause";
import { buildIncidentCoverage, coverageWindow } from "../incident-coverage";
import {
  MCP_REQUIRE_WRITE_RECEIPT_META_KEY,
  type MCPServerConfig,
  type MCPServerStatus,
  type MCPTool,
} from "../types";
import { pilotTools } from "../../../shared/pilot-report";
import { allowSlowReplies } from "./helpers/slow-replies";

const workspaceId = "sales";
const serverId = "crm";
const tool = "jira.update_issue";
const config: MCPServerConfig = {
  id: serverId,
  name: "Jira",
  enabled: true,
  transport: "stdio",
  command: "private-command",
  env: { TOKEN: "secret" },
};
const pin = mcpReadReviewRoute(config);
const operation = (name: string): MCPTool => ({
  name,
  inputSchema: { type: "object" },
  _meta: { [MCP_REQUIRE_WRITE_RECEIPT_META_KEY]: true },
});
const live: MCPServerStatus = {
  id: serverId,
  name: config.name,
  status: "connected",
  tools: [operation(tool)],
};
const server = { config, live, current: true };
const producer = {
  workspaceId,
  origin: "https://private.example",
  accountId: "hidden-account",
  publicKey: generateKeyPairSync("ed25519").publicKey.export({ format: "pem", type: "spki" }),
};
let dir: string, file: string, store: ConnectorPauseStore;
// Each commit waits for the disk several times, which can outlast the journal's 500 ms.
const openJournal = () => allowSlowReplies(new ConnectorPauseStore(file));
beforeEach(() => {
  vi.stubEnv("COWORK_RECORD_AUDIT", "");
  dir = mkdtempSync(join(tmpdir(), "incident-coverage-"));
  file = join(dir, "journal.sqlite");
  store = openJournal();
});
afterEach(() => {
  store.close();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});
function dispatch(workspace = workspaceId, preview = false) {
  const guard = store.track(
    { workspaceId: workspace, serverId, tool, preview },
    store.revision(),
    () => undefined,
  );
  guard.dispatch(() => true);
  return guard;
}
async function snapshot(s = server, now = Date.now()) {
  return buildIncidentCoverage(
    workspaceId,
    now,
    await store.coverageFacts(workspaceId, now - coverageWindow, now),
    [s],
    [],
  ).rows.find((r) => r.tool === tool);
}
describe("incident detection coverage", async () => {
  it.each(["ABORT", "ROLLBACK"] as const)(
    "still contains a contradiction when the optional coverage insert fails with %s",
    async (failure) => {
      const db = new DatabaseSync(file);
      db.exec(
        `CREATE TRIGGER reject_metrics BEFORE INSERT ON detection_checks BEGIN SELECT RAISE(${failure},'fixture'); END;`,
      );
      db.close();
      const guard = dispatch();
      const checkedAt = Date.now();
      guard.finish(true, { kind: "record_mismatch", checkedAt }, [], { pin, checkedAt });
      expect(store.status(workspaceId).pauses[0].trigger?.kind).toBe("record_mismatch");
      expect(await snapshot()).toMatchObject({ state: "gap", calls: 1, checks: 0 });
    },
  );
  it("tracks checked calls separately from automatic triggers across overlapping pauses and restart", async () => {
    expect(await snapshot()).toMatchObject({ state: "untested", calls: 0 });
    dispatch("other").finish(true);
    dispatch(workspaceId, true).finish(false);
    dispatch().finish(true, undefined, [], { pin, excluded: true });
    const checkedAt = Date.now();
    dispatch().finish(true, undefined, [], { pin, checkedAt });
    expect(await snapshot()).toMatchObject({ state: "checked", checks: 1, calls: 1, triggers: 0 });
    store.pause({ workspaceId, reason: "incident" }, "operator", []);
    expect((await snapshot())?.state).toBe("checked");
    store.resume({ workspaceId, revision: 1 }, "operator");
    const next = dispatch();
    const time = Date.now();
    next.finish(true, { kind: "record_mismatch", checkedAt: time }, [], { pin, checkedAt: time });
    store.pause({ workspaceId, reason: "incident" }, "operator", []);
    store.close();
    store = openJournal();
    expect(await snapshot()).toMatchObject({
      state: "verified",
      checks: 2,
      calls: 2,
      triggers: 1,
      incident: 3,
      lastChecked: time,
    });
    expect(await snapshot(server, time + coverageWindow + 1)).toMatchObject({
      state: "untested",
      calls: 0,
    });
    expect(
      await snapshot({ ...server, config: { ...config, command: "replacement" } }),
    ).toMatchObject({
      state: "gap",
      calls: 2,
      checks: 0,
      triggers: 0,
    });
    expect(store.revision()).toBe(4);
  });
  it("keeps historical and interrupted calls visible without backfilling success", async () => {
    dispatch().finish(true);
    store.close();
    const db = new DatabaseSync(file);
    db.exec("DROP TRIGGER clear_detection_checks; DROP TABLE detection_checks");
    db.close();
    store = openJournal();
    expect(await snapshot()).toMatchObject({ state: "gap", calls: 1, checks: 0 });
    dispatch().finish(false);
    dispatch().finish(true, undefined, [], { pin, checkedAt: Date.now() });
    expect(await snapshot()).toMatchObject({ state: "partial", calls: 3, checks: 1 });
    const removed = buildIncidentCoverage(
      workspaceId,
      Date.now(),
      await store.coverageFacts(workspaceId, 0, Date.now()),
      [],
      [],
    );
    expect(removed.rows.find((r) => r.tool === tool)).toMatchObject({
      state: "gap",
      calls: 3,
      checks: 0,
    });
  });
  it("requires a supported receipt contract on a live connection and honors only host-reviewed reads", async () => {
    const read: MCPTool = {
      name: "hint",
      inputSchema: { type: "object" },
      annotations: { readOnlyHint: true },
    };
    const tools = [
      ...Object.keys(pilotTools).map(operation),
      operation("unsupported"),
      read,
      { ...read, name: "reviewed" },
    ];
    const rows = buildIncidentCoverage(
      workspaceId,
      Date.now(),
      [],
      [
        {
          ...server,
          config: { ...config, reviewedReadOnlyTools: ["reviewed"], reviewedReadOnlyRoute: pin },
          live: { ...live, tools },
        },
      ],
      [],
    ).rows;
    expect(rows.filter((r) => r.state === "untested")).toHaveLength(5);
    expect(rows.filter((r) => r.route === "mcp" && r.state === "gap").map((r) => r.tool)).toEqual([
      "hint",
      "unsupported",
    ]);
    expect(rows.find((r) => r.tool === "reviewed")).toBeUndefined();
    expect(
      (await snapshot({ ...server, live: { ...live, tools: [{ ...read, name: tool }] } }))?.state,
    ).toBe("gap");
    expect((await snapshot({ ...server, current: false }))?.state).toBe("gap");
    expect((await snapshot({ ...server, live: { ...live, status: "disconnected" } }))?.state).toBe(
      "gap",
    );
    expect((await snapshot({ ...server, live: { ...live, blockedByPolicy: true } }))?.state).toBe(
      "inactive",
    );
    expect(
      (await snapshot({ ...server, config: { ...config, disabledTools: [tool] } }))?.state,
    ).toBe("inactive");
    expect(JSON.stringify(rows)).not.toMatch(/secret|private-command|TOKEN/);
  });
  it("flags missing, ambiguous, invalid, inaccessible and wrong-destination producers without leaking settings", () => {
    const policy = { ...producer, directory: dir, routes: ["native"] };
    const natives = [
      { name: "Notion", tool: "notion_action", enabled: true, bases: [producer.origin] },
      { name: "Box", tool: "box_action", enabled: true, bases: ["https://other.example"] },
    ];
    function rows(...policies: unknown[]) {
      vi.stubEnv("COWORK_RECORD_AUDIT", JSON.stringify(policies));
      const data = buildIncidentCoverage(workspaceId, Date.now(), [], [], natives);
      expect(JSON.stringify(data)).not.toMatch(
        /hidden-account|private.example|BEGIN PUBLIC KEY|incident-coverage-/,
      );
      return data.rows;
    }
    expect(rows(policy).find((r) => r.integration === "Notion")?.state).toBe("untested");
    expect(rows(policy).find((r) => r.integration === "Box")?.detail).toContain(
      "another destination",
    );
    expect(rows(policy).find((r) => r.route === "shell")?.state).toBe("gap");
    expect(rows(policy, policy).find((r) => r.route === "native")?.detail).toContain("Multiple");
    expect(
      rows({ ...policy, directory: join(dir, "missing") }).find((r) => r.route === "native")
        ?.detail,
    ).toContain("unavailable");
    expect(rows({ ...policy, publicKey: "wrong" }).every((r) => r.state === "gap")).toBe(true);
  });
  it("distinguishes comparison evidence, missing, v1, conflicting and rotated signed receipts", () => {
    vi.stubEnv("COWORK_RECORD_AUDIT", JSON.stringify([{ ...producer, directory: dir }]));
    const now = Date.now();
    const signed = {
      serverId: "@agent/api",
      tool: "http_request",
      pin: auditConfiguration(workspaceId, "api").pin!,
      audit: "confirmed",
      calls: 1,
      checks: 1,
      lastChecked: now,
      triggers: 0,
      incident: null,
    };
    const row = (change: Partial<typeof signed>) =>
      buildIncidentCoverage(workspaceId, now, [{ ...signed, ...change }], [], []).rows.find(
        (r) => r.route === "api",
      );
    expect(row({})?.state).toBe("checked");
    expect(row({ checks: 0 })?.detail).toContain("version 2");
    expect(row({ audit: "conflict" })?.detail).toContain("Conflicting");
    expect(row({ pin: "old" })).toMatchObject({ state: "gap", checks: 0 });
    expect(row({ audit: null, checks: 0, lastChecked: null })?.detail).toContain("late or invalid");
  });
});
