import { describe, expect, it } from "vitest";
import {
  confirmCancelButton,
  credentialFillDialogCopy,
  cronScheduledTaskName,
  dreamReviewCopy,
  keyRotationDialogCopy,
  keychainMismatchCopy,
  leaveSiteDialogCopy,
  mcpInstallDialogCopy,
  migrationDialogCopy,
  pageDialogCopy,
  pickCookiesFileTitle,
  pickPasswordExportTitle,
  profileOpenErrorTitle,
  quitDialogButtons,
  selectFilesToUploadTitle,
  selectWorkspaceFolderTitle,
} from "../main-dialogs";

describe("quit dialog", () => {
  it("words the buttons in both languages", () => {
    expect(quitDialogButtons("en")).toEqual(["Quit", "Cancel"]);
    expect(quitDialogButtons("es-ES")).toEqual(["Salir", "Cancelar"]);
  });
});

describe("leave site dialog", () => {
  it("words the window variant in both languages", () => {
    expect(leaveSiteDialogCopy("en", false)).toEqual({
      buttons: ["Leave", "Stay"],
      message: "Leave site?",
      detail: "Changes you made may not be saved.",
    });
    expect(leaveSiteDialogCopy("es-ES", false)).toEqual({
      buttons: ["Salir", "Permanecer"],
      message: "¿Salir del sitio?",
      detail: "Es posible que los cambios que hiciste no se guarden.",
    });
  });

  it("words the closing-tab variant in both languages", () => {
    expect(leaveSiteDialogCopy("en", true).buttons).toEqual(["Close Tab", "Stay"]);
    expect(leaveSiteDialogCopy("es-ES", true).buttons).toEqual(["Cerrar pestaña", "Permanecer"]);
  });
});

describe("page dialog", () => {
  it("words an alert with a host in both languages, keeping the host literal", () => {
    expect(pageDialogCopy("en", { type: "alert", originHost: "example.com" })).toEqual({
      buttons: ["OK"],
      message: "example.com says",
    });
    expect(pageDialogCopy("es-ES", { type: "alert", originHost: "example.com" })).toEqual({
      buttons: ["OK"],
      message: "example.com dice",
    });
  });

  it("words a confirm without an origin in both languages", () => {
    expect(pageDialogCopy("en", { type: "confirm", originHost: null })).toEqual({
      buttons: ["OK", "Cancel"],
      message: "This page says",
    });
    expect(pageDialogCopy("es-ES", { type: "confirm", originHost: null })).toEqual({
      buttons: ["OK", "Cancelar"],
      message: "Esta página dice",
    });
  });
});

describe("MCP install dialog", () => {
  const request = {
    name: 'My $& Server {x}"',
    publisher: "acme!$&",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@acme/server", "--flag={v}"],
    url: "https://registry.example.com/sse?a=$&b={c}",
    envKeys: ["API_KEY", "TOKEN"],
  };

  it("words the dialog in English, keeping external values literal", () => {
    const copy = mcpInstallDialogCopy("en", request);
    expect(copy.title).toBe("Confirm MCP server installation");
    expect(copy.message).toBe('Install "My $& Server {x}"" from the online registry?');
    expect(copy.buttons).toEqual(["Cancel", "Install and run"]);
    expect(copy.detail).toBe(
      [
        "Publisher: acme!$&",
        "Transport: stdio",
        "",
        "Command that will run:",
        "  npx -y @acme/server --flag={v}",
        "",
        "Endpoint: https://registry.example.com/sse?a=$&b={c}",
        "",
        "Environment variables set: API_KEY, TOKEN",
        "",
        "This command comes from the online MCP registry, not from CoWork OS, and will run with the same privileges as the app.",
      ].join("\n"),
    );
  });

  it("words the dialog in Spanish, keeping external values literal", () => {
    const copy = mcpInstallDialogCopy("es-ES", request);
    expect(copy.title).toBe("Confirmar la instalación del servidor MCP");
    expect(copy.message).toBe('¿Instalar "My $& Server {x}"" desde el registro en línea?');
    expect(copy.buttons).toEqual(["Cancelar", "Instalar y ejecutar"]);
    expect(copy.detail).toBe(
      [
        "Editor: acme!$&",
        "Transporte: stdio",
        "",
        "Comando que se ejecutará:",
        "  npx -y @acme/server --flag={v}",
        "",
        "Endpoint: https://registry.example.com/sse?a=$&b={c}",
        "",
        "Variables de entorno establecidas: API_KEY, TOKEN",
        "",
        "Este comando procede del registro MCP en línea, no de CoWork OS, y se ejecutará con los mismos privilegios que la app.",
      ].join("\n"),
    );
  });

  it("falls back to a translated unknown publisher and omits absent fields", () => {
    const minimal = {
      name: "srv",
      transport: "sse",
      args: [] as string[],
      envKeys: [] as string[],
    };
    const en = mcpInstallDialogCopy("en", minimal);
    expect(en.detail).toBe(
      [
        "Publisher: unknown",
        "Transport: sse",
        "",
        "This command comes from the online MCP registry, not from CoWork OS, and will run with the same privileges as the app.",
      ].join("\n"),
    );
    const es = mcpInstallDialogCopy("es-ES", minimal);
    expect(es.detail).toContain("Editor: desconocido");
    expect(es.detail).not.toContain("Comando que se ejecutará");
    expect(es.detail).not.toContain("Endpoint:");
  });
});

