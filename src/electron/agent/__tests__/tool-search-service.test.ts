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

  it("puts tools that the query names before ones with longer descriptions", () => {
    const wordy = Array.from({ length: 12 }, (_, index) => ({
      name: `mcp_report_${index}`,
      description: "The report with the voice, the goal and the credits for the run. ".repeat(6),
    }));
    const named = ["creative_list_voices", "creative_generate_speech"].map((name) => ({
      name: `mcp_${name}`,
      description: "Makes one thing.",
    }));
    const service = new ToolSearchService([...wordy, ...named] as Any[]);
    const found = (query: string) => service.search(query, 8).map(({ name }) => name);
    // As the Studio's Media window writes it, with the connector's own names.
    const request =
      "Record narration with ElevenLabs Cloud MCP (creative_generate_speech). Provide the goal as " +
      "context. Look one up with creative_list_voices. Estimate the credits for the run first.";
    expect(found(request).slice(0, 2)).toEqual([
      "mcp_creative_generate_speech",
      "mcp_creative_list_voices",
    ]);
    expect(found("Use mcp_creative_list_voices for the run")[0]).toBe("mcp_creative_list_voices");
    // Part of a name, or a longer one, is not the name.
    for (const query of ["the run with list_voice", "the run with creative_list_voices_all"])
      expect(found(query)).not.toContain("mcp_creative_list_voices");
  });
});
