import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { RecurringApprovalRuleSummary, Workspace } from "../../../shared/types";
import {
  RecurringApprovalsList,
  loadRecurringApprovals,
  revokeRecurringApproval,
} from "../RecurringApprovalsSettings";

const rule = (
  overrides: Partial<RecurringApprovalRuleSummary> = {},
): RecurringApprovalRuleSummary => ({
  id: "rule-1",
  fingerprint: "f1",
  toolName: "run_command",
  workspaceId: "ws-1",
  policyVersion: "v2",
  effect: "allow",
  scopePreview: "npm publish",
  createdAt: Date.UTC(2026, 11, 20, 12),
  expiresAt: Date.UTC(2026, 11, 27, 12),
  ...overrides,
});

const render = (props: Partial<React.ComponentProps<typeof RecurringApprovalsList>> = {}) =>
  renderToStaticMarkup(
    React.createElement(RecurringApprovalsList, {
      listing: { state: "ready", rules: [rule()], workspaceNames: { "ws-1": "Website" } },
      revokingId: null,
      outcome: null,
      onRevoke: () => {},
      onRetry: () => {},
      ...props,
    }),
  );

describe("RecurringApprovalsList", () => {
  it("shows what each rule answers, where, and until when", () => {
    const html = render({
      listing: {
        state: "ready",
        rules: [
          rule(),
          rule({ id: "rule-2", effect: "deny", workspaceId: "gone", scopePreview: "" }),
        ],
        workspaceNames: { "ws-1": "Website" },
      },
    });
    expect(html).toContain("Allow: npm publish");
    expect(html).toContain("Website · Tool: run_command");
    expect(html).toMatch(/Added [^·]*2026[^·]* · Expires [^<]*2026/);
    expect(html).toContain("Deny: run_command");
    expect(html).toContain("Workspace no longer listed");
    expect(html).toContain('aria-label="Revoke allow: npm publish"');
    expect(html).not.toMatch(/disabled=""/);
  });

  it("tells apart rules with the same scope, and names a temporary workspace", () => {
    const html = render({
      listing: {
        state: "ready",
        rules: [
          rule({ requestPreview: '{ "url": "https://a.example/one" }' }),
          rule({
            id: "rule-2",
            workspaceId: "__temp_workspace__:1",
            requestPreview: '{ "url": "https://a.example/two" }',
          }),
        ],
        workspaceNames: { "ws-1": "Website" },
      },
    });
    expect(html.match(/Exact request/g)).toHaveLength(2);
    expect(html).toContain("https://a.example/one");
    expect(html).toContain("https://a.example/two");
    expect(html).toContain("Temporary Workspace · Tool: run_command");
    expect(html).not.toContain("Workspace no longer listed");
    expect(render()).not.toContain("Exact request");
  });

  it("blocks a second revoke while one is running", () => {
    const html = render({ revokingId: "rule-1" });
    expect(html).toMatch(/disabled=""/);
    expect(html).toContain("Revoking...");
  });

  it("tells an empty list from a failed load", () => {
    expect(render({ listing: { state: "ready", rules: [], workspaceNames: {} } })).toContain(
      "No active recurring approvals.",
    );
    const failed = render({ listing: { state: "error", message: "No access." } });
    expect(failed).toContain('role="alert"');
    expect(failed).toContain("No access.");
    expect(failed).toContain("Retry recurring approvals");
    expect(failed).not.toContain("No active recurring approvals.");
  });
});

describe("loadRecurringApprovals", () => {
  it("asks for every workspace's rules and still lists them without workspace names", async () => {
    const listRecurringApprovalRules = vi.fn(async () => [rule()]);
    const listWorkspaces = vi.fn(async () => [{ id: "ws-1", name: "Website" } as Workspace]);
    const api = { listRecurringApprovalRules, listWorkspaces };
    await expect(loadRecurringApprovals(api)).resolves.toEqual({
      state: "ready",
      rules: [rule()],
      workspaceNames: { "ws-1": "Website" },
    });
    expect(listRecurringApprovalRules).toHaveBeenCalledWith();

    listWorkspaces.mockRejectedValueOnce(new Error("busy"));
    await expect(loadRecurringApprovals(api)).resolves.toMatchObject({
      state: "ready",
      rules: [rule()],
      workspaceNames: {},
    });
  });

  it("reports a refused load without the IPC prefix", async () => {
    const api = {
      listRecurringApprovalRules: vi.fn(async () => {
        throw new Error("Error invoking remote method 'approval:recurringList': Error: Refused.");
      }),
      listWorkspaces: vi.fn(async () => []),
    };
    await expect(loadRecurringApprovals(api)).resolves.toEqual({
      state: "error",
      message: "Refused.",
    });
  });
});

describe("revokeRecurringApproval", () => {
  it("separates revoked, already revoked and failed", async () => {
    const revokeRecurringApprovalRule = vi.fn(async () => true);
    const api = { revokeRecurringApprovalRule };
    await expect(revokeRecurringApproval(api, "rule-1")).resolves.toEqual({
      message: "Revoked. CoWork OS asks again the next time.",
      error: false,
    });
    expect(revokeRecurringApprovalRule).toHaveBeenCalledWith("rule-1");

    revokeRecurringApprovalRule.mockResolvedValueOnce(false);
    await expect(revokeRecurringApproval(api, "rule-1")).resolves.toMatchObject({
      message: "This recurring approval was already revoked.",
      error: false,
    });

    revokeRecurringApprovalRule.mockRejectedValueOnce(new Error("Refused."));
    await expect(revokeRecurringApproval(api, "rule-1")).resolves.toEqual({
      message: "Refused.",
      error: true,
    });
  });
});
