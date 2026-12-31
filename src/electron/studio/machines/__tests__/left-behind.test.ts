import * as fs from "fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { filesOnlyThere } from "../left-behind";
import { localManifest, remoteManifest, remoteSizes } from "../remote-files";

vi.mock("../remote-files", () => ({
  localManifest: vi.fn(),
  remoteManifest: vi.fn(),
  remoteSizes: vi.fn(),
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

// Model a large cache without reading gigabytes or opening a connection.
function caches(count: number, bytes: number) {
  const file = fs.statSync("package.json");
  file.size = bytes;
  vi.spyOn(fs.promises, "lstat").mockResolvedValue(file);
  const names = Array.from({ length: count }, (_, i) => `smoke/${i + 1}.vdb`);
  vi.mocked(remoteSizes).mockResolvedValue(
    new Map(names.map((name) => [name, { bytes, stamp: "abc" }])),
  );
  vi.mocked(localManifest).mockImplementation(
    async (_root, input) =>
      new Map((input?.names ?? []).map((name) => [name, { bytes, sha256: "here" }])),
  );
  vi.mocked(remoteManifest).mockImplementation(
    async (_run, _machine, input) =>
      new Map(
        (input.names ?? []).map((name) => [
          name,
          { bytes, sha256: name === names.at(-1) ? "different" : "here" },
        ]),
      ),
  );
}

const review = (counted = new Set<string>()) =>
  filesOnlyThere(
    vi.fn(),
    { id: "m1", name: "Box", host: "box" },
    {
      folder: "film",
      root: process.cwd(),
      counted,
      signal: new AbortController().signal,
    },
  );

describe("checking a rental's disk before ending it", () => {
  it("only ignores a temporary numbered frame beside its accounted-for original", async () => {
    const sizes = new Map<string, { bytes: number; stamp: string }>(
      ["out/_2026.csv", "out/_01.final.md", "out/_001.exr", "data/_001.exr"].map(
        (name) => [name, { bytes: 42, stamp: "1" }] as const,
      ),
    );
    vi.mocked(remoteSizes).mockResolvedValue(sizes);
    const research = await review();
    expect(research).toMatchObject({ files: 4, example: "data/_001.exr" });
    const counted = new Set(["out/001.exr", "out/2026.csv"]);
    expect(await review(counted)).toMatchObject({ files: 4 });
    sizes.set("out/2026.csv", { bytes: 42, stamp: "1" });
    sizes.set("out/001.exr", { bytes: 0, stamp: "1" });
    expect(await review(counted)).toMatchObject({ files: 4 });
    sizes.set("out/001.exr", { bytes: 42, stamp: "1" });
    const film = await review(counted);
    expect(film).toMatchObject({ files: 3, example: "data/_001.exr" });
    sizes.get("out/_2026.csv")!.stamp = "2";
    expect((await review(counted))?.version).not.toBe(film?.version);
  });

  it.each([
    [5_001, 12],
    [3, 1024 ** 3],
  ])(
    "compares all %d files of %d bytes in bounded groups, even with matching sizes",
    async (count, bytes) => {
      caches(count, bytes);
      expect(await review()).toEqual({
        files: 1,
        example: `smoke/${count}.vdb`,
        version: expect.any(String),
      });
      expect(remoteManifest).toHaveBeenCalledTimes(2);
      expect(localManifest).toHaveBeenCalledTimes(2);
    },
  );

  it("distinguishes different unsaved paths even when the displayed summary is unchanged", async () => {
    const scan = (name: string) => {
      vi.mocked(remoteSizes).mockResolvedValueOnce(
        new Map([
          ["a/draft.md", { bytes: 20, stamp: "1" }],
          [name, { bytes: 32, stamp: "2" }],
        ]),
      );
      return review();
    };
    const first = await scan("b/second.md");
    const same = await scan("b/second.md");
    const other = await scan("b/third.md");
    expect(first?.files).toBe(2);
    expect(first?.example).toBe(other?.example);
    expect(first?.version).toBe(same?.version);
    expect(first?.version).not.toBe(other?.version);
  });

  it("does not clear an unreadable or changing file on either side", async () => {
    caches(1, 20);
    vi.mocked(remoteManifest).mockResolvedValueOnce(new Map());
    await expect(review()).rejects.toThrow("could not be compared");
    vi.mocked(localManifest).mockResolvedValueOnce(new Map());
    await expect(review()).rejects.toThrow("could not be compared");
  });
});
