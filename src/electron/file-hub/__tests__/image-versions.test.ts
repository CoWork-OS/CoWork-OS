import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { listImageVersions } from "../image-versions";
import {
  buildImageEditRequest,
  buildImagePinAnnotations,
  imageVersionOf,
  nextImageVersionName,
  usableImagePins,
} from "../../../shared/image-versions";

let root: string;

beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "cowork-image-versions-")));
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe("image version names", () => {
  it("reads the family and version of a file name", () => {
    expect(imageVersionOf("poster.png")).toEqual({ stem: "poster", version: 1 });
    expect(imageVersionOf("poster-v3.webp")).toEqual({ stem: "poster", version: 3 });
    expect(imageVersionOf("my.photo-v2.JPG")).toEqual({ stem: "my.photo", version: 2 });
    expect(imageVersionOf("notes.md")).toBeNull();
    expect(nextImageVersionName("poster", [{ version: 1 }, { version: 3 }])).toBe("poster-v4");
    expect(nextImageVersionName("poster", [])).toBe("poster-v2");
  });

  it("asks for every pinned change as one edit saved as a new version", () => {
    const pins = [
      { id: "a", x: 0.32, y: 0.4, text: "  make the sky darker " },
      { id: "b", x: 0.8, y: 0.9, text: "" },
      { id: "c", x: 0.5, y: 0.1, text: `add a moon${String.fromCharCode(0)}` },
    ];
    expect(usableImagePins(pins).map((pin) => pin.id)).toEqual(["a", "c"]);
    const request = buildImageEditRequest({
      imagePath: "art/poster.png",
      pins,
      nextName: "poster-v2",
    });
    expect(request).toContain(
      "1. At pin 1 (32% from the left, 40% from the top): make the sky darker",
    );
    expect(request).toContain("2. At pin 2 (50% from the left, 10% from the top): add a moon");
    expect(request).toContain("reference image");
    expect(request).toContain("`poster-v2`");
    expect(request).not.toContain(String.fromCharCode(0));

    const quoted = buildImageEditRequest({
      imagePath: "a`b.png",
      pins: [{ id: "x", x: 0, y: 0, text: "brighter" }],
      nextName: "a`b-v2",
    });
    expect(quoted).toContain("`a'b.png`");
    expect(quoted).toContain("`a'b-v2`");

    const annotations = buildImagePinAnnotations({
      taskId: "t1",
      filePath: "/w/art/poster.png",
      pins,
    });
    expect(annotations).toHaveLength(2);
    expect(annotations[0]).toMatchObject({
      body: "make the sky darker",
      targetRef: { fileType: "image", filePath: "/w/art/poster.png", rect: { x: 0.32, y: 0.4 } },
    });
  });
});

describe("listImageVersions", () => {
  it("lists versions beside the image and in the workspace folder, not links", async () => {
    await fs.mkdir(path.join(root, "art"));
    await fs.writeFile(path.join(root, "art", "poster.png"), "1");
    await fs.writeFile(path.join(root, "poster-v2.png"), "2");
    await fs.writeFile(path.join(root, "art", "poster-v3.png"), "3");
    await fs.writeFile(path.join(root, "art", "posterior.png"), "x");
    await fs.writeFile(path.join(root, "notes-v2.png"), "x");
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), "cowork-image-outside-"));
    try {
      await fs.writeFile(path.join(outside, "poster-v9.png"), "9");
      await fs.symlink(
        path.join(outside, "poster-v9.png"),
        path.join(root, "art", "poster-v9.png"),
      );
      const versions = await listImageVersions(path.join(root, "art", "poster.png"), root);
      expect(versions.map((version) => [version.name, version.version])).toEqual([
        ["poster.png", 1],
        ["poster-v2.png", 2],
        ["poster-v3.png", 3],
      ]);
    } finally {
      await fs.rm(outside, { recursive: true, force: true });
    }
  });

  it("refuses an image outside the workspace", async () => {
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), "cowork-image-outside-"));
    try {
      await fs.writeFile(path.join(outside, "secret.png"), "x");
      await expect(listImageVersions(path.join(outside, "secret.png"), root)).rejects.toThrow(
        "outside the workspace",
      );
      await fs.symlink(path.join(outside, "secret.png"), path.join(root, "linked.png"));
      await expect(listImageVersions("linked.png", root)).rejects.toThrow("outside the workspace");
    } finally {
      await fs.rm(outside, { recursive: true, force: true });
    }
  });
});
