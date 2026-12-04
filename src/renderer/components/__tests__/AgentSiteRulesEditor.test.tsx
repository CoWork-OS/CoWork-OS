import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  AgentSiteRulesEditor,
  withSitePermission,
} from "../BrowserAgentSites/AgentSiteRulesEditor";

describe("site rules editor", () => {
  it("sets and clears one capability of a site", () => {
    const rules = [{ site: "a.com", act: "ask" as const }];
    expect(withSitePermission(rules, "a.com", "upload", "block")).toEqual([
      { site: "a.com", act: "ask", upload: "block" },
    ]);
    expect(withSitePermission(rules, "a.com", "act", "")).toEqual([{ site: "a.com" }]);
  });

  it("lists each site with a choice per capability", () => {
    const html = renderToStaticMarkup(
      <AgentSiteRulesEditor
        rules={[{ site: "bank.com", act: "block" }]}
        onChange={() => undefined}
      />,
    );
    expect(html).toContain("bank.com");
    expect(html).toContain('aria-label="Act on bank.com"');
    expect(html).toContain('aria-label="Upload on bank.com"');
    expect(html).toContain("Add site");
  });
});
