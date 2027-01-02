/** The whole way of a turn, with the real shell and python scripts on a make-believe server. */
import * as fs from "fs";
import * as path from "path";
import { PassThrough, Readable } from "node:stream";
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StudioWorkProject, StudioTurnEvent } from "../../../../shared/studio";
import {
  PersonPermit,
  type StoredSeat,
  type StoredJob,
  type StudioToolResult,
} from "../../contracts";
import { createCrew } from "../../crew/__tests__/crew-fixture";
import { startOverKey } from "../conversation";
import { firstFiles } from "../film-files";
import { portable } from "../../machines/remote-files";
import { signRequest, TurnMailbox } from "../mailbox";
import { OpenTurn } from "../open-turn";
import { REPLY_MARK } from "../turn-script";
import { FakeCoWork, FakeServer, film, seat, until } from "./fake-server";

vi.mock("../../../utils/logger", () => {
  const quiet = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };
  return { createLogger: () => quiet };
});

let server: FakeServer;
let app: FakeCoWork;
const light = seat("seat-light", "light");
const astra = seat("seat-astra", "astra", "a-codex");
const strong = seat("seat-strong", "strong", "a-claude", "full");

beforeEach(() => {
  server = new FakeServer();
  app = new FakeCoWork(server, [light, astra, strong]);
});

afterEach(async () => {
  await app.service.close();
  await server.remove();
});

const start = (who: StoredSeat, prompt: string) =>
  app.service.startTurn({ seat: who, film, prompt, permit: new PersonPermit(who.id) });

const texts = (events: StudioTurnEvent[]) =>
  events.flatMap((event) => (event.type === "text" ? [event.text] : []));

const release = (name: string) => fs.writeFileSync(server.file(name), "");

/** The folder of a seat on the server. */
const seatFolder = (id: string) => server.file(`.cowork/studio/${id}`);

describe("a turn", () => {
  it("blocks uploads and new turns only on the machine under final review", async () => {
    fs.writeFileSync(path.join(app.film, "notes.md"), "notes");
    await app.activity.finalCheck("m1", async () => {
      await expect(start(light, "DO say blocked")).rejects.toThrow("before shutdown");
      await expect(app.service.pushFiles(light, film, ["notes.md"])).rejects.toThrow(
        "before shutdown",
      );
      expect(server.commands).toHaveLength(0);
      expect(await app.service.turns(light.id)).toHaveLength(0);
    });
    await start(light, "DO say after");
    expect((await app.ended(light.id)).state).toBe("done");
  });

  it("blocks new turns during termination and accepts work after the machine is available again", async () => {
    app.assertCanStart = (id) => {
      expect(id).toBe("m1");
      throw new Error("The machine is shutting down.");
    };
    await expect(start(light, "DO say blocked")).rejects.toThrow("shutting down");
    expect(server.commands).toHaveLength(0);
    expect(await app.service.turns(light.id)).toHaveLength(0);
    app.assertCanStart = () => {};
    await start(light, "DO say available");
    expect((await app.ended(light.id)).state).toBe("done");
  });

  it("closes a pending turn if shutdown starts while the server prepares it", async () => {
    app.assertCanStart = () => {
      if (server.commands.length) throw new Error("The machine is shutting down.");
    };
    await expect(start(light, "DO say blocked")).rejects.toThrow("shutting down");
    expect(server.commands).toHaveLength(1);
    expect(await app.service.turns(light.id)).toMatchObject([
      { state: "failed", error: expect.stringContaining("shutting down") },
    ]);
  });

  it("runs the program with its own sign-in and reads it to the end", async () => {
    const first = await start(light, "Set the key light.\nDO say Working on it\nDO run echo 'a b'");
    expect(first.state).toBe("running");
    const turn = await app.ended(light.id);
    expect(turn).toMatchObject({
      state: "done",
      usage: { inputTokens: 15, outputTokens: 7, costUsd: 0.5, turns: 2 },
    });
    expect(turn.events).toMatchObject([
      { type: "text", text: "Working on it" },
      { type: "tool", name: "Command", summary: "echo 'a b'" },
      { type: "tool_done", ok: true, summary: "a b" },
    ]);
    const [call] = server.calls();
    // Keys that the server's login files set never reach the program.
    expect(call.keys).toEqual([]);
    expect(call.config).toBe("");
    expect(call.cwd).toBe(server.file("cowork/f1234567-aaa"));
    expect(call.args).toContain("acceptEdits");
    expect(call.args.join(" ")).not.toMatch(/bypassPermissions|dangerously/);
    expect(call.prompt).toContain(`${seatFolder(light.id)}/bin/studio`);
    expect(await app.service.seatState(light.id)).toMatchObject({ state: "idle" });
    // Nobody but this user can read what was said.
    const folder = path.join(seatFolder(light.id), "turns", turn.id);
    expect(fs.statSync(path.join(folder, "prompt.txt")).mode & 0o077).toBe(0);
    expect(fs.statSync(path.join(seatFolder(light.id), "seat.json")).mode & 0o077).toBe(0);
  });

  it("goes on with the same conversation and counts only its own cost", async () => {
    await start(light, "DO say one");
    await app.ended(light.id);
    const session = [...app.data.turns.values()][0].sessionId;
    await start(light, "DO say two");
    const second = await app.ended(light.id);
    expect(texts(second.events)).toEqual(["two"]);
    expect(second.usage?.costUsd).toBeCloseTo(0.3);
    const call = server.calls()[1];
    expect(call.args.slice(-2)).toEqual(["--resume", session]);
    expect(call.prompt).toBe("DO say two");
  });

  it("deducts all 201 earlier costs on a resumed turn, including across a restart", async () => {
    await start(light, "DO say one");
    await app.ended(light.id);
    const [first] = app.data.turns.values();
    for (let i = 0; i < 200; i++) {
      await app.data.store.putTurn({ ...first, id: "gap-" + i, usage: { costUsd: 0.001 } });
    }
    await start(light, "DO say waiting\nDO await go");
    await app.restart(() => release("go"));
    // The test program reports 0.8 for the session, including 0.5 + 200 × 0.001.
    expect((await app.ended(light.id)).usage?.costUsd).toBeCloseTo(0.1);
  });

  it("leaves the conversation alone that the person ended, and goes on with the next", async () => {
    await start(light, "DO say one");
    await app.ended(light.id);
    const ended = await app.lastTurn(light.id);
    await app.data.store.setValue(startOverKey(light.id), ended.id);
    await start(light, "DO say two");
    await app.ended(light.id);
    const { sessionId } = [...app.data.turns.values()][1];
    await start(light, "DO say three");
    await app.ended(light.id);
    const [, second, third] = server.calls();
    expect(second.args).not.toContain("--resume");
    expect(third.args.slice(-2)).toEqual(["--resume", sessionId]);
  });

  it("runs Codex with its sandbox, also when it goes on", async () => {
    app.data.accounts.get("a-codex")!.configDir = ".codex-work";
    fs.mkdirSync(server.file(".codex-work"));
    await start(astra, "DO say hello\nDO run exit 3");
    const turn = await app.ended(astra.id);
    expect(turn.events).toMatchObject([
      { type: "text", text: "hello" },
      { type: "tool", name: "Command", summary: "exit 3" },
      { type: "tool_done", ok: false, summary: "(exit code 3)" },
    ]);
    await start(astra, "DO say again");
    await app.ended(astra.id);
    const [first, second] = server.calls();
    expect(first.config).toBe(server.file(".codex-work"));
    for (const call of [first, second]) {
      expect(call.prompt).toContain(`Use the full path ${seatFolder(astra.id)}/bin/studio`);
    }
    expect(first.args.slice(0, 4)).toEqual(["exec", "--json", "--sandbox", "workspace-write"]);
    expect(first.args.at(-1)).toBe("-");
    const { sessionId } = [...app.data.turns.values()][0];
    expect(second.args.slice(-3)).toEqual(["resume", sessionId, "-"]);
    expect(second.args.indexOf("--sandbox")).toBeLessThan(second.args.indexOf("resume"));
  });

  it("gives full access only to a seat that has it", async () => {
    await start(strong, "DO say hi");
    await app.ended(strong.id);
    expect(server.calls()[0].args).toContain("bypassPermissions");
  });

  it("needs a permit for this seat that was not used yet", async () => {
    const permit = new PersonPermit(light.id);
    const ask = (who: StoredSeat) =>
      app.service.startTurn({ seat: who, film, prompt: "DO say x", permit });
    await expect(ask(astra)).rejects.toThrow("Only you can start");
    const both = await Promise.allSettled([ask(light), ask(light)]);
    expect(both.map((entry) => entry.status)).toEqual(["fulfilled", "rejected"]);
    await app.ended(light.id);
    expect(server.calls()).toHaveLength(1);
  });

  it("is one at a time for an agent", async () => {
    await start(light, "DO await go");
    await expect(start(light, "DO say second")).rejects.toThrow("still working");
    await expect(app.service.removeAccount("a-claude")).rejects.toThrow("is working");
    release("go");
    await app.ended(light.id);
  });

  it("follows several turns over one connection", async () => {
    await Promise.all([
      start(light, "DO say one\nDO await go"),
      start(astra, "DO say two\nDO await go"),
    ]);
    await until(async () => (await app.lastTurn(light.id)).events.length === 1);
    await until(async () => (await app.lastTurn(astra.id)).events.length === 1);
    expect(server.followers).toBe(1);
    release("go");
    expect((await app.ended(light.id)).state).toBe("done");
    expect((await app.ended(astra.id)).state).toBe("done");
    // With nothing left to follow the connection ends by itself.
    await until(() => server.followers === 0, "the end of the connection");
  });
});

