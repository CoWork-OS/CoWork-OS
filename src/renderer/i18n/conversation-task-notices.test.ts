import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { changeLanguage, getLanguage } from "./index";
import { conversationCopy, remoteWrapUpNotice, taskActionErrorNotice } from "./conversation";

const appSource = readFileSync(fileURLToPath(new URL("../App.tsx", import.meta.url)), "utf8");

afterEach(async () => {
  await changeLanguage("en");
});

describe("task action notices (App.tsx toasts)", () => {
  it("keeps the en titles and fallbacks verbatim", () => {
    const en = conversationCopy.en.taskNotices;
    expect(en.errorTitle).toBe("Error");
    expect(en.sendFailed).toBe("Failed to send message");
    expect(en.cancelFailed).toBe("Failed to cancel task");
    expect(en.wrapUpFailed).toBe("Failed to wrap up task");
    expect(en.remoteViewTitle).toBe("Remote session view");
    expect(en.remoteWrapUpUnavailable).toBe(
      "Wrap up from the remote device directly is not available yet.",
    );
  });

  it("translates the titles and fallbacks in es-ES", () => {
    const es = conversationCopy["es-ES"].taskNotices;
    expect(es.errorTitle).toBe("Error");
    expect(es.sendFailed).toBe("No se ha podido enviar el mensaje");
    expect(es.cancelFailed).toBe("No se ha podido cancelar la tarea");
    expect(es.wrapUpFailed).toBe("No se ha podido finalizar la tarea");
    expect(es.remoteViewTitle).toBe("Vista de sesión remota");
    expect(es.remoteWrapUpUnavailable).toBe(
      "Aún no puedes finalizar la tarea desde la vista remota.",
    );
  });

  it("builds the three error notices in both languages, tagging title and template", () => {
    const cases = [
      ["sendFailed", "Failed to send message", "No se ha podido enviar el mensaje"],
      ["cancelFailed", "Failed to cancel task", "No se ha podido cancelar la tarea"],
      ["wrapUpFailed", "Failed to wrap up task", "No se ha podido finalizar la tarea"],
    ] as const;
    for (const [fallback, enMessage, esMessage] of cases) {
      expect(taskActionErrorNotice("boom", fallback, "en")).toEqual({
        type: "error",
        title: "Error",
        language: "en",
        message: enMessage,
        messageLanguage: "en",
      });
      expect(taskActionErrorNotice("boom", fallback, "es-ES")).toEqual({
        type: "error",
        title: "Error",
        language: "es-ES",
        message: esMessage,
        messageLanguage: "es-ES",
      });
    }
  });

  it("shows a captured Error's message literally, interpolated data included, untagged", () => {
    const external = new Error("EPERM: cannot open /Users/test/project/secret.env");
    const en = taskActionErrorNotice(external, "sendFailed", "en");
    expect(en.message).toBe("EPERM: cannot open /Users/test/project/secret.env");
    expect(en.messageLanguage).toBeUndefined();
    expect(en.language).toBe("en");
    expect(en.title).toBe("Error");
    const es = taskActionErrorNotice(external, "wrapUpFailed", "es-ES");
    expect(es.message).toBe("EPERM: cannot open /Users/test/project/secret.env");
    expect(es.messageLanguage).toBeUndefined();
    expect(es.language).toBe("es-ES");
  });

  it("treats non-Error thrown values as renderer templates", () => {
    for (const thrown of ["boom", null, undefined, 42, { message: "not an Error" }]) {
      const notice = taskActionErrorNotice(thrown, "cancelFailed", "es-ES");
      expect(notice.message).toBe("No se ha podido cancelar la tarea");
      expect(notice.messageLanguage).toBe("es-ES");
    }
  });

  it("builds the remote session notice with title, message and language in both languages", () => {
    expect(remoteWrapUpNotice("en")).toEqual({
      type: "info",
      title: "Remote session view",
      language: "en",
      message: "Wrap up from the remote device directly is not available yet.",
      messageLanguage: "en",
    });
    expect(remoteWrapUpNotice("es-ES")).toEqual({
      type: "info",
      title: "Vista de sesión remota",
      language: "es-ES",
      message: "Aún no puedes finalizar la tarea desde la vista remota.",
      messageLanguage: "es-ES",
    });
  });

  it("resolves the language at emit time, honoring a mid-operation switch", async () => {
    // The operation starts in English…
    await changeLanguage("en");
    expect(getLanguage()).toBe("en");
    // …the user switches to Spanish while it is in flight…
    await changeLanguage("es-ES");
    expect(getLanguage()).toBe("es-ES");
    // …and the async failure emits the notice: the fallback must be Spanish.
    const notice = taskActionErrorNotice("boom", "sendFailed", getLanguage());
    expect(notice.message).toBe("No se ha podido enviar el mensaje");
    expect(notice.messageLanguage).toBe("es-ES");
    expect(notice.language).toBe("es-ES");
    // An external Error message stays literal regardless of the switch.
    const external = taskActionErrorNotice(new Error("disk full"), "sendFailed", getLanguage());
    expect(external.message).toBe("disk full");
    expect(external.messageLanguage).toBeUndefined();
  });

  it("wires the four App.tsx paths through the helpers with getLanguage() at emit time", () => {
    expect(appSource).toContain(
      'addToast(taskActionErrorNotice(error, "sendFailed", getLanguage()))',
    );
    expect(appSource).toContain(
      'addToast(taskActionErrorNotice(error, "cancelFailed", getLanguage()))',
    );
    expect(appSource).toContain(
      'addToast(taskActionErrorNotice(error, "wrapUpFailed", getLanguage()))',
    );
    expect(appSource).toContain("addToast(remoteWrapUpNotice(getLanguage()))");
    // The English literals no longer reach addToast from these paths (the console
    // diagnostics keep theirs, with the colon inside the quotes).
    expect(appSource).not.toContain('"Failed to send message"');
    expect(appSource).not.toContain('"Failed to cancel task"');
    expect(appSource).not.toContain('"Failed to wrap up task"');
    expect(appSource).not.toContain('"Remote session view"');
    expect(appSource).not.toContain(
      '"Wrap up from the remote device directly is not available yet."',
    );
    expect(appSource).toContain('console.error("Failed to send message:", error)');
    expect(appSource).toContain('console.error("Failed to cancel task:", error)');
    expect(appSource).toContain('console.error("Failed to wrap up task:", error)');
    // App uses the same language subscription for its timeline and session entry.
    const app = appSource.slice(appSource.indexOf("export function App()"));
    expect(app.match(/language: interfaceLanguage[^;]+useTranslation\(\)/g)).toHaveLength(1);
  });
});
