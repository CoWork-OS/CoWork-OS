import { describe, expect, it } from "vitest";
import { catalogs, getCatalog, interpolate, translate } from "../catalog";
import { DEFAULT_LANGUAGE, normalizeLanguage, SUPPORTED_LANGUAGES } from "../language";
import en from "../locales/en";
import esES from "../locales/es-ES";

const PARAM_MARKER = /\{([A-Za-z0-9_]+)\}/g;

function paramsOf(template: string): string[] {
  return [...template.matchAll(PARAM_MARKER)].map((match) => match[1]).sort();
}

describe("desktop catalog parity", () => {
  it("declares exactly the same keys in both languages", () => {
    expect(Object.keys(esES).sort()).toEqual(Object.keys(en).sort());
  });

  it("uses the same named parameters in both languages for every key", () => {
    for (const key of Object.keys(en) as Array<keyof typeof en>) {
      expect(paramsOf(esES[key]), key).toEqual(paramsOf(en[key]));
    }
  });

  it("stores keys and values in Unicode NFC in both languages", () => {
    for (const catalog of [en, esES]) {
      for (const [key, value] of Object.entries(catalog)) {
        expect(key.normalize("NFC"), key).toBe(key);
        expect(value.normalize("NFC"), key).toBe(value);
      }
    }
  });

  it("renders every key in both languages with its values inserted literally", () => {
    for (const language of SUPPORTED_LANGUAGES) {
      for (const [key, template] of Object.entries(en)) {
        const params: Record<string, string> = {};
        for (const name of paramsOf(template)) params[name] = `<<${name}>>`;
        const rendered = translate(language, key as never, params as never);
        expect(rendered).not.toMatch(PARAM_MARKER);
        for (const name of paramsOf(template)) {
          expect(rendered).toContain(`<<${name}>>`);
        }
      }
    }
  });

  it("inserts values literally, without interpreting `$` sequences or braces", () => {
    expect(interpolate("{a}", { a: "$&" })).toBe("$&");
    expect(interpolate("{a}", { a: "$'" })).toBe("$'");
    expect(interpolate("{a}", { a: "{b}" })).toBe("{b}");
    expect(
      interpolate('Search {engine} for "{text}"', { engine: "the $& web", text: "{x}$`" }),
    ).toBe('Search the $& web for "{x}$`"');
  });

  it("throws on a missing parameter and on an unknown key", () => {
    expect(() => interpolate("Hello {name}", {})).toThrow(/Missing interpolation param/);
    expect(() => translate("en", "no.such.key" as never)).toThrow(/Unknown catalog key/);
    expect(() => translate("es-ES", "no.such.key" as never)).toThrow(/Unknown catalog key/);
  });

  it.each(["constructor", "toString", "hasOwnProperty"])(
    "treats the inherited Object.prototype name %s as an unknown key, not a catalog entry",
    (name) => {
      expect(() => translate("en", name as never)).toThrow(/Unknown catalog key/);
      expect(() => translate("es-ES", name as never)).toThrow(/Unknown catalog key/);
    },
  );

  it("falls back to the default catalog for an unsupported language at runtime", () => {
    expect(getCatalog("fr" as never)).toBe(catalogs[DEFAULT_LANGUAGE]);
  });
});

describe("desktop language contract", () => {
  it("supports en and es-ES with en as the default", () => {
    expect(SUPPORTED_LANGUAGES).toEqual(["en", "es-ES"]);
    expect(DEFAULT_LANGUAGE).toBe("en");
  });

  it("normalizes persisted preferences the way the renderer restores them", () => {
    expect(normalizeLanguage(undefined)).toBe("en");
    expect(normalizeLanguage(null)).toBe("en");
    expect(normalizeLanguage("en")).toBe("en");
    expect(normalizeLanguage("es-ES")).toBe("es-ES");
    expect(normalizeLanguage("es")).toBe("en");
    expect(normalizeLanguage("fr")).toBe("en");
    expect(normalizeLanguage(42)).toBe("en");
  });
});

describe("English source values matched against shared copy", () => {
  it("keeps the run-outcome labels and completion copy verbatim", () => {
    expect(en["notifications.outcome.failed"]).toBe("Failed");
    expect(en["notifications.outcome.cancelled"]).toBe("Cancelled");
    expect(en["notifications.outcome.needsAttention"]).toBe("Needs attention");
    expect(en["notifications.completion.finished"]).toBe("Finished");
    expect(en["notifications.completion.done"]).toBe("The task is done.");
    expect(en["notifications.followUp.taskDetails"]).toBe("Review the task for details.");
  });

  it("keeps the menu and tray English labels verbatim", () => {
    expect(en["menu.file.newTask"]).toBe("New Task");
    expect(en["menu.app.settings"]).toBe("Settings...");
    expect(en["tray.quickTask"]).toBe("Quick Task...");
    expect(en["tray.status.ready"]).toBe("Ready");
    expect(en["quickInput.placeholder"]).toBe("Ask anything...");
    expect(en["browser.context.back"]).toBe("Back");
    expect(en["browser.toolbar.fitToPanel"]).toBe("Fit to panel");
  });
});