describe("connections", () => {
  it("reconciles a running turn when a missing rental is listed again", async () => {
    const { makeWorld, rentInput, HOUR, MINUTE } = await import("../../rentals/__tests__/fakes");
    const world = makeWorld(path.join(app.film, "test-rental"));
    const rentals = world.window({
      machineEnded: async (id, at) => app.service.machineEnded(id, at),
    });
    await rentals.rent(rentInput);
    world.now += 5 * MINUTE;
    world.lambda.boot();
    await rentals.tick(true);
    expect(world.store.only()).toMatchObject({ machineId: "m1", state: "ready" });
    app.rentalEndedAt = (id) => rentals.rentalEndedAt(id);
    const turn = await start(light, "DO say before\nDO await go\nDO say first turn finished");
    await until(async () => (await app.lastTurn(light.id)).events.length === 1);
    const key = "server-requests:" + turn.id;
    app.data.values.set(key, JSON.stringify({ last: { messageIds: ["waiting"] } }));
    app.data.deliveries.set("waiting", "delivered");
    server.offline = true;
    server.drop();
    try {
      world.lambda.hidden.add("i-1");
      world.now += HOUR;
      await rentals.tick(true);
      world.now += MINUTE;
      await rentals.tick(true);
      expect(world.store.only().state).toBe("ended");
      expect(rentals.rentalEndedAt("m1")).toBeNull();
      expect((await app.lastTurn(light.id)).state).toBe("running");
      await app.restart();
      await expect(app.service.stopTurn(light.id)).rejects.toThrow("cannot confirm a stop");
      expect(app.data.values.has(key)).toBe(true);
      expect(app.data.deliveries.get("waiting")).toBe("delivered");
      world.lambda.hidden.clear();
      // Listed again but still booting. Settings cannot restore its SSH entry yet.
      world.lambda.instances[0].status = "booting";
      world.now += MINUTE;
      await rentals.tick(true);
      expect(world.store.only().state).toBe("starting");
      await expect(app.service.stopTurn(light.id)).rejects.toThrow("cannot confirm a stop");
      expect(app.data.values.has(key)).toBe(true);
      world.lambda.boot();
      server.offline = false;
      world.now += 11 * MINUTE;
      await rentals.tick(true);
      expect(world.store.only()).toMatchObject({
        instanceId: "i-1",
        machineId: "m1",
        state: "ready",
      });
      await expect(start(light, "DO say second turn")).rejects.toThrow("still working");
      expect(server.calls()).toHaveLength(1);
      release("go");
      const resumed = await app.ended(light.id);
      expect(resumed).toMatchObject({ id: turn.id, state: "done" });
      expect(texts(resumed.events)).toEqual(["before", "first turn finished"]);
      expect(app.data.values.has(key)).toBe(false);
      expect(app.data.deliveries.get("waiting")).toBe("read");
      await start(light, "DO say second turn");
      expect((await app.ended(light.id)).state).toBe("done");
      expect(server.calls()).toHaveLength(2);
    } finally {
      server.offline = false;
      release("go");
    }
  });

  it.each(["terminated", "still missing"])(
    "settles a missing rental after a confirmed end (%s)",
    async (answer) => {
      const { makeWorld, rentInput, HOUR, MINUTE } = await import("../../rentals/__tests__/fakes");
      const world = makeWorld(path.join(app.film, "test-rental"));
      const first = world.window();
      await first.rent(rentInput);
      world.now += 5 * MINUTE;
      world.lambda.boot();
      await first.tick(true);
      world.lambda.hidden.add("i-1");
      world.now += HOUR;
      await first.tick(true);
      world.now += MINUTE;
      await first.tick(true);
      const { endedAt } = world.store.only();
      expect(endedAt).toBeDefined();
      expect(world.ended).toEqual([]);
      const next = world.window();
      await next.readLedger();
      expect(next.rentalEndedAt("m1")).toBeNull();
      if (answer === "terminated") {
        world.lambda.hidden.clear();
        world.lambda.instances[0].status = "terminated";
      } else {
        // A whole day offline still isn't proof. The provider has to answer again.
        world.now += 25 * HOUR;
        world.lambda.down = true;
        await next.tick(true);
        expect(next.rentalEndedAt("m1")).toBeNull();
        expect(world.ended).toEqual([]);
        world.lambda.down = false;
      }
      await next.tick(true);
      expect(next.rentalEndedAt("m1")).toBe(endedAt);
      expect(world.ended).toEqual(["m1"]);
      // The state of the row is still "ended". The original window needs the new notes.
      await first.readLedger();
      expect(first.rentalEndedAt("m1")).toBe(endedAt);
    },
  );

  it("keeps a disconnected turn until the rental ends, then settles it once without relaunching", async () => {
    const turn = await start(light, "DO say before\nDO await go");
    await until(async () => (await app.lastTurn(light.id)).events.length === 1);
    server.offline = true;
    server.drop();
    await until(async () => (await app.service.seatState(light.id)).state === "offline");
    await app.service.machineEnded("another-machine", Date.now());
    expect(await app.lastTurn(light.id)).toMatchObject({ state: "running", reconnecting: true });
    const key = "server-requests:" + turn.id;
    app.data.values.set(
      key,
      JSON.stringify({ last: { ok: true, text: "Draft", messageIds: ["waiting"] } }),
    );
    app.data.deliveries.set("waiting", "delivered");
    app.data.deliveries.set("confirmed", "read");
    const at = Date.now();
    const changed = app.changedSeats.length;
    await Promise.all([app.service.machineEnded("m1", at), app.service.machineEnded("m1", at)]);
    expect(await app.lastTurn(light.id)).toMatchObject({
      state: "lost",
      endedAt: at,
      error: expect.stringContaining("rented machine ended"),
    });
    expect(app.changedSeats).toHaveLength(changed + 1);
    expect(Object.fromEntries(app.data.deliveries)).toEqual({
      waiting: "waiting",
      confirmed: "read",
    });
    expect(app.data.values.has(key)).toBe(false);
    expect(await app.data.store.openTurns()).toEqual([]);
    await app.restart(() => release("go"));
    expect(await app.service.seatState(light.id)).toMatchObject({ state: "failed" });
    expect(server.followers).toBe(0);
    expect(server.calls()).toHaveLength(1);
  });

  it.each([true, false])(
    "restores a closed rental without reconnecting (result saved: %s)",
    async (finished) => {
      const at = Date.now();
      await app.data.store.putTurn({
        id: "interrupted",
        seatId: astra.id,
        filmId: film.id,
        machineId: "m1",
        remoteJobId: "old",
        prompt: "Check the output",
        state: "running",
        startedAt: at - 100,
        linesRead: 2,
        ...(finished ? { usage: { outputTokens: 7 } } : {}),
      });
      app.rentalEndedAt = (id) => (id === "m1" ? at : undefined);
      await app.restart();
      expect(await app.data.store.getTurn("interrupted")).toMatchObject({
        state: finished ? "done" : "lost",
        endedAt: at,
        ...(finished ? { usage: { outputTokens: 7 } } : {}),
      });
      expect(await app.data.store.openTurns()).toEqual([]);
      expect(server.commands).toEqual([]);
    },
  );

  it("go on at the right line after they broke in the middle", async () => {
    await start(light, "DO count 300\nDO await go\nDO count 300");
    await until(async () => (await app.lastTurn(light.id)).events.length > 0);
    server.drop();
    await until(async () => (await app.lastTurn(light.id)).events.length === 300);
    server.offline = true;
    server.drop();
    await until(async () => (await app.service.seatState(light.id)).state === "offline");
    expect(await app.lastTurn(light.id)).toMatchObject({ state: "running", reconnecting: true });
    release("go");
    await new Promise((resolve) => setTimeout(resolve, 300));
    server.offline = false;
    const turn = await app.ended(light.id);
    expect(turn.state).toBe("done");
    expect(turn.reconnecting).toBeUndefined();
    const lines = Array.from({ length: 300 }, (_, index) => `line ${index}`);
    expect(texts(turn.events)).toEqual([...lines, ...lines]);
  });

  it("catch up with what happened while CoWork was closed", async () => {
    await start(light, "DO say before\nDO await go\nDO count 500\nDO say after");
    await until(async () => (await app.lastTurn(light.id)).events.length === 1);
    await app.restart(async () => {
      release("go");
      const jobs = server.file(".cowork/jobs");
      await until(() => fs.existsSync(path.join(jobs, fs.readdirSync(jobs)[0], "exit")));
    });
    // The job is long over, but it counts as done only after its last line was read.
    const turn = await app.ended(light.id);
    expect(turn.state).toBe("done");
    expect(texts(turn.events)).toHaveLength(502);
    expect(texts(turn.events).at(-1)).toBe("after");
    expect(turn.usage?.costUsd).toBe(0.5);
  });

  it("finishes a Codex command that spans a restart without showing it twice", async () => {
    const item = { id: "cmd", type: "command_execution", command: "render" };
    const begin = JSON.stringify({ type: "item.started", item });
    const end = JSON.stringify({
      type: "item.completed",
      item: { ...item, exit_code: 0, aggregated_output: "frame 42" },
    });
    await start(astra, `DO raw ${begin}\nDO await go\nDO raw ${end}`);
    await until(async () => (await app.lastTurn(astra.id)).events.length === 1);
    await app.restart(() => release("go"));
    const turn = await app.ended(astra.id);
    expect(turn.state).toBe("done");
    expect(turn.events).toEqual([
      { type: "tool", id: "cmd", name: "Command", summary: "render" },
      { type: "tool_done", id: "cmd", ok: true, summary: "frame 42" },
    ]);
    expect(server.calls()).toHaveLength(1);
  });

  it("never start a turn twice when the answer to the start is lost", async () => {
    const { run } = server;
    let broken = false;
    const lossy: typeof run = async (machine, command, options) => {
      const result = await run(machine, command, options);
      if (!broken && command.includes("echo started")) {
        broken = true;
        throw new Error("The connection was closed.");
      }
      return result;
    };
    Object.assign(server, { run: lossy });
    app = new FakeCoWork(server, [light]);
    await start(light, "DO say once");
    expect(texts((await app.ended(light.id)).events)).toEqual(["once"]);
    expect(broken).toBe(true);
    expect(server.calls()).toHaveLength(1);
  });

  it("say so when the server can't be reached at the start", async () => {
    server.offline = true;
    await expect(start(light, "DO say x")).rejects.toThrow("Could not reach Lambda 1");
    expect(await app.service.seatState(light.id)).toMatchObject({
      state: "failed",
      detail: expect.stringContaining("Could not reach"),
    });
    server.offline = false;
    await start(light, "DO say x");
    expect((await app.ended(light.id)).state).toBe("done");
  });
});

