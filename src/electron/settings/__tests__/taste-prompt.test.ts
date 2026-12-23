import { describe, expect, it } from "vitest";
import { createEmptyTasteProfile, type TasteProfile } from "../../../shared/taste";
import { buildTastePrompt, isTasteAwareSkill } from "../taste-prompt";

function profile(overrides: Partial<TasteProfile> = {}): TasteProfile {
  return { ...createEmptyTasteProfile(1), ...overrides };
}

describe("buildTastePrompt", () => {
  it("is empty when there is nothing to say or the profile is off", () => {
    expect(buildTastePrompt(null, "compact")).toBe("");
    expect(buildTastePrompt(profile(), "compact")).toBe("");
    expect(buildTastePrompt(profile({ vibes: ["minimal"], enabled: false }), "full")).toBe("");
  });

  it("lists picks, summary and references in the compact block", () => {
    const text = buildTastePrompt(
      profile({
        interests: ["websites", "slides"],
        vibes: ["editorial", "warm"],
        summary: "Prefers large serif headlines\nand one accent color.",
        references: [
          {
            id: "a",
            kind: "url",
            label: "example.com",
            url: "https://example.com/",
            note: "the spacing",
            addedAt: 1,
          },
          { id: "b", kind: "image", label: "poster.png", fileName: "x.png", addedAt: 1 },
        ],
      }),
      "compact",
    );
    expect(text).toContain("## The user's taste");
    expect(text).toContain("- Makes: Websites, Slides & decks");
    expect(text).toContain("- Favorite looks: editorial, warm");
    // Newlines in user text are flattened so they can't add prompt structure.
    expect(text).toContain("- In short: Prefers large serif headlines and one accent color.");
    expect(text).toContain("example.com — https://example.com/ (likes: the spacing)");
    expect(text).toContain("Image: poster.png");
    expect(text).not.toContain("browser tools");
  });

  it("tells design skills how to use the references", () => {
    const text = buildTastePrompt(profile({ vibes: ["bold"] }), "full");
    expect(text).toContain("never copy one outright");
    expect(text).toContain("browser tools");
  });
});

describe("isTasteAwareSkill", () => {
  it("matches design skills by id or category", () => {
    expect(isTasteAwareSkill({ id: "frontend-design" })).toBe(true);
    expect(isTasteAwareSkill({ id: "my-skill", category: "Design" })).toBe(true);
    expect(isTasteAwareSkill({ id: "startup-cfo", category: "Business" })).toBe(false);
  });
});
