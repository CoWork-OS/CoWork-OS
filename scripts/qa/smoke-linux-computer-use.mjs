#!/usr/bin/env node
// Computer use on Linux against real apps: a text editor, a calculator, a password manager, a
// terminal and forms, on an X11 and on a Wayland desktop. Needs Docker. The first run downloads
// about 400 MB for the desktop image and the pinned driver (15 MB); later runs download nothing.
//
//   node scripts/qa/smoke-linux-computer-use.mjs [--only=x11|wayland] [--shots=<folder>]
//
// The containers have no network and no access to this computer's desktop or files, except the
// folder with the pictures.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { build } from "esbuild";
import { fetchLinuxDesktopDriver } from "../fetch_linux_desktop_driver.mjs";
import { useQaTemp } from "./qa-temp.mjs";

useQaTemp();
const ROOT = path.resolve(import.meta.dirname, "..", "..");
const IMAGE = "cowork-qa-linux-desktop";
const option = (name) =>
  process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);

const docker = (...args) => spawnSync("docker", args, { encoding: "utf8" });
const info = docker("info", "--format", "{{.Architecture}}");
if (info.status !== 0) throw new Error("Docker isn't running.");
const arch = /^(aarch64|arm64)$/.test(info.stdout.trim()) ? "arm64" : "x64";

const work = fs.mkdtempSync(path.join(os.tmpdir(), "linux-computer-use-"));
const shots = path.resolve(option("shots") || path.join(work, "shots"));
try {
  const target = `linux-${arch}`;
  // Kept between runs, and where a development checkout of the app has it.
  const app = path.join(os.tmpdir(), `linux-computer-use-driver-${arch}`);
  await fetchLinuxDesktopDriver({
    target,
    outputDir: path.join(app, "build", "linux-desktop-driver"),
  });
  const image = spawnSync(
    "docker",
    ["build", "-q", "-t", IMAGE, path.join(ROOT, "scripts", "qa", "linux-desktop")],
    { stdio: ["ignore", "ignore", "inherit"] },
  );
  if (image.status !== 0) throw new Error("The desktop image could not be built.");
  await build({
    entryPoints: [path.join(ROOT, "scripts", "qa", "linux-desktop", "checks.mjs")],
    outfile: path.join(work, "bundle", "checks.cjs"),
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node24",
    external: ["electron", "better-sqlite3", "node-pty", "*.node"],
    logLevel: "error",
  });

  const only = option("only");
  const kinds = ["x11", "wayland"].filter((kind) => !only || kind === only);
  const results = await Promise.all(
    kinds.map((kind) => {
      const out = path.join(shots, kind);
      fs.mkdirSync(out, { recursive: true });
      const args = ["run", "--rm", "--network", "none", "--cap-drop", "ALL", "--shm-size=1g"];
      args.push("-v", `${app}:/app:ro`, "-v", `${path.join(work, "bundle")}:/bundle:ro`);
      args.push("-v", `${out}:/out`, "-w", "/app", IMAGE, "timeout", "90");
      const run = spawn("docker", [...args, "desktop-session", kind, "node", "/bundle/checks.cjs"]);
      let text = "";
      for (const stream of [run.stdout, run.stderr]) stream.on("data", (chunk) => (text += chunk));
      return new Promise((resolve) => run.on("close", (code) => resolve({ kind, code, text })));
    }),
  );
  for (const { kind, code, text } of results) {
    const lines = text.split("\n").filter((line) => /^(ok {2}|FAIL)/.test(line));
    console.log(`\n${kind}: ${code === 0 ? "passed" : "FAILED"}, ${lines.length} checks`);
    console.log(code === 0 || lines.length > 0 ? lines.join("\n") : text);
  }
  if (option("shots")) console.log(`\nPictures: ${shots}`);
  if (results.some(({ code }) => code !== 0)) process.exitCode = 1;
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