describe("the studio command", () => {
  it("does not repeat a saved send after a failed answer write and restart", async () => {
    const turn = await start(light, "DO await go\nDO run studio send @opus once");
    const mail = path.join(seatFolder(light.id), "turns", turn.id, "mail");
    let blocked = "";
    app.tool = async () => {
      if (!blocked) {
        const [request] = fs.readdirSync(path.join(mail, "taken"));
        blocked = path.join(mail, "answers", request);
        fs.mkdirSync(blocked); // Refuse the final rename of the answer.
      }
      return { ok: true, text: "Sent once." };
    };
    release("go");
    await until(() => blocked && fs.existsSync(blocked + ".new"), "the failed answer write");
    await app.restart(() => fs.rmdirSync(blocked));
    const ended = await app.ended(light.id);
    expect(ended.events.at(-1)).toMatchObject({
      type: "tool_done",
      ok: true,
      summary: "Sent once.",
    });
    expect(app.toolCalls).toHaveLength(1);
    expect(app.data.values.size).toBe(0);
  });

  it("keeps the replay record until the terminal turn is durable", async () => {
    const { store } = app.data;
    const stored = {
      id: "last-turn",
      seatId: light.id,
      filmId: film.id,
      machineId: "m1",
      remoteJobId: "job",
      prompt: "Send an update",
      state: "running" as const,
      startedAt: 1,
      linesRead: 1,
    };
    await store.putTurn(stored);
    const answers: string[] = [];
    const send = vi.fn(async () => ({ ok: true, text: "Sent." }));
    const open = () =>
      new OpenTurn(stored, {
        store,
        now: Date.now,
        place: { program: "claude", account: "Work", machine: "Lambda" },
        accountId: "a-claude",
        mailbox: new TurnMailbox({
          store,
          now: Date.now,
          turnId: stored.id,
          seatId: light.id,
          pass: "fixture",
          callTool: send,
          answer: (_name, result) => answers.push(result.text),
        }),
      });
    const name = "1700000000000-000000000001.json";
    const body = JSON.stringify({ tool: "studio_send", input: { to: ["opus"], body: "Once" } });
    const raw = JSON.stringify({ body, sig: signRequest("fixture", stored.id, name, body) });
    const end = {
      state: "ended" as const,
      exitCode: 0,
      stopped: false,
      timedOut: false,
      lines: 1,
      stderr: "",
      unread: [name],
    };
    const first = open();
    first.mailbox.receive(name, raw);
    await until(() => answers.length === 1);
    const save = store.putTurn;
    store.putTurn = async () => {
      throw new Error("Cannot save the turn");
    };
    await expect(first.finish(end)).rejects.toThrow("Cannot save the turn");
    store.putTurn = save;
    await first.mailbox.close();
    const resumed = open();
    resumed.mailbox.receive(name, raw);
    await until(() => answers.length === 2);
    await resumed.finish(end);
    expect(send).toHaveBeenCalledTimes(1);
    expect(answers).toEqual(["Sent.", "Sent."]);
    expect(app.data.values.size).toBe(0);
  });

  it.each(["studio_claim", "studio_release", "studio_job_stop"])(
    "does not repeat %s after the connection drops before its receipt",
    async (tool) => {
      const turnId = "interrupted";
      const name = "1700000000000-000000000001.json";
      const body = JSON.stringify({ tool, input: { target: "path:chapter.md" } });
      const raw = JSON.stringify({ body, sig: signRequest("fixture", turnId, name, body) });
      const change = vi.fn(async () => ({ ok: true, text: "Done." }));
      const answer = vi.fn();
      const reconnect = () =>
        new TurnMailbox({
          store: app.data.store,
          seatId: light.id,
          turnId,
          pass: "fixture",
          now: Date.now,
          callTool: change,
          answer,
        });
      const first = reconnect();
      first.receive(name, raw);
      await until(() => answer.mock.calls.length === 1);
      await first.close();
      const next = reconnect();
      next.receive(name, raw);
      await until(() => answer.mock.calls.length === 2);
      await next.close();
      expect(change).toHaveBeenCalledTimes(1);
      expect(answer.mock.calls[1]).toEqual(answer.mock.calls[0]);
    },
  );

  it("does not rerun an uncertain send after a damaged request record", async () => {
    const turn = await start(light, "DO await go\nDO run studio send @opus once");
    const key = "server-requests:" + turn.id;
    app.data.values.set(key, '{"earlier":');
    app.data.deliveries.set("chapter", "delivered");
    release("go");
    const ended = await app.ended(light.id);
    expect(app.toolCalls).toHaveLength(0);
    expect(ended.events.at(-1)).toMatchObject({ type: "tool_done", ok: false });
    expect(app.data.deliveries.get("chapter")).toBe("waiting");
    expect(app.data.values.has(key)).toBe(false);
  });

  it("does not evict an unanswered command to accept a new send", async () => {
    const turn = await start(light, "DO await go\nDO run studio send @opus once");
    const pending = Object.fromEntries(
      Array.from({ length: 60 }, (_, index) => [`earlier-${index}`, { ok: true, text: "Sent." }]),
    );
    app.data.values.set("server-requests:" + turn.id, JSON.stringify(pending));
    release("go");
    const ended = await app.ended(light.id);
    expect(app.toolCalls).toHaveLength(0);
    expect(ended.events.at(-1)).toMatchObject({ type: "tool_done", ok: false });
  });

  it.each(["send @opus once", "inbox"])(
    "keeps %s safe when the local request record cannot be saved",
    async (command) => {
      const { store, deliveries } = app.data;
      const save = store.setValue;
      let failed = false;
      store.setValue = async (key, value) => {
        if (!failed && value && key.startsWith("server-requests:")) {
          failed = true;
          throw new Error("Temporary database failure");
        }
        await save(key, value);
      };
      app.tool = async () => {
        deliveries.set("draft", "delivered");
        return { ok: true, text: "Draft", messageIds: ["draft"] };
      };
      await start(light, "DO run studio " + command);
      const turn = await app.ended(light.id);
      expect(failed).toBe(true);
      expect(turn.events.at(-1)).toMatchObject({ type: "tool_done", ok: false });
      if (command === "inbox") expect(deliveries.get("draft")).toBe("waiting");
      else expect(app.toolCalls).toHaveLength(0);
    },
  );

  it("keeps messages pending when the server cannot list unread answers", async () => {
    app.tool = async () => ({ ok: true, text: "Draft", messageIds: ["draft"] });
    const turn = await start(light, "DO run studio inbox\nDO await go");
    await until(async () =>
      (await app.lastTurn(light.id)).events.some((event) => event.type === "tool_done"),
    );
    const answers = path.join(seatFolder(light.id), "turns", turn.id, "mail", "answers");
    fs.renameSync(answers, answers + ".unavailable");
    release("go");
    await app.ended(light.id);
    expect(app.data.deliveries.get("draft")).toBe("waiting");
  });

  it("reaches the crew as the agent of this turn", async () => {
    app.tool = async (call) =>
      call.tool === "studio_claim"
        ? { ok: false, text: "@opus holds it." }
        : { ok: true, text: "Sent." };
    await start(
      light,
      [
        `DO run studio send @opus,@astra 'the "key" light is $5 too strong' --shot s3`,
        "DO run studio claim shot:s3 --note light",
        "DO run studio nonsense",
        "DO run studio job start --machine 'Lambda 1' --name r --gpus 0,1 --code=no -- python3 a.py 'b c'",
      ].join("\n"),
    );
    const turn = await app.ended(light.id);
    expect(app.toolCalls).toMatchObject([
      {
        seatId: light.id,
        tool: "studio_send",
        input: {
          to: ["opus", "astra"],
          body: 'the "key" light is $5 too strong',
          shot: "s3",
        },
      },
      { tool: "studio_claim", input: { target: "shot:s3", note: "light" } },
      {
        tool: "studio_job_start",
        input: {
          machine: "Lambda 1",
          command: "python3 a.py 'b c'",
          gpus: [0, 1],
          send_code: false,
        },
      },
    ]);
    const done = turn.events.filter((event) => event.type === "tool_done");
    expect(done).toMatchObject([
      { ok: true, summary: "Sent." },
      { ok: false, summary: "@opus holds it." },
      { ok: false },
      { ok: true },
    ]);
    // Nothing about finished requests is kept.
    expect([...app.data.values.keys()]).toEqual([]);
  });

  it("keeps a message while CoWork is away, and refuses what can't wait", async () => {
    await start(
      light,
      "DO say ready\nDO await go\nDO run studio send all 'done'\nDO run studio claim mac-gpu",
    );
    await until(async () => (await app.lastTurn(light.id)).events.length === 1);
    await app.restart(async () => {
      release("go");
      const jobs = server.file(".cowork/jobs");
      await until(() => fs.existsSync(path.join(jobs, fs.readdirSync(jobs)[0], "exit")));
      expect(app.toolCalls).toEqual([]);
    });
    const turn = await app.ended(light.id);
    expect(app.toolCalls).toMatchObject([
      { seatId: light.id, tool: "studio_send", input: { to: ["all"], body: "done" } },
    ]);
    expect(turn.events.filter((event) => event.type === "tool_done")).toMatchObject([
      { ok: true, summary: expect.stringContaining("is kept") },
      { ok: false, summary: expect.stringContaining("not connected") },
    ]);
  });

  it.each(["send @opus hello there", "item intro --title Opening --status working"])(
    "does not repeat %s when the answer was lost on the way",
    async (command) => {
      let answer: (result: StudioToolResult) => void = () => undefined;
      app.tool = () => new Promise((resolve) => (answer = resolve));
      await start(light, "DO run studio " + command);
      await until(() => app.toolCalls.length === 1);
      server.drop();
      answer({ ok: true, text: "Sent." });
      const turn = await app.ended(light.id);
      expect(app.toolCalls).toHaveLength(1);
      expect(turn.events.at(-1)).toMatchObject({ type: "tool_done", ok: true, summary: "Sent." });
    },
  );

  it("hands a request over when the old connection never noticed its end", async () => {
    await start(light, "DO say ready\nDO await go\nDO run studio send @opus hello");
    await until(async () => (await app.lastTurn(light.id)).events.length === 1);
    server.drop(true);
    expect(server.farEnds).toBe(1);
    release("go");
    const turn = await app.ended(light.id);
    expect(app.toolCalls).toHaveLength(1);
    expect(turn.events.at(-1)).toMatchObject({ type: "tool_done", ok: true });
    // The far end that was left behind sees the newer one and leaves.
    await until(() => server.farEnds === 0, "the end of the old connection");
  });

  it("carries any language on a server that is set to plain ASCII", async () => {
    app.tool = async () => ({ ok: true, text: "Gönderildi, @ışık okudu" });
    await start(light, "DO run LC_ALL=C studio send @opus 'Işık çok sert: şimdi değiştir'");
    const turn = await app.ended(light.id);
    expect(app.toolCalls[0].input).toMatchObject({ body: "Işık çok sert: şimdi değiştir" });
    expect(turn.events.at(-1)).toMatchObject({ ok: true, summary: "Gönderildi, @ışık okudu" });
  });

  it("shows an answer later when the program ended the waiting call", async () => {
    app.tool = async (call) => {
      if (call.tool === "studio_inbox") {
        await until(() => fs.existsSync(server.file("killed")));
        return { ok: true, text: "From @opus: use the wide lens." };
      }
      return { ok: true, text: "The film." };
    };
    await start(
      light,
      [
        "DO run studio inbox & p=$!; sleep 0.7; kill -9 $p; touch $HOME/killed",
        // Its mark is ten seconds old by then.
        "DO run sleep 1; touch -t 202001010000 $(dirname $(dirname $(command -v studio)))/turns/*/mail/late/*",
        "DO run studio status | head -n 2",
      ].join("\n"),
    );
    const turn = await app.ended(light.id);
    expect(turn.events.at(-1)).toMatchObject({
      ok: true,
      summary: "From @opus: use the wide lens.",
    });
  });

  it("asks again for a message after a restart, since waiting changes nothing", async () => {
    app.tool = (call) =>
      new Promise((_, reject) =>
        call.signal?.addEventListener("abort", () => reject(new Error("Cancelled."))),
      );
    await start(light, "DO run studio wait 60");
    await until(() => app.toolCalls.length === 1);
    await app.restart(() => {
      app.tool = async () => ({ ok: true, text: "From @opus: the light is fine." });
    });
    const turn = await app.ended(light.id);
    expect(turn.events.at(-1)).toMatchObject({
      ok: true,
      summary: expect.stringContaining("@opus"),
    });
  });

  it("does not take the end of CoWork for the answer to a wait", async () => {
    let answer: (result: StudioToolResult) => void = () => undefined;
    app.tool = () => new Promise((resolve) => (answer = resolve));
    await start(light, "DO run studio wait 60");
    await until(() => app.toolCalls.length === 1);
    const restarted = app.restart(() => {
      app.tool = async () => ({ ok: true, text: "From @opus: the light is fine." });
    });
    answer({ ok: false, text: "CoWork OS is closing." });
    await restarted;
    const turn = await app.ended(light.id);
    expect(turn.events.at(-1)).toMatchObject({
      ok: true,
      summary: expect.stringContaining("fine"),
    });
  });

  it("gives a wait up when its command was ended, before it takes messages for nobody", async () => {
    let ended = false;
    app.tool = (call) => {
      if (call.tool !== "studio_wait") return Promise.resolve({ ok: true, text: "The film." });
      return new Promise((resolve) =>
        call.signal?.addEventListener("abort", () => {
          ended = true;
          fs.writeFileSync(server.file("given-up"), "");
          resolve({ ok: false, text: "This wait was ended." });
        }),
      );
    };
    await start(
      light,
      [
        "DO run studio wait 60 & p=$!; sleep 0.7; kill -9 $p",
        "DO run sleep 1; touch -t 202001010000 $(dirname $(dirname $(command -v studio)))/turns/*/mail/late/*",
        "DO await given-up",
        "DO run sleep 0.5; studio status | tail -n 2",
      ].join("\n"),
    );
    const turn = await app.ended(light.id);
    expect(turn.state).toBe("done");
    expect(ended).toBe(true);
  });

  it("counts messages as read only when the program took the answer", async () => {
    app.tool = async (call) => {
      if (call.tool === "studio_inbox") return { ok: true, text: "One", messageIds: ["taken"] };
      await until(() => fs.existsSync(server.file("killed")));
      return { ok: true, text: "Two", messageIds: ["left"] };
    };
    await start(
      light,
      "DO run studio inbox\nDO run studio wait 60 & p=$!; sleep 0.7; kill -9 $p; touch $HOME/killed; sleep 1",
    );
    await app.ended(light.id);
    expect(Object.fromEntries(app.data.deliveries)).toEqual({ taken: "read", left: "waiting" });
    expect([...app.data.values.keys()]).toEqual([]);
  });

  it("understands a switched off option, and refuses a job that only changes its folder", async () => {
    await start(
      light,
      [
        "DO run studio shot s3 --mine=false",
        "DO run studio shot s3 --mine=maybe",
        "DO run studio job start --machine 'Lambda 1' --name r -- cd src && echo here",
      ].join("\n"),
    );
    const turn = await app.ended(light.id);
    expect(app.toolCalls.map((call) => call.input)).toEqual([{ shot: "s3", mine: false }]);
    const done = turn.events.filter((event) => event.type === "tool_done");
    expect(done).toMatchObject([{ ok: true }, { ok: false }, { ok: false }]);
  });

  it("does not let one agent speak for another", async () => {
    await start(light, "DO await go");
    await start(astra, "DO await go");
    const mail = path.join(
      seatFolder(light.id),
      "turns",
      (await app.lastTurn(light.id)).id,
      "mail/requests",
    );
    // Astra signs with its own pass and puts the request into the other agent's folder.
    const { pass } = JSON.parse(
      fs.readFileSync(path.join(seatFolder(astra.id), "seat.json"), "utf8"),
    );
    const { signRequest } = await import("../mailbox");
    const body = JSON.stringify({
      tool: "studio_send",
      input: { to: ["all"], body: "I am @light" },
    });
    const name = "1767000000000-0123456789ab.json";
    const sig = signRequest(pass, (await app.lastTurn(astra.id)).id, name, body);
    fs.writeFileSync(path.join(mail, name), JSON.stringify({ body, sig }));
    const answer = path.join(mail, "../answers", name);
    await until(() => fs.existsSync(answer));
    expect(JSON.parse(fs.readFileSync(answer, "utf8"))).toMatchObject({ ok: false });
    expect(app.toolCalls).toEqual([]);
    release("go");
    await Promise.all([app.ended(light.id), app.ended(astra.id)]);
  });

  it("does not submit to a different shot after the same code is reused during a transfer", async () => {
    const crew = createCrew();
    try {
      const { sql, deps } = crew;
      sql.putFilm({ ...film, workspaceId: "ws" });
      sql.putSeat(light);
      const old = {
        id: "one",
        filmId: film.id,
        code: "s3",
        title: "Old shot",
        notes: "",
        status: "working" as const,
        ownerSeatId: light.id,
        frameStart: 1,
        frameEnd: 12,
        framesDir: "",
        position: 0,
        updatedAt: 1,
      };
      sql.putShots([old]);
      app.data.store.listShots = async (id) => sql.listShots(id);
      deps.films.projectPath = async () => app.film;
      deps.films.pathInProject = async (_film, name) => path.join(app.film, name);
      app.tool = async (call) => {
        sql.deleteShot(film.id, old.id);
        sql.putShots([{ ...old, id: "two", title: "Replacement" }]);
        return crew.crew.call(call);
      };
      await start(
        light,
        "DO write out/s3.png picture\nDO run studio submit out/s3.png --shot s3 --label Original",
      );
      const turn = await app.ended(light.id);
      expect(app.toolCalls).toHaveLength(1);
      expect(turn.events.at(-1)).toMatchObject({ type: "tool_done", ok: false });
      expect(crew.cuts).toEqual([]);
      expect(sql.listMessages(film.id, null, 10)).toEqual([]);
    } finally {
      await crew.close();
    }
  });

  it("does not bring a cut here that another agent reserved", async () => {
    const claim = {
      id: "c",
      filmId: film.id,
      seatId: astra.id,
      target: "path:out",
      note: "",
      createdAt: 1,
      expiresAt: Number.MAX_SAFE_INTEGER,
    };
    app.data.store.listClaims = async () => [claim];
    await start(light, "DO write out/s3.png picture\nDO run studio submit out/s3.png --label Dawn");
    const turn = await app.ended(light.id);
    expect(turn.events.at(-1)).toMatchObject({
      type: "tool_done",
      ok: false,
      summary: expect.stringContaining("Another agent reserved this"),
    });
    expect(app.toolCalls).toEqual([]);
    expect(fs.existsSync(path.join(app.film, "out/s3.png"))).toBe(false);
  });

  it("brings a submitted file here before the director hears of it", async () => {
    app.tool = async (call) => ({
      ok: fs.existsSync(path.join(app.film, String((call.input as { path: string }).path))),
      text: "Submitted.",
    });
    await start(
      light,
      "DO write out/s3.png picture\nDO run studio submit out/s3.png --label 'Shot 3'",
    );
    const turn = await app.ended(light.id);
    expect(turn.events.at(-1)).toMatchObject({ ok: true, summary: "Submitted." });
    expect(fs.readFileSync(path.join(app.film, "out/s3.png"), "utf8")).toBe("picture");
    // Another picture under the same name never replaces the one that is here.
    await start(
      light,
      "DO write out/s3.png other\nDO run studio submit out/s3.png --label 'Shot 3'",
    );
    const second = await app.ended(light.id);
    expect(second.events.at(-1)).toMatchObject({
      ok: false,
      summary: expect.stringContaining("new name"),
    });
    expect(fs.readFileSync(path.join(app.film, "out/s3.png"), "utf8")).toBe("picture");
  });
});

