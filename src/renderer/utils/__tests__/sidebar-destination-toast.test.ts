import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { getSidebarDestination } from "../../components/sidebar/sidebar-destinations";
import { buildSidebarDestinationUnavailableToast } from "../sidebar-destination-toast";

const appPath = fileURLToPath(new URL("../../App.tsx", import.meta.url));
const railPath = fileURLToPath(
  new URL("../../components/sidebar/SidebarRail.tsx", import.meta.url),
);

describe("sidebar destination unavailable toast", () => {
  it("uses the localized name of a real registry destination in es-ES (Library)", () => {
    const library = getSidebarDestination("library");
    expect(library.label).toBe("Library");
    const toast = buildSidebarDestinationUnavailableToast(library, "es-ES");
    expect(toast.id).toBe("sidebar-destination-unavailable");
    expect(toast.type).toBe("info");
    expect(toast.title).toBe("Biblioteca no está disponible");
    expect(toast.message).toBe(
      "Biblioteca requiere un servicio anfitrión que no está disponible en esta sesión.",
    );
    expect(toast.language).toBe("es-ES");
    expect(toast.messageLanguage).toBe("es-ES");
  });

  it("keeps the English destination name verbatim in en", () => {
    const library = getSidebarDestination("library");
    const toast = buildSidebarDestinationUnavailableToast(library, "en");
    expect(toast.title).toBe("Library is unavailable");
    expect(toast.message).toBe(
      "Library requires a host service that is unavailable in this session.",
    );
    expect(toast.language).toBe("en");
    expect(toast.messageLanguage).toBe("en");
  });

  it("localizes the rail Settings button in both languages", () => {
    const es = buildSidebarDestinationUnavailableToast("settings", "es-ES");
    expect(es.title).toBe("Ajustes no está disponible");
    expect(es.message).toBe(
      "Ajustes requiere un servicio anfitrión que no está disponible en esta sesión.",
    );
    const en = buildSidebarDestinationUnavailableToast("settings", "en");
    expect(en.title).toBe("Settings is unavailable");
    expect(en.message).toBe(
      "Settings requires a host service that is unavailable in this session.",
    );
  });

  it("covers another renamed destination (Home -> Inicio)", () => {
    const toast = buildSidebarDestinationUnavailableToast(getSidebarDestination("home"), "es-ES");
    expect(toast.title).toBe("Inicio no está disponible");
  });

  it("wires the real App.tsx call sites to pass the destination, not an English label", () => {
    const source = readFileSync(appPath, "utf8");
    expect(source).toContain("notifySidebarDestinationUnavailable(destination);");
    expect(source).toContain('notifySidebarDestinationUnavailable("settings");');
    expect(source).not.toContain("notifySidebarDestinationUnavailable(destination.label)");
    expect(source).not.toContain('notifySidebarDestinationUnavailable("Settings")');
    // The name is resolved with the active language at emit time, inside the toast builder.
    expect(source).toContain("buildSidebarDestinationUnavailableToast(target, getLanguage())");
  });

  it("shares the SidebarRail name resolver, so the toast matches what the rail shows", () => {
    const rail = readFileSync(railPath, "utf8");
    expect(rail).toContain("sidebarDestinationLabel(destination, language)");
    expect(rail).not.toContain("sidebarDestinationLabelsEs[");
  });
});
