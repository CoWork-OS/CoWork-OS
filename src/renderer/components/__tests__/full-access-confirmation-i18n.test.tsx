import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useLanguage } from "../../i18n/useLanguage";
import { FullAccessConfirmationDialog } from "../FullAccessConfirmationDialog";

vi.mock("../../i18n/useLanguage", () => ({ useLanguage: vi.fn(() => "en") }));

function render(): string {
  return renderToStaticMarkup(
    createElement(FullAccessConfirmationDialog, { onConfirm: vi.fn(), onCancel: vi.fn() }),
  );
}

describe("FullAccessConfirmationDialog localization", () => {
  afterEach(() => {
    vi.mocked(useLanguage).mockReturnValue("en");
  });

  it("renders the English copy with lang=en", () => {
    vi.mocked(useLanguage).mockReturnValue("en");
    const html = render();
    expect(html).toContain('lang="en"');
    expect(html).toContain("CoWork OS · Access profile");
    expect(html).toContain("Turn on Full access?");
    expect(html).toContain("Files and folders");
    expect(html).toContain("Terminal commands");
    expect(html).toContain("Internet and connected apps");
    expect(html).toContain("prompt injection");
    expect(html).toContain("Cancel");
    expect(html).toContain("Confirm");
    expect(html).not.toContain("¿Activar Acceso completo?");
  });

  it("renders the Spanish copy with lang=es-ES and keeps CoWork OS literal", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    const html = render();
    expect(html).toContain('lang="es-ES"');
    expect(html).toContain("CoWork OS · Perfil de acceso");
    expect(html).toContain("¿Activar Acceso completo?");
    expect(html).toContain("Archivos y carpetas");
    expect(html).toContain("Comandos de terminal");
    expect(html).toContain("Internet y aplicaciones conectadas");
    expect(html).toContain("inyección de prompts");
    expect(html).toContain("Cancelar");
    expect(html).toContain("Confirmar");
    expect(html).toContain("CoWork OS");
    expect(html).not.toContain("Turn on Full access?");
  });
});
