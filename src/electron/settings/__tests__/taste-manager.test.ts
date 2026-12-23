import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../database/SecureSettingsRepository", () => ({
  SecureSettingsRepository: { isInitialized: () => false },
}));

import { tasteSignature, type TasteProfile } from "../../../shared/taste";
import { TasteManager, normalizeStoredTasteProfile } from "../taste-manager";

let tmp: string;
let stored: Partial<TasteProfile> | undefined;
let ids: number;

function manager() {
  return new TasteManager({
    store: {
      load: () => stored,
      save: (profile) => {
        stored = JSON.parse(JSON.stringify(profile));
      },
    },
    refsDir: () => path.join(tmp, "refs"),
    images: { thumbnail: (file) => `thumb:${path.basename(file)}` },
    now: () => 100,
    createId: () => `00000000-0000-0000-0000-${String(++ids).padStart(12, "0")}`,
  });
}

function writeImage(name: string, bytes = 10): string {
  const file = path.join(tmp, name);
  fs.writeFileSync(file, Buffer.alloc(bytes, 1));
  return file;
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "taste-"));
  stored = undefined;
  ids = 0;
});

afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe("TasteManager", () => {
  it("starts empty and saves picks and links", () => {
    const m = manager();
    expect(m.load().references).toEqual([]);
    const view = m.update({
      interests: ["websites", "websites", "nope" as never],
      vibes: ["minimal"],
      references: [
        { kind: "url", url: "https://example.com", note: "  the grid  " },
        { kind: "url", url: "javascript:alert(1)" },
      ],
    });
    expect(view.profile.interests).toEqual(["websites"]);
    expect(view.profile.references).toHaveLength(1);
    expect(view.profile.references[0]).toMatchObject({
      kind: "url",
      url: "https://example.com",
      label: "https://example.com",
      note: "the grid",
    });
    expect(stored?.vibes).toEqual(["minimal"]);
  });

  it("copies picked images and skips what it can't take", () => {
    const m = manager();
    const result = m.addImageFiles([
      writeImage("shot.png"),
      writeImage("notes.txt"),
      path.join(tmp, "missing.jpg"),
    ]);
    expect(result.added).toBe(1);
    expect(result.skipped.map((s) => s.name)).toEqual(["notes.txt", "missing.jpg"]);
    const ref = result.view.profile.references[0]!;
    expect(ref).toMatchObject({ kind: "image", label: "shot.png" });
    expect(fs.existsSync(path.join(tmp, "refs", ref.fileName!))).toBe(true);
    expect(result.view.thumbnails[ref.id]).toBe(`thumb:${ref.fileName}`);
  });

  it("never lets the renderer invent an image reference, and deletes removed ones", () => {
    const m = manager();
    const { view } = m.addImageFiles([writeImage("a.webp")]);
    const image = view.profile.references[0]!;
    const next = m.update({
      references: [
        { id: "made-up", kind: "image", label: "x" },
        { id: image.id, kind: "image", note: "colors" },
      ],
    });
    expect(next.profile.references).toEqual([{ ...image, note: "colors" }]);

    m.update({ references: [] });
    expect(fs.existsSync(path.join(tmp, "refs", image.fileName!))).toBe(false);
  });

  it("keeps a written summary current and marks it stale after changes", () => {
    const m = manager();
    m.update({ vibes: ["bold"], summary: "Loud color." });
    expect(m.load().summarySignature).toBe(tasteSignature(m.load()));
    m.update({ vibes: ["bold", "retro"] });
    expect(m.load().summarySignature).not.toBe(tasteSignature(m.load()));
    m.update({ summary: "" });
    expect(m.load().summary).toBeUndefined();
  });

  it("returns an empty prompt when storage is broken", () => {
    const m = new TasteManager({
      store: {
        load: () => {
          throw new Error("locked");
        },
        save: () => {},
      },
      refsDir: () => tmp,
      images: { thumbnail: () => null },
    });
    expect(m.getPrompt("compact")).toBe("");
  });
});

describe("normalizeStoredTasteProfile", () => {
  it("drops image references whose stored name could escape the folder", () => {
    const profile = normalizeStoredTasteProfile(
      {
        references: [
          { id: "1", kind: "image", label: "x", fileName: "../../etc/passwd", addedAt: 1 },
          {
            id: "2",
            kind: "image",
            label: "ok",
            fileName: "00000000-0000-0000-0000-000000000001.png",
            addedAt: 1,
          },
        ],
      },
      5,
    );
    expect(profile.references.map((ref) => ref.id)).toEqual(["2"]);
  });
});
