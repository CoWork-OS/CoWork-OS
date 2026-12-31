import { describe, expect, it } from "vitest";
import {
  appCardExplanation,
  appCardTitle,
  appCardWarning,
  normalizeApprovalAppCard,
} from "../approval-app-card";

describe("app cards", () => {
  it("says what each level lets CoWork do", () => {
    const open = normalizeApprovalAppCard({ name: "TextEdit", level: "open" })!;
    expect(appCardTitle(open)).toBe("CoWork OS wants to open TextEdit");
    expect(appCardExplanation(open)).toContain("doesn't let CoWork OS click or type");
    const control = normalizeApprovalAppCard({
      name: "Terminal",
      bundleId: "com.apple.Terminal",
      level: "background",
      sensitive: "commands",
    })!;
    expect(appCardTitle(control)).toBe("CoWork OS wants to use Terminal");
    expect(appCardExplanation(control)).toContain("until this task ends");
    expect(appCardWarning(control)).toContain("run commands");
  });

  it("drops invisible characters that could make one app's name read as another's", () => {
    const card = normalizeApprovalAppCard({
      name: "Text\u202eEdit\u200b\n\u0007 App",
      level: "open",
    })!;
    expect(card.name).toBe("TextEdit App");
  });

  it("refuses unknown levels and nameless apps, and drops fields it does not know", () => {
    for (const value of [
      null,
      { level: "open" },
      { name: "\u200b", level: "open" },
      { name: "A", level: "everything" },
      { name: "A", level: "toString" },
    ])
      expect(normalizeApprovalAppCard(value)).toBeUndefined();
    expect(
      normalizeApprovalAppCard({
        name: "A",
        level: "open",
        bundleId: '" || true',
        sensitive: "constructor",
        extra: 1,
      }),
    ).toEqual({ name: "A", level: "open" });
  });
});
