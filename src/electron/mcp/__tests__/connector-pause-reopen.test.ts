import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConnectorPauseStore } from "../connector-pause";

let store: ConnectorPauseStore;
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "connector-pause-reopen-"));
  store = new ConnectorPauseStore(join(dir, "pause.db"));
});

afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("a journal that closed on its own", () => {
  it("serves the next call from a fresh worker", () => {
    expect(store.revision()).toBe(0);
    (store as Any).stop();
    expect(store.revision()).toBe(0);
  });

  it("gives up after repeated closes", () => {
    for (let i = 0; i < 3; i++) {
      (store as Any).stop();
      expect(store.revision()).toBe(0);
    }
    (store as Any).stop();
    expect(() => store.revision()).toThrow(/closed/);
  });

  it("stays closed once it was closed deliberately", () => {
    store.close();
    expect(() => store.revision()).toThrow(/closed/);
  });
});