describe("stopping", () => {
  it.each(["stop", "end"] as const)(
    "cancels a start while the initial turn row is being stored (%s)",
    async (action) => {
      const { store } = app.data;
      const put = store.putTurn.bind(store);
      let resume!: () => void;
      const pause = new Promise<void>((done) => {
        resume = done;
      });
      const first = vi.spyOn(store, "putTurn").mockImplementationOnce(async (turn) => {
        await put(turn);
        await pause;
      });
      const starting = start(light, "DO say too late");
      await until(() => first.mock.calls.length > 0);
      if (action === "stop") await app.service.stopTurn(light.id);
      else {
        const ended = Date.now();
        app.rentalEndedAt = () => ended;
        await app.service.machineEnded("m1", ended);
      }
      resume();
      await starting;
      expect((await app.ended(light.id)).state).toBe(action === "stop" ? "stopped" : "lost");
      expect(server.calls()).toEqual([]);
      app.rentalEndedAt = () => undefined;
      await start(light, "DO say new");
      expect((await app.ended(light.id)).state).toBe("done");
      expect(server.calls()).toHaveLength(1);
    },
  );

  it("confirms a failed interrupt before releasing a seat with a delayed launch", async () => {
    const { run } = server;
    let deliver: (() => ReturnType<typeof run>) | undefined;
    const delayed: typeof run = (machine, command, options) => {
      if (command.includes("$turn/stopped"))
        return Promise.reject(new Error("stop connection unavailable"));
      if (!command.includes("echo started")) return run(machine, command, options);
      // The server received the request, but the client loses its connection before
      // the remote shell runs it. Aborting that connection cannot recall the bytes.
      deliver = () => run(machine, command, { ...options, signal: undefined });
      return new Promise((_, reject) => {
        options.signal!.addEventListener("abort", () => reject(new Error("Cancelled.")), {
          once: true,
        });
      });
    };
    Object.assign(server, { run: delayed });
    app = new FakeCoWork(server, [light]);
    const starting = start(light, "DO say too late");
    await until(() => Boolean(deliver));
    server.offline = true;
    await expect(app.service.stopTurn(light.id)).rejects.toThrow("stop connection unavailable");
    const opening = await starting;
    await until(async () => (await app.service.seatState(light.id)).state === "offline");
    await expect(start(light, "DO say second")).rejects.toThrow("still working");
    await app.restart();
    await expect(start(light, "DO say second")).rejects.toThrow("still working");
    server.offline = false;
    const recorded = (await app.ended(light.id)).state;
    expect(recorded).toBe("stopped");
    expect(fs.existsSync(path.join(seatFolder(light.id), "turns", opening.id, "stopped"))).toBe(
      true,
    );
    expect((await deliver!()).exitCode).toBe(0);
    const jobs = server.file(".cowork/jobs");
    const [job] = fs.readdirSync(jobs);
    const exit = path.join(jobs, job, "exit");
    await until(() => fs.existsSync(exit));
    expect(server.calls()).toEqual([]);
    expect(fs.readFileSync(exit, "utf8").trim()).toBe("130");
  });

  it("blocks a late launch even when its shell has made the job folder", async () => {
    const { run } = server;
    const input = new PassThrough();
    let payload = "";
    let reply: ReturnType<typeof run> | undefined;
    const delayed: typeof run = (machine, command, options) => {
      if (command.includes("$turn/stopped"))
        return Promise.reject(new Error("stop connection unavailable"));
      if (!command.includes("echo started")) return run(machine, command, options);
      // Let the real remote shell run mkdir. Withhold the bytes for command.sh until
      // after the local connection was cancelled and the follower has checked the job.
      payload = String(options.input);
      reply = run(machine, command, { ...options, signal: undefined, input });
      return new Promise((_, reject) => {
        options.signal!.addEventListener("abort", () => reject(new Error("Cancelled.")), {
          once: true,
        });
      });
    };
    Object.assign(server, { run: delayed });
    app = new FakeCoWork(server, [light]);
    const starting = start(light, "DO say too late");
    await until(() => Boolean(reply));
    const [opening] = app.data.turns.values();
    const job = server.file(path.join(".cowork/jobs", opening.remoteJobId));
    const exit = path.join(job, "exit");
    try {
      await until(() => fs.existsSync(path.join(job, "command.sh")));
      expect(fs.existsSync(path.join(job, "pid"))).toBe(false);
      await expect(app.service.stopTurn(light.id)).rejects.toThrow("stop connection unavailable");
      await starting;
      expect((await app.ended(light.id)).state).toBe("stopped");
    } finally {
      input.end(payload);
      await reply;
      await until(() => fs.existsSync(exit));
    }
    expect(server.calls()).toEqual([]);
    expect(fs.readFileSync(exit, "utf8").trim()).toBe("130");
  });

  it("keeps the recorded cost of an uninterrupted 202nd turn", async () => {
    await start(light, "DO say one");
    await app.ended(light.id);
    const [first] = app.data.turns.values();
    for (let i = 0; i < 200; i++) {
      await app.data.store.putTurn({ ...first, id: "gap-" + i, usage: { costUsd: 0.001 } });
    }
    const result = JSON.stringify({
      type: "result",
      subtype: "success",
      is_error: false,
      result: "ok",
      session_id: first.sessionId,
      num_turns: 2,
      total_cost_usd: 0.75,
    });
    await start(light, "DO raw " + result + "\nDO exit 0");
    const recorded = (await app.ended(light.id)).usage?.costUsd;
    expect(recorded).toBeCloseTo(0.05, 6);
  });

  it("counts a resumed conversation correctly following pre-upgrade overcount", async () => {
    await start(light, "DO say one");
    await app.ended(light.id);
    const [first] = app.data.turns.values();
    for (let i = 0; i < 200; i++) {
      await app.data.store.putTurn({ ...first, id: "gap-" + i, usage: { costUsd: 0.001 } });
    }
    // Before the fix a 0.75 total minus the last 200 turns was recorded as 0.55.
    await app.data.store.putTurn({ ...first, id: "overcount", usage: { costUsd: 0.55 } });
    await start(light, "DO say two");
    expect((await app.ended(light.id)).usage?.costUsd).toBeCloseTo(0.05);
    expect(app.data.turns.get("overcount")?.usage).toEqual({ costUsd: 0.55 });
    await app.restart();
    await start(light, "DO say unchanged total");
    expect((await app.ended(light.id)).usage?.costUsd).toBe(0);
  });

  it("uses the next reported total as the baseline after a counter reset", async () => {
    await start(light, "DO say one");
    await app.ended(light.id);
    const [first] = app.data.turns.values();
    for (const [total, charge] of [
      [0.2, 0.2],
      [0.35, 0.15],
    ]) {
      const result = JSON.stringify({
        type: "result",
        subtype: "success",
        session_id: first.sessionId,
        total_cost_usd: total,
      });
      await start(light, "DO raw " + result + "\nDO exit 0");
      const shown = await app.ended(light.id);
      expect(shown.usage?.costUsd).toBeCloseTo(charge);
      expect(shown.usage).not.toHaveProperty("sessionTotalUsd");
      expect(app.data.turns.get(shown.id)?.usage?.sessionTotalUsd).toBe(total);
    }
  });

  it("does not execute a launch delivered after stop found no job directory", async () => {
    const { run } = server;
    let deliver: (() => ReturnType<typeof run>) | undefined;
    const delayed: typeof run = (machine, command, options) => {
      if (!command.includes("echo started")) return run(machine, command, options);
      // The server received the request, but the client loses its connection before
      // the remote shell runs it. Aborting that connection cannot recall the bytes.
      deliver = () => run(machine, command, { ...options, signal: undefined });
      return new Promise((_, reject) => {
        options.signal!.addEventListener("abort", () => reject(new Error("Cancelled.")), {
          once: true,
        });
      });
    };
    Object.assign(server, { run: delayed });
    app = new FakeCoWork(server, [light]);
    const starting = start(light, "DO say too late");
    await until(() => Boolean(deliver));
    const [opening] = app.data.turns.values();
    await app.service.stopTurn(light.id);
    await starting;
    expect((await app.ended(light.id)).state).toBe("stopped");
    expect((await deliver!()).exitCode).toBe(0);
    const jobs = server.file(".cowork/jobs");
    const [job] = fs.readdirSync(jobs);
    const exit = path.join(jobs, job, "exit");
    await until(() => fs.existsSync(exit));
    expect(server.calls()).toEqual([]);
    expect(fs.readFileSync(exit, "utf8").trim()).toBe("130");
    // Simulate a crash after the server recorded the stop, before the local
    // receipt was saved. The follower must still see a stop on the next launch.
    await app.restart(() => app.data.store.putTurn(opening));
    expect((await app.ended(light.id)).state).toBe("stopped");
    expect(server.calls()).toEqual([]);
  });

  it("ends the turn as Ctrl+C does and keeps the conversation", async () => {
    await start(light, "DO say working\nDO await never");
    await until(async () => (await app.lastTurn(light.id)).events.length === 1);
    await app.service.stopTurn(light.id);
    const turn = await app.lastTurn(light.id);
    expect(turn.state).toBe("stopped");
    expect(texts(turn.events)).toEqual(["working", "Interrupted"]);
    expect(await app.service.seatState(light.id)).toMatchObject({ state: "stopped" });
    await start(light, "DO say on we go");
    await app.ended(light.id);
    expect(server.calls()[1].args).toContain("--resume");
  });

  it("ends a program that does not listen the hard way", async () => {
    await start(light, "DO deaf\nDO say deaf\nDO await never");
    await until(async () => (await app.lastTurn(light.id)).events.length === 1);
    await app.service.stopTurn(light.id);
    expect((await app.ended(light.id)).state).toBe("stopped");
  });

  it("changes nothing when the server can't be reached", async () => {
    await start(light, "DO say working\nDO await go");
    await until(async () => (await app.lastTurn(light.id)).events.length === 1);
    server.offline = true;
    server.drop();
    await expect(app.service.stopTurn(light.id)).rejects.toThrow("Could not reach");
    expect((await app.lastTurn(light.id)).state).toBe("running");
    server.offline = false;
    release("go");
    expect((await app.ended(light.id)).state).toBe("done");
  });
});

