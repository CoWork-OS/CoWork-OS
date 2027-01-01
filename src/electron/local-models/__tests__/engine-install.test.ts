import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENGINE_VERSION } from "../catalogue";
import { engineProgram, installEngine } from "../engine-install";

const archive = "the archive";
const build = {
  url: "https://example.com/engine.tar.gz",
  sizeBytes: archive.length,
  sha256: createHash("sha256").update(archive).digest("hex"),
  program: "bin/server",
};

describe("installing the engine", () => {
  let root: string;
  const fetch = vi.fn(async () => new Response(archive));
  const extract = vi.fn(async (_archive: string, folder: string) => {
    fs.mkdirSync(path.join(folder, "bin"));
    fs.writeFileSync(path.join(folder, "bin", "server"), "");
  });
  const install = (more = {}) =>
    installEngine(root, build, { signal: new AbortController().signal, fetch, extract, ...more });

  beforeEach(() => {
    vi.clearAllMocks();
    root = fs.mkdtempSync(path.join(os.tmpdir(), "local-models-engine-"));
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it("unpacks it once and removes the archive and older engines", async () => {
    fs.mkdirSync(path.join(root, "engine", "b1"), { recursive: true });
    expect(await install()).toBe(engineProgram(root, build));
    expect(fs.readdirSync(path.join(root, "engine"))).toEqual([ENGINE_VERSION]);
    await install();
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("unpacks nothing when the checksum is wrong", async () => {
    await expect(install({ fetch: async () => new Response("the ARCHIVE") })).rejects.toThrow(
      "not the expected one",
    );
    expect(extract).not.toHaveBeenCalled();
    expect(fs.existsSync(engineProgram(root, build))).toBe(false);
  });

  it("does not take a half unpacked engine for an installed one", async () => {
    extract.mockRejectedValueOnce(new Error("no space"));
    await expect(install()).rejects.toThrow("no space");
    expect(fs.existsSync(engineProgram(root, build))).toBe(false);
    await expect(install()).resolves.toBe(engineProgram(root, build));
  });

  it("refuses an archive without the program", async () => {
    await expect(install({ extract: async () => undefined })).rejects.toThrow("expected program");
  });
});
