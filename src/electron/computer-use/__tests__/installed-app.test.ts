import { describe, expect, it } from "vitest";
import { pickInstalledCopy } from "../installed-app";

describe("pickInstalledCopy", () => {
  const folders = ["/Applications", "/System/Applications"];

  it("prefers the copy in an Applications folder over a backup or build folder", () => {
    expect(
      pickInstalledCopy(["/Volumes/Backup/Notes.app", "/Applications/Notes.app", ""], folders),
    ).toBe("/Applications/Notes.app");
  });

  it("takes another copy when there is no installed one, and nothing that is not an app", () => {
    expect(pickInstalledCopy(["/Users/me/build/Mine.app"], folders)).toBe(
      "/Users/me/build/Mine.app",
    );
    expect(pickInstalledCopy(["", "/Applications/readme.txt"], folders)).toBeUndefined();
  });
});