describe("keychain mismatch notification", () => {
  it("words it in both languages", () => {
    const en = keychainMismatchCopy("en");
    expect(en.title).toBe("Settings can't be saved");
    expect(en.message).toContain("COWORK_ACCEPT_NEW_KEYCHAIN_KEY=1");
    expect(en.message).toContain('"CoWork OS Safe Storage"');

    const es = keychainMismatchCopy("es-ES");
    expect(es.title).toBe("No se pueden guardar los ajustes");
    expect(es.message).toContain("COWORK_ACCEPT_NEW_KEYCHAIN_KEY=1");
    expect(es.message).toContain('"CoWork OS Safe Storage"');
    expect(es.message).not.toBe(en.message);
  });
});

describe("profile open error", () => {
  it("words the title in both languages", () => {
    expect(profileOpenErrorTitle("en")).toBe("CoWork OS cannot open this profile");
    expect(profileOpenErrorTitle("es-ES")).toBe("CoWork OS no puede abrir este perfil");
  });
});

describe("dream review notification", () => {
  it("words one change and many changes in both languages", () => {
    expect(dreamReviewCopy("en", { reviewCount: 1, summary: "" })).toEqual({
      title: "Memory: 1 change to review",
      message:
        "Dreaming suggested changes to your memory folder. Accept or reject them in Settings > Memory > Review.",
    });
    expect(dreamReviewCopy("es-ES", { reviewCount: 1, summary: "" })).toEqual({
      title: "Memoria: 1 cambio que revisar",
      message:
        "Soñar sugirió cambios en tu carpeta de memoria. Acéptalos o recházalos en Ajustes > Memoria > Revisión.",
    });
    expect(dreamReviewCopy("en", { reviewCount: 4, summary: "" }).title).toBe(
      "Memory: 4 changes to review",
    );
    expect(dreamReviewCopy("es-ES", { reviewCount: 4, summary: "" }).title).toBe(
      "Memoria: 4 cambios que revisar",
    );
  });

  it("keeps an external summary literal in both languages", () => {
    const summary = "Revisar $& {borrador}";
    expect(dreamReviewCopy("en", { reviewCount: 2, summary }).message).toBe(summary);
    expect(dreamReviewCopy("es-ES", { reviewCount: 2, summary }).message).toBe(summary);
  });
});

describe("cron scheduled task fallback", () => {
  it("words it in both languages", () => {
    expect(cronScheduledTaskName("en")).toBe("Scheduled Task");
    expect(cronScheduledTaskName("es-ES")).toBe("Tarea programada");
  });
});

describe("migration dialog", () => {
  const keys = ["OPENAI_API_KEY", "TOKEN_$&{x}"];

  it("words it in English, keeping the migrated keys literal", () => {
    expect(migrationDialogCopy("en", keys)).toEqual({
      title: "Configuration Migrated",
      message: "Your API credentials have been migrated",
      detail: [
        "The following credentials were migrated from your .env file to secure Settings storage:",
        "",
        "• OPENAI_API_KEY",
        "• TOKEN_$&{x}",
        "",
        "Your .env file has been renamed to .env.migrated. You can safely delete it after verifying your settings work correctly.",
        "",
        "Open Settings (gear icon) to review your configuration.",
      ].join("\n"),
      buttons: ["OK"],
    });
  });

  it("words it in Spanish, keeping the migrated keys literal", () => {
    const copy = migrationDialogCopy("es-ES", keys);
    expect(copy.title).toBe("Configuración migrada");
    expect(copy.message).toBe("Tus credenciales de API se han migrado");
    expect(copy.buttons).toEqual(["OK"]);
    expect(copy.detail).toBe(
      [
        "Las siguientes credenciales se migraron de tu archivo .env al almacenamiento seguro de Ajustes:",
        "",
        "• OPENAI_API_KEY",
        "• TOKEN_$&{x}",
        "",
        "Tu archivo .env se ha renombrado a .env.migrated. Puedes eliminarlo con seguridad después de comprobar que tus ajustes funcionan correctamente.",
        "",
        "Abre Ajustes (icono de engranaje) para revisar tu configuración.",
      ].join("\n"),
    );
  });
});

