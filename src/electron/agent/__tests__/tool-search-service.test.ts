import { describe, expect, it } from "vitest";
import { ToolSearchService } from "../runtime/ToolSearchService";

describe("ToolSearchService", () => {
  it("retains token frequency and refreshes mutable definitions across searches", () => {
    const tool = {
      name: "lookup_issue",
      description: "Lookup issue",
      runtime: { capabilityTags: ["tracker"] },
    };
    const search = (query: string) => new ToolSearchService([tool] as Any[]).search(query);
    expect(search("lookup tracker lookup")[0].score).toBe(3);
    tool.runtime.capabilityTags[0] = "project";
    expect(search("tracker")).toEqual([]);
    expect(search("project")).toHaveLength(1);
    tool.name = "open_ticket";
    tool.description = "Ticket details";
    expect(search("lookup issue")).toEqual([]);
    expect(search("ticket")[0]).toEqual({
      name: "open_ticket",
      description: "Ticket details",
      score: 2,
    });
    expect(new ToolSearchService([]).search("ticket")).toEqual([]);
  });

  it("returns deferred tools that match query tokens", () => {
    const service = new ToolSearchService([
      {
        name: "mcp_linear_search_issues",
        description: "Search Linear issues",
        input_schema: { type: "object", properties: {} },
        runtime: {
          readOnly: true,
          concurrencyClass: "read_parallel",
          interruptBehavior: "cancel",
          approvalKind: "external_service",
          sideEffectLevel: "none",
          deferLoad: true,
          alwaysExpose: false,
          resultKind: "search",
          supportsContextMutation: false,
          capabilityTags: ["integration", "mcp"],
          exposure: "conditional",
        },
      },
      {
        name: "read_file",
        description: "Read local file",
        input_schema: { type: "object", properties: {} },
      },
    ] as Any[]);

    const matches = service.search("linear issues", 5);
    expect(matches[0]?.name).toBe("mcp_linear_search_issues");
  });
});
