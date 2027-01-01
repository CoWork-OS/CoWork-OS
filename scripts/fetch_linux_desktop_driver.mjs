#!/usr/bin/env node
// Puts the desktop driver for Linux in build/linux-desktop-driver, from where it goes into the
// .deb and .rpm. The version and both checksums are pinned in src/shared/linux-desktop-driver.json;
// the app checks the program again before it starts it. Does nothing for other systems.
//
//   node scripts/fetch_linux_desktop_driver.mjs [--target=linux-x64|linux-arm64]
//
// To update the driver: change the version, tag and asset names, set the checksums from the new
// release, and run the real-app check for computer use on Linux in docs/live-checks.md.

import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { useQaTemp } from "./qa/qa-temp.mjs";
import { fetchWithRetry } from "./release/fetch-with-retry.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
/** All that is taken from the archive: the program and the licences that must go with it. */
const FILES = ["cua-driver", "LICENSE", "THIRD_PARTY_NOTICES.md"];

const sha256 = (data) => createHash("sha256").update(data).digest("hex");

function assertChecksum(what, data, expected) {
  const actual = sha256(data);
  if (actual !== expected) {
    throw new Error(`${what} has the wrong checksum: expected ${expected}, got ${actual}`);
  }
}

export async function fetchLinuxDesktopDriver({
  target,
  outputDir = path.join(ROOT, "build", "linux-desktop-driver"),
  release = JSON.parse(
    fs.readFileSync(path.join(ROOT, "src", "shared", "linux-desktop-driver.json"), "utf8"),
  ),
  download = fetchWithRetry,
} = {}) {
  const pinned = release.targets[target];
  if (!pinned) throw new Error(`There is no pinned desktop driver for ${target}.`);
  const program = path.join(outputDir, "cua-driver");
  if (
    FILES.every((name) => fs.existsSync(path.join(outputDir, name))) &&
    sha256(fs.readFileSync(program)) === pinned.binarySha256
  ) {
    return { program, downloaded: false };
  }

  const url = `${release.source}/releases/download/${release.tag}/${pinned.asset}`;
  const archive = Buffer.from(await (await download(url, { label: pinned.asset })).arrayBuffer());
  assertChecksum(pinned.asset, archive, pinned.archiveSha256);
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-linux-driver-"));
  try {
    const archivePath = path.join(work, "driver.tar.gz");
    fs.writeFileSync(archivePath, archive);
    const unpacked = spawnSync("tar", ["-xzf", archivePath, "-C", work, ...FILES], {
      encoding: "utf8",
    });
    if (unpacked.status !== 0) {
      throw new Error(`Could not unpack ${pinned.asset}: ${unpacked.stderr || unpacked.error}`);
    }
    assertChecksum(
      "The desktop driver",
      fs.readFileSync(path.join(work, "cua-driver")),
      pinned.binarySha256,
    );
    fs.rmSync(outputDir, { recursive: true, force: true });
    fs.mkdirSync(outputDir, { recursive: true });
    for (const name of FILES) {
      fs.copyFileSync(path.join(work, name), path.join(outputDir, name));
      fs.chmodSync(path.join(outputDir, name), name === "cua-driver" ? 0o755 : 0o644);
    }
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
  return { program, downloaded: true };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  useQaTemp();
  const asked = process.argv.find((arg) => arg.startsWith("--target="))?.slice("--target=".length);
  if (!asked && process.platform !== "linux") {
    console.log("[linux-driver] Only the Linux packages need the desktop driver; skipped.");
  } else {
    const target = asked || `linux-${process.arch}`;
    const { program, downloaded } = await fetchLinuxDesktopDriver({ target });
    console.log(`[linux-driver] ${downloaded ? "Fetched" : "Already have"} ${target}: ${program}`);
  }
}
