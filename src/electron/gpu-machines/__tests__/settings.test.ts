import { beforeEach, describe, expect, it, vi } from "vitest";

const storage = vi.hoisted(() => ({
  ready: true,
  status: "success" as string,
  data: undefined as Any,
  accepts: true,
}));
vi.mock("../../database/SecureSettingsRepository", () => ({
  SecureSettingsRepository: {
    isInitialized: () => storage.ready,
    getInstance: () => ({
      loadWithStatus: () =>
        storage.data === undefined && storage.status === "success"
          ? { status: "not_found" }
          : { status: storage.status, data: storage.data },
      save: (_category: string, value: Any) => {
        if (storage.accepts) storage.data = value;
        return storage.accepts;
      },
    }),
  },
}));

import { GpuMachineSettingsManager as Machines } from "../settings";

// A well-formed ed25519 public key of zeros.
const KEY = `ssh-ed25519 ${Buffer.concat([
  Buffer.from([0, 0, 0, 11]),
  Buffer.from("ssh-ed25519"),
  Buffer.from([0, 0, 0, 32]),
  Buffer.alloc(32),
]).toString("base64")}`;

beforeEach(() => {
  Object.assign(storage, { ready: true, status: "success", data: undefined, accepts: true });
  Machines.clearCache();
});

describe("GPU machine settings", () => {
  it("adds, changes and removes machines", () => {
    const saved = Machines.save({ name: "A10", host: "203.0.113.5", user: "ubuntu" });
    Machines.clearCache();
    expect(Machines.list()).toEqual([saved]);
    Machines.save({ ...saved, hourlyUsd: 2 });
    expect(Machines.get(saved.id)?.hourlyUsd).toBe(2);
    expect(() => Machines.save({ name: "a10", host: "h" })).toThrow("already a machine named");
    expect(() => Machines.save({ id: "gone", name: "X", host: "h" })).toThrow("no longer");
    Machines.remove(saved.id);
    expect(Machines.list()).toEqual([]);
  });

  it("restores a rental under its old id only when that id is absent", () => {
    const saved = Machines.save({ name: "A10", host: "203.0.113.5" });
    Machines.trustHostKey(saved.id, KEY);
    Machines.remove(saved.id);
    expect(() => Machines.save(saved)).toThrow("no longer");
    const restored = Machines.restoreRental({ ...saved, host: "203.0.113.6" });
    Machines.clearCache();
    expect(Machines.get(saved.id)).toEqual(restored);
    expect(restored.hostKey).toBeUndefined();
    expect(() => Machines.restoreRental(saved)).toThrow("already");
    expect(Machines.list()).toEqual([restored]);
  });

  it("forgets a trusted key when the address changes", () => {
    const { id } = Machines.save({ name: "A10", host: "203.0.113.5" });
    Machines.trustHostKey(id, KEY);
    Machines.save({ id, name: "A10 renamed", host: "203.0.113.5" });
    expect(Machines.get(id)?.hostKey).toBe(KEY);
    Machines.save({ id, name: "A10 renamed", host: "203.0.113.6" });
    expect(Machines.get(id)?.hostKey).toBeUndefined();
    expect(() => Machines.trustHostKey(id, "ssh-ed25519 x\nother")).toThrow("not a valid");
  });

  it("never replaces a list it could not read", () => {
    storage.data = { machines: [{ id: "m1", name: "A10", host: "h" }] };
    storage.status = "decryption_failed";
    expect(Machines.list()).toEqual([]);
    expect(() => Machines.save({ name: "B", host: "h" })).toThrow("can't be read");
    expect(storage.data.machines).toHaveLength(1);
    storage.status = "success";
    expect(Machines.list()).toHaveLength(1);
  });

  it("says when storage refuses the write", () => {
    storage.accepts = false;
    expect(() => Machines.save({ name: "B", host: "h" })).toThrow("not saved");
  });
});