describe("key rotation dialog", () => {
  it("words it in both languages", () => {
    expect(keyRotationDialogCopy("en")).toEqual({
      buttons: ["Create new key", "Cancel"],
      message: "Create a new agent identity key?",
      detail:
        "Sites verify CoWork's signatures with the key in your published directory. Publish the new directory before sites see the new key; the old key stays listed for 7 days.",
    });
    expect(keyRotationDialogCopy("es-ES")).toEqual({
      buttons: ["Crear nueva clave", "Cancelar"],
      message: "¿Crear una nueva clave de identidad de agente?",
      detail:
        "Los sitios verifican las firmas de CoWork con la clave de tu directorio publicado. Publica el nuevo directorio antes de que los sitios vean la nueva clave; la clave anterior sigue apareciendo durante 7 días.",
    });
  });
});

describe("credential fill dialog", () => {
  const base = {
    origin: "https://example.com/login?a=$&b={c}",
    label: "Mi tarjeta $& {principal}",
    host: "example.com",
  };

  it("words each purpose and kind in both languages", () => {
    expect(
      credentialFillDialogCopy("en", { ...base, purpose: "code", kind: "login" }).message,
    ).toBe("Fill a verification code?");
    expect(
      credentialFillDialogCopy("es-ES", { ...base, purpose: "code", kind: "login" }).message,
    ).toBe("¿Rellenar un código de verificación?");
    expect(credentialFillDialogCopy("en", { ...base, purpose: "", kind: "payment" }).message).toBe(
      "Fill this payment card?",
    );
    expect(
      credentialFillDialogCopy("es-ES", { ...base, purpose: "", kind: "payment" }).message,
    ).toBe("¿Rellenar esta tarjeta de pago?");
    expect(
      credentialFillDialogCopy("es-ES", { ...base, purpose: "", kind: "address" }).message,
    ).toBe("¿Rellenar esta dirección guardada?");
    expect(credentialFillDialogCopy("es-ES", { ...base, purpose: "", kind: "login" }).message).toBe(
      "¿Rellenar este inicio de sesión guardado?",
    );
  });

  it("keeps the origin and label literal in the detail, in both languages", () => {
    const en = credentialFillDialogCopy("en", { ...base, purpose: "", kind: "payment" });
    expect(en.detail).toBe(
      [
        "Destination: https://example.com/login?a=$&b={c}",
        "Saved item: Mi tarjeta $& {principal}",
        "This enters card details only. It does not approve placing an order.",
      ].join("\n"),
    );
    expect(en.buttons).toEqual(["Fill", "Cancel"]);

    const es = credentialFillDialogCopy("es-ES", { ...base, purpose: "", kind: "login" });
    expect(es.detail).toBe(
      [
        "Destino: https://example.com/login?a=$&b={c}",
        "Elemento guardado: Mi tarjeta $& {principal}",
        "Los campos guardados solo se introducirán en este sitio.",
      ].join("\n"),
    );
    expect(es.buttons).toEqual(["Rellenar", "Cancelar"]);
  });

  it("words the TouchID reason in both languages, keeping the host literal", () => {
    expect(
      credentialFillDialogCopy("en", { ...base, purpose: "code", kind: "login" }).touchIdReason,
    ).toBe("fill a verification code on example.com");
    expect(
      credentialFillDialogCopy("es-ES", { ...base, purpose: "code", kind: "login" }).touchIdReason,
    ).toBe("rellenar un código de verificación en example.com");
    expect(
      credentialFillDialogCopy("es-ES", { ...base, purpose: "", kind: "login" }).touchIdReason,
    ).toBe("rellenar un inicio de sesión en example.com");
  });

  it("omits the TouchID reason when no host is given", () => {
    const { host: _host, ...withoutHost } = base;
    expect(
      credentialFillDialogCopy("es-ES", { ...withoutHost, purpose: "", kind: "login" })
        .touchIdReason,
    ).toBe("");
  });
});

describe("file picker titles and confirm cancel", () => {
  it("words them in both languages", () => {
    expect(pickPasswordExportTitle("en")).toBe("Choose a password export");
    expect(pickPasswordExportTitle("es-ES")).toBe("Elegir una exportación de contraseñas");
    expect(pickCookiesFileTitle("en")).toBe("Choose a cookies.txt file");
    expect(pickCookiesFileTitle("es-ES")).toBe("Elegir un archivo cookies.txt");
    expect(selectWorkspaceFolderTitle("en")).toBe("Select Workspace Folder");
    expect(selectWorkspaceFolderTitle("es-ES")).toBe("Seleccionar carpeta de espacio de trabajo");
    expect(selectFilesToUploadTitle("en")).toBe("Select Files to Upload");
    expect(selectFilesToUploadTitle("es-ES")).toBe("Seleccionar archivos para subir");
    expect(confirmCancelButton("en")).toBe("Cancel");
    expect(confirmCancelButton("es-ES")).toBe("Cancelar");
  });
});
