import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { parseSecurityFindings, type SecurityFinding } from "../../../shared/security-findings";
import { FindingRow } from "../SecurityFindings/SecurityFindingsViewer";
import { getSidePanelViewerKind } from "../../utils/open-file-in-panel";

const make = (overrides: Record<string, unknown> = {}): SecurityFinding => {
  const result = parseSecurityFindings({
    findings: [
      {
        fingerprint: "injection/search/raw-sql",
        verdict: "confirmed",
        title: "Search builds SQL from the query string",
        attack_class: "injection",
        origin: "hunted",
        location: { path: "src/search.ts", line: 12 },
        attacker: "Anyone who can search",
        impact: "Read any table",
        fix: { summary: "Use a bound parameter" },
        severity: { likelihood: "high", impact: "critical", overall: "critical" },
        ...overrides,
      },
    ],
  });
  if ("error" in result) throw new Error(result.error);
  return result.findings[0];
};

const render = (props: Partial<React.ComponentProps<typeof FindingRow>> = {}) =>
  renderToStaticMarkup(
    React.createElement(FindingRow, {
      finding: make(),
      expanded: true,
      busy: false,
      canSend: true,
      canTriage: true,
      onToggle: () => {},
      onFix: () => {},
      onValidate: () => {},
      onDecide: () => {},
      ...props,
    }),
  );

describe("security findings in the side panel", () => {
  it("opens an audit's findings.json in the findings viewer", () => {
    expect(getSidePanelViewerKind("/w/artifacts/skills/t/security-audit/findings.json")).toBe(
      "security-findings",
    );
    expect(getSidePanelViewerKind("/w/other/findings.json")).toBeNull();
  });

  it("shows a confirmed finding with its severity, details and actions", () => {
    const html = render();
    expect(html).toContain("tone-critical");
    expect(html).toContain(">Critical<");
    expect(html).toContain("src/search.ts:12");
    expect(html).toContain("Use a bound parameter");
    expect(html).toContain(">Fix it</button>");
    expect(html).toContain(">Mark fixed</button>");
    expect(html).toContain(">Accept risk</button>");
    expect(html).toContain(">Not a problem</button>");
  });

  it("offers a check for an unconfirmed finding and Reopen once decided", () => {
    const unconfirmed = render({ finding: make({ verdict: "needs_validation" }) });
    expect(unconfirmed).toContain(">Unconfirmed<");
    expect(unconfirmed).toContain(">Check if it&#x27;s real</button>");
    expect(unconfirmed).not.toContain(">Fix it</button>");
    const decided = render({ decision: { status: "accepted_risk", decidedAt: "" } });
    expect(decided).toContain("Risk accepted");
    expect(decided).toContain(">Reopen</button>");
    expect(decided).not.toContain(">Fix it</button>");
  });

  it("keeps a fix in progress in the to-do list and offers to ask again", () => {
    const html = render({ decision: { status: "fix_requested", decidedAt: "" } });
    expect(html).toContain("Fix requested");
    expect(html).toContain(">Ask to fix again</button>");
  });

  it("offers no actions for a finding the audit ruled out, or when nothing can be sent", () => {
    const ruledOut = render({ finding: make({ verdict: "rejected", reason: "Escaped upstream" }) });
    expect(ruledOut).toContain("Escaped upstream");
    expect(ruledOut).not.toContain("security-finding-actions");
    expect(render({ canSend: false })).not.toContain(">Fix it</button>");
  });
});
