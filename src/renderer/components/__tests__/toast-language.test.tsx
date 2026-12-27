import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ToastContainer } from "../Toast";

const baseToast = {
  id: "t-1",
  type: "error" as const,
  title: "Set up AI first",
  message: "Connect a supported account before running AI tasks.",
  action: { label: "Set up AI", callback: () => {} },
};

describe("Toast language tags", () => {
  it("applies the chrome and message languages to title, message and action", () => {
    const markup = renderToStaticMarkup(
      createElement(ToastContainer, {
        toasts: [{ ...baseToast, language: "es-ES", messageLanguage: "es-ES" }],
        onDismiss: () => {},
      }),
    );
    expect(markup).toContain('<div class="toast-title" lang="es-ES">');
    expect(markup).toContain('<div class="toast-message" lang="es-ES">');
    expect(markup).toContain('lang="es-ES" class="toast-action-btn');
    expect(markup).toContain("Set up AI first");
  });

  it("leaves an external error message without messageLanguage but tags the chrome", () => {
    const markup = renderToStaticMarkup(
      createElement(ToastContainer, {
        toasts: [{ ...baseToast, language: "es-ES", messageLanguage: undefined }],
        onDismiss: () => {},
      }),
    );
    expect(markup).toContain('<div class="toast-title" lang="es-ES">');
    // External message shown verbatim: no lang override on the message node.
    expect(markup).toContain('<div class="toast-message">');
    expect(markup).toContain("Connect a supported account before running AI tasks.");
  });
});
