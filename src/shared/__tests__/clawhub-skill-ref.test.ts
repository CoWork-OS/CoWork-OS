import { describe, expect, it } from "vitest";
import { installedClawHubRef, parseClawHubSkillRef, skillEntryKey } from "../clawhub-skill-ref";

describe("ClawHub skill references", () => {
  it.each([
    ["pdf", { slug: "pdf" }],
    ["Self Improving", { slug: "self-improving" }],
    ["ci/cd", { slug: "ci-cd" }],
    ["clawhub:pdf", { slug: "pdf" }],
    ["https://clawhub.ai/pdf", { slug: "pdf" }],
    ["https://www.clawhub.ai/Alice/pdf/", { owner: "alice", slug: "pdf" }],
    ["https://clawhub.ai/alice/skills/pdf?tab=files", { owner: "alice", slug: "pdf" }],
    ["https://clawhub.ai/alice/plugins/pdf", null],
    ["https://clawhub.ai/skills/pdf", null],
    ["https://clawhub.ai.example.com/alice/pdf", null],
    ["https://clawhub.ai/%E0%A4%A/pdf", null],
  ])("reads %s", (input, expected) => {
    expect(parseClawHubSkillRef(input)).toEqual(expected);
  });

  it("gives the skills of two authors different keys, and other skills their id", () => {
    expect(skillEntryKey({ id: "pdf", source: "clawhub", ownerHandle: "alice" })).toBe(
      "clawhub:alice/pdf",
    );
    expect(skillEntryKey({ id: "pdf", source: "clawhub" })).toBe("clawhub:pdf");
    expect(skillEntryKey({ id: "pdf", source: "cowork" })).toBe("pdf");
  });

  it("reads an installed skill's author from its links only", () => {
    const repository = "https://clawhub.ai/alice/pdf";
    expect(installedClawHubRef({ homepage: "https://example.com/pdf", repository })).toEqual({
      owner: "alice",
      slug: "pdf",
    });
    expect(installedClawHubRef({ author: "Alice", repository })?.owner).toBe("alice");
    // Older versions kept the pasted address of an author whose skill it wasn't.
    expect(installedClawHubRef({ author: "bob", repository })).toEqual({ slug: "pdf" });
    expect(installedClawHubRef({ homepage: "pdf" })).toBeNull();
    expect(installedClawHubRef()).toBeNull();
  });
});
