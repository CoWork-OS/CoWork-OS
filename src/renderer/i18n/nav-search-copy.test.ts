import { describe, expect, it } from "vitest";
import { appShellCopy } from "./app-shell";
import { translate } from "./catalog";
import { commandMenuCopy } from "./command-menu";
import { sidebarCopy } from "./sidebar";

/** Leaf compare: functions and arrays are leaves; plain objects recurse by key. */
function keyPaths(value: unknown, prefix = ""): string[] {
  if (typeof value === "function" || Array.isArray(value) || value === null) return [prefix];
  if (typeof value === "object") {
    return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) =>
      keyPaths(child, prefix ? `${prefix}.${key}` : key),
    );
  }
  return [prefix];
}

function stringLeaves(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (typeof value === "function") return [];
  if (Array.isArray(value)) return value.flatMap(stringLeaves);
  if (value && typeof value === "object") {
    return Object.values(value as Record<string, unknown>).flatMap(stringLeaves);
  }
  return [];
}

describe("nav-search copy modules", () => {
  it.each([
    ["commandMenuCopy", commandMenuCopy],
    ["sidebarCopy", sidebarCopy],
    ["appShellCopy", appShellCopy],
  ])("%s keeps equivalent keys in en and es-ES", (_name, copy) => {
    expect(keyPaths(copy["es-ES"]).sort()).toEqual(keyPaths(copy.en).sort());
  });

  it.each([
    ["commandMenuCopy", commandMenuCopy],
    ["sidebarCopy", sidebarCopy],
    ["appShellCopy", appShellCopy],
  ])("%s stores Spanish copy normalized to NFC", (_name, copy) => {
    for (const text of stringLeaves(copy["es-ES"])) {
      expect(text.normalize("NFC")).toBe(text);
    }
  });

  it("keeps the confirmed English starting strings verbatim", () => {
    expect(commandMenuCopy.en.dialogLabel).toBe("Command menu");
    expect(commandMenuCopy.en.searchScopeLabel).toBe("Search scope");
    expect(commandMenuCopy.en.placeholderWithFiles).toBe(
      "Search sessions, files, actions, settings and messages",
    );
    expect(commandMenuCopy.en.partialNote).toBe(
      "This folder is very large, so only part of it was searched.",
    );
    expect(commandMenuCopy.en.searchButton.title).toBe(
      "Search sessions, messages, files and commands",
    );
    expect(commandMenuCopy.en.searchButton.ariaLabel).toBe("Search and commands");
    expect(commandMenuCopy.en.searchButton.label).toBe("Search CoWork");
    expect(sidebarCopy.en.search.label).toBe("Search sessions");
    expect(sidebarCopy.en.workspaceMenu.createPermanentWorktree).toBe("Create permanent worktree");
    expect(translate("en", "taskStart.chooseWorkspace")).toBe(
      "Choose a workspace for the new task.",
    );
  });

  it("translates the confirmed starting strings", () => {
    expect(commandMenuCopy["es-ES"].dialogLabel).toBe("Menú de comandos");
    expect(commandMenuCopy["es-ES"].searchScopeLabel).toBe("Ámbito de búsqueda");
    expect(commandMenuCopy["es-ES"].searchButton.label).toBe("Buscar en CoWork");
    expect(sidebarCopy["es-ES"].search.label).toBe("Buscar sesiones");
    expect(sidebarCopy["es-ES"].workspaceMenu.createPermanentWorktree).toBe(
      "Crear worktree permanente",
    );
    expect(translate("es-ES", "taskStart.chooseWorkspace")).toBe(
      "Elige un espacio de trabajo para la nueva tarea.",
    );
  });

  it("maps every date-group key used by the sidebar row model", () => {
    for (const key of [
      "Pinned",
      "Today",
      "Yesterday",
      "Earlier",
      "Previous 7 days",
      "Recent",
      "Projects",
      "Needs you",
    ]) {
      expect(sidebarCopy.en.groupLabels[key]).toBe(key);
      expect(sidebarCopy["es-ES"].groupLabels[key]).toBeTruthy();
    }
  });

  it("maps every activity label produced by the shared helpers", () => {
    for (const key of [
      "Check result",
      "Approval needed",
      "Verifying",
      "Response needed",
      "Resume available",
      "Action needed",
      "Paused",
      "Planning",
      "Running",
      "Queued",
      "Stopping",
      "Needs attention",
      "Waiting",
    ]) {
      expect(sidebarCopy.en.activityLabels[key]).toBe(key);
      expect(sidebarCopy["es-ES"].activityLabels[key]).toBeTruthy();
    }
  });

  it("keeps the title-bar copy verbatim in English and translated in Spanish", () => {
    expect(appShellCopy.en.titleBar.back).toBe("Back");
    expect(appShellCopy.en.titleBar.more).toBe("More");
    expect(appShellCopy.en.titleBar.newOutputs(3)).toBe("3 new outputs");
    expect(appShellCopy["es-ES"].titleBar.back).toBe("Atrás");
    expect(appShellCopy["es-ES"].titleBar.more).toBe("Más");
    expect(appShellCopy["es-ES"].titleBar.newOutputs(1)).toBe("1 salida nueva");
    expect(appShellCopy["es-ES"].titleBar.newOutputs(3)).toBe("3 salidas nuevas");
    expect(appShellCopy["es-ES"].tabs.newTab).toBe("Nueva pestaña");
  });

  it("keeps the resize and workbench handle copy verbatim in English and translated in Spanish", () => {
    expect(appShellCopy.en.resize.sideConversation).toBe("Resize side conversation");
    expect(appShellCopy.en.resize.workbenchSidebar).toBe("Resize workbench sidebar");
    expect(appShellCopy["es-ES"].resize.sideConversation).toBe(
      "Redimensionar la conversación lateral",
    );
    expect(appShellCopy["es-ES"].resize.workbenchSidebar).toBe(
      "Redimensionar la barra lateral del workbench",
    );
    expect(appShellCopy.en.workbench.backToConversation).toBe("Back to conversation");
    expect(appShellCopy["es-ES"].workbench.backToConversation).toBe("Volver a la conversación");
  });

  it("translates the notices chrome in both languages", () => {
    expect(sidebarCopy.en.notices.sectionLabel).toBe("Notifications");
    expect(sidebarCopy.en.notices.toggleLabel).toBe("What’s new");
    expect(sidebarCopy.en.notices.newBadge).toBe("New");
    expect(sidebarCopy.en.notices.defaultCta).toBe("Explore");
    expect(sidebarCopy.en.notices.dismissAria("X")).toBe("Dismiss: X");
    expect(sidebarCopy.en.notices.status(1, 2, "X")).toBe("Notice 1 of 2: X");
    expect(sidebarCopy["es-ES"].notices.sectionLabel).toBe("Notificaciones");
    expect(sidebarCopy["es-ES"].notices.toggleLabel).toBe("Novedades");
    expect(sidebarCopy["es-ES"].notices.newBadge).toBe("Nuevo");
    expect(sidebarCopy["es-ES"].notices.defaultCta).toBe("Explorar");
    expect(sidebarCopy["es-ES"].notices.dismissAria("X")).toBe("Descartar: X");
    expect(sidebarCopy["es-ES"].notices.showDot(2, 3, "X")).toBe("Mostrar aviso 2 de 3: X");
    expect(sidebarCopy["es-ES"].notices.status(1, 2, "X")).toBe("Aviso 1 de 2: X");
  });

  it("pluralizes counts naturally in both languages", () => {
    expect(commandMenuCopy.en.matches(1)).toBe("1 matches");
    expect(commandMenuCopy["es-ES"].matches(1)).toBe("1 coincidencia");
    expect(commandMenuCopy["es-ES"].matches(3)).toBe("3 coincidencias");
    expect(sidebarCopy.en.automated.sessionCount(1)).toBe("1 session");
    expect(sidebarCopy["es-ES"].automated.sessionCount(2)).toBe("2 sesiones");
    expect(sidebarCopy["es-ES"].workLink.moreSessions(1)).toBe("1 sesión más");
    expect(sidebarCopy["es-ES"].workLink.moreSessions(2)).toBe("2 sesiones más");
  });
});
