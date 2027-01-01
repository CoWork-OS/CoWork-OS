import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConnectorPauseStore } from "../connector-pause";
import { allowSlowDisk, missDeadline } from "./helpers/miss-deadline";

let store: ConnectorPauseStore;
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "connector-pause-reopen-"));
  store = new ConnectorPauseStore(join(dir, "pause.db"));
  allowSlowDisk(store);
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

  it("ignores the exit of a worker it already replaced", async () => {
    const replaced = (store as Any).worker;
    const exited = new Promise((resolve) => replaced.once("exit", resolve));
    (store as Any).stop();
    expect(store.revision()).toBe(0);
    const current = (store as Any).worker;
    await exited;
    expect(store.revision()).toBe(0);
    expect((store as Any).worker).toBe(current);
  });

  it.each(["acquire", "release"])(
    "refuses to send a call again after its %s missed the deadline",
    (op) => {
      const sent: string[] = [];
      const call = { workspaceId: "sales", serverId: "crm", tool: "update" };
      const guard = store.track(call, 0, () => undefined);
      missDeadline(store, op);
      expect(() => guard.dispatch(() => sent.push("first"))).toThrow(/timed out/);
      expect(() => guard.dispatch(() => sent.push("fallback"))).toThrow(/timed out/);
      expect(sent).toEqual(op === "release" ? ["first"] : []);
      store.track(call, 0, () => undefined).dispatch(() => sent.push("next call"));
      expect(sent.at(-1)).toBe("next call");
    },
  );

  it("stays closed once it was closed deliberately", () => {
    store.close();
    expect(() => store.revision()).toThrow(/closed/);
  });
});
