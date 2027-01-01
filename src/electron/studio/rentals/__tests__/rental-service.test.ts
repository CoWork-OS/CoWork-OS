import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StudioJob } from "../../../../shared/studio";
import {
  asFetch,
  doneJob,
  HOUR,
  json,
  makeWorld,
  MINUTE,
  rentInput,
  T0,
  type SentRequest,
  type World,
} from "./fakes";

let folder: string;
let world: World;

beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), "studio-rentals-"));
  world = makeWorld(folder);
});

afterEach(async () => {
  vi.useRealTimers();
  await fs.rm(folder, { recursive: true, force: true });
});

const LAUNCH = "/instance-operations/launch";
const TERMINATE = "/instance-operations/terminate";

function pauseHere() {
  let release!: () => void;
  const untilReleased = new Promise<void>((done) => {
    release = done;
  });
  let reached!: () => void;
  const entered = new Promise<void>((done) => {
    reached = done;
  });
  return {
    entered,
    release,
    wait: () => {
      reached();
      return untilReleased;
    },
  };
}

/** Rents and waits until the machine is up. */
async function readyMachine(change = {}) {
  const service = world.window();
  const answer = await service.rent({ ...rentInput, ...change });
  if (!("rental" in answer)) throw new Error("not rented");
  world.now += 5 * MINUTE;
  world.lambda.boot();
  await service.tick(true);
  return { service, id: answer.rental.id };
}

const kinds = (service: { alerts(): Array<{ kind: string }> }) =>
  service.alerts().map((alert) => alert.kind);

