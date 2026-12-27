import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLanguage } from "../../i18n/useLanguage";
import { DisclaimerModal } from "../DisclaimerModal";

vi.mock("../../i18n/useLanguage", () => ({ useLanguage: vi.fn(() => "en") }));

// The declined state is internal to the modal, so the test drives useState with a queue:
// the first call is dontShowAgain, the second is declined.
const stateQueue = vi.hoisted(() => ({ values: [] as unknown[], index: 0 }));

vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof import("react")>();
  return {
    ...react,
    useState: (initial: unknown) => {
      const value =
        stateQueue.index < stateQueue.values.length ? stateQueue.values[stateQueue.index] : initial;
      stateQueue.index += 1;
      return [value, vi.fn()];
    },
  };
});

function render(): string {
  return renderToStaticMarkup(createElement(DisclaimerModal, { onAccept: vi.fn() }));
}

describe("DisclaimerModal localization", () => {
  beforeEach(() => {
    stateQueue.values = [];
    stateQueue.index = 0;
  });

  afterEach(() => {
    vi.mocked(useLanguage).mockReturnValue("en");
  });

  it("renders the English copy with lang=en", () => {
    vi.mocked(useLanguage).mockReturnValue("en");
    const html = render();
    expect(html).toContain('lang="en"');
    expect(html).toContain("CoWork OS · Security notice");
    expect(html).toContain("Before you start");
    expect(html).toContain("How CoWork stays safe");
    expect(html).toContain("What it can do when allowed");
    expect(html).toContain("Recommended");
    expect(html).toContain("Limit agent capabilities in Settings → Guardrails.");
    expect(html).toContain("Don&#x27;t show this again");
    expect(html).toContain("Decline");
    expect(html).toContain("I understand the risks");
    expect(html).not.toContain("Antes de empezar");
  });

  it("renders the Spanish copy with lang=es-ES and keeps brand literals", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    const html = render();
    expect(html).toContain('lang="es-ES"');
    expect(html).toContain("CoWork OS · Aviso de seguridad");
    expect(html).toContain("Antes de empezar");
    expect(html).toContain("Cómo CoWork mantiene la seguridad");
    expect(html).toContain("Lo que puede hacer cuando se lo permites");
    expect(html).toContain("Recomendaciones");
    expect(html).toContain(
      "Limita las capacidades del agente en Ajustes → Sistema y seguridad → Límites de seguridad.",
    );
    expect(html).toContain("No volver a mostrar esto");
    expect(html).toContain("Rechazar");
    expect(html).toContain("Entiendo los riesgos");
    // Brand and channel names stay literal.
    for (const literal of ["CoWork OS", "WhatsApp", "Telegram", "Slack"]) {
      expect(html).toContain(literal);
    }
    expect(html).not.toContain("Before you start");
  });

  it("shows the declined message in the current language", () => {
    vi.mocked(useLanguage).mockReturnValue("en");
    stateQueue.values = [true, true];
    const enHtml = render();
    expect(enHtml).toContain("You need to accept to use CoWork OS. Close the app if you disagree.");

    stateQueue.index = 0;
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    const esHtml = render();
    expect(esHtml).toContain(
      "Debes aceptar para usar CoWork OS. Cierra la aplicación si no estás de acuerdo.",
    );
  });

  it("does not show the declined message before declining", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    const html = render();
    expect(html).not.toContain("Debes aceptar para usar CoWork OS");
  });
});
