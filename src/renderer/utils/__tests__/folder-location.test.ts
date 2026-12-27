import { describe, expect, it } from "vitest";
import { folderLocation, shortenHomePath } from "../folder-location";

describe("shortenHomePath", () => {
  it.each([
    ["/Users/sam/Projects/api", "~/Projects/api"],
    ["/Users/sam", "~"],
    ["/home/sam/api", "~/api"],
    ["C:\\Users\\sam\\api", "~\\api"],
    ["/Users/Shared/api", "/Users/Shared/api"],
    ["C:\\Users\\Public\\api", "C:\\Users\\Public\\api"],
    ["/Volumes/Users/sam/api", "/Volumes/Users/sam/api"],
    ["/private/tmp/api", "/private/tmp/api"],
  ])("%s becomes %s", (path, expected) => {
    expect(shortenHomePath(path)).toBe(expected);
  });
});

describe("folderLocation", () => {
  it.each([
    ["the folder that holds it", "api", "/Users/sam/Projects/api", "~/Projects"],
    ["the same with a trailing slash", "api", "/Users/sam/Projects/api/", "~/Projects"],
    ["the home folder", "api", "/Users/sam/api", "~"],
    [
      "the whole path of a renamed folder",
      "Checks",
      "/tmp/run-1/workspace",
      "/tmp/run-1/workspace",
    ],
    ["the root", "data", "/data", "/"],
    ["a Windows folder", "api", "D:\\work\\api", "D:\\work"],
    ["nothing without a path", "api", "", ""],
  ])("shows %s", (_case, name, path, expected) => {
    expect(folderLocation(name, path)).toBe(expected);
  });
});
