import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  canonicalizeRecurringApprovalOperation,
  fingerprintRecurringApprovalOperation,
  RecurringApprovalStore,
} from "../recurring-approval-service";
import { RecurringApprovalService } from "../recurring-approval-repository-facades";

function createDb(): Database.Database {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE workspaces (id TEXT PRIMARY KEY);
    CREATE TABLE approvals (id TEXT PRIMARY KEY);
    CREATE TABLE recurring_approval_rules (
      id TEXT PRIMARY KEY,
      fingerprint TEXT NOT NULL UNIQUE,
      tool_name TEXT NOT NULL,
      workspace_id TEXT NOT NULL,
      policy_version TEXT NOT NULL,
      effect TEXT NOT NULL,
      scope_preview TEXT NOT NULL,
      operation_json TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      revoked_at INTEGER,
      created_by_approval_id TEXT
    );
  `);
  return db;
}

const baseInput = {
  workspaceId: "workspace-1",
  toolName: "http_request",
  toolInput: { url: "https://api.example.com/items", headers: { Authorization: "secret" } },
  approvalType: "network_access",
  command: null,
  path: null,
  serverName: null,
  scope: { kind: "domain" as const, domain: "api.example.com", toolName: "http_request" },
};

describe("RecurringApprovalService", () => {
  it.each([
    ["long suffix", "x".repeat(4096) + "approved", "x".repeat(4096) + "different"],
    ["whitespace", "approved", " approved "],
    ["inline secret", "password=approved", "password=different"],
    [
      "URL secret",
      "https://u:approved@example.com/?token=approved",
      "https://u:different@example.com/?token=different",
    ],
  ])(
    "binds the complete %s while keeping the stored preview redacted",
    (_name, approved, changed) => {
      const make = (body: string) => ({ ...baseInput, toolInput: { body, method: "POST" } });
      expect(fingerprintRecurringApprovalOperation(make(approved))).not.toBe(
        fingerprintRecurringApprovalOperation(make(changed)),
      );
      expect(
        fingerprintRecurringApprovalOperation({ ...baseInput, toolInput: { b: 2, a: approved } }),
      ).toBe(
        fingerprintRecurringApprovalOperation({ ...baseInput, toolInput: { a: approved, b: 2 } }),
      );
    },
  );

  it("does not match a legacy lossy grant or a changed HTTP body", () => {
    const db = createDb();
    try {
      const store = new RecurringApprovalStore(db);
      const approved = { ...baseInput, toolInput: { body: "x".repeat(4096) + "approved" } };
      const legacyInput = { ...approved, policyVersion: "permission-operation-v1" };
      const legacyHash = createHash("sha256")
        .update(canonicalizeRecurringApprovalOperation(legacyInput))
        .digest("hex");
      store.create({
        ...legacyInput,
        fingerprint: legacyHash,
        effect: "allow",
        scopePreview: "legacy",
      });
      expect(store.findActive(legacyInput)).toBeNull();
      store.create({ ...approved, effect: "allow", scopePreview: "current" });
      expect(store.findActive(approved)?.summary.effect).toBe("allow");
      expect(
        store.findActive({ ...approved, toolInput: { body: "x".repeat(4096) + "changed" } }),
      ).toBeNull();
      expect(store.findActive(approved)?.operationJson).not.toContain("approved");
    } finally {
      db.close();
    }
  });
  it("canonicalizes argument order and redacts sensitive values", () => {
    const first = canonicalizeRecurringApprovalOperation(baseInput);
    const second = canonicalizeRecurringApprovalOperation({
      ...baseInput,
      toolInput: {
        headers: { Authorization: "different-secret" },
        url: "https://api.example.com/items",
      },
    });
    expect(first).toBe(second);
    expect(first).not.toContain("secret");
    expect(fingerprintRecurringApprovalOperation(baseInput)).not.toBe(
      fingerprintRecurringApprovalOperation({
        ...baseInput,
        toolInput: {
          headers: { Authorization: "different-secret" },
          url: "https://api.example.com/items",
        },
      }),
    );
  });

  it("changes identity when the workspace, target, or policy changes", () => {
    const original = fingerprintRecurringApprovalOperation(baseInput);
    expect(
      fingerprintRecurringApprovalOperation({
        ...baseInput,
        workspaceId: "workspace-2",
      }),
    ).not.toBe(original);
    expect(
      fingerprintRecurringApprovalOperation({
        ...baseInput,
        toolInput: { url: "https://other.example.com/items" },
      }),
    ).not.toBe(original);
    expect(
      fingerprintRecurringApprovalOperation({
        ...baseInput,
        policyVersion: "permission-operation-v3",
      }),
    ).not.toBe(original);
  });

  it("matches only active rules and revocation takes effect immediately", async () => {
    const db = createDb();
    const service = new RecurringApprovalService(db);
    const created = await service.create(
      {
        ...baseInput,
        effect: "allow",
        scopePreview: "api.example.com",
        expiresAt: 2_000,
      },
      1_000,
    );
    expect((await service.findActive(baseInput, 1_500))?.summary.id).toBe(created.id);
    expect(await service.findActive(baseInput, 2_000)).toBeNull();

    await service.create(
      {
        ...baseInput,
        effect: "allow",
        scopePreview: "api.example.com",
        expiresAt: 20_000,
      },
      3_000,
    );
    expect(await service.revoke(created.id)).toBe(true);
    expect(await service.findActive(baseInput, 3_100)).toBeNull();
    db.close();
  });

  it("lists only rules that still apply unless the history is asked for", async () => {
    const db = createDb();
    const service = new RecurringApprovalService(db);
    const create = (workspaceId: string, expiresAt: number) =>
      service.create(
        { ...baseInput, workspaceId, effect: "allow", scopePreview: "api.example.com", expiresAt },
        1_000,
      );
    const active = await create("workspace-active", 9_000);
    const expired = await create("workspace-expired", 2_000);
    const revoked = await create("workspace-revoked", 9_000);
    await service.revoke(revoked.id, 1_500);

    const ids = async (options: { workspaceId?: string; includeRevoked?: boolean }) =>
      (await service.list(options, 3_000)).map((rule) => rule.id).sort();
    expect(await ids({})).toEqual([active.id]);
    expect(await ids({ workspaceId: "workspace-expired" })).toEqual([]);
    expect(await ids({ includeRevoked: true })).toEqual([active.id, expired.id, revoked.id].sort());
    db.close();
  });

  it("lists the exact request without its secrets and survives an unreadable record", async () => {
    const db = createDb();
    const service = new RecurringApprovalService(db);
    const create = (workspaceId: string, toolInput: unknown) =>
      service.create(
        { ...baseInput, workspaceId, toolInput, effect: "allow", scopePreview: "api.example.com" },
        1_000,
      );
    await create("workspace-secret", {
      headers: { Authorization: "Bearer hidden-value" },
      url: "https://api.example.com/items",
    });
    await create("workspace-long", {
      rows: Array.from({ length: 500 }, (_, row) => `row number ${row}`),
    });
    const broken = await create("workspace-broken", { url: "https://api.example.com/x" });
    db.prepare("UPDATE recurring_approval_rules SET operation_json = '{' WHERE id = ?").run(
      broken.id,
    );

    const preview = async (workspaceId: string) =>
      (await service.list({ workspaceId }, 2_000))[0].requestPreview;
    expect(await preview("workspace-secret")).toContain("https://api.example.com/items");
    expect(await preview("workspace-secret")).not.toContain("hidden-value");
    expect(await preview("workspace-long")).toMatch(/\[shortened\]$/);
    expect((await preview("workspace-long"))!.length).toBeLessThan(4_100);
    expect(await preview("workspace-broken")).toBeUndefined();
    db.close();
  });

  it("keeps a revocation when an approval decided before it is written late", async () => {
    const db = createDb();
    const service = new RecurringApprovalService(db);
    const input = { ...baseInput, effect: "allow" as const, scopePreview: "api.example.com" };
    const created = await service.create({ ...input, expiresAt: 50_000 }, 1_000);
    expect(await service.revoke(created.id, 5_000)).toBe(true);

    // Decided at 4 000, before the revocation, but persisted at 6 000.
    const late = await service.create({ ...input, expiresAt: 60_000, decidedAt: 4_000 }, 6_000);
    expect(late.revokedAt).toBe(5_000);
    expect(await service.findActive(baseInput, 6_100)).toBeNull();

    // A decision made after the revocation grants again.
    await service.create({ ...input, expiresAt: 60_000, decidedAt: 7_000 }, 7_000);
    expect((await service.findActive(baseInput, 7_100))?.summary.id).toBe(created.id);
    db.close();
  });
});
