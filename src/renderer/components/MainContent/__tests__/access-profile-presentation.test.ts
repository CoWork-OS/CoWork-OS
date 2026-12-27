import { describe, expect, it } from "vitest";
import {
  BUILTIN_ACCESS_PROFILES,
  type AccessProfileDefinition,
} from "../../../../shared/access-profiles";
import { translate } from "../../../i18n/catalog";
import {
  getAccessProfilePresentation,
  getUnavailableAccessProfileNotice,
  resolveSelectedAccessProfile,
} from "../access-profile-presentation";

const unavailableCopy = {
  label: translate("es-ES", "conversation.accessProfile.unavailableLabel"),
  description: translate("es-ES", "conversation.accessProfile.unavailableDescription"),
};

describe("getAccessProfilePresentation", () => {
  it("explains that on-request profiles ask inline in the default runtime", () => {
    const profile = BUILTIN_ACCESS_PROFILES[0];
    const presentation = getAccessProfilePresentation(profile, false);
    expect(presentation.label).toBe(profile.label);
    expect(presentation.label).not.toContain("prompts off");
    expect(presentation.description).toContain(profile.description);
    expect(presentation.description).toContain("Deny / Allow once");
    expect(presentation.description).not.toContain("blocked");
    expect(presentation.notice).toBeNull();
  });

  it("keeps the configured profile copy when prompts are available", () => {
    const profile = BUILTIN_ACCESS_PROFILES[0];
    expect(getAccessProfilePresentation(profile, true)).toEqual({
      label: profile.label,
      description: profile.description,
      notice: null,
    });
  });

  it("does not report the prompt limitation while runtime support is still unknown", () => {
    expect(getAccessProfilePresentation(BUILTIN_ACCESS_PROFILES[0], null).notice).toBeNull();
  });

  it("does not imply approval is needed for full access", () => {
    const profile = BUILTIN_ACCESS_PROFILES[2];
    expect(getAccessProfilePresentation(profile, false).label).toBe("Full access");
  });

  it("localizes built-in profile labels and descriptions in es-ES while keeping custom copy literal", () => {
    const builtin = getAccessProfilePresentation(BUILTIN_ACCESS_PROFILES[0], true, "es-ES");
    expect(builtin.label).toBe(translate("es-ES", "team.accessProfiles.askForApproval"));
    expect(builtin.description).toBe(
      translate("es-ES", "team.accessProfiles.askForApproval.description"),
    );

    const customProfile: AccessProfileDefinition = {
      id: "custom-profile",
      label: "Lab profile",
      description: "Custom description kept verbatim.",
      sandbox: "workspace-write",
      approval: "on-request",
      reviewer: "user",
      network: "on-request",
    };
    const custom = getAccessProfilePresentation(customProfile, true, "es-ES");
    expect(custom.label).toBe("Lab profile");
    expect(custom.description).toBe("Custom description kept verbatim.");
  });
});

describe("selected access profile availability", () => {
  it("keeps a valid custom profile whose name matches the unavailable fallback", () => {
    const profile: AccessProfileDefinition = {
      id: "custom-same-label",
      label: unavailableCopy.label,
      description: "Custom profile that intentionally shares the fallback name.",
      sandbox: "workspace-write",
      approval: "on-request",
      reviewer: "user",
      network: "on-request",
    };
    const resolved = resolveSelectedAccessProfile(profile.id, [profile], unavailableCopy);
    expect(resolved.available).toBe(true);
    expect(resolved.profile).toBe(profile);
    expect(resolved.profile.label).toBe(
      translate("es-ES", "conversation.accessProfile.unavailableLabel"),
    );
    expect(
      getUnavailableAccessProfileNotice(resolved.profile.id, resolved.available, "es-ES"),
    ).toBeNull();
  });

  it("shows the translated paused notice only when the selected ID is missing", () => {
    const resolved = resolveSelectedAccessProfile("missing-profile", [], unavailableCopy);
    expect(resolved.available).toBe(false);
    expect(resolved.profile).toMatchObject({
      id: "missing-profile",
      label: translate("es-ES", "conversation.accessProfile.unavailableLabel"),
      sandbox: "read-only",
      approval: "on-request",
      shellAccess: false,
    });
    expect(
      getUnavailableAccessProfileNotice(resolved.profile.id, resolved.available, "es-ES"),
    ).toBe(translate("es-ES", "conversation.accessProfile.unavailableNotice"));
    expect(
      getUnavailableAccessProfileNotice(resolved.profile.id, resolved.available, "es-ES"),
    ).toBe(
      "Este perfil de acceso no está disponible; la ejecución seguirá en pausa hasta que elijas un perfil válido.",
    );
  });
});
