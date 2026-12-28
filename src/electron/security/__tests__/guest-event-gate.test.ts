import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import type { App } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { IPC_CHANNELS } from "../../../shared/types";
import { GUEST_EVENT_ALLOWLIST } from "../guest-event-allowlist";
import { installGuestEventGate, setGuestEventAuthorizer } from "../guest-event-gate";
import { setGuestClientLookup } from "../guest-ipc-gate";

const OWNER = 1;
const GUEST = 7;

type Authorize = (clientId: number, taskId: string) => Promise<unknown>;

/** Stands in for a window's webContents and records what reached the renderer. */
class FakeContents {
  readonly received: unknown[][] = [];
  destroyed = false;
  constructor(readonly id: number) {}
  isDestroyed() {
    return this.destroyed;
  }
  send(channel: string, ...args: unknown[]) {
    if (this.destroyed) throw new Error("Object has been destroyed");
    this.received.push([channel, ...args]);
  }
}

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
const taskEvent = (taskId: string, seq = 0) => ({ taskId, seq, payload: { text: "hello" } });

describe("guest event gate", () => {
  let app: EventEmitter;
  let members: Set<string>;
  let authorize: ReturnType<typeof vi.fn<Authorize>>;

  const open = (id: number) => {
    const contents = new FakeContents(id);
    app.emit("web-contents-created", {}, contents);
    return contents;
  };

  beforeEach(() => {
    app = new EventEmitter();
    members = new Set(["shared"]);
    authorize = vi.fn<Authorize>(async (_clientId, taskId) => {
      if (!members.has(taskId)) throw new Error("Principal is not a member of this session.");
    });
    setGuestClientLookup((id) => id === GUEST);
    setGuestEventAuthorizer(authorize);
    installGuestEventGate(app as unknown as Pick<App, "on">);
  });
  afterEach(() => {
    setGuestClientLookup(() => false);
    setGuestEventAuthorizer(() => Promise.reject(new Error("unset")));
  });

  it("gives the owner every event at once, with no membership check", () => {
    const owner = open(OWNER);
    const event = taskEvent("private");
    owner.send(IPC_CHANNELS.TASK_EVENT, event);
    owner.send(IPC_CHANNELS.MAILBOX_EVENT, "a", 2);
    owner.send("an-event-nobody-reviewed");
    expect(owner.received).toEqual([
      [IPC_CHANNELS.TASK_EVENT, event],
      [IPC_CHANNELS.MAILBOX_EVENT, "a", 2],
      ["an-event-nobody-reviewed"],
    ]);
    expect(owner.received[0][1]).toBe(event);
    expect(authorize).not.toHaveBeenCalled();
  });

  it.each([
    IPC_CHANNELS.LLM_ROUTING_EVENT,
    IPC_CHANNELS.ACTIVITY_EVENT,
    IPC_CHANNELS.NOTIFICATION_EVENT,
    IPC_CHANNELS.MAILBOX_EVENT,
    IPC_CHANNELS.TERMINAL_TAB_OUTPUT,
    IPC_CHANNELS.TEAM_THOUGHT_EVENT,
    IPC_CHANNELS.VOICE_EVENT,
    IPC_CHANNELS.WINDOW_CAPTURE_RESULT,
    "an-event-nobody-reviewed",
  ])("drops %s for a guest", async (channel) => {
    const guest = open(GUEST);
    guest.send(channel, taskEvent("shared"));
    await settle();
    expect(guest.received).toEqual([]);
  });

  it("gives a guest the events of shared sessions only, in order", async () => {
    const guest = open(GUEST);
    guest.send(IPC_CHANNELS.TASK_EVENT, taskEvent("shared", 1));
    guest.send(IPC_CHANNELS.TASK_EVENT, taskEvent("private", 2));
    guest.send(IPC_CHANNELS.TASK_LEARNING_EVENT, taskEvent("shared", 3));
    guest.send(IPC_CHANNELS.TASK_LEARNING_EVENT, taskEvent("private", 4));
    guest.send(IPC_CHANNELS.NAVIGATE_TO_TASK, "shared");
    guest.send(IPC_CHANNELS.NAVIGATE_TO_TASK, "private");
    guest.send(IPC_CHANNELS.TASK_EVENT, taskEvent("shared", 5));
    await settle();
    expect(guest.received).toEqual([
      [IPC_CHANNELS.TASK_EVENT, taskEvent("shared", 1)],
      [IPC_CHANNELS.TASK_LEARNING_EVENT, taskEvent("shared", 3)],
      [IPC_CHANNELS.NAVIGATE_TO_TASK, "shared"],
      [IPC_CHANNELS.TASK_EVENT, taskEvent("shared", 5)],
    ]);
  });

  it("keeps the order when a later session's check answers first", async () => {
    members.add("fast");
    let release = () => {};
    authorize.mockImplementation((_clientId, taskId) =>
      taskId === "shared" ? new Promise<void>((resolve) => (release = resolve)) : Promise.resolve(),
    );
    const guest = open(GUEST);
    guest.send(IPC_CHANNELS.TASK_EVENT, taskEvent("shared", 1));
    guest.send(IPC_CHANNELS.TASK_EVENT, taskEvent("fast", 2));
    await settle();
    release();
    await settle();
    expect(guest.received.map(([, event]) => (event as { seq: number }).seq)).toEqual([1, 2]);
  });

  it("checks a burst once per session, and stops when membership ends", async () => {
    const guest = open(GUEST);
    for (let seq = 0; seq < 50; seq += 1) {
      guest.send(IPC_CHANNELS.TASK_EVENT, taskEvent("shared", seq));
    }
    await settle();
    expect(guest.received).toHaveLength(50);
    expect(authorize.mock.calls.length).toBeLessThanOrEqual(2);

    members.delete("shared");
    guest.send(IPC_CHANNELS.TASK_EVENT, taskEvent("shared", 51));
    await settle();
    expect(guest.received).toHaveLength(50);
  });

  it("checks again for an event raised while a check is running", async () => {
    let release = () => {};
    authorize.mockImplementationOnce(() => new Promise<void>((resolve) => (release = resolve)));
    const guest = open(GUEST);
    guest.send(IPC_CHANNELS.TASK_EVENT, taskEvent("shared", 1));
    await settle();
    members.delete("shared");
    guest.send(IPC_CHANNELS.TASK_EVENT, taskEvent("shared", 2));
    release();
    await settle();
    expect(guest.received).toEqual([[IPC_CHANNELS.TASK_EVENT, taskEvent("shared", 1)]]);
  });

  it("sends the event as it was when it was raised", async () => {
    const guest = open(GUEST);
    const event = taskEvent("shared", 1);
    guest.send(IPC_CHANNELS.TASK_EVENT, event);
    event.payload.text = "changed later";
    await settle();
    expect(guest.received).toEqual([[IPC_CHANNELS.TASK_EVENT, taskEvent("shared", 1)]]);
  });

  it.each([undefined, null, "shared", {}, { taskId: " " }, { taskId: "shared", deviceId: "d" }])(
    "drops a session event it cannot tie to a local session: %j",
    async (event) => {
      const guest = open(GUEST);
      guest.send(IPC_CHANNELS.TASK_EVENT, event);
      await settle();
      expect(guest.received).toEqual([]);
      expect(authorize).not.toHaveBeenCalled();
    },
  );

  it("passes menu commands and events whose sender checks membership", () => {
    const guest = open(GUEST);
    guest.send(IPC_CHANNELS.TRAY_OPEN_SETTINGS);
    guest.send(IPC_CHANNELS.AGENT_TERMINAL_EVENT, { kind: "output", taskId: "shared" });
    expect(guest.received.map(([channel]) => channel)).toEqual([
      IPC_CHANNELS.TRAY_OPEN_SETTINGS,
      IPC_CHANNELS.AGENT_TERMINAL_EVENT,
    ]);
  });

  it("starts filtering when the window accepts an invite", async () => {
    setGuestClientLookup(() => false);
    const contents = open(GUEST);
    contents.send(IPC_CHANNELS.MAILBOX_EVENT);
    setGuestClientLookup((id) => id === GUEST);
    contents.send(IPC_CHANNELS.MAILBOX_EVENT);
    contents.send(IPC_CHANNELS.TASK_EVENT, taskEvent("private"));
    await settle();
    expect(contents.received).toEqual([[IPC_CHANNELS.MAILBOX_EVENT]]);
  });

  it("does nothing for a window that closed during the check", async () => {
    const guest = open(GUEST);
    guest.send(IPC_CHANNELS.TASK_EVENT, taskEvent("shared"));
    guest.destroyed = true;
    await settle();
    expect(guest.received).toEqual([]);
  });

  it("keeps a bounded queue while a check hangs", async () => {
    let release = () => {};
    authorize.mockImplementationOnce(() => new Promise<void>((resolve) => (release = resolve)));
    const guest = open(GUEST);
    for (let seq = 0; seq < 5_000; seq += 1) {
      guest.send(IPC_CHANNELS.TASK_EVENT, taskEvent("shared", seq));
    }
    await settle();
    release();
    await settle();
    expect(guest.received.length).toBeLessThanOrEqual(2_001);
    expect(guest.received.at(-1)).toEqual([IPC_CHANNELS.TASK_EVENT, taskEvent("shared", 4_999)]);
  });
});

