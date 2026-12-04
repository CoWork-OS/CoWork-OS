import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { McpServerToolsList, nextDisabledTools } from "../McpServerTools/McpServerToolsList";

describe("connector tools on and off", () => {
  it("adds and removes a tool from the off list, sorted, each once", () => {
    expect(nextDisabledTools(undefined, "send_email", false)).toEqual(["send_email"]);
    expect(nextDisabledTools(["b", "a"], "a", false)).toEqual(["a", "b"]);
    expect(nextDisabledTools(["a", "b"], "a", true)).toEqual(["b"]);
  });

  it("shows how many are offered and a switch per tool", () => {
    const html = renderToStaticMarkup(
      <McpServerToolsList
        tools={[{ name: "search" }, { name: "send_email", description: "Send mail" }]}
        disabled={new Set(["send_email"])}
        busyTool={null}
        onToggle={() => undefined}
      />,
    );
    expect(html).toContain("1 of 2 offered to the agent");
    expect(html).toContain('aria-label="Offer send_email to the agent"');
    expect(html).toContain("mcp-tool-item--off");
  });
});
