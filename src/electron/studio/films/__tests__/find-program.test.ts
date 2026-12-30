import * as fs from "node:fs/promises";
import * as path from "node:path";
import { expect, it } from "vitest";
import { findProgram } from "../find-program";
import { put, tempFolder } from "./helpers";

it("finds a program on the path and ignores entries that depend on the current folder", async () => {
  const root = await tempFolder();
  try {
    await put(root, { "a/cowork-test-program": "x", "b/cowork-test-program": "x" });
    await fs.chmod(path.join(root, "b/cowork-test-program"), 0o755);
    const find = (folders: string[]) =>
      findProgram("cowork-test-program", {
        env: { PATH: folders.join(path.delimiter) },
        platform: "linux",
      });
    // The first one may not be run.
    expect(await find([".", "", path.join(root, "a"), path.join(root, "b")])).toBe(
      path.join(root, "b/cowork-test-program"),
    );
    expect(await find([path.relative(process.cwd(), path.join(root, "b"))])).toBeNull();
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
