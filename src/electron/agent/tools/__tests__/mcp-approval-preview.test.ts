import { describe, expect, it } from "vitest";
import { buildAssistantApprovalRequest } from "../../assistant-approval";
import { buildMcpApprovalPresentation, withMcpCostLines } from "../mcp-approval-preview";
import { GAME_SPEND_CARD_LINES, buildGameSpendCardLines } from "../game-spend-gate";
import { chargeLines, pendingCharge } from "../../../mcp/tool-costs";
import { MESHY_COST_POLICY } from "../../../meshy/meshy-server";

const NAME_CHANGE = {
  workersId: "693618e08cc11000cb2ec622bc370001",
  proposedName: {
    firstName: "Logan Test",
    lastName: "McNeil",
    country: { id: "bc33aa3152ec42d4995f4791a106ed09" },
  },
};

describe("buildMcpApprovalPresentation", () => {
  it("names the server and shows the exact arguments", () => {
    const presentation = buildMcpApprovalPresentation(
      "mcp_create_worker_preferred_name_change",
      "Workday",
      NAME_CHANGE,
    );
    expect(presentation.description).toBe(
      "Allow mcp_create_worker_preferred_name_change to call Workday with the arguments shown below?",
    );
    expect(presentation.approvalPreview).toEqual({
      label: "Arguments",
      text: `{
  "workersId": "693618e08cc11000cb2ec622bc370001",
  "proposedName": {
    "firstName": "Logan Test",
    "lastName": "McNeil",
    "country": { "id": "bc33aa3152ec42d4995f4791a106ed09" }
  }
}`,
    });
    expect(JSON.parse(presentation.approvalPreview!.text)).toEqual(NAME_CHANGE);
  });

  it("shows a nested title within the lines the card shows before it folds", () => {
    const page = (content: string) => ({
      creation_mode: "draft",
      allow_async: false,
      pages: [{ properties: { title: "Plan" }, content }],
    });
    const shown = (input: unknown) =>
      buildMcpApprovalPresentation("mcp_create_pages", "Notes", input).approvalPreview!.text;
    expect(shown(page("Short.")).split("\n")).toHaveLength(5);
    const long = shown(page("A long text. ".repeat(20)));
    expect(long.split("\n").slice(0, 6).join("\n")).toContain('"title": "Plan"');
    const odd = {
      a: [],
      b: {},
      c: null,
      d: [1, "x\ny", { e: false }],
      "k y": "\u202e",
      f: undefined,
    };
    expect(JSON.parse(shown(odd))).toEqual(JSON.parse(JSON.stringify(odd)));
  });

  it("says so when the call has no arguments", () => {
    for (const input of [undefined, null, {}]) {
      const presentation = buildMcpApprovalPresentation("mcp_ping", "Workday", input);
      expect(presentation.description).toBe("Allow mcp_ping to call Workday with no arguments?");
      expect(presentation.approvalPreview).toBeUndefined();
    }
  });

  it("reaches the approval card as its preview", () => {
    const presentation = buildMcpApprovalPresentation(
      "mcp_create_worker_preferred_name_change",
      "Workday",
      NAME_CHANGE,
    );
    const request = buildAssistantApprovalRequest("external_service", presentation.description, {
      tool: "mcp_create_worker_preferred_name_change",
      approvalPreview: presentation.approvalPreview,
    });
    const question = request.questions[0];
    expect(question.question).toContain("to call Workday with the arguments shown below?");
    expect(question.preview?.label).toBe("Arguments");
    expect(question.preview?.text).toContain('"firstName": "Logan Test"');
  });
});

describe("costed MCP calls", () => {
  it("puts the cost above the arguments", () => {
    const presentation = buildMcpApprovalPresentation(
      "mcp_meshy_text_to_3d",
      "Meshy",
      { prompt: "a treasure chest" },
      ["Costs 5–25 credits.", "Spend limit for this task on Meshy: 200 credits."],
    );
    expect(presentation.approvalPreview).toEqual({
      label: "Cost and arguments",
      text:
        "Costs 5–25 credits.\nSpend limit for this task on Meshy: 200 credits.\n\n" +
        JSON.stringify({ prompt: "a treasure chest" }, null, 2),
    });
  });

  it("shows the cost alone for a call with no arguments", () => {
    const presentation = buildMcpApprovalPresentation("mcp_meshy_rig", "Meshy", {}, [
      "Costs about 5 credits.",
    ]);
    expect(presentation.approvalPreview).toEqual({ label: "Cost", text: "Costs about 5 credits." });
  });

  it("leaves a connector's own preview alone when the call has no cost", () => {
    const preview = { label: "Described by Jira", text: "Create PROJ-1" };
    expect(withMcpCostLines(preview, [])).toBe(preview);
  });
});

describe("connector rules on the approval card", () => {
  it("puts the person's rules first and asks to check the call against them", () => {
    const card = buildMcpApprovalPresentation(
      "mcp_delete_ticket",
      "Tickets",
      { id: "T-1" },
      [],
      "Never delete tickets\nOnly project T",
    );
    expect(card.description).toContain("Check it against your rules for this connector.");
    expect(card.approvalPreview?.label).toBe("Your rules and arguments");
    expect(card.approvalPreview?.text).toMatch(
      /^Your rules for this connector:\n- Never delete tickets\n- Only project T\n\n\{/,
    );
  });

  it("is unchanged without rules", () => {
    const card = buildMcpApprovalPresentation("mcp_x", "S", {}, [], "  ");
    expect(card.description).toBe("Allow mcp_x to call S with no arguments?");
  });
});

describe("game spend lines on a costed MCP card", () => {
  const meshy = pendingCharge(MESHY_COST_POLICY, "task-1", "meshy", "meshy_text_to_3d")!;

  it("puts the game lines before Meshy's own cost lines", () => {
    const gameLines = buildGameSpendCardLines("mcp_costed", true);
    const card = buildMcpApprovalPresentation("mcp_meshy_text_to_3d", "Meshy", { prompt: "a" }, [
      ...gameLines,
      ...chargeLines(meshy),
    ]);
    const text = card.approvalPreview!.text;
    expect(text.startsWith(GAME_SPEND_CARD_LINES.base[0])).toBe(true);
    expect(text.indexOf(GAME_SPEND_CARD_LINES.base[1])).toBeLessThan(
      text.indexOf("Costs 5–25 credits."),
    );
  });

  it("keeps Meshy's wording unchanged when the game guard is off", () => {
    const card = buildMcpApprovalPresentation(
      "mcp_meshy_text_to_3d",
      "Meshy",
      { prompt: "a" },
      chargeLines(meshy),
    );
    expect(card.approvalPreview!.text.split("\n\n")[0]).toBe(
      "Costs 5–25 credits.\nSpend limit for this task on Meshy: 200 credits.",
    );
    expect(card.approvalPreview!.text).not.toContain("Game workspace");
  });
});