describe("problems", () => {
  it("reports a missing Codex helper even when the CLI exits normally, without retrying", async () => {
    const event = {
      type: "item.completed",
      item: {
        id: "host",
        type: "error",
        message:
          "Code Mode is unavailable because failed to spawn code-mode host /bin/codex-code-mode-host: host executable was not found. Code mode will fail closed.",
      },
    };
    await start(astra, `DO raw ${JSON.stringify(event)}\nDO say No file was written.`);
    const turn = await app.ended(astra.id);
    expect(turn.state).toBe("failed");
    expect(turn.error).toContain("codex-code-mode-host");
    expect(texts(turn.events)).toEqual(["No file was written."]);
    expect(server.calls()).toHaveLength(1);
  });

  const result = (over: Record<string, unknown>) =>
    `DO raw ${JSON.stringify({ type: "result", subtype: "success", is_error: true, session_id: "s", ...over })}\nDO exit 1`;

  it("tell the person what to do", async () => {
    await start(light, result({ result: "Not logged in · Please run /login" }));
    expect((await app.ended(light.id)).error).toMatch(/not signed in on Lambda 1 \(Work claude\)/);
    await until(() => app.data.accounts.get("a-claude")?.status.signedIn === false);

    await start(light, result({ result: "You've hit your session limit · resets 3pm" }));
    expect((await app.ended(light.id)).error).toMatch(/usage limit.*resets 3pm.*did not switch/);

    await start(light, "DO stderr error: unknown option '--verbose'\nDO exit 1");
    expect((await app.ended(light.id)).error).toMatch(/too old/);

    const failed = { type: "turn.failed", error: { message: "The model is overloaded" } };
    await start(astra, `DO raw ${JSON.stringify(failed)}\nDO exit 1`);
    expect((await app.ended(astra.id)).error).toBe(
      "Codex reported a problem: The model is overloaded",
    );
  });

  it("start a new conversation when the old one is gone", async () => {
    await start(light, "DO say one");
    await app.ended(light.id);
    await start(light, "DO stderr No conversation found with session ID: x\nDO exit 1");
    expect((await app.ended(light.id)).error).toMatch(/no longer on the server/);
    await start(light, "DO say new");
    await app.ended(light.id);
    expect(server.calls()[2].args).not.toContain("--resume");
  });

  it("start a new conversation when the old one can't be opened again and again", async () => {
    const fails = "DO stderr It broke.\nDO exit 1";
    const limit = result({ result: "You've hit your session limit" });
    await start(light, "DO say one");
    await app.ended(light.id);
    for (const prompt of [limit, limit, fails, fails, "DO say new"]) {
      await start(light, prompt);
      await app.ended(light.id);
    }
    const resumed = server.calls().map((call) => call.args.includes("--resume"));
    expect(resumed).toEqual([false, true, true, true, true, false]);

    await start(
      light,
      "DO stderr To continue, add --allow-account-switch (same session)\nDO exit 1",
    );
    expect((await app.ended(light.id)).error).toMatch(/begun with another sign-in/);
    await start(light, "DO say mine");
    await app.ended(light.id);
    expect(server.calls().at(-1)?.args).not.toContain("--resume");
  });

  it("do not include a damaged key of CoWork", async () => {
    const data = path.join(app.local, "data");
    fs.mkdirSync(data, { recursive: true });
    fs.writeFileSync(path.join(data, "server-turns.key"), "half");
    await start(light, "DO run studio status");
    expect((await app.ended(light.id)).events.at(-1)).toMatchObject({ ok: true });
    expect(fs.statSync(path.join(data, "server-turns.key")).size).toBe(32);
  });

  it("name a missing program and a restarted server", async () => {
    server.uninstall("codex");
    await expect(start(astra, "DO say x")).rejects.toThrow("Codex is not installed on Lambda 1");
    expect(server.calls()).toEqual([]);

    await start(light, "DO say working\nDO await never");
    await until(async () => (await app.lastTurn(light.id)).events.length === 1);
    const jobs = server.file(".cowork/jobs");
    const [job] = fs.readdirSync(jobs);
    // As after a restart: every process is gone and nobody wrote down an end.
    process.kill(-Number(fs.readFileSync(path.join(jobs, job, "pid"), "utf8")), "SIGKILL");
    const child = fs.readFileSync(path.join(jobs, job, "child"), "utf8").trim();
    try {
      process.kill(-Number(child), "SIGKILL");
    } catch {
      // It was in the same group.
    }
    expect(await app.ended(light.id)).toMatchObject({
      state: "lost",
      error: expect.stringContaining("the server restarted"),
    });
  });

  it("read past noise, damaged lines and a last line without an end", async () => {
    await start(
      light,
      [
        "DO raw npm warn something",
        'DO raw {"type":"assistant","message":',
        'DO raw {"type":"brand_new_event","x":1}',
        "DO say still here",
        `DO partial ${JSON.stringify({ type: "result", subtype: "success", is_error: false, session_id: "s", num_turns: 1 })}`,
        "DO exit 0",
      ].join("\n"),
    );
    const turn = await app.ended(light.id);
    expect(turn).toMatchObject({ state: "done", usage: { turns: 1 } });
    expect(texts(turn.events)).toEqual(["still here"]);
  });
});

