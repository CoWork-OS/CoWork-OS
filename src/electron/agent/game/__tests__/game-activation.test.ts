import { describe, expect, it } from "vitest";
import type { GameTextClassification } from "../../../../shared/game-task-signals";
import type { TaskDomain } from "../../../../shared/types";
import {
  GAME_ACTIVATION_OFF,
  gameTextHintsWeb,
  resolveGameActivation,
  upgradeGameActivation,
  type GameActivationInput,
} from "../game-activation";
import type { GameWorkspaceProbe } from "../game-workspace-signals";

function probe(overrides: Partial<GameWorkspaceProbe> = {}): GameWorkspaceProbe {
  return {
    marker: "none",
    briefPresent: false,
    rootGuidePresent: false,
    hasRootHtml: false,
    rootEntryCount: 20,
    ...overrides,
  };
}

function text(signal: GameTextClassification["signal"]): GameTextClassification {
  return { signal, matches: signal === "none" || signal === "negative" ? [] : ["x"] };
}

function input(overrides: Partial<GameActivationInput> = {}): GameActivationInput {
  return {
    text: text("none"),
    skillApplied: false,
    probe: probe(),
    domain: "code",
    companionMode: false,
    textHintsWeb: false,
    ...overrides,
  };
}

describe("resolveGameActivation", () => {
  it.each<[TaskDomain, string]>([
    ["code", "full"],
    ["auto", "full"],
    ["general", "full"],
    ["operations", "full"],
    ["media", "labels"],
    ["writing", "facts"],
    ["research", "facts"],
  ])("strong text in %s gives %s", (domain, tier) => {
    const result = resolveGameActivation(input({ text: text("strong"), domain }));
    expect(result.active).toBe(true);
    expect(result.tier).toBe(tier);
    expect(result.reasons).toContain("text:strong");
  });

  it("is off for weak text alone", () => {
    expect(resolveGameActivation(input({ text: text("weak") }))).toMatchObject({
      active: false,
      tier: "off",
    });
  });

  it("is full for weak text with a brief or an engine marker", () => {
    expect(
      resolveGameActivation(input({ text: text("weak"), probe: probe({ briefPresent: true }) }))
        .tier,
    ).toBe("full");
    expect(
      resolveGameActivation(
        input({ text: text("weak"), domain: "general", probe: probe({ marker: "native" }) }),
      ).tier,
    ).toBe("full");
    expect(
      resolveGameActivation(
        input({ text: text("weak"), domain: "general", probe: probe({ marker: "web" }) }),
      ).tier,
    ).toBe("full");
  });

  it("is full for a brief and a code task", () => {
    const result = resolveGameActivation(input({ probe: probe({ briefPresent: true }) }));
    expect(result.tier).toBe("full");
    expect(result.briefPresent).toBe(true);
  });

  it("is off for a brief and a writing task without game text", () => {
    expect(
      resolveGameActivation(input({ domain: "writing", probe: probe({ briefPresent: true }) }))
        .tier,
    ).toBe("off");
  });

  it("is off for a brief when the text uses game in another sense", () => {
    expect(
      resolveGameActivation(input({ text: text("negative"), probe: probe({ briefPresent: true }) }))
        .tier,
    ).toBe("off");
  });

  it("is off for a weak marker (three) with a code task", () => {
    expect(resolveGameActivation(input({ probe: probe({ marker: "weak" }) })).tier).toBe("off");
  });

  it("is full for an engine marker with a code task, but not for other domains alone", () => {
    expect(
      resolveGameActivation(input({ probe: probe({ marker: "native", engine: "Godot" }) })),
    ).toMatchObject({ tier: "full", surface: "native", engine: "Godot" });
    expect(
      resolveGameActivation(input({ domain: "general", probe: probe({ marker: "native" }) })).tier,
    ).toBe("off");
  });

  it("is full when the game-md skill is applied", () => {
    const result = resolveGameActivation(input({ skillApplied: true, domain: "general" }));
    expect(result.tier).toBe("full");
    expect(result.reasons).toContain("skill:game-md");
  });

  it("is off in companion mode, whatever else holds", () => {
    expect(
      resolveGameActivation(
        input({
          companionMode: true,
          skillApplied: true,
          text: text("strong"),
          probe: probe({ briefPresent: true, marker: "native" }),
        }),
      ),
    ).toMatchObject({ active: false, tier: "off" });
  });

  it("is off for a root GAME.md alone", () => {
    expect(resolveGameActivation(input({ probe: probe({ rootGuidePresent: true }) })).tier).toBe(
      "off",
    );
  });

  it("picks the surface from the marker, root HTML, a small root or the text", () => {
    const strong = text("strong");
    expect(resolveGameActivation(input({ text: strong })).surface).toBe("unknown");
    expect(
      resolveGameActivation(input({ text: strong, probe: probe({ marker: "web" }) })).surface,
    ).toBe("web");
    expect(
      resolveGameActivation(input({ text: strong, probe: probe({ hasRootHtml: true }) })).surface,
    ).toBe("web");
    expect(
      resolveGameActivation(input({ text: strong, probe: probe({ rootEntryCount: 2 }) })).surface,
    ).toBe("web");
    expect(resolveGameActivation(input({ text: strong, textHintsWeb: true })).surface).toBe("web");
    expect(
      resolveGameActivation(
        input({ text: strong, textHintsWeb: true, probe: probe({ marker: "native" }) }),
      ).surface,
    ).toBe("native");
  });
});

describe("upgradeGameActivation", () => {
  const off = resolveGameActivation(input());
  const facts = resolveGameActivation(input({ text: text("strong"), domain: "writing" }));
  const full = resolveGameActivation(input({ skillApplied: true }));

  it("never downgrades", () => {
    expect(upgradeGameActivation(full, off).tier).toBe("full");
    expect(upgradeGameActivation(full, facts).tier).toBe("full");
    expect(upgradeGameActivation(facts, off).tier).toBe("facts");
  });

  it("raises to the more active result and unions the reasons", () => {
    const raised = upgradeGameActivation(facts, full);
    expect(raised.tier).toBe("full");
    expect(raised.active).toBe(true);
    expect(raised.reasons).toEqual(expect.arrayContaining(["text:strong", "skill:game-md"]));
  });

  it("raises from the off constant", () => {
    expect(upgradeGameActivation({ ...GAME_ACTIVATION_OFF }, full).tier).toBe("full");
  });
});

describe("gameTextHintsWeb", () => {
  it("spots browser words", () => {
    expect(gameTextHintsWeb("make an HTML canvas game")).toBe(true);
    expect(gameTextHintsWeb("make a Godot game")).toBe(false);
  });
});
