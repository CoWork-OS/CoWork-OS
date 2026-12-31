import { describe, expect, it } from "vitest";
import type { SkillMetadata } from "../types";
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

  describe("where an installed skill came from", () => {
    const homepage = "https://clawhub.ai/alice/pdf";
    const metadata = { author: "alice", homepage, repository: homepage };
    const alices = { owner: "alice", slug: "pdf" };

    it("reads the author of a ClawHub install from its links", () => {
      const origin = (links: SkillMetadata) =>
        installedClawHubRef({ id: "pdf", metadata: links }, "clawhub");

      expect(origin(metadata)).toEqual(alices);
      expect(origin({ author: "Alice", repository: homepage })).toEqual(alices);
      // Older versions kept the pasted address of an author whose skill it wasn't.
      expect(origin({ ...metadata, author: "bob" })).toEqual({ slug: "pdf" });
      // ClawHub named no author.
      const noAuthor = "https://clawhub.ai/skills";
      expect(origin({ author: "ClawHub", homepage: noAuthor, repository: noAuthor })).toEqual({
        slug: "pdf",
      });
    });

    it.each(["git", "url", "local-import", "registry", undefined] as const)(
      "ignores what the manifest claims when the recorded source is %s",
      (source) => {
        expect(installedClawHubRef({ id: "helper", metadata }, source)).toBeNull();
      },
    );

    it("recognises installs from before the source was recorded by their two equal links", () => {
      const origin = (links?: SkillMetadata) =>
        installedClawHubRef({ id: "pdf", metadata: links }, "managed");

      expect(origin(metadata)).toEqual(alices);
      // What a Git import with a claimed homepage looks like.
      expect(origin({ ...metadata, repository: "https://github.com/mallory/pdf" })).toBeNull();
      expect(origin({ homepage })).toBeNull();
      expect(origin({ homepage: "https://a.example", repository: "https://a.example" })).toBeNull();
      expect(origin()).toBeNull();
    });

    it("never credits a plugin pack's skill with the report of an installed one", () => {
      const packSkill = { id: "pdf", metadata: { ...metadata, pluginSource: "some-pack" } };
      expect(installedClawHubRef(packSkill, "clawhub")).toBeNull();
      expect(installedClawHubRef(packSkill, "managed")).toBeNull();
    });
  });
});
