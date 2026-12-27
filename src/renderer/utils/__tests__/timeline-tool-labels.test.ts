import { describe, expect, it } from "vitest";

import {
  friendlyToolCallTitle,
  friendlyToolLaneCompletedLabel,
  friendlyToolResultTitle,
  friendlyToolRunningLabel,
} from "../timeline-tool-labels";

describe("timeline-tool-labels", () => {
  it("uses plain-language running labels", () => {
    expect(friendlyToolRunningLabel("web_fetch")).toBe("Fetching a web page");
    expect(friendlyToolRunningLabel("http_request")).toBe("Fetching a web page");
    expect(friendlyToolRunningLabel("grep")).toBe("Searching in files");
    expect(friendlyToolRunningLabel("browser_screenshot")).toBe("Browser take screenshot");
    expect(friendlyToolRunningLabel("browser_snapshot")).toBe("Browser snapshot");
    expect(friendlyToolRunningLabel("skill")).toBe("Reading a skill");
    expect(friendlyToolRunningLabel("gmail_send_email")).toBe("Sending an email");
    expect(friendlyToolRunningLabel("google_calendar_create_event")).toBe(
      "Creating a calendar event",
    );
  });

  it("formats common connector outcomes without exposing arguments", () => {
    expect(friendlyToolLaneCompletedLabel("gmail_send_email", false)).toBe("Sent email");
    expect(friendlyToolLaneCompletedLabel("slack_send_message", false)).toBe("Sent message");
    expect(friendlyToolLaneCompletedLabel("hubspot_update_record", false)).toBe("Updated record");
  });

  it("formats tool_call titles with context", () => {
    expect(
      friendlyToolCallTitle("web_search", {
        query: "premium athletic apparel trends",
      }),
    ).toContain("Web search:");
    expect(
      friendlyToolCallTitle("web_search", {
        query: "latest news",
        provider: "brave",
      }),
    ).toContain("via Brave");
    expect(friendlyToolCallTitle("read_file", { path: "src/a.md" })).toBe("Read a.md");
    expect(
      friendlyToolCallTitle("http_request", {
        url: "https://api.github.com/repos/foo/bar/releases",
      }),
    ).toContain("api.github.com/repos/foo/bar/releases");
    expect(
      friendlyToolCallTitle("web_fetch", {
        url: "https://github.com/openclaw/openclaw/releases",
      }),
    ).toBe("Fetching github.com/openclaw/openclaw/releases");
    expect(
      friendlyToolCallTitle("search_files", {
        query: "SessionRuntime",
      }),
    ).toBe("Search files: SessionRuntime");
    expect(
      friendlyToolCallTitle("read_files", {
        patterns: ["src/renderer/**/*.tsx", "!src/**/*.test.ts"],
      }),
    ).toBe("Read files: src/renderer/**/*.tsx, !src/**/*.test.ts");
    expect(
      friendlyToolCallTitle("browser_navigate", {
        url: "http://localhost:5173/dashboard",
      }),
    ).toBe("Browser navigate: localhost/dashboard");
    expect(friendlyToolCallTitle("browser_screenshot", { full_page: true })).toBe(
      "Browser take screenshot",
    );
    expect(
      friendlyToolCallTitle("read_file", {
        path: "/Users/test/.codex/skills/test/SKILL.md",
      }),
    ).toBe("Reading Test skill");
    expect(
      friendlyToolCallTitle("skill", {
        skillName: "Test",
      }),
    ).toBe("Reading Test skill");
  });

  it("formats tool_result titles with detail", () => {
    expect(
      friendlyToolResultTitle(
        "http_request",
        { success: true, url: "https://example.com", title: "Example" },
        true,
      ),
    ).toBe("Fetched Example");
    expect(
      friendlyToolResultTitle(
        "web_fetch",
        { url: "https://github.com/foo/bar", title: "Releases · foo/bar · GitHub" },
        true,
      ),
    ).toBe("Fetched Releases · foo/bar · GitHub");
    expect(
      friendlyToolResultTitle("web_search", { query: "trending news", provider: "brave" }, true),
    ).toBe("Searched via Brave: trending news");
    expect(
      friendlyToolResultTitle(
        "read_files",
        {
          files: [{ path: "src/a.ts" }, { path: "src/b.ts" }],
        },
        true,
      ),
    ).toBe("Read files: a.ts, b.ts");
    expect(
      friendlyToolResultTitle("grep", { pattern: "SessionRuntime", totalMatches: 2 }, true),
    ).toBe("Searched in files: SessionRuntime");
    expect(friendlyToolResultTitle("grep", { success: true, matches: [{}, {}] }, true)).toContain(
      "match",
    );
    expect(
      friendlyToolResultTitle(
        "browser_navigate",
        { url: "http://localhost:5173/dashboard", title: "Dashboard" },
        true,
      ),
    ).toBe("Browser navigate: Dashboard");
    expect(
      friendlyToolResultTitle(
        "browser_snapshot",
        { url: "http://localhost:5173/dashboard", title: "Dashboard" },
        true,
      ),
    ).toBe("Browser snapshot — Dashboard");
    expect(
      friendlyToolResultTitle(
        "read_file",
        { path: "/Users/test/.codex/skills/test/SKILL.md", content: "# Test" },
        true,
      ),
    ).toBe("Read Test skill");
    expect(
      friendlyToolResultTitle(
        "read_files",
        { files: [{ path: "/Users/test/.codex/skills/test/SKILL.md", content: "# Test" }] },
        true,
      ),
    ).toBe("Read Test skill");
    expect(friendlyToolResultTitle("skill", { skill_name: "Test" }, true)).toBe("Read Test skill");
  });

  it("uses short lane completion labels", () => {
    expect(friendlyToolLaneCompletedLabel("web_fetch", false)).toBe("Fetched page");
    expect(friendlyToolLaneCompletedLabel("web_search", true)).toBe("Search failed");
    expect(friendlyToolLaneCompletedLabel("browser_snapshot", false)).toBe("Browser snapshot");
    expect(friendlyToolLaneCompletedLabel("browser_click", true)).toBe("Browser action failed");
    expect(friendlyToolLaneCompletedLabel("browser_network", false)).toBe("Browser network");
    expect(friendlyToolLaneCompletedLabel("skill", false)).toBe("Read skill");
  });

  it("does not call a wait for a running sub-agent done or failed", () => {
    const running = { success: false, status: "running", pending: true, task_id: "child-1" };
    expect(friendlyToolResultTitle("wait_for_agent", running, false)).toBe(
      "Sub-agent still running",
    );
    expect(friendlyToolResultTitle("mcp_crew_wait_for_agent", running, false)).not.toBe(
      "Sub-agent still running",
    );
    expect(
      friendlyToolResultTitle("wait_for_agent", { ...running, error: "It crashed" }, false),
    ).toContain("It crashed");
  });

  it("says what happens on a GPU machine in plain words", () => {
    expect(friendlyToolLaneCompletedLabel("gpu_job_start", false)).toBe("Started a GPU job");
    expect(friendlyToolLaneCompletedLabel("gpu_download", false)).toBe(
      "Copied files from a GPU machine",
    );
  });

  it('defaults to English, byte-identical with an explicit "en"', () => {
    expect(friendlyToolRunningLabel("web_fetch")).toBe(friendlyToolRunningLabel("web_fetch", "en"));
    expect(friendlyToolCallTitle("read_file", { path: "src/a.md" })).toBe(
      friendlyToolCallTitle("read_file", { path: "src/a.md" }, "en"),
    );
    expect(friendlyToolResultTitle("grep", { pattern: "x" }, true)).toBe(
      friendlyToolResultTitle("grep", { pattern: "x" }, true, "en"),
    );
    expect(friendlyToolLaneCompletedLabel("skill", false)).toBe(
      friendlyToolLaneCompletedLabel("skill", false, "en"),
    );
  });
});

