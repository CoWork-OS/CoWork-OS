import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { changeLanguage } from "../../i18n";
import { translate } from "../../i18n/catalog";
import { settingsControlPlaneCopy } from "../../i18n/settings/control-plane";
import { ControlPlaneSettings } from "../ControlPlaneSettings";
import { WebAccessClient } from "../WebAccessClient";
import { WebAccessSettingsPanel } from "../WebAccessSettingsPanel";

// Server rendering reads the server snapshot of the language store; point the hook at the
// live store so the fixtures render in the language selected for each case.
vi.mock("../../i18n/useLanguage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../i18n/useLanguage")>();
  const { getLanguage } = await import("../../i18n");
  return { ...actual, useLanguage: () => getLanguage() };
});

const readSource = (name: string): string =>
  readFileSync(fileURLToPath(new URL(`../${name}`, import.meta.url)), "utf8");

afterEach(async () => {
  await changeLanguage("en");
});

describe("Lote 25 · WebAccessSettingsPanel (EN ↔ ES-ES)", () => {
  it("renders the header, description and enable toggle in English with lang", async () => {
    await changeLanguage("en");
    const markup = renderToStaticMarkup(createElement(WebAccessSettingsPanel));
    expect(markup).toContain('lang="en"');
    expect(markup).toContain("Web Access");
    expect(markup).toContain("Use CoWork OS from a web browser.");
    expect(markup).toContain(">Enable Web Access</span>");
    expect(markup).toContain('aria-label="Enable Web Access"');
  });

  it("switches to es-ES and back to en without losing the toggle or its aria label", async () => {
    await changeLanguage("es-ES");
    const spanish = renderToStaticMarkup(createElement(WebAccessSettingsPanel));
    expect(spanish).toContain('lang="es-ES"');
    expect(spanish).toContain("Acceso web");
    expect(spanish).toContain("Usa CoWork OS desde un navegador web.");
    expect(spanish).toContain(">Activar el acceso web</span>");
    expect(spanish).toContain('aria-label="Activar el acceso web"');
    expect(spanish).not.toContain("Enable Web Access");

    await changeLanguage("en");
    const english = renderToStaticMarkup(createElement(WebAccessSettingsPanel));
    expect(english).toContain('lang="en"');
    expect(english).toContain(">Enable Web Access</span>");
    expect(english).not.toContain("Activar el acceso web");
  });

  it("keeps the exact visible output of notices and counters in both languages", () => {
    expect(translate("en", "settings.webAccess.signInLinkCopiedNotice", { seconds: 30 })).toBe(
      "Sign-in link copied. It works once, for the next 30 seconds. Paste it into a browser's address bar.",
    );
    expect(translate("es-ES", "settings.webAccess.signInLinkCopiedNotice", { seconds: 30 })).toBe(
      "Enlace de inicio de sesión copiado. Funciona una sola vez, durante los próximos 30 segundos. Pégalo en la barra de direcciones de un navegador.",
    );
    expect(translate("en", "settings.webAccess.signedOutBrowsers.one", { count: 1 })).toBe(
      "Signed out 1 browser.",
    );
    expect(translate("en", "settings.webAccess.signedOutBrowsers.many", { count: 3 })).toBe(
      "Signed out 3 browsers.",
    );
    expect(translate("es-ES", "settings.webAccess.signedOutBrowsers.one", { count: 1 })).toBe(
      "Sesión cerrada en 1 navegador.",
    );
    expect(translate("es-ES", "settings.webAccess.signedOutBrowsers.many", { count: 3 })).toBe(
      "Sesión cerrada en 3 navegadores.",
    );
    expect(translate("en", "settings.webAccess.browsersSignedIn.one", { count: 1 })).toBe(
      "1 browser signed in",
    );
    expect(translate("en", "settings.webAccess.browsersSignedIn.many", { count: 2 })).toBe(
      "2 browsers signed in",
    );
    expect(translate("es-ES", "settings.webAccess.browsersSignedIn.many", { count: 2 })).toBe(
      "2 navegadores con sesión iniciada",
    );
    expect(translate("en", "settings.webAccess.connectedClients", { count: 3 })).toBe(
      "3 connected client(s)",
    );
    expect(translate("es-ES", "settings.webAccess.connectedClients", { count: 3 })).toBe(
      "3 cliente(s) conectado(s)",
    );
    expect(translate("en", "settings.webAccess.startedAt", { time: "10:00" })).toBe(
      "Started 10:00",
    );
    expect(translate("es-ES", "settings.webAccess.startedAt", { time: "10:00" })).toBe(
      "Iniciado a las 10:00",
    );
  });

  it("keeps URLs, hosts, ports, commands and headers literal in source and templates", () => {
    const source = readSource("WebAccessSettingsPanel.tsx");
    // Loopback bind host, default port and the access URL built from them stay untouched.
    expect(source).toContain('host: "127.0.0.1"');
    expect(source).toContain("port: 3847");
    expect(source).toContain("http://${config.host}:${config.port}");
    expect(source).toContain("http://127.0.0.1:${config.port}");
    expect(source).toContain("tailscale serve --bg ${config.port}");
    expect(source).toContain("X-Forwarded-Proto: https");
    expect(source).toContain('placeholder="https://my-mac.example.ts.net"');
    expect(source).toContain("useTranslation()");

    // Rich-text templates keep the same markers in both languages.
    for (const language of ["en", "es-ES"] as const) {
      const hint = translate(language, "settings.webAccess.publicOriginHint");
      expect(hint).toContain("{localUrl}");
      expect(hint).toContain("{serveCommand}");
      expect(hint).toContain("{forwardedProto}");
      expect(hint).toContain("{copySignInLink}");
      expect(translate(language, "settings.webAccess.fullAppHint")).toContain("{appPath}");
      expect(translate(language, "settings.webAccess.cliHint")).toContain("{command}");
      const pairing = translate(language, "settings.webAccess.pairingCodeStatus");
      expect(pairing).toContain("{code}");
      expect(pairing).toContain("{time}");
    }
    // Protocol literals inside the hint stay verbatim in Spanish too.
    expect(translate("es-ES", "settings.webAccess.publicOriginHint")).toContain("Host");
  });
});

