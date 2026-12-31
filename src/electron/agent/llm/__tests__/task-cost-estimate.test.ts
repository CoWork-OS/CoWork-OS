import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("../../../database/schema", () => ({
  DatabaseManager: { getInstance: () => ({ getDatabase: () => state.db }) },
}));
vi.mock("../../../reports/UsageInsightsProjector", () => ({ UsageInsightsProjector: class {} }));

import Database from "better-sqlite3";
import { serviceStatements } from "../../../database/service-statements";
import { estimateTaskCost, estimateTaskDuration } from "../usage-telemetry";
import { UsageTelemetryStore } from "../usage-telemetry-sql";

function setup(rows: Array<[string, string, number]>) {
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE llm_call_events (
    id TEXT, timestamp INTEGER, task_id TEXT, model_key TEXT, model_id TEXT,
    cost REAL, success INTEGER DEFAULT 1, provider_type TEXT
  )`);
  const insert = db.prepare(
    "INSERT INTO llm_call_events (id, timestamp, task_id, model_key, model_id, cost) VALUES (?, ?, ?, ?, ?, ?)",
  );
  rows.forEach(([taskId, modelId, cost], i) =>
    insert.run(
      `e${i}`,
      i,
      taskId,
      modelId.startsWith("claude") ? "sonnet-4-6" : modelId,
      modelId,
      cost,
    ),
  );
  state.db = db;
}

describe("recent usage samples", () => {
  it("reports usage only for the assigned task through the services port", async () => {
    const db = new Database(":memory:");
    try {
      db.exec(`CREATE TABLE llm_call_events (task_id TEXT, input_tokens INTEGER, output_tokens INTEGER, cost REAL);
        INSERT INTO llm_call_events VALUES ('room-job',10,5,0.25),('other',300,50,5),('room-job',8,7,0.5)`);
      const usage = (id: string) => serviceStatements(db).unit("usageTelemetry_taskUsage", [id]);
      expect(await usage("room-job")).toEqual({ tokens: 30, cost: 0.75 });
      expect(await usage("unused")).toEqual({ tokens: 0, cost: 0 });
    } finally {
      db.close();
    }
  });

  it("counts older calls for recent tasks and filters incomplete durations after the limit", () => {
    const rows: Array<[string, string, number]> = [["t30", "model", 100]];
    for (let i = 0; i < 1100; i++) rows.push(["other", "unrelated", 1]);
    for (let i = 0; i <= 30; i++) rows.push(["t" + i, "model", i + 1]);
    setup(rows);
    const db = state.db as Database.Database;
    db.exec(
      "CREATE TABLE tasks (id TEXT PRIMARY KEY, status TEXT, created_at INTEGER, completed_at INTEGER)",
    );
    const add = db.prepare("INSERT INTO tasks VALUES (?, ?, 0, ?)");
    for (let i = 0; i <= 30; i++) add.run("t" + i, i === 30 ? "failed" : "completed", i + 1);
    const store = new UsageTelemetryStore(db);
    const costs = store.taskCostTotals("model");
    expect(costs).toHaveLength(30);
    expect(costs[0]).toBe(131);
    expect(costs).not.toContain(1);
    expect(store.taskDurations("model").sort((a, b) => a - b)).toEqual(
      Array.from({ length: 29 }, (_, i) => i + 2),
    );
  });

  it("reaches beyond recent zero-cost calls for sparse positive totals", () => {
    const rows: Array<[string, string, number]> = [["old", "model", 25]];
    for (let i = 0; i < 1100; i++) rows.push(["free" + i, "model", 0]);
    rows.push(["new", "model", 1]);
    setup(rows);
    const store = new UsageTelemetryStore(state.db as Database.Database);
    expect(store.taskCostTotals("model")).toEqual([1, 25]);
  });
});

describe("estimateTaskCost", () => {
  it("keeps local and gateway estimates separate when model keys collide", async () => {
    setup([
      ["a", "shared", 1],
      ["b", "shared", 2],
      ["c", "shared", 3],
      ["a", "shared", 100],
      ["d", "shared", 100],
      ["e", "shared", 0],
    ]);
    const db = state.db as Database.Database;
    db.exec(
      "UPDATE llm_call_events SET provider_type = CASE WHEN timestamp < 3 THEN 'openai-compatible' ELSE 'ollama' END",
    );
    expect(await estimateTaskCost("shared", 3, "openai-compatible")).toMatchObject({
      medianCost: 2,
      sampleSize: 3,
    });
    expect(await estimateTaskCost("shared", 3, "ollama")).toBeNull();
    expect(await estimateTaskCost("shared", 3, "other")).toBeNull();
  });
  it("summarizes per-task totals from local history", async () => {
    setup([
      ["t1", "claude-sonnet-4-6", 0.1],
      ["t1", "claude-sonnet-4-6", 0.1],
      ["t2", "claude-sonnet-4-6", 0.5],
      ["t3", "claude-sonnet-4-6", 1],
      ["t4", "gpt-6-sol", 9],
    ]);
    const estimate = await estimateTaskCost("claude-sonnet-4-6");
    expect(estimate).toMatchObject({ sampleSize: 3, medianCost: 0.5, p90Cost: 1 });
    // Matches on the CoWork model key as well as the API model id.
    expect((await estimateTaskCost("sonnet-4-6"))?.sampleSize).toBe(3);
  });

  it("returns null without enough history", async () => {
    setup([["t1", "claude-sonnet-4-6", 0.2]]);
    expect(await estimateTaskCost("claude-sonnet-4-6")).toBeNull();
  });
});

describe("estimateTaskDuration", () => {
  it("takes the wall-clock time of completed tasks that ran on the model", async () => {
    setup([
      ["t1", "claude-sonnet-4-6", 0.1],
      ["t2", "claude-sonnet-4-6", 0.5],
      ["t3", "claude-sonnet-4-6", 1],
      ["t4", "claude-sonnet-4-6", 1],
      ["t5", "gpt-6-sol", 9],
    ]);
    const db = state.db as Database.Database;
    db.exec(
      "CREATE TABLE tasks (id TEXT PRIMARY KEY, status TEXT, created_at INTEGER, completed_at INTEGER)",
    );
    const task = db.prepare(
      "INSERT INTO tasks (id, status, created_at, completed_at) VALUES (?, ?, ?, ?)",
    );
    task.run("t1", "completed", 0, 60_000);
    task.run("t2", "completed", 0, 120_000);
    task.run("t3", "completed", 0, 600_000);
    task.run("t4", "failed", 0, 5_000);
    task.run("t5", "completed", 0, 9_000_000);

    expect(await estimateTaskDuration("claude-sonnet-4-6")).toEqual({
      sampleSize: 3,
      medianMs: 120_000,
      p90Ms: 600_000,
    });
    expect(await estimateTaskDuration("gpt-6-sol")).toBeNull();
  });
});
