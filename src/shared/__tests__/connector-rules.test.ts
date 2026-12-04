import { describe, expect, it } from "vitest";
import {
  connectorRulesForModel,
  connectorRulesInline,
  MAX_CONNECTOR_RULES_CHARS,
  normalizeConnectorRules,
} from "../connector-rules";

describe("connector rules", () => {
  it("cleans the text: trims lines, drops empty ones and control characters", () => {
    const bell = String.fromCharCode(7);
    expect(
      normalizeConnectorRules(`  Never delete tickets \r\n\n Only post${bell} in #sales  `),
    ).toBe("Never delete tickets\nOnly post in #sales");
    expect(normalizeConnectorRules(42)).toBe("");
  });

  it("keeps at most 20 lines and 1,000 characters", () => {
    const many = Array.from({ length: 30 }, (_, i) => `rule ${i}`).join("\n");
    expect(normalizeConnectorRules(many).split("\n")).toHaveLength(20);
    expect(normalizeConnectorRules("x".repeat(5000)).length).toBe(MAX_CONNECTOR_RULES_CHARS);
  });

  it("quotes each rule for the model, so a rule can't pose as the description", () => {
    expect(connectorRulesInline('Never delete\nSay "hi"')).toBe('"Never delete"; "Say \\"hi\\""');
    const text = connectorRulesForModel("Tickets", "Never delete tickets");
    expect(text).toContain('The user set these rules for "Tickets": "Never delete tickets".');
    expect(text).toContain("don't make it");
    expect(connectorRulesForModel("Tickets", "  ")).toBe("");
  });
});
