import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { IpcMainInvokeEvent } from "electron";

const { registered } = vi.hoisted(() => ({
  registered: new Map<string, (...args: unknown[]) => Promise<unknown>>(),
}));
vi.mock("electron", () => ({
  ipcMain: { handle: vi.fn((channel, handler) => registered.set(channel, handler)) },
  BrowserWindow: { fromWebContents: () => null },
  dialog: { showOpenDialog: vi.fn() },
}));
vi.mock("../claude-code-handlers", () => ({
  isMainWindowSender: (event: { sender: unknown }, window: { webContents: unknown } | null) =>
    window?.webContents === event.sender,
}));

import { STUDIO_IPC_CHANNELS, type StudioMethodName } from "../../../shared/studio";
import { GUEST_IPC_ALLOWLIST } from "../../security/guest-ipc-allowlist";
import { PersonPermit } from "../../studio/contracts";
import type { StudioWindowRequest } from "../../studio/studio-service";
import { rateLimiter } from "../../utils/rate-limiter";
import { setupStudioHandlers, STUDIO_REQUEST_SCHEMAS } from "../studio-handlers";

const WORKSPACE = "11111111-1111-4111-8111-111111111111";
const film = { filmId: "film-1" };
const shot = {
  ...film,
  code: "s3",
  title: "The bridge",
  notes: "",
  frameStart: 0,
  frameEnd: 143,
  framesDir: "kareler2/s3",
  status: "todo",
  ownerSeatId: null,
};
/** One request each method accepts; the type makes a new method fail here until it is added. */
const VALID: Record<StudioMethodName, Record<string, unknown>> = {
  "projects.list": { archived: false },
  "projects.get": { projectId: "book" },
  "projects.save": { kind: "writing", workspaceId: WORKSPACE, folder: "", name: "Book", brief: "" },
  "projects.start": { kind: "film", name: "Boat", brief: "Make a film about a boat." },
  "items.save": {
    projectId: "book",
    code: "ch1",
    title: "Opening",
    notes: "",
    status: "todo",
    ownerSeatId: null,
  },
  "items.remove": { projectId: "book", id: "ch1", revision: 1 },
  "outputs.pick": { projectId: "book" },
  "outputs.add": { projectId: "book", path: "ch1.md", label: "Opening", itemId: "ch1" },
  "outputs.review": { projectId: "book", id: "out", revision: 1, state: "approved", feedback: "" },
  "outputs.preview": { projectId: "book", id: "out" },
  "outputs.reveal": { projectId: "book", id: "out" },
  "jobs.remoteFiles": { projectId: "book", jobId: "job" },
  "jobs.pullFiles": { projectId: "book", jobId: "job", paths: ["ch1.md"], replace: false },
  "films.list": { archived: false },
  "films.get": film,
  "films.save": {
    workspaceId: WORKSPACE,
    name: "Foundry",
    brief: "",
    folder: "",
    fps: 23.976,
    width: 1920,
    height: 1080,
  },
  "films.archive": { ...film, archived: true },
  "films.pickFolder": {},
  "films.pause": { ...film, paused: true },
  "films.planStarts": { ...film, on: true },
  "films.crewMachines": { ...film, machineIds: ["m-1"] },
  "films.watch": { filmId: null, machines: true },
  "shots.detect": film,
  "shots.save": shot,
  "shots.saveMany": { ...film, shots: [shot] },
  "shots.remove": { ...film, shotId: "s" },
  "shots.reorder": { ...film, shotIds: ["a", "b"] },
  "shots.frame": { ...film, shotId: "s", frame: 0, width: 640 },
  "seats.add": {
    ...film,
    handle: "light",
    role: "Light and look",
    runtime: { kind: "claude_code", model: "opus" },
    firstMessage: "",
  },
  "seats.update": { ...film, seatId: "a", handle: "light", role: "" },
  "seats.remove": { ...film, seatId: "a" },
  "seats.stop": { ...film, seatId: "a" },
  "seats.startOver": { ...film, seatId: "a" },
  "seats.deliver": { ...film, seatIds: ["a"] },
  "seats.turns": { ...film, seatId: "a" },
  "seats.updates": film,
  "seats.picture": { ...film, seatId: "a", pictureId: "p", width: 320 },
  "seats.sound": { ...film, seatId: "a", soundId: "p" },
  "seats.ofSession": { taskId: "t" },
  "seats.pushFiles": { ...film, seatId: "a", paths: [] },
  "seats.remoteFiles": { ...film, seatId: "a" },
  "seats.pullFiles": { ...film, seatId: "a", paths: ["src/scene.py"], replace: false },
  "messages.send": { ...film, body: "Hello", toSeatIds: [], toEveryone: true },
  "messages.picture": { ...film, messageId: "m", name: "picture-1.png", width: 320 },
  "messages.older": { ...film, beforeSeq: 12 },
  "claims.release": { ...film, claimId: "c" },
  "cuts.add": { ...film, shotId: null },
  "cuts.detect": film,
  "cuts.picture": { ...film, cutId: "c", width: 320 },
  "cuts.addPaths": { ...film, paths: ["out/v2.mp4"], shotId: null },
  "cuts.state": { ...film, cutId: "c", state: "approved", createdAt: 1, fileVersion: "5-1700" },
  "cuts.remove": { ...film, cutId: "c" },
  "notes.save": { ...film, cutId: "c", frame: 296, body: "Too dark", done: false },
  "notes.remove": { ...film, noteId: "n" },
  "notes.send": { ...film, cutId: "c", toSeatIds: ["a"] },
  "machines.get": {},
  "machines.check": { machineId: "m-1" },
  "machines.trust": { machineId: "m-1", fingerprint: "SHA256:abc" },
  "machines.dismissAlert": { alertId: "idle:m-1" },
  "machines.inClouds": { machineId: "m-1" },
  "machines.follow": { machineId: "m-1", cloud: "lambda", instanceId: "i-1" },
  "machines.monthLimit": { usd: null },
  "jobs.start": {
    ...film,
    shotId: null,
    machineId: "m-1",
    name: "render s3",
    command: "python3 render.py\n",
    gpus: [0, 1],
    hours: 8,
    upload: ["src"],
    sendCode: true,
    frames: { remoteDir: "kareler/s3", start: 0, end: 143 },
    bringBack: true,
  },
  "jobs.preview": film,
  "jobs.stop": { ...film, jobId: "j" },
  "jobs.log": { ...film, jobId: "j" },
  "jobs.frame": { ...film, jobId: "j", width: 640 },
  "jobs.sync": { ...film, jobId: "j", replace: false },
  "jobs.again": { ...film, jobId: "j" },
  "clouds.saveKey": { cloud: "lambda", key: "not-a-real-key" },
  "clouds.removeKey": { cloud: "lambda" },
  "clouds.offers": {},
  "clouds.sshKeys": {},
  "clouds.setSshKey": { cloud: "lambda", from: { machineId: "m1" } },
  "rentals.ofTask": { taskId: "task-1" },
  "rentals.rent": {
    offerId: "lambda:gpu_4x_a6000:us-east-1",
    name: "Fetih render",
    hours: 6,
    capUsd: 30,
    endWhenDone: true,
    shownHourlyUsd: 4.36,
  },
  "rentals.reviewEnd": { rentalId: "r" },
  "rentals.end": { rentalId: "r", confirmation: { reviewId: "a".repeat(64) } },
  "rentals.update": { rentalId: "r", hours: 8 },
  "rentals.forget": { rentalId: "r" },
  "accounts.save": {
    machineId: "m-1",
    program: "claude",
    label: "Work Max",
    configDir: ".claude-work",
  },
  "accounts.remove": { accountId: "a" },
  "accounts.check": { accountId: "a" },
  "accounts.signIn": { accountId: "a" },
};

