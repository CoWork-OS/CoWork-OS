import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import { spawnSync } from "child_process";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isValidSshHostKey } from "../../../../shared/ssh-host-key";
import { SecureSettingsRepository } from "../../../database/SecureSettingsRepository";
import { MachineKey, runSshKeygen } from "../machine-key";
import { SecureProviderKeyStore } from "../provider-keys";
import { fakeKeygen, fakePublicKey } from "./fakes";

let folder: string;

beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), "studio-key-"));
});

afterEach(() => fs.rm(folder, { recursive: true, force: true }));

describe("the key for rented machines", () => {
  it("is made once, also by two windows at the same moment, and stays private", async () => {
    const keygen = fakeKeygen();
    const windows = [new MachineKey(folder, keygen), new MachineKey(folder, keygen)];
    const keys = await Promise.all([...windows, windows[0]].map((one) => one.publicKey()));
    expect(new Set(keys).size).toBe(1);
    expect(await new MachineKey(folder, keygen).publicKey()).toBe(keys[0]);
    // No half-made pair is left behind.
    expect(await fs.readdir(path.join(folder, "keys"))).toEqual(["rented_machines_ed25519"]);
    if (process.platform !== "win32") {
      const mode = async (file: string) => (await fs.stat(file)).mode & 0o777;
      expect(await mode(path.join(folder, "keys"))).toBe(0o700);
      expect(await mode(windows[0].identityFile)).toBe(0o600);
    }
  });

  it("hands out a host key without keeping it", async () => {
    const key = new MachineKey(folder, fakeKeygen());
    expect(await key.hostKey()).toEqual({
      privateKey: "PRIVATE\nseed 1\nEND\n",
      publicKey: fakePublicKey(1),
    });
    expect(await fs.readdir(path.join(folder, "keys"))).toEqual([]);
  });

  it("cleans up when ssh-keygen fails", async () => {
    const key = new MachineKey(folder, async () => {
      throw new Error("no ssh-keygen");
    });
    await expect(key.publicKey()).rejects.toThrow("no ssh-keygen");
    expect(await fs.readdir(path.join(folder, "keys"))).toEqual([]);
  });

  it.skipIf(spawnSync("ssh-keygen", ["-?"]).error)(
    "works with the system's ssh-keygen",
    async () => {
      const key = new MachineKey(folder, runSshKeygen);
      const [ours, host] = [await key.publicKey(), await key.hostKey()];
      expect(ours).toMatch(/^ssh-ed25519 \S+ cowork-studio$/);
      expect(isValidSshHostKey(host.publicKey)).toBe(true);
      expect(host.privateKey).toMatch(/^-----BEGIN OPENSSH PRIVATE KEY-----\n/);
      expect(ours).not.toContain(host.publicKey);
    },
  );
});

describe("the keys of the clouds", () => {
  const storeWith = (stored: { status: string; data?: unknown }) =>
    new SecureProviderKeyStore(
      () => ({ loadWithStatus: () => stored }) as unknown as SecureSettingsRepository,
    );

  it("does not take keys it can't read for no keys", () => {
    expect(storeWith({ status: "not_found" }).get("lambda")).toBeUndefined();
    expect(() => storeWith({ status: "decryption_failed" }).get("lambda")).toThrow("can't be read");
    const store = storeWith({ status: "success", data: { version: 1, keys: { lambda: "k" } } });
    expect([store.get("lambda"), store.get("runpod")]).toEqual(["k", undefined]);
  });
});