describe("Lote 25 · WebAccessClient (EN ↔ ES-ES)", () => {
  it("renders the connection form, task forms and empty states in English", async () => {
    await changeLanguage("en");
    const markup = renderToStaticMarkup(createElement(WebAccessClient));
    expect(markup).toContain('lang="en"');
    expect(markup).toContain("CoWork OS Web Access");
    expect(markup).toContain("Browser client for the Web Access REST API.");
    expect(markup).toContain("Access Token");
    expect(markup).toContain('placeholder="Paste Access Token from Settings"');
    expect(markup).toContain(">Connect</button>");
    expect(markup).toContain(">Refresh</button>");
    expect(markup).toContain("Health:");
    expect(markup).toContain("checking...");
    expect(markup).toContain("Status:");
    expect(markup).toContain("Disconnected");
    expect(markup).toContain("Create Task");
    expect(markup).toContain("Workspace");
    expect(markup).toContain("Default workspace");
    expect(markup).toContain("Prompt");
    expect(markup).toContain('placeholder="What should the agent do?"');
    expect(markup).toContain("Task Control");
    expect(markup).toContain("Select task");
    expect(markup).toContain("Load Events");
    expect(markup).toContain("Follow-up Message");
    expect(markup).toContain("Send Message");
    expect(markup).toContain("Tasks (0)");
    expect(markup).toContain("No tasks yet.");
    expect(markup).toContain("Task Events (0)");
  });

  it("switches to es-ES keeping the title draft and the connection state, and back", async () => {
    await changeLanguage("es-ES");
    const spanish = renderToStaticMarkup(createElement(WebAccessClient));
    expect(spanish).toContain('lang="es-ES"');
    expect(spanish).toContain("CoWork OS: Acceso web");
    expect(spanish).toContain("Cliente de navegador para la API REST del acceso web.");
    expect(spanish).toContain("Token de acceso");
    expect(spanish).toContain('placeholder="Pega el token de acceso desde Ajustes"');
    expect(spanish).toContain(">Conectar</button>");
    expect(spanish).toContain(">Actualizar</button>");
    expect(spanish).toContain("Salud:");
    expect(spanish).toContain("comprobando...");
    expect(spanish).toContain("Estado:");
    expect(spanish).toContain("Desconectado");
    expect(spanish).toContain("Crear tarea");
    expect(spanish).toContain("Espacio de trabajo");
    expect(spanish).toContain("Espacio de trabajo predeterminado");
    expect(spanish).toContain("¿Qué debe hacer el agente?");
    expect(spanish).toContain("Control de la tarea");
    expect(spanish).toContain("Selecciona una tarea");
    expect(spanish).toContain("Cargar eventos");
    expect(spanish).toContain("Mensaje de seguimiento");
    expect(spanish).toContain("Enviar mensaje");
    expect(spanish).toContain("Tareas (0)");
    expect(spanish).toContain("Aún no hay tareas.");
    expect(spanish).toContain("Eventos de la tarea (0)");
    expect(spanish).not.toContain("Disconnected");
    expect(spanish).not.toContain("No tasks yet.");
    // The title draft is user data: it stays exactly as entered in both languages.
    expect(spanish).toContain('value="Web Access Task"');

    await changeLanguage("en");
    const english = renderToStaticMarkup(createElement(WebAccessClient));
    expect(english).toContain('lang="en"');
    expect(english).toContain("Disconnected");
    expect(english).toContain('value="Web Access Task"');
    expect(english).not.toContain("Desconectado");
  });

  it("keeps API paths and the request-failed template literal in both languages", () => {
    const source = readSource("WebAccessClient.tsx");
    expect(source).toContain('"/api/health"');
    expect(source).toContain('"/api/workspaces"');
    expect(source).toContain('"/api/tasks"');
    expect(source).toContain("useTranslation()");
    expect(
      translate("en", "settings.webAccess.client.requestFailed", {
        status: 500,
        path: "/api/tasks",
      }),
    ).toBe("Request failed (500) for /api/tasks");
    expect(
      translate("es-ES", "settings.webAccess.client.requestFailed", {
        status: 500,
        path: "/api/tasks",
      }),
    ).toBe("Error en la solicitud (500) para /api/tasks");
    expect(translate("en", "settings.webAccess.client.loadedEvents", { count: 2 })).toBe(
      "Loaded 2 event(s)",
    );
    expect(translate("es-ES", "settings.webAccess.client.loadedEvents", { count: 2 })).toBe(
      "2 evento(s) cargado(s)",
    );
  });
});