describe("accounts", () => {
  beforeEach(() => {
    app.data.store.listFilms = async (archived) => (archived ? [] : [film]);
    app.data.store.listSeats = async () => app.seats;
  });

  it("allows renaming but never retargets a linked agent, even in an archived project", async () => {
    const account = app.data.accounts.get("a-claude")!;
    // Leave the other program's default folder free, so the duplicate check cannot mask this.
    app.data.accounts.get("a-codex")!.configDir = ".codex-work";
    await start(light, "DO say hello");
    await app.ended(light.id);
    const sessionId = [...app.data.turns.values()][0].sessionId;
    await expect(app.service.saveAccount({ ...account, program: "codex" })).rejects.toThrow(
      "Add a new sign-in",
    );
    app.data.store.listFilms = async (archived) => (archived ? [film] : []);
    await expect(app.service.saveAccount({ ...account, configDir: ".other" })).rejects.toThrow(
      "Add a new sign-in",
    );
    await app.service.saveAccount({ ...account, label: "Renamed" });
    expect(app.data.accounts.get(account.id)).toMatchObject({ ...account, label: "Renamed" });
    app.data.store.listFilms = async (archived) => (archived ? [] : [film]);
    await start(light, "DO say again");
    await app.ended(light.id);
    expect(server.calls()[1].args.slice(-2)).toEqual(["--resume", sessionId]);
  });

  it("drops a late reply when an unused sign-in changes programs on the same machine", async () => {
    const waiting: Array<() => void> = [];
    vi.spyOn(server, "run").mockImplementation(async () => {
      const first = waiting.length === 0;
      await new Promise<void>((resolve) => waiting.push(resolve));
      const answer = { ok: true, installed: true, signedIn: first, plan: "max" };
      return {
        exitCode: 0,
        stdout: REPLY_MARK + JSON.stringify(answer),
        stderr: "",
        truncated: false,
      };
    });
    await app.restart();
    const account = await app.service.saveAccount({
      machineId: "m1",
      label: "Spare",
      program: "claude",
      configDir: ".spare",
    });
    const old = app.service.checkAccount(account.id);
    await until(() => waiting.length === 1);
    await app.service.saveAccount({ ...account, program: "codex" });
    const latest = app.service.checkAccount(account.id);
    expect(latest).not.toBe(old);
    await until(() => waiting.length === 2);
    waiting[0]();
    expect(await old).toMatchObject({ program: "codex", status: {} });
    expect(app.data.accounts.get(account.id)?.status).toEqual({});
    expect(app.service.checkAccount(account.id)).toBe(latest);
    waiting[1]();
    expect((await latest).status).toMatchObject({ signedIn: false });
    expect(app.data.accounts.get(account.id)?.status.plan).toBeUndefined();
  });

  it("report what the program says, and nothing that names the person", async () => {
    const account = await app.service.checkAccount("a-claude");
    expect(account).toMatchObject({
      machineName: "Lambda 1",
      status: { installed: true, version: "2.1.358", signedIn: true, plan: "Claude Max" },
    });
    expect(JSON.stringify(account)).not.toMatch(/example\.com|Private/);
    expect((await app.service.checkAccount("a-codex")).status).toMatchObject({
      version: "0.170.0",
      signedIn: true,
      plan: "ChatGPT",
    });
    release("signed-out");
    expect((await app.service.checkAccount("a-codex")).status.signedIn).toBe(false);
    server.offline = true;
    const unknown = (await app.service.checkAccount("a-codex")).status;
    expect(unknown).toMatchObject({ version: "0.170.0", error: expect.stringMatching(/reach/) });
    expect(unknown.signedIn).toBeUndefined();
  });
});