describe("renting", () => {
  it("disallows frame completion for other projects when renting and when editing from the global list", async () => {
    world.store.api.getFilm = async (id) =>
      id === "book"
        ? {
            id,
            workspaceId: "ws",
            name: "Chapters",
            folder: "",
            brief: "",
            kind: "writing",
            paused: false,
            crewMachineIds: [],
            createdAt: 1,
            updatedAt: 1,
          }
        : null;
    const service = world.window();
    await expect(service.rent({ ...rentInput, filmId: "book", endWhenDone: true })).rejects.toThrow(
      "verified film frames",
    );
    expect(world.lambda.requests).toHaveLength(0);
    const answer = await service.rent({ ...rentInput, filmId: "book" });
    if (!("rental" in answer)) throw new Error("expected a rental");
    const rentalId = answer.rental.id;
    expect(answer.rental.canEndWhenDone).toBe(false);
    expect((await service.rentals())[0].canEndWhenDone).toBe(false);
    await expect(service.update({ rentalId, endWhenDone: true })).rejects.toThrow(
      "verified film frames",
    );
    await expect(service.update({ rentalId, endWhenDone: false })).resolves.toMatchObject({
      endWhenDone: false,
    });
  });
  it("writes the rental down before it asks the provider, and carries it to ready", async () => {
    let rowsAtLaunch = 0;
    const handle = world.lambda.handle;
    const service = world.window({
      fetch: asFetch(async (request) => {
        if (request.url.pathname.endsWith(LAUNCH)) {
          rowsAtLaunch = world.store.rentals.size;
          expect(world.store.only().state).toBe("requested");
        }
        return handle(request);
      }),
    });
    const answer = await service.rent(rentInput);
    expect(rowsAtLaunch).toBe(1);
    expect(answer).toMatchObject({ rental: { state: "starting", hourlyUsd: 4.36, costUsd: 0 } });
    // Nothing the provider could be addressed with reaches the window.
    expect(JSON.stringify(answer)).not.toMatch(/i-1|cowork-/);

    const launch = world.lambda.requests.find((one) => one.url.pathname.endsWith(LAUNCH));
    const { tag, id } = world.store.only();
    expect(tag).toBe(`cowork-${id.slice(0, 12)}`);
    expect(launch?.body).toEqual({
      region_name: "us-south-1",
      instance_type_name: "gpu_4x_a6000",
      ssh_key_names: ["cowork-studio"],
      name: `Render-box-${tag}`,
      tags: [{ key: "cowork-rental", value: tag }],
      user_data: expect.stringMatching(/^#cloud-config\n[\s\S]*ed25519_private: \|\n {4}PRIVATE\n/),
    });

    world.now += 4 * MINUTE;
    world.lambda.boot();
    world.reachable = "no";
    await service.tick();
    expect((await service.rentals())[0].state).toBe("starting");

    world.reachable = "yes";
    world.now += MINUTE;
    await service.tick();
    const [rental] = await service.rentals();
    expect(rental).toMatchObject({ state: "ready", readyAt: world.now });
    const [machine] = world.settings.machines;
    expect(machine).toMatchObject({
      id: rental.machineId,
      host: "198.51.100.2",
      user: "ubuntu",
      hourlyUsd: 4.36,
      identityFile: path.join(folder, "keys", "rented_machines_ed25519"),
    });
    // The host key sent to the provider is trusted before the first connection.
    expect(launch?.body.user_data).toContain(`ed25519_public: ${machine.hostKey}`);
    expect(service.rentalOfMachine(machine.id)?.id).toBe(id);
  });

  it("follows the provider's status, and is ready only once it answers every time", async () => {
    const service = world.window();
    await service.rent(rentInput);
    const startup = async () => {
      world.now += 20_000;
      await service.tick();
      const [{ state, startup: step }] = await service.rentals();
      return step ?? state;
    };
    expect(await startup()).toBe("address");
    // Lambda can show the address while the machine still boots: nothing connects to it yet.
    const machine = world.lambda.instances[0];
    machine.ip = "198.51.100.2";
    let asked = 0;
    world.booted = () => (asked += 1) > 0;
    expect(await startup()).toBe("booting");
    expect(asked).toBe(0);

    world.lambda.boot();
    world.booted = () => false;
    expect(await startup()).toBe("connecting");
    // The SSH server restarts once more after the first login.
    asked = 0;
    world.booted = () => {
      if ((asked += 1) === 2) throw new Error("Could not reach Render box.");
      return true;
    };
    expect(await startup()).toBe("connecting");
    expect(asked).toBe(2);
    expect(await startup()).toBe("ready");
    expect(asked).toBe(5);
    // Ready stays ready.
    world.booted = () => false;
    expect(await startup()).toBe("ready");
  });

  it("tells the crew's side how far a machine is, without an address, and once that it is ready", async () => {
    const ready: string[] = [];
    const service = world.window({ machineReady: async (id) => void ready.push(id) });
    await service.rent(rentInput);
    world.now += 20_000;
    await service.tick();
    expect(service.forCrew("film", [])).toEqual([
      {
        name: "Render box",
        state: "starting",
        startup: "address",
        endsAt: T0 + 5 * HOUR,
        // Lambda keeps no end, so the planned one is only a plan.
        endedBy: "nobody",
      },
    ]);
    world.now += 5 * MINUTE;
    world.lambda.boot();
    await service.tick(true);
    await service.tick(true);
    const [machine] = world.settings.machines;
    expect(ready).toEqual([machine.id]);
    const shown = service.forCrew("film", []);
    expect(shown).toMatchObject([{ state: "ready", machineId: machine.id }]);
    expect(JSON.stringify(shown)).not.toMatch(/198\.51|i-1|cowork-|ed25519/);
  });

  it("keeps the rental of another project from a crew it was not opened to", async () => {
    world.store.api.getFilm = async (id) => ({ id, kind: "film", name: id }) as never;
    const { service } = await readyMachine({ filmId: "other" });
    const [machine] = world.settings.machines;
    expect(service.forCrew("film", [])).toEqual([]);
    expect(service.forCrew("film", [machine.id])).toHaveLength(1);
    expect(service.forCrew("other", [])).toHaveLength(1);
  });

  it("does not wait for a steady connection for ever, since the machine costs money", async () => {
    const service = world.window();
    await service.rent(rentInput);
    world.lambda.boot();
    world.booted = () => false;
    await service.tick();
    expect((await service.rentals())[0].state).toBe("starting");
    world.now += 5 * MINUTE;
    await service.tick();
    expect((await service.rentals())[0].state).toBe("ready");
  });

  it("asks again when the price went up, and rents nothing", async () => {
    world.lambda.cents = 500;
    const service = world.window();
    expect(await service.rent(rentInput)).toEqual({ priceChanged: { hourlyUsd: 5 } });
    expect(world.store.rentals.size).toBe(0);
    expect(world.lambda.count(LAUNCH)).toBe(0);
  });

  it("does not rent what is sold out, and says so when it sells out during the request", async () => {
    const service = world.window();
    world.lambda.launch = "sold_out";
    const answer = await service.rent(rentInput);
    expect(answer).toMatchObject({
      rental: { state: "failed", error: expect.stringContaining("no free machine") },
    });
    world.lambda.regions = [];
    await expect(service.rent({ ...rentInput, name: "Other" })).rejects.toThrow("no free machine");
    expect(world.lambda.count(LAUNCH)).toBe(1);
    expect((await service.costs()).monthUsd).toBe(0);
  });

  it("counts every open rental with its full cap against the monthly limit", async () => {
    const service = world.window();
    await service.setMonthLimit(40);
    await service.rent(rentInput);
    await expect(service.rent({ ...rentInput, name: "Second" })).rejects.toThrow("over your limit");
    expect(world.lambda.count(LAUNCH)).toBe(1);
    const { id } = world.store.only();
    await expect(service.update({ rentalId: id, capUsd: 41 })).rejects.toThrow("over your limit");
    expect((await service.update({ rentalId: id, capUsd: 40 })).capUsd).toBe(40);
  });

  it("counts the planned hours where the provider enforces no cap", async () => {
    const service = world.window();
    await service.setMonthLimit(40);
    // 24 hours at $4.36 are $104.64, whatever cap is written beside them.
    await expect(service.rent({ ...rentInput, hours: 24, capUsd: 5 })).rejects.toThrow(
      "over your limit",
    );
    expect(world.lambda.count(LAUNCH)).toBe(0);
    await service.rent(rentInput);
    const { id } = world.store.only();
    await expect(service.update({ rentalId: id, hours: 12 })).rejects.toThrow("over your limit");
    expect((await service.update({ rentalId: id, hours: 8 })).capUsd).toBe(25);
  });

  it("does not grant the same remaining monthly allowance to two simultaneous changes", async () => {
    const service = world.window();
    await service.setMonthLimit(65);
    await service.rent(rentInput);
    await service.rent({ ...rentInput, name: "Second" });
    const results = await Promise.allSettled(
      [...world.store.rentals.keys()].map((rentalId) => service.update({ rentalId, capUsd: 40 })),
    );
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect([...world.store.rentals.values()].map(({ capUsd }) => capUsd).sort()).toEqual([25, 40]);
  });

  it("coordinates simultaneous cap increases in two open windows", async () => {
    const first = world.window();
    await first.setMonthLimit(65);
    await first.rent(rentInput);
    await first.rent({ ...rentInput, name: "Second" });
    const [left, right] = [...world.store.rentals.keys()];
    const second = world.window();
    await second.readLedger();
    const results = await Promise.allSettled([
      first.update({ rentalId: left, capUsd: 40 }),
      second.update({ rentalId: right, capUsd: 40 }),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect([...world.store.rentals.values()].map(({ capUsd }) => capUsd).sort()).toEqual([25, 40]);
  });

  it("writes only what was asked for over a change from another window", async () => {
    const { service, id } = await readyMachine({ endWhenDone: true });
    const other = world.window();
    await other.tick(true);
    await other.update({ rentalId: id, endWhenDone: false });
    await service.update({ rentalId: id, capUsd: 30 });
    expect(world.store.only()).toMatchObject({ endWhenDone: false, capUsd: 30 });
  });

  it("turns a double click into one machine", async () => {
    const service = world.window();
    const answers = await Promise.allSettled([service.rent(rentInput), service.rent(rentInput)]);
    expect(answers.map((one) => one.status)).toEqual(["fulfilled", "rejected"]);
    expect(world.lambda.count(LAUNCH)).toBe(1);
  });

  it("never rents twice when two windows ask at the same moment", async () => {
    // Both rows are written before either window looks again.
    let inserts = 0;
    let both: () => void = () => undefined;
    const met = new Promise<void>((resolve) => (both = resolve));
    const insert = world.store.api.insertRental;
    world.store.api.insertRental = async (rental) => {
      await insert(rental);
      if (++inserts === 2) both();
      await met;
    };
    const answers = await Promise.allSettled([
      world.window().rent(rentInput),
      world.window().rent(rentInput),
    ]);
    expect(answers.every((one) => one.status === "rejected")).toBe(true);
    expect(world.lambda.count(LAUNCH)).toBe(0);
    expect(await world.window().rentals()).toEqual([]);
  });
});

describe("answers that never come", () => {
  it("looks for the machine by its tag and never asks a second time", async () => {
    world.lambda.launch = "lost";
    const service = world.window();
    expect(await service.rent(rentInput)).toMatchObject({ rental: { state: "unknown" } });
    expect(kinds(service)).toContain("rental_unknown");

    // For two minutes the provider's list does not show it.
    world.lambda.hidden.add("i-1");
    for (let round = 0; round < 8; round++) {
      world.now += 15_000;
      await service.tick();
    }
    expect((await service.rentals())[0].state).toBe("unknown");

    world.lambda.hidden.clear();
    world.lambda.boot();
    await service.tick();
    expect((await service.rentals())[0].state).toBe("ready");
    expect(world.store.only().instanceId).toBe("i-1");
    expect(world.lambda.count(LAUNCH)).toBe(1);
  });

  it("calls it not rented only after half an hour of clear answers", async () => {
    world.lambda.launch = "lost";
    const service = world.window();
    await service.rent(rentInput);
    world.lambda.instances = [];
    world.lambda.down = true;
    world.now += 2 * HOUR;
    await service.tick(true);
    await service.tick(true);
    expect((await service.rentals())[0].state).toBe("unknown");

    world.lambda.down = false;
    for (let round = 0; round < 3; round++) {
      world.now += MINUTE;
      await service.tick(true);
    }
    expect((await service.rentals())[0]).toMatchObject({
      state: "failed",
      error: expect.stringContaining("never listed"),
    });
  });

  it("takes up a machine that shows up after it was written off", async () => {
    world.lambda.launch = "lost";
    const service = world.window();
    await service.rent(rentInput);
    world.lambda.hidden.add("i-1");
    for (let round = 0; round < 4; round++) {
      world.now += 11 * MINUTE;
      await service.tick(true);
    }
    expect((await service.rentals())[0].state).toBe("failed");
    world.lambda.hidden.clear();
    world.lambda.boot();
    world.now += 11 * MINUTE;
    await service.tick(true);
    expect(await service.rentals()).toMatchObject([{ state: "ready" }]);
    expect((await service.costs()).monthUsd).toBeGreaterThan(0);
  });

  it("shows a machine that comes back although the person took it off the list", async () => {
    world.lambda.launch = "lost";
    const service = world.window();
    await service.rent(rentInput);
    world.lambda.hidden.add("i-1");
    for (let round = 0; round < 4; round++) {
      world.now += 11 * MINUTE;
      await service.tick(true);
    }
    await service.forget(world.store.only().id);
    expect(await service.rentals()).toEqual([]);
    world.lambda.hidden.clear();
    world.lambda.boot();
    world.now += 11 * MINUTE;
    await service.tick(true);
    expect(await service.rentals()).toMatchObject([{ state: "ready" }]);
    expect(service.alerts()).toContainEqual(
      expect.objectContaining({ level: "urgent", title: "Render box is still there" }),
    );
    expect(service.openCost()).toEqual({ machines: 1, hourlyUsd: 4.36 });
  });
});

describe("crashes", () => {
  it("after the row, before the request: searched, not repeated", async () => {
    const first = world.window({
      fetch: asFetch(async (request) => {
        if (request.url.pathname.endsWith(LAUNCH)) return new Promise(() => undefined);
        return world.lambda.handle(request);
      }),
    });
    void first.rent(rentInput).catch(() => undefined);
    await vi.waitFor(() => expect(world.store.rentals.size).toBe(1));

    const second = world.window();
    await second.tick(true);
    // Another window could still be waiting for its answer.
    expect((await second.rentals())[0].state).toBe("requested");
    world.now += 4 * MINUTE;
    await second.tick(true);
    expect((await second.rentals())[0].state).toBe("unknown");
    expect(world.lambda.count(LAUNCH)).toBe(0);
  });

  it("after the request: the next start finds the machine by its tag", async () => {
    world.lambda.launch = "hang";
    void world
      .window()
      .rent(rentInput)
      .catch(() => undefined);
    await vi.waitFor(() => expect(world.lambda.instances).toHaveLength(1));
    world.lambda.boot();

    const next = world.window();
    await next.tick(true);
    expect((await next.rentals())[0]).toMatchObject({ state: "ready" });
    expect(world.store.only().instanceId).toBe("i-1");
    // The pinned host key survived the crash.
    expect(world.settings.machines[0].hostKey).toBeTruthy();
    world.lambda.release();
    expect(world.lambda.count(LAUNCH)).toBe(1);
  });

  it("keeps the rental when the answer can't be written down", async () => {
    world.store.beforeWrite = (what) => {
      if (what === "put") throw new Error("disk full");
    };
    const service = world.window();
    await expect(service.rent(rentInput)).rejects.toThrow("disk full");
    expect(world.store.only().state).toBe("requested");
    world.store.beforeWrite = null;
    await service.tick(true);
    expect(world.store.only().instanceId).toBe("i-1");
  });

  it("saves a machine once when CoWork stopped right after adding it", async () => {
    const service = world.window();
    await service.rent(rentInput);
    world.lambda.boot();
    world.store.beforeWrite = (_, rental) => {
      if (rental.machineId) throw new Error("crash");
    };
    await service.tick(true);
    world.store.beforeWrite = null;
    await world.window().tick(true);
    expect(world.settings.machines).toHaveLength(1);
    expect(world.store.only()).toMatchObject({ state: "ready", machineId: "m1" });
  });
});

describe("readings", () => {
  it("never closes a rental because the provider could not be read", async () => {
    const { service } = await readyMachine();
    world.lambda.down = true;
    world.now += 9 * HOUR;
    await service.tick(true);
    world.now += 20 * MINUTE;
    await service.tick(true);
    expect((await service.rentals())[0].state).toBe("ready");
    expect(world.settings.machines).toHaveLength(1);
    expect(service.alerts().map((alert) => alert.title)).toContain(
      "CoWork OS can't check your machines at Lambda",
    );
    expect((await service.clouds())[0]).toMatchObject({ error: "Lambda did not answer." });
  });

  it("does not trust a gateway's 404 or an unreadable list", async () => {
    const { service } = await readyMachine();
    const broken = world.window({
      fetch: asFetch(async (request) =>
        request.url.pathname.endsWith("/instances")
          ? json({ data: [], page_token: null })
          : new Response("<html>not found</html>", { status: 404 }),
      ),
    });
    for (let round = 0; round < 4; round++) {
      world.now += 10 * MINUTE;
      await broken.tick(true);
    }
    expect(world.store.only().state).toBe("ready");
    await service.tick(true);
    expect(world.store.only().state).toBe("ready");
  });

  it("does not grant a missing machine's monthly allowance to another rental until absence is confirmed", async () => {
    const { service } = await readyMachine();
    await service.setMonthLimit(40);
    world.lambda.instances = [];
    world.now += HOUR;
    await service.tick(true);
    world.now += MINUTE;
    await service.tick(true);
    expect(service.openCost()).toMatchObject({ machines: 1, unknown: true });
    await expect(service.rent({ ...rentInput, name: "Replacement" })).rejects.toThrow(
      "over your limit",
    );
    expect(world.lambda.count(LAUNCH)).toBe(1);
    world.now += 24 * HOUR;
    await service.tick(true);
    expect(service.openCost()).toBeNull();
    await service.rent({ ...rentInput, name: "Replacement" });
    expect(world.lambda.count(LAUNCH)).toBe(2);
  });

  it("closes a machine that someone ended elsewhere, after a second look", async () => {
    const { service } = await readyMachine();
    world.now += HOUR;
    world.lambda.instances = [];
    await service.tick(true);
    expect((await service.rentals())[0].state).toBe("ready");
    world.now += MINUTE;
    await service.tick(true);
    expect((await service.rentals())[0]).toMatchObject({
      state: "ended",
      error: expect.stringContaining("CoWork OS did not end it"),
    });
    expect(world.settings.machines).toEqual([]);
  });

  it("keeps earlier renders in the end review when a missing machine comes back", async () => {
    const { service, id } = await readyMachine();
    const [original] = world.settings.machines;
    world.store.jobs = [
      doneJob(original.id, { sync: { state: "partial", same: 4, total: 10, conflicts: [] } }),
    ];
    world.lambda.hidden.add("i-1");
    world.now += HOUR;
    await service.tick(true);
    world.now += MINUTE;
    await service.tick(true);
    expect(world.settings.machines).toEqual([]);
    expect(world.store.only().state).toBe("ended");

    // The provider confirms the same instance before giving it a new address.
    world.lambda.hidden.clear();
    world.lambda.instances[0].status = "booting";
    world.now += 11 * MINUTE;
    await service.tick(true);
    expect(world.store.only().machineId).toBe(original.id);
    const next = world.window({
      unfinishedOn: async () => {
        throw new Error("read the stored jobs");
      },
    });
    world.lambda.boot(0, "198.51.100.3");
    await next.tick(true);
    expect(world.settings.machines).toEqual([
      expect.objectContaining({ id: original.id, host: "198.51.100.3", hostKey: original.hostKey }),
    ]);
    expect((await next.reviewEnd(id)).unsaved).toEqual([
      { id: "job-1", name: "render s3", missing: 6 },
    ]);
    // Removing it in Settings afterwards remains the person's choice.
    world.settings.remove(original.id);
    await next.tick(true);
    expect(world.settings.machines).toEqual([]);
    expect(world.lambda.count(LAUNCH)).toBe(1);
    expect(world.lambda.count(TERMINATE)).toBe(0);
  });

  it.each(["lambda", "shadeform"] as const)(
    "holds new spending until the hourly price of a recovered %s machine is known",
    async (cloud) => {
      const tag = "cowork-1234abcd-567";
      const shade = {
        id: "sf-1",
        name: "Found",
        status: "active",
        tags: [tag],
        ip: "203.0.113.7",
        created_at: new Date(T0).toISOString(),
        active_at: new Date(T0).toISOString(),
        hourly_price: undefined as number | undefined,
        auto_delete: { date_threshold: new Date(T0 + 24 * HOUR).toISOString() },
      };
      if (cloud === "lambda") {
        const found = world.lambda.start({
          name: "Found",
          tags: [{ key: "cowork-rental", value: tag }],
        });
        delete found.instance_type.price_cents_per_hour;
        world.lambda.boot();
      } else {
        world.keys.set("shadeform", "test-shadeform");
      }
      const service = world.window({
        fetch: asFetch(async (request) => {
          if (!request.url.hostname.includes("shadeform")) return world.lambda.handle(request);
          if (request.url.pathname.endsWith("/info")) return json(shade);
          return json({ instances: [shade], total: 1 });
        }),
      });
      await service.setMonthLimit(72);
      await service.tick(true);
      const { id } = world.store.only();
      expect(service.openCost()).toMatchObject({ priceUnknown: true });
      expect(service.alerts()[0].detail).toContain("hourly price is unknown");
      expect(kinds(service)).not.toContain("rental_over_cap");
      await expect(service.rent(rentInput)).rejects.toThrow("hourly price is unknown");
      await expect(service.update({ rentalId: id, hours: 25 })).rejects.toThrow(
        "hourly price is unknown",
      );
      expect(world.lambda.count(LAUNCH)).toBe(0);
      if (cloud === "lambda") world.lambda.instances[0].instance_type.price_cents_per_hour = 200;
      else shade.hourly_price = 200;
      world.now += HOUR;
      await service.tick(true);
      expect(world.store.only()).toMatchObject({ hourlyUsd: 2, capUsd: 48 });
      expect(service.openCost()).toEqual({ machines: 1, hourlyUsd: 2 });
      await expect(service.rent(rentInput)).rejects.toThrow("over your limit");
      await service.setMonthLimit(73);
      await service.rent(rentInput);
      expect(world.lambda.count(LAUNCH)).toBe(1);
    },
  );

  it("keeps a legacy placeholder out of Shadeform auto-delete", async () => {
    world.keys.set("shadeform", "test-shadeform");
    const shade = {
      id: "sf-1",
      name: "Found",
      status: "active",
      tags: ["cowork-1234abcd-567"],
      ip: "203.0.113.7",
      created_at: new Date(T0).toISOString(),
      active_at: new Date(T0).toISOString(),
      auto_delete: { date_threshold: new Date(T0 + 24 * HOUR).toISOString() },
    };
    const limits: string[] = [];
    const service = world.window({
      fetch: asFetch(async (request) => {
        if (!request.url.hostname.includes("shadeform")) return world.lambda.handle(request);
        if (request.url.pathname.endsWith("/update")) {
          limits.push(request.body.auto_delete.spend_threshold);
          return json({});
        }
        if (request.url.pathname.endsWith("/info")) return json(shade);
        return json({ instances: [shade], total: 1 });
      }),
    });
    await service.tick(true);
    const legacy = world.store.only();
    expect(legacy).toMatchObject({ recovered: true, hourlyUsd: 0 });
    legacy.capUsd = 0.01; // pre-upgrade placeholder, not a person's chosen limit
    const next = world.window({
      fetch: asFetch(async (request) => {
        if (request.url.pathname.endsWith("/update")) {
          limits.push(request.body.auto_delete.spend_threshold);
          return json({});
        }
        throw new Error("Unexpected request");
      }),
    });
    await next.readLedger();
    await expect(next.update({ rentalId: legacy.id, hours: 12 })).rejects.toThrow(
      /hourly price|spending limit/,
    );
    expect(limits).toEqual([]);
    expect(world.store.only().endsAt).toBe(T0 + 24 * HOUR);
    await next.update({ rentalId: legacy.id, hours: 12, capUsd: 15 });
    expect(limits.map(Number)).toEqual([15]);
  });

  async function recoveredPod(hours: number) {
    world.keys.set("runpod", "rp-test");
    const requests: SentRequest[] = [];
    const pod = {
      id: "7h9k2m4n6p",
      name: "found-cowork-1234abcd-567",
      status: "RUNNING",
      createdAt: new Date(T0).toISOString(),
      stopAt: new Date(T0 + hours * HOUR).toISOString() as string | null,
      cost: null as number | null,
      ssh: { direct: { host: "203.0.113.7", port: 34446, username: "root" } },
    };
    const service = world.window({
      fetch: asFetch(async (request) => {
        if (!request.url.hostname.includes("runpod")) return world.lambda.handle(request);
        requests.push(request);
        if (request.method === "PATCH") return json({ error: "could not change" }, 400);
        if (request.url.pathname.endsWith("/pods")) {
          return json({ pods: [pod], pagination: { nextCursor: null, hasNextPage: false } });
        }
        if (request.url.pathname.endsWith("/" + pod.id)) return json(pod);
        throw new Error(request.url.pathname);
      }),
    });
    await service.tick(true);
    expect(world.store.only()).toMatchObject({
      recovered: true,
      hourlyUsd: 0,
      endsAt: T0 + hours * HOUR,
    });
    return { service, requests, pod, rentalId: world.store.only().id };
  }

  it("reserves the provider stop after a rejected cut and a delayed price", async () => {
    const { service, pod, requests, rentalId } = await recoveredPod(24);
    await service.setMonthLimit(26);
    await service.update({ rentalId, hours: 2 });
    expect(requests.some((r) => r.method === "PATCH")).toBe(true);
    pod.cost = 0.44;
    world.now += 5 * MINUTE;
    await service.tick(true);
    expect(world.store.only().hourlyUsd).toBe(0.4619);
    expect(Date.parse(pod.stopAt!)).toBe(T0 + 24 * HOUR);
    const result = await service.rent({ ...rentInput, name: "Second" }).catch(String);
    expect(world.lambda.count(LAUNCH)).toBe(0);
    expect(result).toMatch(/over your limit/);
  });

  it("bills compute when its first price arrives on stop", async () => {
    const { service, pod } = await recoveredPod(10);
    Object.assign(pod, { status: "EXITED", stopAt: null, cost: 0.44 });
    world.now = T0 + 20 * HOUR;
    await service.tick(true);
    const [rental] = await service.rentals();
    expect(rental).toMatchObject({ state: "stopped", hourlyUsd: 0.4619 });
    expect(rental.costUsd).toBeCloseTo(10 * 0.4619 + 10 * 0.0274, 1);
  });

  it("keeps a rejected duration reserved across restart with no advertised stop, then releases it on provider confirmation", async () => {
    const { service, pod, rentalId, requests } = await recoveredPod(24);
    await service.setMonthLimit(26);
    await service.update({ rentalId, hours: 2 });
    pod.stopAt = null;
    pod.cost = 0.44;
    world.now += 5 * MINUTE;
    await service.tick(true);
    const other = world.window();
    await other.readLedger();
    await expect(other.rent({ ...rentInput, name: "Second" })).rejects.toThrow(/over your limit/);
    expect(world.lambda.count(LAUNCH)).toBe(0);
    pod.stopAt = new Date(T0 + 2 * HOUR).toISOString();
    world.now += 5 * MINUTE;
    await service.tick(true);
    expect(requests.filter((r) => r.method === "PATCH")).toHaveLength(1);
    await service.rent({ ...rentInput, name: "Second" });
    expect(world.lambda.count(LAUNCH)).toBe(1);
  });

  it("fills unpriced compute on a final provider reading without overwriting disk charges", async () => {
    const { service, pod } = await recoveredPod(10);
    Object.assign(pod, { status: "EXITED", stopAt: null });
    world.now = T0 + 11 * HOUR;
    await service.tick(true);
    Object.assign(pod, { status: "TERMINATED", cost: 0.44 });
    world.now = T0 + 20 * HOUR;
    await service.tick(true);
    const [closed] = await service.rentals();
    expect(closed).toMatchObject({ state: "ended", hourlyUsd: 0.4619 });
    expect(closed.costUsd).toBeCloseTo(10 * 0.4619 + 10 * 0.0274, 2);
  });

  it("requires a fresh review when a recovered machine connects after an unchecked disk warning", async () => {
    const found = world.lambda.start({
      name: "Found",
      tags: [{ key: "cowork-rental", value: "cowork-1234abcd-567" }],
    });
    found.instance_type = null;
    const service = world.window();
    await service.tick(true);
    const { id, machineId } = world.store.only();
    expect(machineId).toBeUndefined();
    const review = await service.reviewEnd(id);
    expect(review.unsaved).toMatchObject([
      { id: "files", name: expect.stringContaining("cannot check") },
    ]);
    expect((await service.rentals())[0].canEndWhenDone).toBe(false);
    await expect(service.update({ rentalId: id, endWhenDone: true })).rejects.toThrow(
      "recovered machine",
    );
    world.lambda.boot();
    await service.tick(true);
    expect(world.store.only().machineId).toBeDefined();
    await expect(service.end(id, { reviewId: review.reviewId })).rejects.toThrow("changed");
    expect(world.lambda.count(TERMINATE)).toBe(0);
    const checked = await service.reviewEnd(id);
    expect(checked.unsaved).toMatchObject([
      { id: "files", name: expect.stringContaining("previous folder") },
    ]);
    expect((await service.rentals())[0].canEndWhenDone).toBe(false);
    await expect(service.update({ rentalId: id, endWhenDone: true })).rejects.toThrow(
      "recovered machine",
    );
    expect(checked.reviewId).not.toBe(review.reviewId);
  });

  it("allows ending an unpriced machine under a monthly limit, including after a restart", async () => {
    const found = world.lambda.start({
      name: "Found",
      tags: [{ key: "cowork-rental", value: "cowork-1234abcd-567" }],
    });
    found.instance_type = null;
    world.lambda.boot();
    const service = world.window();
    await service.setMonthLimit(50);
    await service.tick(true);
    const { id, endsAt } = world.store.only();
    world.now = endsAt + HOUR;
    const restarted = world.window();
    await expect(restarted.rent(rentInput)).rejects.toThrow("hourly price is unknown");
    const overdue = restarted
      .alerts()
      .find((alert) => alert.title.includes("past its planned end"));
    expect(overdue?.detail).toContain("unknown rate");
    expect(overdue?.detail).not.toContain("$0");
    const { reviewId } = await restarted.reviewEnd(id);
    await restarted.end(id, { reviewId });
    expect(world.lambda.count(TERMINATE)).toBe(1);
    expect(world.lambda.count(LAUNCH)).toBe(0);
  });

  it("leaves foreign machines alone and shows a lost one of its own", async () => {
    world.lambda.start({ name: "my-own-box", tags: [] });
    world.lambda.start({ name: "cowork-experiments", tags: [{ key: "team", value: "cowork" }] });
    world.lambda.start({
      name: "x",
      tags: [{ key: "cowork-rental", value: "cowork-1234abcd-567" }],
    });
    world.lambda.boot(2);
    world.reachable = "no";
    const [one, other] = [world.window(), world.window()];
    await Promise.all([one.tick(true), other.tick(true)]);
    await other.tick(true);
    expect(await one.rentals()).toMatchObject([
      { recovered: true, state: "ready", hourlyUsd: 4.36, endWhenDone: false },
    ]);
    expect(world.store.rentals.size).toBe(1);
    expect(one.alerts()[0]).toMatchObject({ kind: "rental_unknown", level: "urgent" });
    expect(world.lambda.count(TERMINATE)).toBe(0);
    await one.end(world.store.only().id, { withoutReview: true });
    expect(world.lambda.instances.map((instance) => instance.id)).toEqual(["i-1", "i-2"]);
  });

  it("does not take another window's fresh rental for a lost machine", async () => {
    const watcher = world.window({
      fetch: asFetch(async (request) => {
        const answer = await world.lambda.handle(request);
        // Rented by the other window while this list was on its way.
        if (request.url.pathname.endsWith("/instances") && world.store.rentals.size === 0) {
          await world.window().rent(rentInput);
          return world.lambda.handle(request);
        }
        return answer;
      }),
    });
    await watcher.tick(true);
    expect(world.store.rentals.size).toBe(1);
    expect(world.store.only().recovered).toBeUndefined();
  });

  it("follows a price that is higher than promised", async () => {
    const { service } = await readyMachine();
    world.lambda.instances[0].instance_type.price_cents_per_hour = 500;
    world.now += HOUR;
    await service.tick(true);
    expect((await service.rentals())[0]).toMatchObject({ hourlyUsd: 5, costUsd: 5 });
    expect(world.settings.machines[0].hourlyUsd).toBe(5);
    expect(service.alerts()[0]).toMatchObject({
      title: "Render box costs more than was shown",
      detail: "Lambda charges $5.00 an hour instead of $4.36.",
    });
  });
});

describe("ending", () => {
  it("retries a saved end order even if lookup by id is down, then waits for confirmation", async () => {
    const { service, id } = await readyMachine();
    world.lambda.terminateFails = true;
    await service.end(id, { withoutReview: true });
    const attempts = world.lambda.count(TERMINATE);
    world.lambda.terminateFails = false;
    world.lambda.hidden.add("i-1");
    const next = world.window({
      fetch: asFetch(async (request) => {
        if (request.url.pathname.endsWith("/instances/i-1")) throw new TypeError("fetch failed");
        return world.lambda.handle(request);
      }),
    });
    world.now += MINUTE;
    await next.tick(true);
    expect(world.lambda.count(TERMINATE)).toBe(attempts + 1);
    expect(world.lambda.instances).toEqual([]);
    expect(world.store.only().state).toBe("ending");

    // Neither a failed lookup nor a failed list warrants repeating an accepted order right away.
    world.now += MINUTE;
    await next.tick(true);
    world.lambda.down = true;
    await next.tick(true);
    expect(world.lambda.count(TERMINATE)).toBe(attempts + 1);
    expect(world.store.only().state).toBe("ending");
    world.lambda.down = false;
    await service.tick(true);
    expect(world.store.only().state).toBe("ended");
  });

  it("keeps trying until the provider confirms, also after a restart", async () => {
    const { service, id } = await readyMachine();
    world.lambda.terminateFails = true;
    await service.end(id, { withoutReview: true });
    expect((await service.rentals())[0]).toMatchObject({
      state: "ending",
      error: expect.any(String),
    });
    expect(service.alerts()[0]).toMatchObject({ kind: "rental_failed", level: "urgent" });

    world.lambda.terminateFails = false;
    const next = world.window();
    world.now += MINUTE;
    await next.tick(true);
    world.now += MINUTE;
    await next.tick(true);
    expect((await next.rentals())[0]).toMatchObject({ state: "ended", endedAt: world.now });
    expect(world.lambda.instances).toEqual([]);
    expect(world.settings.machines).toEqual([]);
    expect(next.alerts()).toEqual([]);
  });

  it("ends a machine whose launch was still on its way", async () => {
    world.lambda.launch = "hang";
    const service = world.window();
    const renting = service.rent(rentInput);
    await vi.waitFor(() => expect(world.lambda.instances).toHaveLength(1));
    await service.end(world.store.only().id, { withoutReview: true });
    expect(world.lambda.count(TERMINATE)).toBe(0);
    world.lambda.release();
    expect(await renting).toMatchObject({ rental: { state: "ending" } });
    expect(world.lambda.instances).toEqual([]);
    await service.tick(true);
    expect((await service.rentals())[0].state).toBe("ended");
  });

  it("ends an unanswered launch as soon as the machine shows up", async () => {
    world.lambda.launch = "lost";
    const service = world.window();
    await service.rent(rentInput);
    world.lambda.hidden.add("i-1");
    await service.end(world.store.only().id, { withoutReview: true });
    expect((await service.rentals())[0].state).toBe("ending");
    // Nothing was ended yet, so closing CoWork now would leave the machine running.
    expect(service.openCost()).toEqual({ machines: 1, hourlyUsd: 4.36 });
    expect(service.alerts()).toMatchObject([{ kind: "rental_unknown", level: "urgent" }]);
    world.lambda.hidden.clear();
    await service.tick(true);
    expect(world.lambda.instances).toEqual([]);
  });

  it("does not lose the order to a window that writes an older state", async () => {
    const { service, id } = await readyMachine();
    const other = world.window();
    await other.tick(true);
    world.lambda.terminateFails = true;
    await service.end(id, { withoutReview: true });
    world.store.rentals.set(id, { ...world.store.only(), state: "ready" });
    world.lambda.terminateFails = false;
    await other.tick(true);
    expect(world.lambda.instances).toEqual([]);
  });

  it("tells what would be lost, also when the machine can't be asked", async () => {
    const { id } = await readyMachine();
    const machineId = world.settings.machines[0].id;
    world.store.jobs = [
      doneJob(machineId, { sync: { state: "partial", same: 4, total: 10, conflicts: [] } }),
      doneJob(machineId, { id: "job-2", name: "sim", state: "running", endedAt: undefined }),
    ];
    const service = world.window({
      unfinishedOn: async () => {
        throw new Error("no connection");
      },
    });
    await service.tick(true);
    world.now += HOUR;
    expect(await service.reviewEnd(id)).toEqual({
      reviewId: expect.stringMatching(/^[a-f0-9]{64}$/),
      rentalId: id,
      runningJobs: [{ id: "job-2", name: "sim" }],
      unsaved: [{ id: "job-1", name: "render s3", missing: 6 }],
      costUsd: 4.36,
    });
    world.left = [{ id: "files:film-1", files: 3, example: "sim/smoke.vdb" }];
    world.active = [{ id: "cards", name: "Work on 2 cards that CoWork OS did not start" }];
    const review = await service.reviewEnd(id);
    expect(review.runningJobs).toContainEqual(world.active[0]);
    expect(review.unsaved).toContainEqual({
      id: "files:film-1",
      name: "3 files are only on the machine, among them sim/smoke.vdb",
      missing: 0,
    });
  });

  it("rechecks a clean review before ending and catches a new agent or unsaved file", async () => {
    const { service, id } = await readyMachine();
    const clean = await service.reviewEnd(id);
    expect(clean.runningJobs).toEqual([]);
    world.active = [{ id: "agents", name: "An agent at work on this machine" }];
    await expect(service.end(id, { reviewId: clean.reviewId })).rejects.toThrow("changed");
    expect(world.lambda.count(TERMINATE)).toBe(0);
    const busy = await service.reviewEnd(id);
    expect(clean.reviewId).not.toBe(busy.reviewId);
    world.active = [{ id: "agents", name: "2 agents at work on this machine" }];
    await expect(service.end(id, { reviewId: busy.reviewId })).rejects.toThrow("changed");
    world.active = [];
    world.left = [{ id: "files:book", files: 1, example: "draft.md" }];
    await expect(service.end(id, { reviewId: clean.reviewId })).rejects.toThrow("changed");
    expect(world.store.only().state).toBe("ready");
    expect(world.lambda.count(TERMINATE)).toBe(0);

    const previous = await service.reviewEnd(id);
    world.left = [{ id: "files:book", files: 2, example: "draft.md", version: "first" }];
    const latest = await service.reviewEnd(id);
    expect(latest.reviewId).not.toBe(previous.reviewId);
    world.left[0].version = "changed";
    await expect(service.end(id, { reviewId: latest.reviewId })).rejects.toThrow("changed");
    world.left[0].version = "first";
    world.now += MINUTE; // A changing cost alone must not block a deliberate stop.
    await service.end(id, { reviewId: latest.reviewId });
    expect(world.lambda.count(TERMINATE)).toBe(1);
  });

  it("holds the machine from the final scan through the durable end order", async () => {
    const { id, service: preview } = await readyMachine();
    const machine = world.settings.machines[0].id;
    const scan = pauseHere();
    const order = pauseHere();
    const save = world.store.api.setValue;
    world.store.api.setValue = async (key, value) => {
      if (key === "rental-end:" + id) await order.wait();
      await save(key, value);
    };
    const service = world.window({
      leftOn: async () => {
        await scan.wait();
        return { files: [] };
      },
    });
    await service.readLedger();
    const { reviewId } = await preview.reviewEnd(id);
    const ending = service.end(id, { reviewId });
    const write = vi.fn(async () => {});
    await scan.entered;
    try {
      await expect(world.activity.write(machine, write)).rejects.toThrow("before shutdown");
      await expect(service.end(id, { reviewId })).rejects.toThrow("in progress");
      await world.activity.write("other-machine", async () => {});
      expect(world.lambda.count(TERMINATE)).toBe(0);
    } finally {
      scan.release();
    }
    await order.entered;
    try {
      await expect(world.activity.write(machine, write)).rejects.toThrow("before shutdown");
      expect(write).not.toHaveBeenCalled();
      expect(world.lambda.count(TERMINATE)).toBe(0);
    } finally {
      order.release();
    }
    await ending;
    expect(world.lambda.count(TERMINATE)).toBe(1);
    expect(service.rentalOfMachine(machine)?.state).toBe("ending");
  });

  it("keeps a durable order effective when the next ledger write fails and after a restart", async () => {
    const { id, service } = await readyMachine();
    const machine = world.settings.machines[0].id;
    const { reviewId } = await service.reviewEnd(id);
    world.store.beforeWrite = () => {
      throw new Error("disk full");
    };
    await expect(service.end(id, { reviewId })).rejects.toThrow("disk full");
    expect(service.rentalOfMachine(machine)?.state).toBe("ending");
    const restarted = world.window();
    await restarted.readLedger();
    expect(restarted.rentalOfMachine(machine)?.state).toBe("ending");
    world.store.beforeWrite = null;
    await restarted.tick(true);
    expect(world.lambda.count(TERMINATE)).toBe(1);
  });

  it.each(["job", "turn"])("rechecks a %s that ended in a folder already scanned", async (kind) => {
    const { id, service: preview } = await readyMachine();
    const machineId = world.settings.machines[0].id;
    const { reviewId } = await preview.reviewEnd(id);
    if (kind === "job") world.unfinished.running = [{ id: "cpu" } as StudioJob];
    else world.store.turns = [{ id: "agent", machineId } as never];
    const service = world.window({
      leftOn: async () => {
        world.unfinished.running = [];
        world.store.turns = [];
        return { files: [] };
      },
    });
    await service.readLedger();
    await expect(service.end(id, { reviewId })).rejects.toThrow("changed");
    expect(world.lambda.count(TERMINATE)).toBe(0);
    await expect(world.activity.write(machineId, async () => 1)).resolves.toBe(1);
  });

  it("does not use a previous review while uploads are still writing", async () => {
    const { id, service } = await readyMachine();
    const machine = world.settings.machines[0].id;
    const { reviewId } = await service.reviewEnd(id);
    await world.activity.write(machine, async () => {
      await world.activity.write(machine, async () => {});
      await expect(service.end(id, { reviewId })).rejects.toThrow("in progress");
      expect(world.lambda.count(TERMINATE)).toBe(0);
    });
    await service.end(id, { reviewId });
    expect(world.lambda.count(TERMINATE)).toBe(1);
  });

  it("does not describe an unreadable agent list as idle", async () => {
    const { id } = await readyMachine();
    const service = world.window({
      activeOn: async () => {
        throw new Error("offline");
      },
    });
    await service.tick(true);
    const review = await service.reviewEnd(id);
    expect(review.runningJobs).toContainEqual({
      id: "activity",
      name: expect.stringContaining("check"),
    });
    expect(world.lambda.count(TERMINATE)).toBe(0);
  });

  it("never uses a pending disk check as final consent to erase the disk", async () => {
    const { id } = await readyMachine();
    let finish!: () => void;
    const service = world.window({
      leftOn: vi
        .fn(async () => ({ files: [] as never[] }))
        .mockResolvedValueOnce({ files: [] })
        .mockImplementationOnce(
          () =>
            new Promise<{ files: never[] }>((resolve) => {
              finish = () => resolve({ files: [] });
            }),
        ),
    });
    await service.tick(true);
    const clean = await service.reviewEnd(id);
    const pending = service.reviewEnd(id);
    try {
      await expect(service.end(id, { reviewId: clean.reviewId })).rejects.toThrow("check");
      expect(world.lambda.count(TERMINATE)).toBe(0);
    } finally {
      finish();
      await pending;
    }
  });

  it("warns when a disk check takes too long and shares the pending check on retry", async () => {
    const { id } = await readyMachine();
    let finish = () => undefined as void;
    const check = vi.fn(
      () => new Promise<{ files: never[] }>((resolve) => (finish = () => resolve({ files: [] }))),
    );
    const service = world.window({ leftOn: check });
    await service.tick(true);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const first = expect(service.reviewEnd(id)).rejects.toThrow("taking longer");
    await vi.advanceTimersByTimeAsync(15_001);
    await first;
    expect(world.lambda.count(TERMINATE)).toBe(0);
    const waiting = service.reviewEnd(id);
    expect(check).toHaveBeenCalledTimes(1);
    finish();
    expect((await waiting).unsaved).toEqual([]);
  });

  it("holds automatic ending on an incomplete comparison and lets the person review and end it", async () => {
    const { id } = await readyMachine({ endWhenDone: true });
    world.store.jobs = [doneJob("m1")];
    world.now += HOUR;
    const check = vi.fn(async () => {
      throw new Error("file changed");
    });
    const service = world.window({ leftOn: check });
    await service.tick(true);
    world.now += MINUTE;
    await service.tick();
    expect(check).toHaveBeenCalledTimes(1);
    expect(kinds(service)).not.toContain("safe_to_end");
    expect(world.lambda.count(TERMINATE)).toBe(0);
    expect((await service.reviewEnd(id)).unsaved).toMatchObject([{ id: "files" }]);
    await service.end(id, { withoutReview: true });
    expect(world.lambda.count(TERMINATE)).toBe(1);
  });

  it("warns before a 15-minute Lambda plan ends without starting a countdown at launch", async () => {
    const { service } = await readyMachine({ hours: 0.25, capUsd: 1.09 });
    expect(kinds(service)).not.toContain("rental_ending");
    world.now = T0 + 7.5 * MINUTE - 1;
    await service.tick(true);
    expect(kinds(service)).not.toContain("rental_ending");
    world.now += 1;
    await service.tick(true);
    expect(service.alerts().find((alert) => alert.kind === "rental_ending")?.at).toBe(world.now);
    world.now = T0 + 11 * MINUTE;
    await service.tick(true);
    const warning = service.alerts().find((a) => a.kind === "rental_ending");
    expect(warning).toMatchObject({
      level: "warning",
      title: expect.stringContaining("in 4 minutes"),
      detail: expect.stringContaining("does not end it by itself"),
    });
    expect(warning!.at).toBeGreaterThan(T0);
    world.now = T0 + 15 * MINUTE;
    await service.tick(true);
    expect(service.alerts().find((a) => a.kind === "rental_ending")).toMatchObject({
      level: "urgent",
    });
    expect(world.lambda.count(TERMINATE)).toBe(0);
  });

  it("keeps a Lambda budget alert separate from the planned end", async () => {
    const { service } = await readyMachine({ hours: 2, capUsd: 1.09 });
    world.now = T0 + 40 * MINUTE;
    await service.tick(true);
    expect(kinds(service)).not.toContain("rental_ending");
    expect(service.alerts().find((a) => a.kind === "rental_over_cap")).toMatchObject({
      level: "urgent",
      detail: expect.stringContaining("alert"),
    });
    world.now = T0 + 105 * MINUTE;
    await service.tick(true);
    expect(service.alerts().find((a) => a.kind === "rental_ending")?.title).toContain(
      "in 15 minutes",
    );
    expect(world.lambda.count(TERMINATE)).toBe(0);
  });

  it("warns at the planned end and at the cap, but ends nothing at Lambda by itself", async () => {
    const { service } = await readyMachine({ hours: 2, capUsd: 5 });
    world.now += 100 * MINUTE;
    await service.tick(true);
    expect(service.alerts().map((alert) => alert.level)).toEqual(["warning", "urgent"]);
    world.now += HOUR;
    await service.tick(true);
    expect(service.alerts()).toMatchObject([
      { kind: "rental_ending", level: "urgent" },
      { kind: "rental_over_cap", level: "urgent" },
    ]);
    expect(world.lambda.count(TERMINATE)).toBe(0);
    expect((await service.clouds()).map((cloud) => cloud.endsItself)).toEqual([false, true, true]);
  });
});

describe("ending at the planned end", () => {
  const atEnd = { hours: 2, endOnTime: true };
  const late = async (service: ReturnType<World["window"]>) =>
    (await service.rentals())[0].lateBecause;
  async function pastEnd() {
    const rented = await readyMachine(atEnd);
    world.now = T0 + 2 * HOUR;
    return rented;
  }

  it("ends an idle Lambda machine on which nothing was ever rendered", async () => {
    const { service } = await readyMachine(atEnd);
    world.left = [{ id: "files:film-1", files: 5693, example: "blender/readme" }];
    expect(service.needsAwake()).toBe(true);
    expect(service.openCost()).toMatchObject({ endNeedsApp: true });
    expect(service.openCost()?.budgetNeedsApp).toBeUndefined();
    world.now = T0 + 2 * HOUR - MINUTE;
    await service.tick();
    expect(world.lambda.count(TERMINATE)).toBe(0);
    expect(service.alerts().find((alert) => alert.kind === "rental_ending")?.detail).toMatch(
      /CoWork OS ends it then and erases its disk/,
    );
    world.now += MINUTE;
    await service.tick();
    expect(world.lambda.count(TERMINATE)).toBe(1);
    await service.tick(true);
    expect(world.store.only()).toMatchObject({ state: "ended", endedAt: world.now });
  });

  it("is off unless the person chose it, also for a rental of an earlier version", async () => {
    const { service } = await readyMachine({ hours: 2 });
    expect((await service.rentals())[0].endOnTime).toBeUndefined();
    expect(service.needsAwake()).toBe(false);
    world.now = T0 + 5 * HOUR;
    await service.tick();
    expect(service.isPastAgreedEnd("m1")).toBe(false);
    expect(world.lambda.count(TERMINATE)).toBe(0);
  });

  it("ends one that is still starting, and keeps the choice over a restart", async () => {
    const first = world.window();
    await first.rent({ ...rentInput, hours: 0.17, endOnTime: true });
    await first.close();
    world.lambda.boot();
    world.reachable = "no";
    world.now = T0 + 11 * MINUTE;
    await world.window().tick(true);
    expect(world.lambda.count(TERMINATE)).toBe(1);
  });

  it.each<[string, () => void, RegExp]>([
    [
      "a job",
      () => (world.unfinished.running = [{ id: "j", name: "render s1" } as StudioJob]),
      /render s1 still runs/,
    ],
    ["an agent", () => (world.store.turns = [{ machineId: "m1" } as never]), /agent is still/],
    [
      "a command of someone else",
      () => (world.active = [{ id: "cards", name: "Work on 1 card" }]),
      /Work on 1 card/,
    ],
    ["a card", () => (world.busyAt = world.now), /card worked/],
  ])("waits for %s as long as it takes, warns, and ends after it", async (_, work, why) => {
    const { service } = await pastEnd();
    work();
    await service.tick();
    world.now += 3 * HOUR;
    if (world.busyAt) world.busyAt = world.now;
    await service.tick();
    expect(world.lambda.count(TERMINATE)).toBe(0);
    expect(await late(service)).toMatch(why);
    expect(service.isPastAgreedEnd("m1")).toBe(true);
    expect(service.alerts()).toContainEqual(
      expect.objectContaining({
        kind: "rental_ending",
        level: "urgent",
        detail: expect.stringMatching(why),
      }),
    );
    world.unfinished.running = [];
    world.store.turns = [];
    world.active = [];
    world.busyAt = undefined;
    await service.tick();
    expect(world.lambda.count(TERMINATE)).toBe(1);
  });

  it("does not end it during an upload", async () => {
    const { service } = await pastEnd();
    await world.activity.write("m1", () => service.tick());
    expect(world.lambda.count(TERMINATE)).toBe(0);
    expect(await late(service)).toMatch(/copied/);
    await service.tick();
    expect(world.lambda.count(TERMINATE)).toBe(1);
  });

  it("does not end it while the person copies files from it, however long that takes", async () => {
    const { service } = await pastEnd();
    await world.activity.read("m1", async () => {
      await service.tick();
      world.now += HOUR;
      await service.tick();
    });
    expect(world.lambda.count(TERMINATE)).toBe(0);
    expect(await late(service)).toMatch(/copied from it/);
    await service.tick();
    expect(world.lambda.count(TERMINATE)).toBe(1);
  });

  it("waits for frames while they arrive, and half an hour after the last one", async () => {
    const { service } = await pastEnd();
    const missing = (same: number) => {
      const sync = { state: "copying", same, total: 10, conflicts: [] };
      world.unfinished.unsaved = [{ id: "j", name: "render s1", sync } as unknown as StudioJob];
    };
    missing(3);
    await service.tick();
    world.now += 29 * MINUTE;
    missing(4);
    await service.tick();
    world.now += 29 * MINUTE;
    await service.tick();
    expect(world.lambda.count(TERMINATE)).toBe(0);
    expect(service.alerts().find((alert) => alert.level === "urgent")?.detail).toMatch(
      /Not all frames of render s1 are here\. .* ends it in 1 minute/,
    );
    world.now += MINUTE;
    await service.tick();
    expect(world.lambda.count(TERMINATE)).toBe(1);
  });

  it("gives a machine that does not answer half an hour, again after a sleep", async () => {
    let wake = () => {};
    const service = world.window({
      onResume: (listener) => {
        wake = listener;
        return () => undefined;
      },
    });
    await service.start();
    await service.rent({ ...rentInput, ...atEnd });
    world.lambda.boot();
    await service.tick(true);
    world.now = T0 + 2 * HOUR;
    world.reachable = "no";
    await service.tick();
    world.now += 8 * HOUR;
    wake();
    await service.tick(true);
    expect(world.lambda.count(TERMINATE)).toBe(0);
    expect(await late(service)).toMatch(/can't read the machine/);
    // Minute by minute: a longer jump would be another sleep.
    for (let minute = 0; minute < 30; minute += 1) {
      expect(world.lambda.count(TERMINATE)).toBe(0);
      world.now += MINUTE;
      await service.tick();
    }
    expect(world.lambda.count(TERMINATE)).toBe(1);
    await service.close();
  });

  it("follows an end the person moves or takes back while the machine is read", async () => {
    const { id } = await pastEnd();
    const reading = pauseHere();
    const service = world.window({
      checkMachine: async () => {
        await reading.wait();
        return "yes";
      },
    });
    const round = service.tick(true);
    await reading.entered;
    await service.update({ rentalId: id, hours: 3 });
    reading.release();
    await round;
    expect(world.lambda.count(TERMINATE)).toBe(0);
    await service.update({ rentalId: id, endOnTime: false });
    world.now += 2 * HOUR;
    await service.tick();
    expect(world.lambda.count(TERMINATE)).toBe(0);
    // It would end at once, which nobody expects of a changed plan.
    await expect(service.update({ rentalId: id, endOnTime: true })).rejects.toThrow(/has passed/);
    await service.update({ rentalId: id, endOnTime: true, hours: 5 });
    world.now = T0 + 5 * HOUR;
    await service.tick();
    expect(world.lambda.count(TERMINATE)).toBe(1);
  });

  it("tells the crew that the machine ends then", async () => {
    const { service } = await readyMachine(atEnd);
    expect(service.forCrew("film-1", ["m1"])).toMatchObject([
      { endsAt: T0 + 2 * HOUR, endedBy: "time" },
    ]);
  });

  it("orders the end again while Lambda still runs it, and says when it takes long", async () => {
    const { service } = await pastEnd();
    world.lambda.terminateFails = true;
    await service.tick();
    await service.tick();
    expect(world.lambda.count(TERMINATE)).toBe(2);
    world.lambda.instances[0].status = "terminating";
    await service.tick(true);
    world.now += 11 * MINUTE;
    await service.tick(true);
    expect(world.store.only().state).toBe("ending");
    expect(service.alerts()).toMatchObject([
      { level: "urgent", title: "Render box is not ended yet" },
    ]);
  });
});

describe("ending when everything is done", () => {
  it("says from the start what keeps it from ending, and nothing once it counts down", async () => {
    const { service } = await readyMachine({ endWhenDone: true });
    const why = async () => (await service.rentals())[0].notDoneBecause;
    expect(await why()).toMatch(/No render whose frames/);
    world.busyAt = world.now;
    await service.tick();
    expect(await why()).toMatch(/Work still goes on/);
    world.now = T0 + 35 * MINUTE;
    world.store.jobs = [doneJob("m1")];
    world.left = [{ id: "files:film-1", files: 3, example: "sim/smoke.vdb" }];
    await service.tick();
    expect(await why()).toMatch(/3 files are only on the machine/);
    world.left = [];
    world.now += 6 * MINUTE;
    await service.tick();
    expect(kinds(service)).toContain("safe_to_end");
    expect(await why()).toBeUndefined();
  });

  async function workDone() {
    const { service, id } = await readyMachine({ endWhenDone: true });
    world.store.jobs = [doneJob(world.settings.machines[0].id)];
    world.busyAt = T0 + 30 * MINUTE;
    world.now = T0 + 35 * MINUTE;
    await service.tick();
    return { service, id };
  }

  it("counts ten minutes down and then ends it", async () => {
    const { service } = await workDone();
    expect(service.alerts()).toMatchObject([{ kind: "safe_to_end" }]);
    world.now += 9 * MINUTE;
    await service.tick();
    expect(world.lambda.count(TERMINATE)).toBe(0);
    world.now += MINUTE;
    await service.tick();
    expect(world.lambda.count(TERMINATE)).toBe(1);
  });

  it("stops when the person dismisses the countdown", async () => {
    const { service, id } = await workDone();
    expect(await service.dismissAlert(`rental:${id}:done`)).toBe(true);
    world.now += HOUR;
    await service.tick();
    expect(world.lambda.count(TERMINATE)).toBe(0);
    expect((await service.rentals())[0].endWhenDone).toBe(false);
  });

  it("starts over when work begins again", async () => {
    const { service } = await workDone();
    world.now += 9 * MINUTE;
    world.unfinished = { running: [{ id: "job-2" } as StudioJob], unsaved: [] };
    await service.tick();
    expect(service.alerts()).toEqual([]);
    world.unfinished = { running: [], unsaved: [] };
    world.now += 5 * MINUTE;
    await service.tick();
    world.now += 9 * MINUTE;
    await service.tick();
    expect(world.lambda.count(TERMINATE)).toBe(0);
  });

  it.each([
    ["no job ran", () => (world.store.jobs = [])],
    ["its frames are unknown", () => (world.store.jobs = [doneJob("m1", { frames: undefined })])],
    [
      "frames are missing here",
      () => (world.unfinished = { running: [], unsaved: [doneJob("m1") as unknown as StudioJob] }),
    ],
    ["an agent works there", () => (world.store.turns = [{ machineId: "m1" } as never])],
    ["a card is busy", () => (world.busyAt = world.now)],
  ])("does nothing when %s", async (_, change) => {
    const { service } = await readyMachine({ endWhenDone: true });
    world.now += HOUR;
    world.store.jobs = [doneJob("m1")];
    change();
    await service.tick();
    expect(kinds(service)).not.toContain("safe_to_end");
    world.now += 11 * MINUTE;
    if (world.busyAt) world.busyAt = world.now;
    await service.tick();
    expect(world.lambda.count(TERMINATE)).toBe(0);
  });

  it.each([
    ["no recent reading says that it rests", () => (world.idleAt = () => T0)],
    [
      "files are only there",
      () => (world.left = [{ id: "files:film-1", files: 3, example: "sim/smoke.vdb" }]),
    ],
    [
      "only an agent's trial ran there",
      () => (world.store.jobs = [doneJob("m1", { seatId: "seat-1" })]),
    ],
    [
      "one test frame of the shot is here",
      () => {
        world.store.shots = [
          { id: "shot-1", code: "s3", frameStart: 1, frameEnd: 240, framesDir: "s3" },
        ];
        const frames = { remoteDir: "s3", start: 1, end: 1 };
        world.store.jobs = [doneJob("m1", { shotId: "shot-1", frames })];
      },
    ],
  ])("does not end it when %s, and says so", async (_, change) => {
    const { service } = await readyMachine({ endWhenDone: true });
    world.now += HOUR;
    world.store.jobs = [doneJob("m1")];
    change();
    await service.tick();
    world.now += 11 * MINUTE;
    await service.tick();
    expect(world.lambda.count(TERMINATE)).toBe(0);
    expect(service.alerts()).toMatchObject([
      { kind: "idle_machine", level: "warning", title: expect.stringContaining("does not end") },
    ]);
  });

  it.each([
    { uncounted: "1 newer EXR frame in this folder is not counted." },
    { error: "Could not read the shot folder." },
  ])(
    "holds the countdown on uncertain progress even when the previous range is complete (%j)",
    async (issue) => {
      const { service } = await workDone();
      world.store.shots = [
        { id: "shot-1", code: "s3", frameStart: 1, frameEnd: 10, framesDir: "s3" },
      ];
      world.store.jobs = [doneJob("m1", { shotId: "shot-1" })];
      world.progress = [
        {
          shotId: "shot-1",
          done: 10,
          total: 10,
          gaps: [],
          gapCount: 0,
          empty: 0,
          coverage: [],
          ...issue,
        },
      ];
      world.now += 11 * MINUTE;
      await service.tick();
      expect(world.lambda.count(TERMINATE)).toBe(0);
      expect(service.alerts()).toContainEqual(
        expect.objectContaining({
          kind: "idle_machine",
          detail: expect.stringContaining("Check shot s3"),
        }),
      );
      world.progress = [{ ...world.progress[0], error: undefined, uncounted: undefined }];
      world.now += MINUTE;
      await service.tick();
      expect(kinds(service)).toContain("safe_to_end");
      expect(world.lambda.count(TERMINATE)).toBe(0);
    },
  );

  it("ends it once two machines have drawn the whole shot", async () => {
    const { service } = await readyMachine({ endWhenDone: true });
    world.now += HOUR;
    world.store.shots = [
      { id: "shot-1", code: "s3", frameStart: 1, frameEnd: 20, framesDir: "s3" },
    ];
    const second = { id: "job-2", frames: { remoteDir: "s3/", start: 11, end: 20 } };
    world.store.jobs = [
      doneJob("m1", { shotId: "shot-1", seatId: "seat-1" }),
      doneJob("m9", { shotId: "shot-1", ...second }),
    ];
    await service.tick();
    expect(kinds(service)).toContain("safe_to_end");
  });

  it("stops automatic ending when an upload is in flight and requires another full countdown", async () => {
    const { service } = await workDone();
    world.now += 10 * MINUTE;
    await world.activity.write(world.settings.machines[0].id, () => service.tick());
    expect(world.lambda.count(TERMINATE)).toBe(0);
    expect(kinds(service)).not.toContain("safe_to_end");
    await service.tick();
    expect(kinds(service)).toContain("safe_to_end");
    expect(world.lambda.count(TERMINATE)).toBe(0);
  });

  it("blocks writes during the last automatic scan, and releases on a research output", async () => {
    const { id } = await readyMachine({ endWhenDone: true });
    const machineId = world.settings.machines[0].id;
    const scan = pauseHere();
    let last = false;
    const service = world.window({
      leftOn: async () => {
        if (!last) return { files: [] };
        await scan.wait();
        return { files: [{ id: "files:research", files: 1, example: "results/_2026.csv" }] };
      },
    });
    world.store.jobs = [doneJob(machineId)];
    world.now += 30 * MINUTE;
    await service.tick(true);
    expect(kinds(service)).toContain("safe_to_end");
    last = true;
    world.now += 10 * MINUTE;
    const ending = service.tick(true);
    await scan.entered;
    try {
      await expect(world.activity.write(machineId, async () => 1)).rejects.toThrow(
        "before shutdown",
      );
    } finally {
      scan.release();
    }
    await ending;
    expect(world.lambda.count(TERMINATE)).toBe(0);
    expect((await service.reviewEnd(id)).unsaved[0].name).toContain("_2026.csv");
    await expect(world.activity.write(machineId, async () => 1)).resolves.toBe(1);
  });

  it("looks once more right before it erases the disk", async () => {
    const { service } = await workDone();
    world.left = [{ id: "files:film-1", files: 1, example: "sim/smoke.vdb" }];
    world.now += 10 * MINUTE;
    await service.tick();
    expect(world.lambda.count(TERMINATE)).toBe(0);
    expect(kinds(service)).not.toContain("safe_to_end");
  });

  it("does not hide a later countdown because an earlier one was dismissed", async () => {
    const { service, id } = await workDone();
    const [first] = service.alerts();
    world.unfinished = { running: [{ id: "job-2" } as StudioJob], unsaved: [] };
    await service.tick();
    // The countdown is gone, but the person still sees it and says: keep the machine.
    expect(await service.dismissAlert(first.id)).toBe(true);
    expect((await service.rentals())[0].endWhenDone).toBe(false);
    world.unfinished = { running: [], unsaved: [] };
    await service.update({ rentalId: id, endWhenDone: true });
    world.now += MINUTE;
    await service.tick();
    const [second] = service.alerts();
    expect(second.kind).toBe("safe_to_end");
    expect(second.id).not.toBe(first.id);
  });

  it("gives the full time again after the computer slept", async () => {
    const { service } = await workDone();
    let resume = () => undefined as void;
    const other = world.window({
      onResume: (listener) => {
        resume = listener;
        return () => undefined;
      },
    });
    await other.start();
    await other.tick();
    world.now += 8 * HOUR;
    resume();
    await other.tick();
    expect(world.lambda.count(TERMINATE)).toBe(0);
    expect(kinds(other)).toContain("safe_to_end");
    await other.close();
    await service.close();
  });

  it("notices a sleep by the clock when nobody reports it", async () => {
    await workDone();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const service = world.window();
    await service.start();
    await service.tick();
    expect(kinds(service)).toContain("safe_to_end");
    world.now += 8 * HOUR;
    await vi.advanceTimersByTimeAsync(31_000);
    await service.tick();
    expect(world.lambda.count(TERMINATE)).toBe(0);
    await service.close();
  });
});

describe("what is known about open machines", () => {
  it("goes on trying when the list can't be read, and says so when quitting", async () => {
    await readyMachine();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    world.store.broken = true;
    const service = world.window();
    await service.start();
    expect(service.openCost()).toMatchObject({ unknown: true });
    expect(service.alerts()).toMatchObject([{ kind: "rental_unknown", level: "urgent" }]);
    world.store.broken = false;
    await vi.advanceTimersByTimeAsync(31_000);
    await service.tick();
    expect(service.openCost()).toEqual({ machines: 1, hourlyUsd: 4.36 });
    expect(kinds(service)).not.toContain("rental_unknown");
    await service.close();
  });

  it("closes the jobs of a machine that is gone", async () => {
    const { service, id } = await readyMachine();
    const machineId = world.settings.machines[0].id;
    await service.end(id, { withoutReview: true });
    await service.tick(true);
    expect(world.store.only().state).toBe("ended");
    expect(world.ended).toContain(machineId);
  });
});

describe("costs", () => {
  it("splits a night over the end of the month and the day", async () => {
    const start = new Date(2026, 11, 31, 22, 0, 0).getTime();
    world.now = start - 5 * MINUTE;
    const { service, id } = await readyMachine({ hours: 24, capUsd: 200 });
    world.now = new Date(2027, 0, 1, 3, 0, 0).getTime();
    await service.tick(true);
    expect(await service.costs()).toEqual({
      todayUsd: 13.08,
      monthUsd: 13.08,
      runningHourlyUsd: 4.36,
    });
    expect((await service.rentals())[0].costUsd).toBe(21.8);
    await service.end(id, { withoutReview: true });
    await service.tick(true);
    world.now += 10 * HOUR;
    expect(await service.costs()).toMatchObject({ monthUsd: 13.08, runningHourlyUsd: 0 });
  });
});

describe("the list and the keys", () => {
  it("refuses to remove a machine that another window has seen running again", async () => {
    const { service, id } = await readyMachine();
    world.lambda.hidden.add("i-1");
    world.now += HOUR;
    await service.tick(true);
    world.now += MINUTE;
    await service.tick(true);
    expect(world.store.only().state).toBe("ended");

    const next = world.window();
    world.lambda.hidden.clear();
    world.now += 11 * MINUTE;
    await next.tick(true);
    expect(world.store.only().state).toBe("ready");
    await expect(service.forget(id)).rejects.toThrow("may still cost money");
    expect(service.openCost()).toEqual({ machines: 1, hourlyUsd: 4.36 });
    const restarted = world.window();
    await restarted.readLedger();
    expect(await restarted.costs()).toMatchObject({ runningHourlyUsd: 4.36 });
    expect(world.lambda.count(TERMINATE)).toBe(0);
  });

  it("removes only finished rentals, and still counts their cost", async () => {
    const { service, id } = await readyMachine();
    world.now += HOUR;
    await expect(service.forget(id)).rejects.toThrow("may still cost money");
    await service.end(id, { withoutReview: true });
    await service.tick(true);
    await service.forget(id);
    expect(await service.rentals()).toEqual([]);
    expect((await service.costs()).monthUsd).toBe(4.36);
  });

  it("keeps the account while a launch in another window is awaiting its id", async () => {
    const idle = world.window();
    await idle.readLedger();
    world.lambda.launch = "hang";
    const launching = world.window().rent(rentInput);
    try {
      await vi.waitFor(() => expect(world.lambda.instances).toHaveLength(1));
      expect(world.store.only().state).toBe("requested");
      await expect(idle.removeKey("lambda")).rejects.toThrow("End Render box first");
      await expect(idle.saveKey("lambda", "other-account-key")).rejects.toThrow("still looking");
      expect(world.keys.keys.lambda).toBe("test-key-lambda");
    } finally {
      world.lambda.release();
      await launching;
    }
  });

  it("checks active rentals even when the window was idle before they appeared", async () => {
    const idle = world.window();
    await idle.readLedger();
    await readyMachine();
    world.lambda.hidden.add("i-1");
    await expect(idle.saveKey("lambda", "other-account-key")).rejects.toThrow("another Lambda");
    expect(world.keys.keys.lambda).toBe("test-key-lambda");
  });

  it("rechecks for a new rental while a replacement account is being verified", async () => {
    let launched = false;
    const idle = world.window({
      fetch: asFetch(async (request) => {
        if (!launched) {
          launched = true;
          await readyMachine();
        }
        return world.lambda.handle(request);
      }),
    });
    await expect(idle.saveKey("lambda", "other-account-key")).rejects.toThrow(
      "changed during the check",
    );
    expect(world.keys.keys.lambda).toBe("test-key-lambda");
    expect(world.store.only().state).toBe("ready");
  });

  it("leaves the account alone while the rental ledger is unavailable", async () => {
    const idle = world.window();
    world.store.broken = true;
    await expect(idle.removeKey("lambda")).rejects.toThrow("could not check");
    await expect(idle.saveKey("lambda", "other-account-key")).rejects.toThrow("could not check");
    expect(world.keys.keys.lambda).toBe("test-key-lambda");
  });

  it("does not take away or swap the key that open machines depend on", async () => {
    const { service, id } = await readyMachine();
    await expect(service.removeKey("lambda")).rejects.toThrow("End Render box first");
    const instances = world.lambda.instances;
    // The key of another account sees none of them.
    world.lambda.instances = [];
    await expect(service.saveKey("lambda", "other-account-key")).rejects.toThrow("another Lambda");
    world.lambda.down = true;
    await expect(service.saveKey("lambda", "unchecked-key")).rejects.toThrow("was not changed");
    expect(world.keys.keys.lambda).toBe("test-key-lambda");
    world.lambda.down = false;
    world.lambda.instances = instances;
    await service.saveKey("lambda", "  newer-key-same-account ");
    expect(world.keys.keys.lambda).toBe("newer-key-same-account");
    await service.end(id, { withoutReview: true });
    await service.tick(true);
    await service.removeKey("lambda");
    expect((await service.clouds())[0].hasKey).toBe(false);
  });

  it("stores no key that was refused and never repeats one in an error", async () => {
    const service = world.window({
      fetch: asFetch(async () => json({ error: { code: "global/invalid-api-key" } }, 401)),
    });
    const saving = service.saveKey("lambda", "secret-value-123");
    await expect(saving).rejects.toThrow("Lambda does not accept this key.");
    await expect(saving).rejects.not.toThrow("secret-value-123");
    expect(world.keys.keys.lambda).toBe("test-key-lambda");
  });
});

describe("a machine the person added", () => {
  const OLD = "192.0.2.10";
  const added = () =>
    world.settings.save({
      name: "trainer",
      host: OLD,
      user: "ubuntu",
      identityFile: "~/.ssh/own.pem",
      baseFolder: "~/projects",
      hourlyUsd: 36,
    });
  const lambdaMachine = (name: string, host?: string) => {
    world.lambda.start({ name, tags: [] });
    if (host) world.lambda.boot(world.lambda.instances.length - 1, host);
  };

  it("is found again under its new address and keeps everything but the trusted key", async () => {
    const machine = added();
    world.settings.trustHostKey(machine.id, "ssh-ed25519 old");
    lambdaMachine("trainer-2", "198.51.100.7");
    lambdaMachine("next");
    const service = world.window();
    expect(await service.inClouds(machine.id)).toMatchObject({
      present: { state: "gone" },
      searched: ["lambda"],
      problems: [],
      machines: [
        { instanceId: "i-1", name: "trainer-2", address: "ubuntu@198.51.100.7", hourlyUsd: 4.36 },
        { instanceId: "i-2", name: "next" },
      ],
    });
    await expect(service.follow(machine.id, "lambda", "i-2")).rejects.toThrow("not running");
    await expect(service.follow(machine.id, "lambda", "i-9")).rejects.toThrow("not running");
    expect(world.settings.get(machine.id)?.host).toBe(OLD);
    await service.follow(machine.id, "lambda", "i-1");
    const moved = world.settings.get(machine.id);
    expect(moved).toMatchObject({
      name: "trainer",
      host: "198.51.100.7",
      user: "ubuntu",
      identityFile: "~/.ssh/own.pem",
      baseFolder: "~/projects",
      hourlyUsd: 4.36,
    });
    expect(moved?.hostKey).toBeUndefined();
  });

  it("is called gone only when every account answered and its address can be compared", async () => {
    const machine = added();
    const service = world.window();
    lambdaMachine("trainer", OLD);
    expect((await service.inClouds(machine.id)).present).toEqual({
      state: "running",
      cloud: "lambda",
    });
    world.lambda.instances[0].status = "unhealthy";
    expect((await service.inClouds(machine.id)).present.state).toBe("broken");
    world.lambda.instances = [];
    expect((await service.inClouds(machine.id)).present.state).toBe("gone");
    // Up, but without an address: it could be this one.
    lambdaMachine("trainer", OLD);
    world.lambda.instances[0].ip = null;
    expect((await service.inClouds(machine.id)).present.state).toBe("unknown");
    world.lambda.instances = [];
    const alias = world.settings.save({ name: "alias", host: "my-gpu" });
    expect((await service.inClouds(alias.id)).present.state).toBe("unknown");
    world.lambda.down = true;
    const failed = await service.inClouds(machine.id);
    expect(failed.present.state).toBe("unknown");
    expect(failed.problems).toHaveLength(1);
    await service.removeKey("lambda");
    expect(await service.inClouds(machine.id)).toEqual({
      machines: [],
      present: { state: "unknown" },
      searched: [],
      problems: [],
    });
  });

  it("is never given a machine that is in the list already or that CoWork rented", async () => {
    const { service } = await readyMachine();
    const rented = world.settings.list()[0];
    const machine = added();
    lambdaMachine("other", "198.51.100.8");
    const other = world.settings.save({ name: "other", host: "198.51.100.8" });
    expect((await service.inClouds(machine.id)).machines).toEqual([]);
    await expect(service.follow(machine.id, "lambda", "i-1")).rejects.toThrow("rented");
    await expect(service.follow(machine.id, "lambda", "i-2")).rejects.toThrow("already has");
    await expect(service.follow(rented.id, "lambda", "i-2")).rejects.toThrow("by itself");
    await expect(service.inClouds(rented.id)).rejects.toThrow("by itself");
    expect(world.settings.get(machine.id)?.host).toBe(OLD);
    expect(world.settings.get(other.id)?.host).toBe("198.51.100.8");
  });
});

describe("Shadeform", () => {
  it("sets the cost limit again when the first try did not get through", async () => {
    const endsAt = T0 + 10 * HOUR;
    const machine = {
      id: "sf-1",
      name: "Render box",
      status: "active",
      ip: "203.0.113.7",
      ssh_user: "shadeform",
      ssh_port: 22,
      hourly_price: 210,
      region: "canada-1",
      created_at: new Date(T0).toISOString(),
      active_at: new Date(T0).toISOString(),
      deleted_at: null,
      tags: [],
      auto_delete: { date_threshold: new Date(endsAt).toISOString(), spend_threshold: "50.00" },
    };
    world.store.rentals.set("r-1", {
      id: "r-1",
      cloud: "shadeform",
      offerId: "shadeform/x/y/z",
      offerTitle: "1x A6000",
      name: "Render box",
      state: "ready",
      instanceId: "sf-1",
      hourlyUsd: 2.1,
      requestedAt: T0,
      billedFrom: T0,
      readyAt: T0,
      endsAt,
      capUsd: 50,
      endWhenDone: false,
    } as never);
    let down = true;
    const service = world.window({
      keyStore: {
        get: (cloud) => (cloud === "shadeform" ? "sf-key-1234" : undefined),
        set() {},
        remove() {},
      },
      fetch: asFetch(async (request) => {
        if (request.url.pathname.endsWith("/update")) {
          if (down) return json({ error: "x" }, 500);
          Object.assign(machine, request.body);
          return json({});
        }
        if (request.url.pathname.endsWith("/info")) return json(machine);
        return json({ instances: [machine], total: 1 });
      }),
    });
    await service.tick(true);
    await service.update({ rentalId: "r-1", capUsd: 20 });
    // A provider that rejected a reduction still allows the old amount. Keep it reserved.
    await service.setMonthLimit(40);
    await expect(service.update({ rentalId: "r-1", capUsd: 42 })).rejects.toThrow(
      "over your limit",
    );
    // The date is right, but the machine would run on to the old, higher cost.
    await service.tick(true);
    expect(service.alerts()).toMatchObject([
      { kind: "rental_ending", detail: expect.stringContaining("could not be set") },
    ]);
    down = false;
    for (let round = 0; round < 3; round++) {
      world.now += 10 * MINUTE;
      await service.tick(true);
    }
    expect(machine.auto_delete.spend_threshold).toBe("20.00");
    expect(service.alerts()).toEqual([]);

    // In binary floating point 15.01 - 15 is just under a cent. The provider
    // must still confirm the requested cents before the warning can clear.
    down = true;
    await service.update({ rentalId: "r-1", capUsd: 15 });
    machine.auto_delete.spend_threshold = "15.01";
    world.now += 10 * MINUTE;
    await service.tick(true);
    expect(service.alerts().some((a) => a.detail.includes("could not be set"))).toBe(true);
    machine.auto_delete.spend_threshold = "15.00";
    world.now += 10 * MINUTE;
    await service.tick(true);
    expect(service.alerts()).toEqual([]);
  });
});

describe("a provider that ends machines itself", () => {
  it("is not given a second planned end by CoWork OS", async () => {
    await expect(
      world.window().rent({
        ...rentInput,
        offerId: "runpod/anything",
        endOnTime: true,
      }),
    ).rejects.toThrow("Runpod ends the machine at its planned end itself");
  });
});

describe("Runpod", () => {
  async function readyPod(failFirstUpdate = false) {
    const requests: SentRequest[] = [];
    const pod: Any = {
      id: "7h9k2m4n6p",
      name: "",
      status: "RUNNING",
      cost: 0.44,
      gpu: { id: "NVIDIA GeForce RTX 4090", count: 1, vcpuCount: 16, memory: 64 },
      dataCenterId: "US-KS-2",
      ssh: { proxy: null, direct: null },
      createdAt: new Date(T0).toISOString(),
      stopAt: null,
    };
    const service = world.window({
      keyStore: {
        get: (cloud) => (cloud === "runpod" ? "rp-key-1234" : undefined),
        set() {},
        remove() {},
      },
      fetch: asFetch(async (request) => {
        requests.push(request);
        const route = `${request.method} ${request.url.pathname}`;
        if (route === "GET /v2/catalog/datacenters") return json({ dataCenters: [] });
        if (route === "GET /v2/catalog/gpus") {
          return json({
            gpus: [
              {
                id: "NVIDIA GeForce RTX 4090",
                name: "RTX 4090",
                manufacturer: "NVIDIA",
                memory: 24,
                secure: true,
                community: true,
                price: { secure: 0.44, community: 0.31 },
                maxCount: { secure: 8, community: 4 },
                availability: "HIGH",
              },
            ],
          });
        }
        if (route === "POST /v2/pods") {
          Object.assign(pod, { name: request.body.name, stopAt: request.body.stopAt });
          return json(pod, 201);
        }
        if (route === "GET /v2/pods") {
          return json({ pods: [pod], pagination: { nextCursor: null, hasNextPage: false } });
        }
        if (route === `GET /v2/pods/${pod.id}`) {
          return json({
            ...pod,
            ssh: { proxy: null, direct: { host: "195.26.233.3", port: 34446, username: "root" } },
          });
        }
        if (route === `PATCH /v2/pods/${pod.id}`) {
          if (failFirstUpdate) return json({ error: "could not change" }, 400);
          pod.stopAt = request.body.stopAt;
          return json(pod);
        }
        if (route === `DELETE /v2/pods/${pod.id}`) return new Response(null, { status: 204 });
        throw new Error(route);
      }),
    });
    const offer = (await service.offers()).offers[0];
    expect(offer).toMatchObject({ hourlyUsd: 0.4619, container: true, rayTracing: true });
    await service.rent({
      ...rentInput,
      offerId: offer.id,
      shownHourlyUsd: offer.hourlyUsd,
      hours: 10,
      capUsd: 100,
    });
    world.now += 2 * MINUTE;
    await service.tick(true);
    expect((await service.rentals())[0].state).toBe("ready");
    expect(world.settings.machines[0]).toMatchObject({
      host: "195.26.233.3",
      port: 34446,
      user: "root",
      baseFolder: "/workspace",
    });

    return { service, requests, pod, id: world.store.only().id };
  }

  it("rejects a cost change that leaves too little time to schedule the actual stop", async () => {
    const { service, requests, pod, id } = await readyPod();
    const before = pod.stopAt;
    // Still below the cap (even rounded to cents), but the new stop is only 50 s away.
    world.now = T0 + Math.round((1 / 0.4619) * HOUR) - 50_000;
    expect((await service.rentals())[0].costUsd).toBeLessThan(1);
    await expect(service.update({ rentalId: id, capUsd: 1 })).rejects.toThrow("one minute");
    expect(world.store.only().capUsd).toBe(100);
    expect(pod.stopAt).toBe(before);
    expect(requests.some((request) => request.method === "PATCH")).toBe(false);

    await service.update({ rentalId: id, capUsd: 1.1 });
    expect(world.store.only().capUsd).toBe(1.1);
    expect(Date.parse(pod.stopAt)).toBe(T0 + Math.round((1.1 / 0.4619) * HOUR));
    expect(requests.filter((request) => request.method === "PATCH")).toHaveLength(1);
  });

  it("keeps an unconfirmed lower cap reserved for the monthly limit", async () => {
    const { service, id } = await readyPod(true);
    await service.setMonthLimit(100);
    await service.update({ rentalId: id, capUsd: 1 });
    world.keys.keys.lambda = "test-key";
    const other = world.window();
    await other.readLedger();
    await expect(other.rent({ ...rentInput, name: "Second" })).rejects.toThrow("over your limit");
    expect(world.lambda.count(LAUNCH)).toBe(0);
  });

  it("keeps a failed change visible when the previous stop is four minutes later", async () => {
    const { service, id, requests } = await readyPod(true);
    await service.update({ rentalId: id, hours: 10 - 4 / 60 });
    expect(service.alerts().some((alert) => alert.detail.includes("could not be set"))).toBe(true);
    await service.tick(true);
    expect(requests.filter(({ method }) => method === "PATCH").length).toBeGreaterThan(1);
    expect(service.alerts().some((alert) => alert.detail.includes("could not be set"))).toBe(true);
  });

  it("bills until the provider's stop when an earlier cap was refused", async () => {
    const { service, pod, id } = await readyPod(true);
    await service.update({ rentalId: id, capUsd: 1 });
    expect(Date.parse(pod.stopAt)).toBe(T0 + 10 * HOUR);
    world.now = T0 + 9 * HOUR;
    await service.tick(true);
    expect((await service.rentals())[0].costUsd).toBe(4.16);
    Object.assign(pod, { status: "EXITED", stopAt: null });
    world.now = T0 + 20 * HOUR;
    await service.tick(true);
    expect((await service.rentals())[0].costUsd).toBe(4.89);
  });

  it("keeps disk charges after a stopped pod is later deleted outside CoWork", async () => {
    const { service, pod, id } = await readyPod();
    await service.update({ rentalId: id, hours: 5 });
    Object.assign(pod, { status: "EXITED", stopAt: null });
    world.now = T0 + 10 * HOUR;
    await service.tick(true);
    expect((await service.rentals())[0].costUsd).toBe(2.45);
    pod.status = "TERMINATED";
    world.now += 5 * HOUR;
    await service.tick(true);
    expect(world.store.only()).toMatchObject({ state: "ended", endedAt: world.now });
    const restarted = world.window();
    await restarted.readLedger();
    // Five hours of compute and ten of storage.
    expect(await restarted.costs()).toMatchObject({ monthUsd: 2.58, runningHourlyUsd: 0 });
  });

  it("keeps a stopped pod's account while its disk is still billable", async () => {
    world.keys.keys.runpod = "test-key-runpod";
    const idle = world.window();
    await idle.readLedger();
    const { service, pod } = await readyPod();
    Object.assign(pod, { status: "EXITED", stopAt: null });
    world.now = T0 + 20 * HOUR;
    await service.tick(true);
    expect(world.store.only().state).toBe("stopped");
    await expect(idle.removeKey("runpod")).rejects.toThrow("End Render box first");
    expect(world.keys.keys.runpod).toBe("test-key-runpod");
  });

  it("shows a pod that Runpod stopped as stopped, with the price of its disk", async () => {
    const { service, requests, pod } = await readyPod();
    Object.assign(pod, { status: "EXITED", stopAt: null });
    world.now = T0 + 20 * HOUR;
    await service.tick(true);
    const [rental] = await service.rentals();
    expect(rental.state).toBe("stopped");
    // Ten hours of compute, then ten hours of a 100 GB disk.
    expect(rental.costUsd).toBeCloseTo(10 * 0.4619 + 10 * 0.0274, 1);
    expect(await service.costs()).toMatchObject({ runningHourlyUsd: 0.03 });
    expect(service.alerts()[0]).toMatchObject({
      kind: "rental_ending",
      title: "Render box is stopped, but not ended",
    });
    expect(requests.filter((one) => one.method === "POST")).toHaveLength(1);
  });
});
