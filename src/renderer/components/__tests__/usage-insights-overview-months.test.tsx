import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useLanguage } from "../../i18n/useLanguage";
import { UsageInsightsOverview } from "../UsageInsightsOverview";

vi.mock("../../i18n/useLanguage", () => ({ useLanguage: vi.fn(() => "en") }));

const REQUESTS_BY_DAY = [
  {
    dateKey: "2025-01-15",
    llmCalls: 3,
    cost: 0.5,
    inputTokens: 1000,
    outputTokens: 500,
    cachedTokens: 0,
  },
  {
    dateKey: "2025-02-15",
    llmCalls: 5,
    cost: 0.7,
    inputTokens: 2000,
    outputTokens: 800,
    cachedTokens: 0,
  },
  {
    dateKey: "2025-03-15",
    llmCalls: 2,
    cost: 0.2,
    inputTokens: 900,
    outputTokens: 300,
    cachedTokens: 0,
  },
];

function render(): string {
  return renderToStaticMarkup(
    createElement(UsageInsightsOverview, {
      totalTokens: 5500,
      avgTaskTimeMs: 60_000,
      requestsByDay: REQUESTS_BY_DAY,
      periodLabel: "Last 90 days",
    }),
  );
}

describe("UsageInsightsOverview month labels", () => {
  afterEach(() => {
    vi.mocked(useLanguage).mockReturnValue("en");
  });

  it("labels heatmap months in English with lang=en", () => {
    vi.mocked(useLanguage).mockReturnValue("en");
    const html = render();
    expect(html).toContain('lang="en"');
    for (const month of ["Jan", "Feb", "Mar"]) {
      expect(html).toContain(`>${month}</span>`);
    }
    expect(html).not.toContain(">ene</span>");
  });

  it("labels heatmap months in Spanish with lang=es-ES", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    const html = render();
    expect(html).toContain('lang="es-ES"');
    for (const month of ["ene", "feb", "mar"]) {
      expect(html).toContain(`>${month}</span>`);
    }
    expect(html).not.toContain(">Jan</span>");
  });
});
