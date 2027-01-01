import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fetchLinuxDesktopDriver } from "../fetch_linux_desktop_driver.mjs";
import { useQaTemp } from "./qa-temp.mjs";

useQaTemp();
const sha256 = (data) => createHash("sha256").update(data).digest("hex");

/** A release with a small text file in place of the program. */
function makeRelease(t) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "driver-test-"));
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  const source = path.join(work, "source");
  fs.mkdirSync(source);
  for (const name of ["cua-driver", "LICENSE", "THIRD_PARTY_NOTICES.md", "extra.sh"]) {
    fs.writeFileSync(path.join(source, name), `the ${name}`);
  }
  const file = path.join(work, "archive.tar.gz");
  assert.equal(spawnSync("tar", ["-czf", file, "-C", source, ...fs.readdirSync(source)]).status, 0);
  const archive = fs.readFileSync(file);
  const pinned = {
    asset: "driver.tar.gz",
    archiveSha256: sha256(archive),
    binarySha256: sha256("the cua-driver"),
  };
  const asked = [];
  return {
    asked,
    outputDir: path.join(work, "out"),
    release: { source: "https://example.test/d", tag: "v1", targets: { "linux-x64": pinned } },
    download: async (url) => {
      asked.push(url);
      return new Response(archive);
    },
  };
}

test("puts the checked driver and its licences in place, and fetches once", async (t) => {
  const { asked, ...options } = makeRelease(t);
  const first = await fetchLinuxDesktopDriver({ target: "linux-x64", ...options });
  assert.equal(first.downloaded, true);
  assert.deepEqual(asked, ["https://example.test/d/releases/download/v1/driver.tar.gz"]);
  assert.deepEqual(fs.readdirSync(options.outputDir).sort(), [
    "LICENSE",
    "THIRD_PARTY_NOTICES.md",
    "cua-driver",
  ]);
  assert.equal(fs.statSync(first.program).mode & 0o777, 0o755);
  const second = await fetchLinuxDesktopDriver({ target: "linux-x64", ...options });
  assert.equal(second.downloaded, false);
  assert.equal(asked.length, 1);
});

test("keeps nothing with a wrong checksum", async (t) => {
  for (const field of ["archiveSha256", "binarySha256"]) {
    const options = makeRelease(t);
    options.release.targets["linux-x64"][field] = "0".repeat(64);
    await assert.rejects(
      fetchLinuxDesktopDriver({ target: "linux-x64", ...options }),
      /wrong checksum/,
    );
    assert.equal(fs.existsSync(options.outputDir), false);
  }
});

test("refuses a system without a pinned driver", async (t) => {
  await assert.rejects(
    fetchLinuxDesktopDriver({ target: "darwin-arm64", ...makeRelease(t) }),
    /no pinned desktop driver/,
  );
});
