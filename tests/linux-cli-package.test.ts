import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { selectCliDependencies } from "../scripts/package-linux-cli.mjs";

const pkg = {
  dependencies: {
    "@scope/lazy": "1.0.0",
    electron: "2.0.0",
    "node-pty": "3.0.0",
    "pdf-parse": "4.0.0",
    react: "5.0.0",
    ws: "6.0.0",
    zod: "7.0.0",
  },
  optionalDependencies: { "better-sqlite3": "8.0.0" },
};
let directory: string;

beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-cli-package-"));
});
afterEach(() => fs.rmSync(directory, { recursive: true, force: true }));

function write(file: string, source: string) {
  fs.mkdirSync(path.dirname(path.join(directory, file)), { recursive: true });
  fs.writeFileSync(path.join(directory, file), source);
}

describe("Linux CLI package dependencies", () => {
  it("takes what the build imports, also lazily, and leaves out the desktop's", async () => {
    write("a.js", 'const ws = require("ws"); const { app } = require("electron");');
    write("b/c.js", 'const load = () => nativeDynamicImport(\n  "@scope/lazy/compat");');
    write("b/d.mjs", "import { z } from 'zod/v4'; const p = require.resolve('pdf-parse');");
    write("e.js", 'require("node-pty"); require("./react"); require("better-sqlite3");');
    write("f.js", 'const text = "uses react"; const names = ["react"]; require("undeclared");');
    write("g.d.ts", 'import React from "react";');

    expect(await selectCliDependencies(pkg, [directory])).toEqual({
      "@scope/lazy": "1.0.0",
      "better-sqlite3": "8.0.0",
      "pdf-parse": "4.0.0",
      ws: "6.0.0",
      zod: "7.0.0",
    });
  });
});
