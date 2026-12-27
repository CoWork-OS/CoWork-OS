import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { changeLanguage, prepareLanguageRestore } from "../../i18n";
import { QueueSettingsLoadFailure, QueueSettingsSaveFeedback } from "../QueueSettings";

// Server rendering reads the getServerSnapshot branch of useSyncExternalStore, which always
// returns the default language. Point the hook at the live store snapshot instead so these
// tests exercise the same read path a mounted client re-render takes after a language change.
vi.mock("../../i18n/useLanguage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../i18n/useLanguage")>();
  const { getLanguage: readLanguage } = await import("../../i18n/index");
  return {
    ...actual,
    useLanguage: () => readLanguage(),
  };
});

afterEach(() => {
  prepareLanguageRestore()(undefined);
});

describe("QueueSettings load errors", () => {
  it("renders a visible retryable error instead of queue defaults when the host read fails", () => {
    const markup = renderToStaticMarkup(
      React.createElement(QueueSettingsLoadFailure, {
        message: "Queue settings could not be read.",
        onRetry: () => {},
      }),
    );

    expect(markup).toContain('role="alert"');
    expect(markup).toContain('lang="en"');
    expect(markup).toContain("Could not load queue settings: Queue settings could not be read.");
    expect(markup).toContain(">Retry</button>");
  });

  it("renders the load failure and retry copy in Spanish after a language change", async () => {
    await changeLanguage("es-ES");
    const markup = renderToStaticMarkup(
      React.createElement(QueueSettingsLoadFailure, {
        message: "Error de lectura.",
        onRetry: () => {},
      }),
    );

    expect(markup).toContain('role="alert"');
    expect(markup).toContain('lang="es-ES"');
    expect(markup).toContain("No se han podido cargar los ajustes de la cola: Error de lectura.");
    expect(markup).toContain(">Reintentar</button>");
  });

  it("renders save failures as an alert and only shows saved state after confirmation", () => {
    const failure = renderToStaticMarkup(
      React.createElement(QueueSettingsSaveFeedback, {
        error: "The host could not save these values.",
        saved: false,
      }),
    );
    expect(failure).toContain('role="alert"');
    expect(failure).toContain('lang="en"');
    expect(failure).toContain("The host could not save these values.");

    const success = renderToStaticMarkup(
      React.createElement(QueueSettingsSaveFeedback, { error: null, saved: true }),
    );
    expect(success).toContain('role="status"');
    expect(success).toContain("Queue settings saved.");
  });

  it("renders the saved confirmation in Spanish after a language change", async () => {
    await changeLanguage("es-ES");
    const success = renderToStaticMarkup(
      React.createElement(QueueSettingsSaveFeedback, { error: null, saved: true }),
    );
    expect(success).toContain('role="status"');
    expect(success).toContain('lang="es-ES"');
    expect(success).toContain("Ajustes de la cola guardados.");
  });
});
