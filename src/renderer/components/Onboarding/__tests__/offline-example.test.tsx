import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { OfflineExample } from "../OfflineExample";
import { describeUsage } from "../find-projects-state";

describe("First run without a connected model", () => {
  it("offers a labeled offline sample without submitting or replacing a pending draft", () => {
    const onUse = vi.fn();
    const markup = renderToStaticMarkup(<OfflineExample disabled={false} onUse={onUse} />);
    expect(markup).toContain("Try an offline sample");
    expect(markup).toContain("prepared drafts");
    expect(markup).toContain("Sample audience");
    expect(markup).toContain("Staging check pending");
    expect(markup).toContain("Fill the first task");
    expect(onUse).not.toHaveBeenCalled();
    const occupied = renderToStaticMarkup(<OfflineExample disabled={false} />);
    expect(occupied).not.toContain("Fill the first task");
  });

  it("never leaves an expired Codex reading on the first screen", () => {
    const counters = describeUsage(
      {
        agent: "codex",
        sessionsLastWeek: 3,
        limits: [{ windowMinutes: 300, percent: 80, recordedAt: 300, resetsAt: 500 }],
      },
      501,
    );
    expect(counters).toContain("3 sessions");
    expect(counters).not.toContain("%");
  });
});