describe("Lote 25 · ControlPlaneSettings (EN ↔ ES-ES)", () => {
  it("marks the loading region with lang in both languages", async () => {
    await changeLanguage("en");
    const english = renderToStaticMarkup(createElement(ControlPlaneSettings));
    expect(english).toContain('lang="en"');
    expect(english).toContain("Loading control plane settings...");

    await changeLanguage("es-ES");
    const spanish = renderToStaticMarkup(createElement(ControlPlaneSettings));
    expect(spanish).toContain('lang="es-ES"');
    expect(spanish).toContain("Cargando los ajustes del plano de control...");
    expect(spanish).not.toContain("Loading control plane settings...");
  });

  it("serves the whole remote-access subtab copy in Spanish through the live adapter", async () => {
    await changeLanguage("es-ES");
    const copy = settingsControlPlaneCopy["es-ES"];
    expect(copy.heading).toBe("Plano de control");
    expect(copy.connectionMode).toBe("Modo de conexión");
    expect(copy.localServer).toBe("Servidor local");
    expect(copy.remoteGateway).toBe("Pasarela remota");
    expect(copy.enableControlPlane).toBe("Activar el plano de control");
    expect(copy.startServer).toBe("Iniciar servidor");
    expect(copy.stopServer).toBe("Detener servidor");
    expect(copy.operatorToken).toBe("Token de operador");
    expect(copy.regenerateToken).toBe("Regenerar token");
    expect(copy.remoteAccessTailscale).toBe("Acceso remoto (Tailscale)");
    expect(copy.sshTunnel).toBe("Túnel SSH");
    expect(copy.createTunnel).toBe("Crear túnel");
    expect(copy.disconnectTunnel).toBe("Desconectar túnel");
    expect(copy.trustThisHost).toBe("Confiar en este host");
    expect(copy.connect).toBe("Conectar");
    expect(copy.disconnect).toBe("Desconectar");
    expect(copy.clientsSummary(2, 1)).toBe("2 autenticados, 1 pendientes");
    expect(copy.reconnecting(3)).toBe("Reconectando (intento 3)...");
    expect(copy.errorWithMessage("fallo")).toBe("Error: fallo");

    const en = settingsControlPlaneCopy.en;
    expect(en.heading).toBe("Control Plane");
    expect(en.startServer).toBe("Start Server");
    expect(en.clientsSummary(2, 1)).toBe("2 authenticated, 1 pending");
    expect(en.reconnecting(3)).toBe("Reconnecting (attempt 3)...");
  });

  it("keeps hosts, commands and file names literal in both languages", () => {
    const source = readSource("ControlPlaneSettings.tsx");
    expect(source).toContain("lang={language}");
    expect(source).toContain("ws://127.0.0.1:18789");
    expect(source).toContain("ssh -N -L 18789:127.0.0.1:");
    expect(source).toContain("ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub");
    for (const language of ["en", "es-ES"] as const) {
      expect(translate(language, "settings.security.controlPlane.trustedHostKeyNone")).toContain(
        "known_hosts",
      );
    }
    expect(translate("es-ES", "settings.security.controlPlane.gatewayUrl")).toBe(
      "URL de la pasarela:",
    );
    expect(translate("en", "settings.security.controlPlane.gatewayUrl")).toBe("Gateway URL:");
  });
});
