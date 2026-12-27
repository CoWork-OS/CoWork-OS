import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { useLanguage } from "../../../i18n/useLanguage";
import { OnboardingImportStep } from "../OnboardingImportStep";

vi.mock("../../../i18n/useLanguage", () => ({ useLanguage: vi.fn() }));
vi.mock("../../AgentImport/AgentImportPanel", () => ({ AgentImportPanel: () => null }));

describe("OnboardingImportStep", () => {
  it("uses the chosen language for the action before importing", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    const markup = renderToStaticMarkup(
      createElement(OnboardingImportStep, { onFinish: () => {} }),
    );
    expect(markup).toContain('type="button" lang="es-ES"');
    expect(markup).toContain(">Omitir por ahora</button>");
  });
});
