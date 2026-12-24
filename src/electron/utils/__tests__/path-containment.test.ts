import path from "node:path";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  filesystemComparisonKey,
  isFilesystemPathInside,
  isPathInside,
  isPathStrictlyInside,
  relativePathEscapes,
} from "../path-containment";

const NFC_CAFE = "café".normalize("NFC");
const NFD_CAFE = NFC_CAFE.normalize("NFD");

const segment = fc.oneof(
  fc.constantFrom("..", ".", "..env", "...", "..git", "a", "B", NFC_CAFE),
  fc.stringMatching(/^[A-Za-z0-9_-][A-Za-z0-9._-]{0,6}$/),
);

/** Reference: the resolved candidate's segments start with the parent's segments. */
function referenceInside(pathApi: typeof path.posix, parent: string, candidate: string): boolean {
  const split = (value: string) => pathApi.resolve(value).split(pathApi.sep).filter(Boolean);
  const parentSegments = split(parent);
  const candidateSegments = split(candidate);
  return (
    parentSegments.length <= candidateSegments.length &&
    parentSegments.every((part, index) => part === candidateSegments[index])
  );
}

describe.each([
  ["posix", path.posix, "/work/space"],
  ["win32", path.win32, "C:\\work\\space"],
] as const)("isPathInside (%s)", (_name, pathApi, parent) => {
  it("agrees with a segment-by-segment reference", async () => {
    await fc.assert(
      fc.property(fc.array(segment, { maxLength: 5 }), (segments) => {
        const candidate = pathApi.join(parent, ...segments);
        expect(isPathInside(parent, candidate, pathApi)).toBe(
          referenceInside(pathApi, parent, candidate),
        );
      }),
      { numRuns: 500 },
    );
  });

  it("treats names that begin with two dots as children", () => {
    expect(isPathInside(parent, pathApi.join(parent, "..env"), pathApi)).toBe(true);
    expect(isPathInside(parent, pathApi.join(parent, "...", "x"), pathApi)).toBe(true);
    expect(isPathInside(parent, pathApi.join(parent, ".."), pathApi)).toBe(false);
    expect(isPathInside(parent, `${parent}-sibling`, pathApi)).toBe(false);
  });

  it("separates the parent itself from its children", () => {
    expect(isPathInside(parent, parent, pathApi)).toBe(true);
    expect(isPathStrictlyInside(parent, parent, pathApi)).toBe(false);
    expect(isPathStrictlyInside(parent, pathApi.join(parent, "..env"), pathApi)).toBe(true);
  });
});

describe("relativePathEscapes", () => {
  it("escapes only for a leading .. segment or an absolute path", () => {
    expect(relativePathEscapes("")).toBe(false);
    expect(relativePathEscapes(".")).toBe(false);
    expect(relativePathEscapes("..env")).toBe(false);
    expect(relativePathEscapes("..")).toBe(true);
    expect(relativePathEscapes("../x")).toBe(true);
    expect(relativePathEscapes("a/../../x")).toBe(true);
    expect(relativePathEscapes("/etc/passwd")).toBe(true);
    expect(relativePathEscapes("..\\x", path.win32)).toBe(true);
    expect(relativePathEscapes("../x", path.win32)).toBe(true);
    expect(relativePathEscapes("D:\\x", path.win32)).toBe(true);
    expect(relativePathEscapes("..env\\x", path.win32)).toBe(false);
  });
});

describe("filesystemComparisonKey", () => {
  it("folds case and Unicode normalization on macOS", () => {
    expect(filesystemComparisonKey(`/W/${NFD_CAFE}`, "darwin")).toBe(
      filesystemComparisonKey(`/w/${NFC_CAFE.toUpperCase()}`, "darwin"),
    );
    expect(isFilesystemPathInside("/w/future", "/w/Future/x", "darwin")).toBe(true);
    expect(isFilesystemPathInside(`/w/${NFC_CAFE}`, `/w/${NFD_CAFE}/x`, "darwin")).toBe(true);
  });

  it("folds case only on Windows and nothing on Linux", () => {
    expect(filesystemComparisonKey("C:\\Work", "win32")).toBe("c:\\work");
    expect(filesystemComparisonKey(NFD_CAFE, "win32")).toBe(NFD_CAFE);
    expect(filesystemComparisonKey("/Work", "linux")).toBe("/Work");
    expect(isFilesystemPathInside("/w/future", "/w/Future/x", "linux")).toBe(false);
  });
});
