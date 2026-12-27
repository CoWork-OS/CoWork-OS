import { describe, expect, it } from "vitest";
import {
  builtinAccessProfileKey,
  localizedAccessProfileLabel,
  localizedAccessProfileOptionLabel,
} from "../access-profile-label";

describe("localizedAccessProfileOptionLabel", () => {
  it("translates the built-in profiles in both languages", () => {
    const builtins = [
      { id: "ask_for_approval", en: "Ask for approval", es: "Pedir aprobación" },
      { id: "approve_for_me", en: "Approve for me", es: "Aprobar por mí" },
      { id: "full_access", en: "Full access", es: "Acceso completo" },
    ] as const;
    for (const profile of builtins) {
      expect(localizedAccessProfileOptionLabel("en", profile)).toBe(profile.en);
      expect(localizedAccessProfileOptionLabel("es-ES", profile)).toBe(profile.es);
    }
  });

  it("keeps a custom profile's user-provided label literal in both languages", () => {
    const custom = { id: "custom-1", label: "Read-only reviewer" };
    expect(localizedAccessProfileOptionLabel("en", custom)).toBe("Read-only reviewer");
    expect(localizedAccessProfileOptionLabel("es-ES", custom)).toBe("Read-only reviewer");
  });

  it("falls back to the localized generic label for a custom profile without a label", () => {
    const custom = { id: "custom-2" };
    expect(localizedAccessProfileOptionLabel("en", custom)).toBe("Custom profile");
    expect(localizedAccessProfileOptionLabel("es-ES", custom)).toBe("Perfil personalizado");
  });
});

describe("localizedAccessProfileLabel", () => {
  it("maps built-in ids and falls back for custom or missing ids", () => {
    expect(builtinAccessProfileKey("full_access")).toBe("team.accessProfiles.fullAccess");
    expect(builtinAccessProfileKey("custom-1")).toBeNull();
    expect(localizedAccessProfileLabel("es-ES", "ask_for_approval")).toBe("Pedir aprobación");
    expect(localizedAccessProfileLabel("es-ES", "custom-1")).toBe("Perfil personalizado");
    expect(localizedAccessProfileLabel("es-ES", undefined)).toBe("Pedir aprobación");
  });
});