const page = new EventEmitter();
const unwatch = vi.fn(async () => undefined);
const event = { sender: page } as IpcMainInvokeEvent;
const request = vi.fn(async (..._args: unknown[]): Promise<unknown> => "answer");
const openDialog = vi.fn(async () => ["/films/new"]);
let owner = true;
const call = (method: string, input: unknown, from = event) =>
  registered.get(STUDIO_IPC_CHANNELS.REQUEST)!(from, method, input);

beforeEach(() => {
  registered.clear();
  rateLimiter.resetAll();
  request.mockClear();
  unwatch.mockClear();
  page.removeAllListeners();
  owner = true;
  setupStudioHandlers({
    getMainWindow: () => ({ webContents: page }) as never,
    isOwner: () => owner,
    service: () => ({ request, unwatch }) as never,
    openDialog,
  });
});

describe("requests to the Studio", () => {
  it.each(Object.entries(VALID))(
    "%s takes its own fields and nothing else",
    async (method, input) => {
      await expect(call(method, input)).resolves.toBe("answer");
      expect(request.mock.calls[0].slice(0, 2)).toEqual([method, input]);
      await expect(call(method, { ...input, path: "/etc/passwd" })).rejects.toThrow(
        "Studio request",
      );
      expect(request).toHaveBeenCalledOnce();
    },
  );

  it("requires the server sign-in shown when adding an agent", async () => {
    const input = {
      ...VALID["seats.add"],
      runtime: { kind: "server", accountId: "acc", access: "full" },
    };
    await expect(call("seats.add", input)).rejects.toThrow("Studio request");
    const expectedServerSignIn = JSON.stringify(["acc", "m1", "codex", ""]);
    await expect(call("seats.add", { ...input, expectedServerSignIn })).resolves.toBe("answer");
    await expect(
      call("seats.add", { ...VALID["seats.add"], expectedServerSignIn }),
    ).rejects.toThrow("Studio request");
  });

  it("passes the original version of a project edit through to Studio", async () => {
    const input = { ...VALID["projects.save"], id: "draft", expectedUpdatedAt: 123 };
    await expect(call("projects.save", input)).resolves.toBe("answer");
    expect(request.mock.calls[0][1]).toEqual(input);
    await expect(call("projects.save", { ...input, expectedUpdatedAt: -1 })).rejects.toThrow(
      "Studio request",
    );
  });

  it("stops watching with the page that asked for it", async () => {
    await call("films.watch", VALID["films.watch"]);
    await call("films.watch", { filmId: "film-1", machines: false });
    expect(page.listenerCount("destroyed")).toBe(1);
    const navigates = (isMainFrame: boolean, isSameDocument: boolean) =>
      page.emit("did-start-navigation", { isMainFrame, isSameDocument });
    navigates(false, false);
    navigates(true, true);
    expect(unwatch).not.toHaveBeenCalled();
    navigates(true, false);
    page.emit("render-process-gone");
    page.emit("destroyed");
    expect(unwatch).toHaveBeenCalledTimes(3);
  });

  it("covers every method with a schema", () => {
    expect(Object.keys(STUDIO_REQUEST_SCHEMAS).sort()).toEqual(Object.keys(VALID).sort());
  });

  it("answers neither another page nor someone who joined a session", async () => {
    await expect(call("films.list", VALID["films.list"], { sender: {} } as never)).rejects.toThrow(
      "own window",
    );
    owner = false;
    await expect(call("films.list", VALID["films.list"])).rejects.toThrow("own window");
    expect(request).not.toHaveBeenCalled();
    expect(GUEST_IPC_ALLOWLIST.has(STUDIO_IPC_CHANNELS.REQUEST)).toBe(false);
  });

  it.each(["films.nothing", "constructor", "__proto__", 7, undefined])(
    "does not know %s",
    async (method) => {
      await expect(call(method as string, {})).rejects.toThrow("doesn't know");
      expect(request).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["projects.save", { fps: 24 }],
    ["projects.save", { kind: "film" }],
    ["projects.save", { kind: "unsupported" }],
    ["projects.start", { brief: " " }],
    ["projects.start", { path: "/Users/someone" }],
    ["projects.start", { place: { workspaceId: WORKSPACE, folder: "../other" } }],
    ["items.save", { code: "../item" }],
    ["items.save", { id: "ch1" }],
    ["items.remove", { revision: 0 }],
    ["outputs.add", { path: "../note" }],
    ["outputs.review", { state: "ready" }],
    ["jobs.pullFiles", { paths: ["/a"] }],
    ["films.save", { folder: "../other" }],
    ["films.save", { folder: "/Users/someone" }],
    ["films.save", { folder: "C:\\films" }],
    ["shots.save", { framesDir: "kareler/../../x" }],
    ["shots.save", { frameStart: 10, frameEnd: 5 }],
    ["cuts.addPaths", { paths: ["/tmp/a.mp4"] }],
    ["jobs.start", { upload: ["../../.ssh"] }],
    ["jobs.start", { hours: 100 }],
    ["seats.add", { runtime: { kind: "agent", agentId: WORKSPACE, command: "sh" } }],
    ["seats.add", { runtime: { kind: "server", accountId: "a", access: "root" } }],
    ["seats.pullFiles", { paths: ["a\u0000b"] }],
    ["messages.send", { body: "x".repeat(8_001) }],
    ["messages.send", { body: "  " }],
    ["messages.send", { body: "", pictures: [] }],
    ["messages.send", { pictures: Array.from({ length: 6 }, () => ({ data: "aGk=" })) }],
    ["messages.send", { pictures: [{ data: "aGk=", path: "/etc/passwd" }] }],
    ["films.get", { filmId: "../film" }],
    ["rentals.rent", { capUsd: -1 }],
    ["rentals.rent", { hours: Number.POSITIVE_INFINITY }],
    ["clouds.saveKey", { cloud: "elsewhere" }],
  ])("refuses %s with %o", async (method, change) => {
    await expect(call(method, { ...VALID[method as StudioMethodName], ...change })).rejects.toThrow(
      "Invalid Studio request",
    );
    expect(request).not.toHaveBeenCalled();
  });

  it("takes a message that is only a picture", async () => {
    const input = { ...VALID["messages.send"], body: "", pictures: [{ data: "aGk=" }] };
    await expect(call("messages.send", input)).resolves.toBe("answer");
  });

  it.each([
    ["shots.save", { status: "review" }],
    ["shots.save", { notes: "" }],
    ["shots.save", { frameEnd: 20, ownerSeatId: null }],
    ["notes.save", { done: true }],
    ["notes.save", { body: "Darker" }],
  ])("takes only what changes: %s with %o", async (method, change) => {
    const input = { ...film, id: "one", ...change };
    await expect(call(method, input)).resolves.toBe("answer");
    expect(request.mock.calls[0].slice(0, 2)).toEqual([method, input]);
    // Without an id it would be a new one with holes in it.
    await expect(call(method, { ...film, ...change })).rejects.toThrow("Invalid Studio request");
    await expect(call(method, { ...input, position: 2 })).rejects.toThrow("Invalid Studio request");
    expect(request).toHaveBeenCalledOnce();
  });

  it("does not repeat a refused key in its error", async () => {
    const key = `secret-${"x".repeat(3_000)}`;
    const error = await call("clouds.saveKey", { cloud: "lambda", key }).catch((e: Error) => e);
    expect(String(error)).toContain("Invalid Studio request");
    expect(String(error)).not.toContain("secret-");
  });

  it.each(["seats.pullFiles", "jobs.pullFiles"] as const)(
    "%s requires the conflict comparison when replacing files",
    async (method) => {
      const input = { ...VALID[method], replace: true };
      await expect(call(method, input)).rejects.toThrow("Invalid Studio request");
      await expect(call(method, { ...input, reviewId: "old" })).rejects.toThrow(
        "Invalid Studio request",
      );
      const reviewed = { ...input, reviewId: "a".repeat(64) };
      await expect(call(method, reviewed)).resolves.toBe("answer");
      expect(request.mock.calls[0].slice(0, 2)).toEqual([method, reviewed]);
    },
  );

  it("requires a review or an explicit unchecked end of a paid machine", async () => {
    await expect(call("rentals.end", { rentalId: "r" })).rejects.toThrow("Invalid Studio request");
    await expect(
      call("rentals.end", { rentalId: "r", confirmation: { withoutReview: false } }),
    ).rejects.toThrow("Invalid Studio request");
    await expect(
      call("rentals.end", { rentalId: "r", confirmation: { withoutReview: true } }),
    ).resolves.toBe("answer");
  });

  it("limits renting far more than reading, each on its own", async () => {
    for (let i = 0; i < 5; i += 1) await call("rentals.rent", VALID["rentals.rent"]);
    await expect(call("rentals.rent", VALID["rentals.rent"])).rejects.toThrow("Try again");
    for (let i = 0; i < 50; i += 1) await call("films.get", VALID["films.get"]);
    await expect(call("rentals.end", VALID["rentals.end"])).resolves.toBe("answer");
  });

  it("makes permits and opens dialogs only here", async () => {
    await call("films.pickFolder", {});
    const context = request.mock.calls[0][2] as StudioWindowRequest;
    expect(context.permit("seat-1")).toBeInstanceOf(PersonPermit);
    await expect(context.pickFolder()).resolves.toBe("/films/new");
    openDialog.mockResolvedValueOnce([]);
    await expect(context.pickFolder()).resolves.toBeNull();
  });

  it("says so when the Studio could not start", async () => {
    registered.clear();
    setupStudioHandlers({
      getMainWindow: () => ({ webContents: page }) as never,
      isOwner: () => true,
      service: () => null,
    });
    await expect(call("films.list", VALID["films.list"])).rejects.toThrow("couldn't start");
  });
});
