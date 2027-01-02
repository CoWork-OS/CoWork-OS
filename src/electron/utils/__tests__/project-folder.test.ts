import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { diagnoseError, failureReasonForDisplay } from "../../../shared/error-diagnosis";
import { assertProjectFolderExists, isProjectFolderError } from "../project-folder";

function failure(folder: string): Error | undefined {
  try {
    assertProjectFolderExists(folder);
  } catch (error) {
    return error as Error;
  }
  return undefined;
}

describe("a project's folder", () => {
  let root: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "project-folder-"));
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it("may be used while it is there", () => {
    expect(failure(root)).toBeUndefined();
  });

  it.each(["gone", "v1.2 notes. Old", "a-file"])("is explained when it is missing: %s", (name) => {
    const folder = path.join(root, name);
    if (name === "a-file") fs.writeFileSync(folder, "");
    const error = failure(folder);
    expect(isProjectFolderError(error)).toBe(true);
    expect(diagnoseError({ message: error?.message }).category).toBe("folder_missing");
    // The card already says what to do, so only the folder is left to name.
    expect(failureReasonForDisplay(error?.message ?? "")).toBe(folder);
    expect(fs.existsSync(path.join(root, "gone"))).toBe(false);
  });

  it("is missing when a folder above it became a file", () => {
    fs.writeFileSync(path.join(root, "parent"), "");
    expect(isProjectFolderError(failure(path.join(root, "parent", "project")))).toBe(true);
  });
});