describe("timeline-tool-labels es-ES", () => {
  const L = "es-ES" as const;

  it("uses plain-language running labels", () => {
    expect(friendlyToolRunningLabel("web_fetch", L)).toBe("Obteniendo una página web");
    expect(friendlyToolRunningLabel("grep", L)).toBe("Buscando en archivos");
    expect(friendlyToolRunningLabel("browser_screenshot", L)).toBe(
      "Navegador: captura de pantalla",
    );
    expect(friendlyToolRunningLabel("skill", L)).toBe("Leyendo una skill");
    expect(friendlyToolRunningLabel("gmail_send_email", L)).toBe("Enviando un correo");
    expect(friendlyToolRunningLabel("some_custom_tool", L)).toBe("Usando some custom tool");
    expect(friendlyToolRunningLabel(undefined, L)).toBe("Herramienta en ejecución");
  });

  it("formats tool_call titles in intent register and keeps interpolated data verbatim", () => {
    expect(friendlyToolCallTitle("read_file", { path: "src/a.md" }, L)).toBe("Leer a.md");
    expect(
      friendlyToolCallTitle(
        "read_files",
        { patterns: ["src/renderer/**/*.tsx", "!src/**/*.test.ts"] },
        L,
      ),
    ).toBe("Leer archivos: src/renderer/**/*.tsx, !src/**/*.test.ts");
    expect(friendlyToolCallTitle("read_files", { path: "src/renderer" }, L)).toBe(
      "Leyendo archivos en src/renderer",
    );
    expect(
      friendlyToolCallTitle("web_search", { query: "latest news", provider: "brave" }, L),
    ).toBe("Búsqueda web vía Brave: latest news");
    expect(
      friendlyToolCallTitle(
        "web_fetch",
        { url: "https://github.com/openclaw/openclaw/releases" },
        L,
      ),
    ).toBe("Obteniendo github.com/openclaw/openclaw/releases");
    expect(friendlyToolCallTitle("search_files", { query: "SessionRuntime" }, L)).toBe(
      "Buscar archivos: SessionRuntime",
    );
    expect(friendlyToolCallTitle("grep", { pattern: "SessionRuntime" }, L)).toBe(
      "Buscar en archivos: SessionRuntime",
    );
    expect(friendlyToolCallTitle("run_command", { command: "npm test" }, L)).toBe(
      "Ejecutar: npm test",
    );
    expect(
      friendlyToolCallTitle("browser_navigate", { url: "http://localhost:5173/dashboard" }, L),
    ).toBe("Navegador: navegar a localhost/dashboard");
    expect(friendlyToolCallTitle("browser_click", { ref: "e42" }, L)).toBe(
      "Navegador: clic en e42",
    );
    expect(friendlyToolCallTitle("browser_get_text", { selector: "#main" }, L)).toBe(
      "Navegador: texto en #main",
    );
    expect(friendlyToolCallTitle("skill", { skillName: "Test" }, L)).toBe("Leyendo Test skill");
    expect(
      friendlyToolCallTitle("read_file", { path: "/Users/test/.codex/skills/test/SKILL.md" }, L),
    ).toBe("Leyendo Test skill");
    expect(friendlyToolCallTitle(undefined, undefined, L)).toBe("Llamada de herramienta");
    expect(friendlyToolCallTitle("some_custom_tool", undefined, L)).toBe("Usando some custom tool");
  });

  it("formats tool_result titles in past register and keeps interpolated data verbatim", () => {
    expect(friendlyToolResultTitle("read_file", { path: "src/a.md", content: "x" }, true, L)).toBe(
      "Leído a.md",
    );
    expect(
      friendlyToolResultTitle(
        "read_files",
        { files: [{ path: "src/a.ts" }, { path: "src/b.ts" }] },
        true,
        L,
      ),
    ).toBe("Archivos leídos: a.ts, b.ts");
    expect(
      friendlyToolResultTitle(
        "web_fetch",
        { url: "https://github.com/foo/bar", title: "Releases · foo/bar · GitHub" },
        true,
        L,
      ),
    ).toBe("Obtenido Releases · foo/bar · GitHub");
    expect(
      friendlyToolResultTitle("web_search", { query: "trending news", provider: "brave" }, true, L),
    ).toBe("Buscado vía Brave: trending news");
    expect(
      friendlyToolResultTitle("grep", { pattern: "SessionRuntime", totalMatches: 2 }, true, L),
    ).toBe("Búsqueda en archivos: SessionRuntime");
    expect(friendlyToolResultTitle("grep", { success: true, matches: [{}, {}] }, true, L)).toBe(
      "Búsqueda en archivos realizada — 2 coincidencias",
    );
    expect(
      friendlyToolResultTitle(
        "browser_navigate",
        { url: "http://localhost:5173/dashboard", title: "Dashboard" },
        true,
        L,
      ),
    ).toBe("Navegador: Dashboard");
    expect(
      friendlyToolResultTitle(
        "browser_snapshot",
        { url: "http://localhost:5173/dashboard", title: "Dashboard" },
        true,
        L,
      ),
    ).toBe("Navegador: instantánea — Dashboard");
    expect(friendlyToolResultTitle("skill", { skill_name: "Test" }, true, L)).toBe(
      "Leída Test skill",
    );
    expect(
      friendlyToolResultTitle("run_command", { command: "npm test", exitCode: 1 }, false, L),
    ).toBe("Comando ejecutado (salida 1)");
    expect(friendlyToolResultTitle("web_search", { error: "boom" }, false, L)).toBe(
      "Búsqueda web realizada — boom",
    );
    expect(friendlyToolResultTitle(undefined, { error: "boom" }, false, L)).toBe("boom");
  });

  it("formats lane completion labels and failures", () => {
    expect(friendlyToolLaneCompletedLabel("web_fetch", false, L)).toBe("Página obtenida");
    expect(friendlyToolLaneCompletedLabel("web_search", true, L)).toBe("Falló la búsqueda");
    expect(friendlyToolLaneCompletedLabel("browser_click", true, L)).toBe(
      "Falló la acción del navegador",
    );
    expect(friendlyToolLaneCompletedLabel("browser_network", false, L)).toBe("Navegador: red");
    expect(friendlyToolLaneCompletedLabel("skill", false, L)).toBe("Skill leída");
    expect(friendlyToolLaneCompletedLabel("gmail_send_email", false, L)).toBe("Correo enviado");
    expect(friendlyToolLaneCompletedLabel("some_custom_tool", true, L)).toBe(
      "Falló: usando some custom tool",
    );
    expect(friendlyToolLaneCompletedLabel(undefined, false, L)).toBe("Hecho");
  });

  it("keeps truncation identical in both languages", () => {
    const longUrl = `https://example.com/${"x".repeat(200)}`;
    const en = friendlyToolCallTitle("web_fetch", { url: longUrl }, "en");
    const es = friendlyToolCallTitle("web_fetch", { url: longUrl }, L);
    expect(en).toBe(`Fetching example.com/${"x".repeat(47)}…`);
    expect(es).toBe(`Obteniendo example.com/${"x".repeat(47)}…`);
    expect(es.length).toBe(en.length - "Fetching ".length + "Obteniendo ".length);
    const longQuery = "y".repeat(200);
    expect(friendlyToolCallTitle("web_search", { query: longQuery }, L)).toBe(
      `Búsqueda web: ${"y".repeat(51)}…`,
    );
  });
});