describe("guest event allowlist", () => {
  it("is not empty and names only real channels", () => {
    const known = new Set<string>(Object.values(IPC_CHANNELS));
    expect(GUEST_EVENT_ALLOWLIST.size).toBeGreaterThan(0);
    for (const channel of GUEST_EVENT_ALLOWLIST.keys()) expect(known).toContain(channel);
  });

  it("states why a guest may receive each event", () => {
    for (const [channel, rule] of GUEST_EVENT_ALLOWLIST) {
      expect(["task", "checked", "harmless"], channel).toContain(rule.kind);
      expect(rule.reason.trim().length, channel).toBeGreaterThanOrEqual(20);
      expect(Boolean(rule.taskId), channel).toBe(rule.kind === "task");
    }
  });
});

describe("guest event gate wiring", () => {
  const electronDir = path.resolve(__dirname, "../..");
  const sources = fs
    .readdirSync(electronDir, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".ts") && !file.includes("__tests__"))
    .map((file) => ({ file, text: fs.readFileSync(path.join(electronDir, file), "utf8") }));

  it("is installed in main.ts before any window is created", () => {
    const main = sources.find(({ file }) => file === "main.ts")!.text;
    const installed = main.indexOf("\ninstallGuestEventGate(app);");
    expect(installed).toBeGreaterThan(0);
    expect(main.indexOf("new BrowserWindow(")).toBeGreaterThan(installed);
  });

  it("has no event sent around it", () => {
    // The gate wraps webContents.send. These reach a renderer without it.
    const around = sources.filter(({ text }) =>
      /(mainFrame|senderFrame|focusedFrame)\s*[?!]?\.\s*(send|postMessage)\(|\bevent\.reply\(|\.sendToFrame\(|webContents\s*[?!]?\.\s*postMessage\(/.test(
        text,
      ),
    );
    // The live pill is the app's own overlay window; it cannot accept an invite.
    expect(around.map(({ file }) => path.basename(file))).toEqual(["live-pill-window.ts"]);
  });
});
