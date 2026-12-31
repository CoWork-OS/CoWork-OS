import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { useQaTemp } from "./qa-temp.mjs";

useQaTemp();

const root = path.resolve(import.meta.dirname, "../..");

test("setup finds the version it needs when the app is a dependency of another project", () => {
  const folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cowork-setup-native-")));
  try {
    const app = path.join(folder, "app");
    const project = path.join(folder, "project");
    fs.mkdirSync(path.join(app, "scripts"), { recursive: true });
    fs.mkdirSync(project);
    for (const name of ["setup_native.mjs", "npm_install_mode.cjs"]) {
      fs.copyFileSync(path.join(root, "scripts", name), path.join(app, "scripts", name));
    }
    fs.writeFileSync(
      path.join(app, "package.json"),
      JSON.stringify({ name: "app", optionalDependencies: { "better-sqlite3": "12.3.4" } }),
    );
    fs.writeFileSync(path.join(project, "package.json"), JSON.stringify({ name: "project" }));
    // Stands in for npm: writes down what it is asked and installs nothing.
    const npm = path.join(folder, "npm.cjs");
    fs.writeFileSync(npm, "console.log('npm ' + process.argv.slice(2).join(' ')); process.exit(1);");
    const { stdout, stderr } = spawnSync(
      process.execPath,
      [path.join(app, "scripts/setup_native.mjs")],
      { cwd: project, encoding: "utf8", timeout: 20_000, env: { ...process.env, npm_execpath: npm } },
    );
    assert.match(stdout, /npm install .*better-sqlite3@12\.3\.4/, `${stdout}\n${stderr}`);
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test("tar gets native Windows paths", () => {
  const source = fs.readFileSync(path.join(root, "scripts/build_numbat_runtime.mjs"), "utf8");
  // The script builds as soon as it is loaded, so take the one function out of it.
  const text = /^function tarPath\([\s\S]*?^}/m.exec(source)?.[0];
  assert.ok(text, "tarPath has moved");
  const tarPath = new Function("process", "path", `${text}\nreturn tarPath;`)(
    { platform: "win32" },
    path.win32,
  );
  assert.equal(tarPath("C:\\work\\runtime.tar.gz"), "C:/work/runtime.tar.gz");
});
