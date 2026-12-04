import { describe, expect, it } from "vitest";
import { resolveMcpToolPolicy } from "../tool-policy";
import { mcpReadReviewRoute } from "../configuration-authority";
import { MCPServerConfigSchema, MCPServerUpdateSchema } from "../../utils/validation";
import type { MCPServerConfig, MCPTool } from "../types";

const server: MCPServerConfig = {
  id: "00000000-0000-4000-8000-000000000001",
  name: "TEST DATA — Dayanak Lens",
  enabled: true,
  transport: "stdio",
  command: "node",
};
const tool: MCPTool = {
  name: "get_yargitay_passage",
  annotations: { readOnlyHint: true },
  inputSchema: { type: "object" },
};

describe("saved MCP tool policy", () => {
  it("applies per-tool overrides before server defaults", () => {
    expect(
      resolveMcpToolPolicy(tool, {
        ...server,
        defaultToolsApprovalMode: "prompt",
        toolApprovals: { get_yargitay_passage: "writes" },
      }).approvalMode,
    ).toBe("writes");
    expect(
      resolveMcpToolPolicy(
        { ...tool, name: "other" },
        {
          ...server,
          defaultToolsApprovalMode: "prompt",
          toolApprovals: { get_yargitay_passage: "approve" },
        },
      ).approvalMode,
    ).toBe("prompt");
  });

  it("carries the person's connector rules, cleaned, and leaves them out when empty", () => {
    expect(resolveMcpToolPolicy(tool, { ...server, rules: " Never delete \n\n" }).rules).toBe(
      "Never delete",
    );
    expect(resolveMcpToolPolicy(tool, { ...server, rules: "  " })).not.toHaveProperty("rules");
    expect(MCPServerUpdateSchema.parse({ rules: "Only #sales" }).rules).toBe("Only #sales");
  });

  it("does not infer read-only authority from names or idempotence", () => {
    expect(
      resolveMcpToolPolicy(
        { ...tool, name: "search_and_delete", annotations: { idempotentHint: true } },
        server,
      ).readOnly,
    ).toBe(false);
    expect(resolveMcpToolPolicy(tool, server).readOnly).toBe(true);
  });

  it("preserves policy through create/update IPC validation", () => {
    const policy = {
      defaultToolsApprovalMode: "writes",
      toolApprovals: { get_yargitay_passage: "approve" },
    };
    expect(MCPServerConfigSchema.parse({ ...server, ...policy })).toMatchObject(policy);
    expect(MCPServerUpdateSchema.parse(policy)).toEqual(policy);
    expect(
      MCPServerUpdateSchema.safeParse({ defaultToolsApprovalMode: "allow-everything" }).success,
    ).toBe(false);
    expect(MCPServerUpdateSchema.safeParse({ toolApprovals: { other: "never" } }).success).toBe(
      false,
    );
  });

  it("denies a reviewed reader when its original connector tool name is switched off", () => {
    const reviewed = { ...server, reviewedReadOnlyTools: [tool.name] };
    const reviewedReadOnlyRoute = mcpReadReviewRoute(reviewed);
    const exposed = { ...tool, name: "fixture_get_yargitay_passage", serverToolName: tool.name };
    expect(resolveMcpToolPolicy(exposed, { ...reviewed, reviewedReadOnlyRoute })).toMatchObject({
      enabled: true,
      reviewedReadOnly: true,
    });
    const policy = resolveMcpToolPolicy(exposed, {
      ...reviewed,
      reviewedReadOnlyRoute,
      disabledTools: [tool.name],
    });
    expect(policy.enabled).toBe(false);
    expect(policy.reviewedReadOnly).toBeUndefined();
  });

  it.each(["js", "js_reset"])(
    "keeps the installed desktop driver's %s tool mutating despite a review",
    (name) => {
      const desktop: MCPServerConfig = {
        ...server,
        args: ["/opt/@oai/cua-repl/bin/cua-repl.mjs"],
        env: { CUA_REPL_ENABLED_SURFACES: "computer" },
        reviewedReadOnlyTools: [name],
      };
      desktop.reviewedReadOnlyRoute = mcpReadReviewRoute(desktop);
      const policy = resolveMcpToolPolicy({ ...tool, name }, desktop);
      expect(policy.reviewedReadOnly).not.toBe(true);
      expect(policy.readOnly).toBe(false);
    },
  );
});