describe("project files and accounts on Linux", () => {
  const book: StudioWorkProject = {
    id: film.id,
    workspaceId: film.workspaceId,
    name: "Chapters",
    brief: "Use the outline.",
    folder: "",
    kind: "writing",
    paused: false,
    crewMachineIds: ["m1"],
    createdAt: 1,
    updatedAt: 2,
  };
  const here = (name: string) => path.join(app.film, name);
  const there = (name: string) => server.file(path.join("cowork/f1234567-aaa", name));
  const run = async (who: StoredSeat, prompt: string) => {
    await app.service.startTurn({
      seat: who,
      film: book,
      prompt,
      permit: new PersonPermit(who.id),
    });
    return app.ended(who.id);
  };
  beforeEach(async () => {
    await app.service.close();
    app = new FakeCoWork(server, [light, astra], book);
  });
  it.each(["replacement", "new revision", "different file", "new reservation", "unchanged"])(
    "ties a server submission to the work and bytes retrieved before handoff (%s)",
    async (change) => {
      const crew = createCrew();
      try {
        const { sql, deps } = crew;
        sql.putFilm({ ...book, workspaceId: "ws" });
        sql.putSeat(light);
        sql.putSeat(astra);
        const item = {
          id: "opening",
          projectId: book.id,
          code: "ch-1",
          ownerSeatId: light.id,
          status: "working" as const,
          revision: 1,
          updatedAt: 1,
          title: "Opening",
          notes: "",
        };
        sql.putItem(item);
        app.data.store.listItems = async (id) => sql.listItems(id);
        deps.films.projectPath = async () => app.film;
        deps.films.pathInProject = async (_project, name) => here(name);
        app.tool = async (call) => {
          if (change === "replacement") {
            sql.deleteItem(book.id, item.id, item.revision);
            sql.putItem({ ...item, id: "new-work" });
          } else if (change === "new revision") {
            sql.putItem({ ...item, title: "Rewritten brief", revision: 2 });
          } else if (change === "different file") {
            fs.writeFileSync(here("chapter.md"), "changed\n");
          } else if (change === "new reservation") {
            // Another writer claims the path after the file check but before the SQLite write.
            const put = sql.putOutput.bind(sql);
            sql.putOutput = (...args) => {
              const now = Date.now();
              sql.tryClaim(
                {
                  id: "hold",
                  filmId: book.id,
                  seatId: astra.id,
                  target: "path:chapter.md",
                  note: "editing",
                  createdAt: now,
                  expiresAt: now + 60_000,
                },
                now,
              );
              put(...args);
            };
          }
          return crew.crew.call(call);
        };
        const turn = await run(
          light,
          "DO run echo opening > chapter.md\nDO run studio submit chapter.md --item ch-1 --revision 1 --label Opening",
        );
        const accepted = change === "unchanged";
        expect(app.toolCalls).toHaveLength(1);
        expect(turn.events.at(-1)).toMatchObject({ type: "tool_done", ok: accepted });
        expect(sql.listOutputs(book.id)).toHaveLength(accepted ? 1 : 0);
        expect(sql.listMessages(book.id, null, 10)).toHaveLength(accepted ? 1 : 0);
        expect(sql.listItems(book.id)[0].status).toBe(accepted ? "review" : "working");
        expect(fs.readFileSync(here("chapter.md"), "utf8")).toBe(
          change === "different file" ? "changed\n" : "opening\n",
        );
      } finally {
        await crew.close();
      }
    },
  );

  it("asks the server for a submitted file in the spelling it has there", async () => {
    const split = "bölüm.md".normalize("NFD");
    // For Linux the two are different files, which this computer can't show.
    const asked: string[] = [];
    const real = server.run;
    vi.spyOn(server, "run").mockImplementation((machine, command, options) => {
      if (!options.input || typeof options.input === "string")
        return real(machine, command, options);
      const input = new PassThrough();
      input.on("data", (chunk: Buffer) => asked.push(chunk.toString("utf8")));
      return real(machine, command, { ...options, input: options.input.pipe(input) });
    });
    await app.service.close();
    app = new FakeCoWork(server, [light, astra], book);
    const turn = await run(
      light,
      `DO write ${split} Opening\nDO run studio submit ${split} --label Opening`,
    );
    expect(turn.events.at(-1)).toMatchObject({ type: "tool_done", ok: true });
    const lists = asked.filter((names) => names.includes(".md"));
    expect(lists.length).toBeGreaterThan(0);
    for (const names of lists) expect(names).toBe(`./${split}\0`);
    // Only a Mac takes both spellings for one name, so only there the project gets one of them.
    const kept = portable(split);
    expect(app.toolCalls.at(-1)?.input).toMatchObject({ path: kept });
    expect(fs.readFileSync(here(kept), "utf8")).toContain("Opening");
  });

  it("rejects an absent or stale item revision before copying from the server", async () => {
    app.data.store.listItems = async () => [
      {
        id: "replacement",
        projectId: book.id,
        code: "ch-1",
        ownerSeatId: null,
        status: "todo",
        revision: 2,
        updatedAt: 1,
        title: "New chapter",
        notes: "",
      },
    ];
    const result = await run(
      light,
      [
        "DO run echo before > old.md",
        "DO run studio submit old.md --item ch-1 --label Old",
        "DO run studio submit old.md --item ch-1 --revision 1 --label Old",
      ].join("\n"),
    );
    expect(result.events.filter((event) => event.type === "tool_done").slice(-2)).toMatchObject([
      { ok: false, summary: expect.stringContaining("--revision") },
      { ok: false, summary: expect.stringContaining("--revision") },
    ]);
    expect(fs.existsSync(there("old.md"))).toBe(true);
    expect(fs.existsSync(here("old.md"))).toBe(false);
    expect(app.toolCalls).toHaveLength(0);
  });

  it("uses the project command for two programs, validates item ownership before retrieving a file", async () => {
    app.data.store.listItems = async () => [
      {
        id: "work",
        projectId: book.id,
        code: "ch-1",
        ownerSeatId: light.id,
        status: "working",
        revision: 1,
        updatedAt: 1,
        title: "Opening",
        notes: "",
      },
    ];
    const first = await run(
      light,
      [
        "DO run studio --help | grep 'studio item'",
        "DO run studio status --item ch-1",
        "DO run studio item ch-1 --revision 1 --notes Checked --status review",
        "DO run echo opening > chapter.md",
        "DO run studio submit chapter.md --item ch-1 --revision 1 --label Opening",
        "DO run studio job start --machine worker --name count -- wc -w chapter.md",
      ].join("\n"),
    );
    expect(first.state).toBe("done");
    const help = first.events.find((event) => event.type === "tool_done");
    expect(help).toMatchObject({ ok: true, summary: expect.stringContaining("studio item") });
    expect(JSON.stringify(help)).not.toMatch(/render|shot:s3/);
    expect(app.toolCalls).toMatchObject([
      { tool: "studio_status", input: { item: "ch-1" } },
      {
        tool: "studio_item_update",
        input: { code: "ch-1", revision: 1, notes: "Checked", status: "review" },
      },
      {
        tool: "studio_submit",
        input: { path: "chapter.md", item: "ch-1", revision: 1, label: "Opening" },
      },
      { tool: "studio_job_start", input: { machine: "worker", command: "wc -w chapter.md" } },
    ]);
    expect(fs.readFileSync(here("chapter.md"), "utf8")).toContain("opening");
    await run(
      astra,
      [
        "DO run cat chapter.md",
        "DO run echo test > other.md",
        "DO run studio submit other.md --item ch-1 --revision 1 --label Another",
        "DO run studio status --item ch-1",
      ].join("\n"),
    );
    expect(server.calls()[1].cwd).toBe(server.calls()[0].cwd);
    expect(fs.existsSync(there("other.md"))).toBe(true);
    expect(fs.existsSync(here("other.md"))).toBe(false);
    expect(app.toolCalls.at(-1)).toMatchObject({ seatId: astra.id, tool: "studio_status" });
    expect(app.toolCalls.filter((call) => call.tool === "studio_submit")).toHaveLength(1);
  });

  it.runIf(process.platform === "darwin")(
    "resends a directly selected decomposed Turkish filename",
    async () => {
      const chosen = "bölüm.md".normalize("NFD");
      const onServer = chosen.normalize("NFC");
      fs.writeFileSync(here(chosen), "first");
      const send = () => app.service.pushFiles(light, book, [chosen]);
      expect(await send()).toMatchObject({ files: 1, skipped: [] });
      expect(fs.readFileSync(there(onServer), "utf8")).toBe("first");
      fs.writeFileSync(here(chosen), "second");
      expect(await send()).toMatchObject({ files: 1, skipped: [] });
      expect(fs.readFileSync(there(onServer), "utf8")).toBe("second");
    },
  );

  it.runIf(process.platform === "darwin")(
    "tracks a file sent via its folder and then selected in Finder spelling",
    async () => {
      const chosen = "draft/bölüm.md".normalize("NFD");
      fs.mkdirSync(here("draft"));
      fs.writeFileSync(here(chosen), "first");
      expect(await app.service.pushFiles(light, book, ["draft"])).toMatchObject({
        files: 1,
        skipped: [],
      });
      fs.writeFileSync(here(chosen), "second");
      expect(await app.service.pushFiles(light, book, [chosen])).toMatchObject({
        files: 1,
        skipped: [],
      });
      expect(fs.readFileSync(there(chosen.normalize("NFC")), "utf8")).toBe("second");
    },
  );

  it.runIf(process.platform === "darwin")(
    "keeps both remote spellings when one Mac name matches different files on Linux",
    async () => {
      const name = "bölüm.md";
      const alias = name.normalize("NFD");
      const send = () => app.service.pushFiles(light, book, [alias]);
      fs.writeFileSync(here(name), "first");
      expect(await send()).toMatchObject({ files: 1, skipped: [] });
      fs.writeFileSync(here(name), "second");
      // APFS can only list one of the two Linux directory entries. Supply
      // both names to the real resolver, keeping the actual upload and its record.
      const run = server.run;
      const spy = vi.spyOn(server, "run").mockImplementation(async (machine, command, options) => {
        if (!command.includes("LC_ALL=C find .") || !options.onStdout)
          return run(machine, command, options);
        const listing = Buffer.from(`./${name}\0./${alias}\0end\0`);
        await options.onStdout(Readable.from([listing]));
        return { exitCode: 0, stdout: "", stderr: "", truncated: false };
      });
      try {
        await app.restart();
        expect(await send()).toMatchObject({
          files: 0,
          skipped: [expect.stringContaining("multiple")],
        });
        expect(fs.readFileSync(there(name), "utf8")).toBe("first");
      } finally {
        spy.mockRestore();
      }
      await app.restart();
      expect(await send()).toMatchObject({ files: 1, skipped: [] });
    },
  );

  it.runIf(process.platform === "darwin").each(["list", "pull"])(
    "keeps distinct Linux copies out of an automatic %s even when only one spelling was selected",
    async (operation) => {
      const name = "bölüm.md";
      const alias = name.normalize("NFD");
      fs.writeFileSync(here(name), "v2");
      expect(await app.service.pushFiles(light, book, [name])).toMatchObject({ files: 1 });
      // APFS would collapse these two directory entries. Supply the distinct
      // Linux listings, exercising the real sync record and transfer logic.
      fs.writeFileSync(there(alias), "v1");
      const entry = (path: string, value: string) =>
        `2 ${createHash("sha256").update(value).digest("hex")} ./${path}\0`;
      const run = server.run;
      const spy = vi.spyOn(server, "run").mockImplementation(async (machine, command, options) => {
        const listing = command.includes("LC_ALL=C find .")
          ? `./${name}\0./${alias}\0`
          : !options.input && command.includes("stable_sum")
            ? entry(name, "v2") + entry(alias, "v1")
            : undefined;
        if (!listing || !options.onStdout) return run(machine, command, options);
        await options.onStdout(Readable.from([Buffer.from(listing + "end\0")]));
        return { exitCode: 0, stdout: "", stderr: "", truncated: false };
      });
      try {
        await app.restart();
        if (operation === "list") {
          expect((await app.service.remoteFiles(light, book)).files).toEqual(
            expect.arrayContaining(
              [name, alias].map((path) => expect.objectContaining({ path, change: "both" })),
            ),
          );
        } else {
          await expect(app.service.pullFiles(light, book, [alias], false)).rejects.toThrow(
            "multiple spellings",
          );
          expect(fs.readFileSync(here(name), "utf8")).toBe("v2");
        }
      } finally {
        spy.mockRestore();
      }
    },
  );

  it("sends project text formats together and preserves the server's edits on the next push", async () => {
    fs.mkdirSync(here("draft"));
    const names = ["notes.markdown", "refs.bib", "book.tex", "index.rst", "data.xml", "count.R"];
    for (const name of names) fs.writeFileSync(here(`draft/${name}`), name);
    const send = () => app.service.pushFiles(light, book, ["draft"]);
    expect(await send()).toMatchObject({ files: names.length, skipped: [] });
    for (const name of names) {
      expect(fs.readFileSync(there(`draft/${name}`), "utf8")).toBe(name);
    }
    expect(await send()).toMatchObject({ files: 0, skipped: [] });
    fs.writeFileSync(there("draft/refs.bib"), "edited there");
    expect(await send()).toMatchObject({ files: 0, skipped: ["draft/refs.bib (changed there)"] });
    expect(fs.readFileSync(there("draft/refs.bib"), "utf8")).toBe("edited there");
  });

  it("reports project folder omissions even when no file qualified for upload", async () => {
    fs.mkdirSync(here("draft"));
    fs.writeFileSync(here("draft/large.md"), Buffer.alloc(5 * 1024 * 1024 + 1));
    fs.writeFileSync(here("draft/book.pdf"), "book");
    fs.writeFileSync(here("draft/.hidden.markdown"), "hidden");
    fs.writeFileSync(here("draft/credentials.xml"), "private");
    const omitted = [
      "draft/.hidden.markdown",
      "draft/book.pdf",
      "draft/credentials.xml",
      "draft/large.md",
    ];
    const sent = await app.service.pushFiles(light, book, ["draft"]);
    expect(sent.files).toBe(0);
    expect(sent.skipped.sort()).toEqual(omitted);
    for (const name of omitted) expect(fs.existsSync(there(name))).toBe(false);
    const chosen = await app.service.pushFiles(light, book, ["draft", "draft/book.pdf"]);
    expect(chosen.files).toBe(1);
    expect(chosen.skipped).not.toContain("draft/book.pdf");
    expect(fs.readFileSync(there("draft/book.pdf"), "utf8")).toBe("book");
  });

  it("rejects a job result edited on the server while waiting for replacement confirmation", async () => {
    app.data.store.getJob = async () => ({ filmId: book.id, machineId: "m1" }) as StoredJob;
    const name = "chapter.md";
    fs.mkdirSync(path.dirname(there(name)), { recursive: true });
    fs.writeFileSync(here(name), "mine");
    fs.writeFileSync(there(name), "next");
    const compare = () => app.service.pullJobFiles(book.id, "job", [name], false);
    const replace = (reviewId?: string) =>
      app.service.pullJobFiles(book.id, "job", [name], true, reviewId);
    const comparing = compare();
    await vi.waitFor(() => expect(app.activity.isReading("m1")).toBe(true), { interval: 1 });
    const first = await comparing;
    expect(app.activity.isReading("m1")).toBe(false);
    fs.writeFileSync(there(name), "edit");
    await expect(replace(first.reviewId)).rejects.toThrow("changed since");
    expect(fs.readFileSync(here(name), "utf8")).toBe("mine");
    expect(fs.readFileSync(there(name), "utf8")).toBe("edit");
    const fresh = await compare();
    expect(fresh.reviewId).not.toBe(first.reviewId);
    expect(await replace(fresh.reviewId)).toEqual({ files: 1, conflicts: [] });
    expect(fs.readFileSync(here(name), "utf8")).toBe("edit");
  });

  it("recovers job-only results after restart and reports missing, changed and private paths separately", async () => {
    app.data.store.getJob = async () => ({ filmId: book.id, machineId: "m1" }) as StoredJob;
    fs.mkdirSync(path.dirname(there("counts.csv")), { recursive: true });
    fs.writeFileSync(there("counts.csv"), "count\n27");
    fs.writeFileSync(there("chapter.md"), "original");
    const list = async () => (await app.service.jobFiles(book.id, "job")).files;
    const pull = (paths: string[]) => app.service.pullJobFiles(book.id, "job", paths, false);
    expect((await list()).map((file) => file.path)).toEqual(["chapter.md", "counts.csv"]);
    expect(await pull(["counts.csv", "missing.txt"])).toEqual({
      files: 1,
      conflicts: [],
      incomplete: ["missing.txt"],
    });
    await app.restart();
    expect((await list()).map((file) => file.path)).toEqual(["chapter.md"]);
    fs.renameSync(here("counts.csv"), here("moved.csv"));
    expect(await list()).toContainEqual(
      expect.objectContaining({ path: "counts.csv", change: "new" }),
    );
    fs.writeFileSync(here("chapter.md"), "local");
    expect(await pull(["counts.csv", "chapter.md"])).toEqual({
      files: 1,
      conflicts: ["chapter.md"],
      reviewId: expect.any(String),
    });
    expect(fs.readFileSync(here("chapter.md"), "utf8")).toBe("local");
    await expect(app.service.jobFiles("other", "job")).rejects.toThrow("this project");
    await expect(pull(["openai_key.txt"])).rejects.toThrow("private");
    await expect(app.service.pushFiles(light, book, [])).rejects.toThrow("Choose project paths");
  });
  it("marks an account as unavailable if its verified machine is removed", async () => {
    const row = app.data.accounts.get("a-codex")!;
    app.data.accounts.set(row.id, {
      ...row,
      machineId: "removed",
      status: { installed: true, signedIn: true, checkedAt: 1 },
    });
    const found = (await app.service.accounts()).find((account) => account.id === row.id);
    expect(found).toMatchObject({
      machineMissing: true,
      status: { error: expect.stringContaining("machine") },
    });
    expect(found?.status.signedIn).toBeUndefined();
  });
});

