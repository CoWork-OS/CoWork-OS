import { describe, expect, it } from "vitest";

import { estimateToolSchemaTokens } from "../../context-manager";
import { fitToolsToTokenBudget } from "../context-tool-budget";

function tool(name: string, descriptionChars: number) {
  return {
    name,
    description: "d".repeat(descriptionChars),
    input_schema: { type: "object", properties: {} },
  };
}

describe("fitToolsToTokenBudget", () => {
  it("returns the tools unchanged when they fit", () => {
    const tools = [tool("read_file", 400), tool("write_file", 400)];
    const fit = fitToolsToTokenBudget({ tools, limit: 10_000 });

    expect(fit.tools).toBe(tools);
    expect(fit.droppedToolNames).toEqual([]);
    expect(fit.keptTokens).toBe(estimateToolSchemaTokens(tools));
  });

  it("drops the least relevant tools first and keeps catalog order", () => {
    const tools = [
      tool("generate_video", 2_000),
      tool("create_spreadsheet", 2_000),
      tool("android_phone_dispatch", 2_000),
      tool("create_document", 2_000),
    ];
    const relevance: Record<string, number> = {
      create_spreadsheet: 10,
      create_document: 8,
      generate_video: 1,
    };
    const limit = estimateToolSchemaTokens([tools[1], tools[3]]);

    const fit = fitToolsToTokenBudget({
      tools,
      limit,
      relevance: (candidate) => relevance[candidate.name] ?? 0,
    });

    expect(fit.tools.map((candidate) => candidate.name)).toEqual([
      "create_spreadsheet",
      "create_document",
    ]);
    expect(fit.droppedToolNames).toEqual(["generate_video", "android_phone_dispatch"]);
    expect(fit.keptTokens).toBeLessThanOrEqual(limit);
  });

  it("keeps pinned tools even when they alone exceed the limit", () => {
    const tools = [tool("create_document", 4_000), tool("read_file", 100)];

    const fit = fitToolsToTokenBudget({ tools, limit: 50, pinnedToolNames: ["create_document"] });

    expect(fit.tools.map((candidate) => candidate.name)).toEqual(["create_document"]);
    expect(fit.droppedToolNames).toEqual(["read_file"]);
  });

  it("still offers a smaller tool after a larger one no longer fits", () => {
    const tools = [tool("schedule_task", 4_000), tool("read_file", 200)];
    const limit = estimateToolSchemaTokens([tools[1]]) + 10;

    const fit = fitToolsToTokenBudget({
      tools,
      limit,
      relevance: (candidate) => (candidate.name === "schedule_task" ? 5 : 1),
    });

    expect(fit.tools.map((candidate) => candidate.name)).toEqual(["read_file"]);
  });
});
