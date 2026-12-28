import fs from "node:fs";
import Module from "node:module";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildStartupPack } from "../../../../scripts/build-startup-pack.mjs";
import { installStartupPack, readStartupPack, STARTUP_PACK_NAME } from "../startup-pack";

let root: string;
const file = (name: string) => path.join(root, name);
const write = (name: string, source: string) => {
  fs.mkdirSync(path.dirname(file(name)), { recursive: true });
  fs.writeFileSync(file(name), source);
};
const pack = () => readStartupPack(file(STARTUP_PACK_NAME))!;

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "startup-pack-")));
  write("main.js", 'const a = require("./lib/a");\nfunction f() {\n  require("./lazy");\n}\n');
  write("lib/a.js", '__exportStar(require("../dir"), exports);\nexports.city = "İzmir";\n');
  write("dir/index.js", "exports.where = __dirname;\n");
  write("lazy.js", "exports.lazy = true;\n");
  buildStartupPack(root, ["main.js"]);
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe("startup pack", () => {
  it("holds the modules loaded at startup, byte for byte, and not the lazy ones", () => {
    const read = pack();
    for (const name of ["main.js", "lib/a.js", "dir/index.js"])
      expect(read(file(name))).toBe(fs.readFileSync(file(name), "utf8"));
    expect(read(file("lazy.js"))).toBeNull();
  });

  it("leaves a file that changed after the build to the normal loader", () => {
    const later = new Date(Date.now() + 5_000);
    write("lib/a.js", fs.readFileSync(file("lib/a.js"), "utf8").replace("İzmir", "İzmit"));
    fs.utimesSync(file("lib/a.js"), later, later); // same size
    write("dir/index.js", "exports.where = 1;\n"); // another size
    const past = new Date(Date.now() - 60_000);
    fs.utimesSync(file("dir/index.js"), past, past);
    expect(pack()(file("lib/a.js"))).toBeNull();
    expect(pack()(file("dir/index.js"))).toBeNull();
  });

  it("ignores file dates in an npm install, which writes files in any order", () => {
    fs.mkdirSync(file("node_modules/app"), { recursive: true });
    write("node_modules/app/main.js", "exports.ok = 1;\n");
    buildStartupPack(file("node_modules/app"), ["main.js"]);
    const later = new Date(Date.now() + 60_000);
    fs.utimesSync(file("node_modules/app/main.js"), later, later);
    const read = readStartupPack(file(`node_modules/app/${STARTUP_PACK_NAME}`))!;
    expect(read(file("node_modules/app/main.js"))).toBe("exports.ok = 1;\n");
  });

  it("does nothing without a pack or with a damaged one", () => {
    const whole = fs.readFileSync(file(STARTUP_PACK_NAME));
    for (const damaged of [Buffer.from("xx"), whole.subarray(0, 40)]) {
      fs.writeFileSync(file(STARTUP_PACK_NAME), damaged);
      expect(installStartupPack(file(STARTUP_PACK_NAME))).toBe(false);
    }
    // Cut off inside the last source: that module loads from its own file.
    fs.writeFileSync(file(STARTUP_PACK_NAME), whole.subarray(0, whole.length - 3));
    expect(pack()(file("main.js"))).not.toBeNull();
    expect(pack()(file("dir/index.js"))).toBeNull();
    fs.rmSync(file(STARTUP_PACK_NAME));
    expect(installStartupPack(file(STARTUP_PACK_NAME))).toBe(false);
  });

  it("loads packed and unpacked modules through require with their own __dirname", () => {
    const loader = Module as unknown as { _extensions: Record<string, unknown> };
    const original = loader._extensions[".js"];
    try {
      expect(installStartupPack(file(STARTUP_PACK_NAME))).toBe(true);
      const load = Module.createRequire(file("main.js"));
      expect(load("./dir").where).toBe(file("dir"));
      expect(load("./lazy").lazy).toBe(true);
    } finally {
      loader._extensions[".js"] = original;
    }
  });
});