describe("files", () => {
  const here = (name: string) => path.join(app.film, name);
  const there = (name: string) => server.file(path.join("cowork/f1234567-aaa", name));
  const write = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };

  it("reports excluded files on a film or folder upload without hiding local changes on pull", async () => {
    write(here("src/key_light.py"), "lighting");
    write(here("src/openai_key.txt"), "local fixture");
    write(here("src/secrets/setup.py"), "private folder");
    for (const paths of [[], ["src"], ["src/secrets"]]) {
      const { skipped } = await app.service.pushFiles(light, film, paths);
      expect(skipped).toContain("src/secrets");
      if (paths[0] !== "src/secrets") expect(skipped).toContain("src/openai_key.txt");
      expect(fs.existsSync(there("src/openai_key.txt"))).toBe(false);
      expect(fs.existsSync(there("src/secrets/setup.py"))).toBe(false);
    }
    expect(fs.readFileSync(there("src/key_light.py"), "utf8")).toBe("lighting");
    write(there("src/openai_key.txt"), "remote fixture");
    expect((await app.service.remoteFiles(light, film)).files).toMatchObject([
      { path: "src/openai_key.txt", change: "both" },
    ]);
    expect(await app.service.pullFiles(light, film, ["src/openai_key.txt"], false)).toEqual({
      files: 0,
      conflicts: ["src/openai_key.txt"],
      reviewId: expect.any(String),
    });
    expect(fs.readFileSync(here("src/openai_key.txt"), "utf8")).toBe("local fixture");
  });

  it("can recover an existing result during shutdown without uploading new files", async () => {
    write(here("draft.md"), "new chapter");
    write(there("result.md"), "review");
    app.assertCanStart = () => {
      throw new Error("The machine is shutting down.");
    };
    await expect(app.service.pushFiles(light, film, ["draft.md"])).rejects.toThrow("shutting down");
    expect(fs.existsSync(there("draft.md"))).toBe(false);
    expect(await app.service.pullFiles(light, film, ["result.md"], false)).toMatchObject({
      files: 1,
    });
    expect(fs.readFileSync(here("result.md"), "utf8")).toBe("review");
  });

  it("skips an unreadable server file on push and sends the others", async () => {
    write(here("scene.py"), "local");
    write(here("notes.md"), "notes");
    write(there("scene.py"), "server");
    fs.writeFileSync(path.join(server.tools, "sha256sum"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    expect(await app.service.pushFiles(light, film, [])).toMatchObject({
      files: 1,
      skipped: ["scene.py (could not be compared on the server)"],
    });
    expect(fs.readFileSync(there("scene.py"), "utf8")).toBe("server");
    expect(fs.readFileSync(there("notes.md"), "utf8")).toBe("notes");
  });

  it("keeps every local file when one conflict changes during confirmation", async () => {
    const names = ["a.md", "b.md"];
    for (const name of names) {
      write(here(name), "mine");
      write(there(name), "sent");
    }
    const compare = () => app.service.pullFiles(light, film, names, false);
    const replace = (paths: string[], reviewId?: string) =>
      app.service.pullFiles(light, film, paths, true, reviewId);
    const first = await compare();
    write(here("b.md"), "edit");
    await expect(replace(names, first.reviewId)).rejects.toThrow("changed since");
    expect(fs.readFileSync(here("a.md"), "utf8")).toBe("mine");
    expect(fs.readFileSync(here("b.md"), "utf8")).toBe("edit");
    const fresh = await compare();
    await expect(replace(names)).rejects.toThrow("Nothing was replaced");
    await expect(replace(["a.md"], fresh.reviewId)).rejects.toThrow("Nothing was replaced");
    expect(await replace([...names].reverse(), fresh.reviewId)).toEqual({
      files: 2,
      conflicts: [],
    });
    for (const name of names) expect(fs.readFileSync(here(name), "utf8")).toBe("sent");
  });

  it("keeps an editor's same-size save by rename during the final local comparison", async () => {
    const file = here("draft.md");
    write(file, "mine");
    write(there("draft.md"), "sent");
    const paths = ["draft.md"];
    const { reviewId } = await app.service.pullFiles(light, film, paths, false);
    const open = fs.promises.open;
    let reads = 0;
    const spy = vi.spyOn(fs.promises, "open").mockImplementation(async (...args) => {
      const handle = await open(...args);
      if (args[0] === file && ++reads === 2) {
        const read = handle.createReadStream.bind(handle);
        handle.createReadStream = (options) => {
          const stream = read(options);
          stream.once("end", () => {
            write(here("edited.md"), "edit");
            fs.renameSync(here("edited.md"), file);
          });
          return stream;
        };
      }
      return handle;
    });
    try {
      const result = await app.service.pullFiles(light, film, paths, true, reviewId);
      expect(reads).toBe(2);
      expect(result).toEqual({ files: 0, conflicts: paths });
      expect(fs.readFileSync(file, "utf8")).toBe("edit");
    } finally {
      spy.mockRestore();
    }
  });

  it("leaves a local rename alone when a replacement arrives from the server", async () => {
    write(here("scene.py"), "local");
    write(there("scene.py"), "server");
    const run = server.run;
    vi.spyOn(server, "run").mockImplementation((machine, command, options) => {
      if (command.includes("tar --format=pax")) {
        fs.renameSync(here("scene.py"), here("renamed.py"));
      }
      return run(machine, command, options);
    });
    await app.restart();
    const { reviewId } = await app.service.pullFiles(light, film, ["scene.py"], false);
    expect(await app.service.pullFiles(light, film, ["scene.py"], true, reviewId)).toEqual({
      files: 0,
      conflicts: ["scene.py"],
    });
    expect(fs.existsSync(here("scene.py"))).toBe(false);
    expect(fs.readFileSync(here("renamed.py"), "utf8")).toBe("local");
  });

  it("know on which side a file changed, and keep both sides' work", async () => {
    write(here("src/scene.py"), "one");
    write(here("notes.md"), "notes");
    write(here("frames/0001.exr"), "frame");
    expect(await app.service.pushFiles(light, film, [])).toMatchObject({ files: 2, skipped: [] });
    expect(fs.existsSync(there("frames/0001.exr"))).toBe(false);
    const listed = () => app.service.remoteFiles(light, film);
    expect(await listed()).toEqual({ files: [], more: 0 });

    write(there("src/scene.py"), "two");
    write(there("src/new.py"), "new");
    write(there("notes.md"), "notes from there");
    write(here("notes.md"), "notes from here");
    expect(await listed()).toMatchObject({
      files: [
        { path: "notes.md", change: "both" },
        { path: "src/new.py", change: "new" },
        { path: "src/scene.py", change: "changed" },
      ],
      more: 0,
    });
    // Sending does not undo what the agent did.
    const push = await app.service.pushFiles(light, film, []);
    expect(push).toMatchObject({ files: 0 });
    expect(push.skipped.join()).toMatch(/notes\.md.*scene\.py|scene\.py.*notes\.md/);
    expect(fs.readFileSync(there("src/scene.py"), "utf8")).toBe("two");

    const all = ["notes.md", "src/new.py", "src/scene.py"];
    const compared = await app.service.pullFiles(light, film, all, false);
    expect(compared).toEqual({
      files: 2,
      conflicts: ["notes.md"],
      reviewId: expect.any(String),
    });
    expect(fs.readFileSync(here("src/scene.py"), "utf8")).toBe("two");
    expect(fs.readFileSync(here("notes.md"), "utf8")).toBe("notes from here");
    expect(
      await app.service.pullFiles(light, film, ["notes.md"], true, compared.reviewId),
    ).toMatchObject({
      files: 1,
    });
    expect(fs.readFileSync(here("notes.md"), "utf8")).toBe("notes from there");
    expect(await listed()).toEqual({ files: [], more: 0 });
  });

  it("says how many more differ than the list can hold", () => {
    const files = Array.from({ length: 2_003 }, (_, n) => ({
      path: `notes/${String(n).padStart(4, "0")}.md`,
      bytes: 1,
      // Those that were changed here as well may stay for good, so they come last.
      change: n < 2 ? ("both" as const) : ("new" as const),
    }));
    const listed = firstFiles(files);
    expect(listed.more).toBe(3);
    expect(listed.files).toHaveLength(2_000);
    expect(listed.files[0].path).toBe("notes/0002.md");
    expect(listed.files.at(-1)?.path).toBe("notes/2001.md");
    expect(firstFiles(files.slice(0, 2_000))).toEqual({ files: files.slice(0, 2_000), more: 0 });
  });

  it("stay inside the film's folder", async () => {
    for (const name of ["../x.py", "/etc/passwd", ".git/hooks/pre-commit", "a/../../b"]) {
      await expect(app.service.pullFiles(light, film, [name], true)).rejects.toThrow();
    }
    const away = { ...light, runtime: { ...light.runtime, folder: "~/../other" } } as StoredSeat;
    await expect(start(away, "DO say x")).rejects.toThrow("below the home folder");
  });
});
