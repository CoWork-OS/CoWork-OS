import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  billedMinutes,
  budgetIsUsedUp,
  budgetStopAt,
  budgetWarnAt,
  taskEstimate,
  type RentalEntry,
} from "../policy";
import type { RentalService, RentalServiceDeps } from "../rental-service";
import { SshKeyChoice } from "../ssh-key-choice";
import type { TaskLeft } from "../task-files";
import { createTaskRentals } from "../task-rentals";
import {
  fakeKeygen,
  fakePublicKey,
  HOUR,
  makeWorld,
  MINUTE,
  rentInput,
  T0,
  type World,
} from "./fakes";

let folder: string;
let world: World;

beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), "task-rentals-"));
  world = makeWorld(folder);
});

afterEach(async () => {
  await fs.rm(folder, { recursive: true, force: true });
});

const LAUNCH = "/instance-operations/launch";
const TERMINATE = "/instance-operations/terminate";
const nothingLeft: TaskLeft = { running: [], files: [] };
const wanted = {
  offerId: rentInput.offerId,
  name: "Render box",
  taskId: "task-1",
  workMinutes: 45,
  budgetUsd: 8.72,
};
const yes = { ...wanted, shownHourlyUsd: 4.36 };

async function rented(
  change: Partial<typeof yes & { disk: string }> = {},
  deps: Partial<RentalServiceDeps> = {},
) {
  const service = world.window(deps);
  const answer = await service.rentForTask({ ...yes, ...change });
  if (!("rental" in answer)) throw new Error("not rented");
  world.now += 5 * MINUTE;
  world.lambda.boot();
  await service.tick(true);
  return { service, id: answer.rental.id };
}

/** The part that the tools use, over one window of the fake world. */
function port(service: RentalService, left: () => Promise<TaskLeft> = async () => nothingLeft) {
  return createTaskRentals({
    rentals: service,
    files: { left } as never,
    machine: (id) => world.settings.get(id),
    start: async () => undefined,
    now: () => world.now,
  });
}

describe("the rules of a budget", () => {
  const entry = (change: Partial<RentalEntry["rental"]> = {}, notes = {}): RentalEntry => ({
    rental: {
      id: "r",
      cloud: "lambda",
      name: "box",
      title: "GPU",
      region: "x",
      hourlyUsd: 4,
      state: "ready",
      requestedAt: T0,
      endsAt: T0 + 2 * HOUR,
      capUsd: 8,
      endWhenDone: true,
      tag: "cowork-x",
      ...change,
    },
    notes: {
      periods: [{ from: T0, hourlyUsd: 4 }],
      task: { taskId: "task-1", estimateMinutes: 60, estimateUsd: 4 },
      ...notes,
    },
  });

  it("adds start and set-up to the work and rounds the cost up", () => {
    expect(taskEstimate(45, 4.36)).toEqual({ minutes: 60, usd: 4.36 });
    expect(taskEstimate(0.5, 1)).toEqual({ minutes: 16, usd: 0.27 });
  });

  it("stops two minutes before the money is used up, and not before", () => {
    const stop = T0 + 2 * HOUR - 2 * MINUTE;
    expect(budgetStopAt(entry(), T0 + HOUR)).toBe(stop);
    expect(budgetIsUsedUp(entry(), stop - 1)).toBe(false);
    expect(budgetIsUsedUp(entry(), stop)).toBe(true);
  });

  it("stops earlier when the provider charges more than was agreed", () => {
    const dearer = entry({}, { periods: [{ from: T0, hourlyUsd: 8 }] });
    expect(budgetStopAt(dearer, T0 + 30 * MINUTE)).toBe(T0 + HOUR - 2 * MINUTE);
  });

  it("never applies to a person's own or a recovered rental, or one that is ending", () => {
    const late = T0 + 90 * HOUR;
    expect(budgetIsUsedUp(entry({}, { task: undefined }), late)).toBe(false);
    expect(budgetIsUsedUp(entry({ recovered: true }), late)).toBe(false);
    expect(budgetIsUsedUp(entry({ state: "ended" }), late)).toBe(false);
    expect(budgetIsUsedUp({ ...entry(), endOrder: { at: T0, reason: "person" } }, late)).toBe(
      false,
    );
  });

  it("warns 5 to 20 minutes before, and counts billed minutes up", () => {
    expect(budgetWarnAt({ requestedAt: T0 }, T0 + 10 * HOUR)).toBe(T0 + 10 * HOUR - 20 * MINUTE);
    expect(budgetWarnAt({ requestedAt: T0 }, T0 + 12 * MINUTE)).toBe(T0 + 7 * MINUTE);
    const periods = [
      { from: T0, to: T0 + 90_000, hourlyUsd: 4 },
      { from: T0 + 90_000, hourlyUsd: 1, stopped: true },
    ];
    expect(billedMinutes(periods, T0 + HOUR)).toBe(2);
  });
});

describe("the quote", () => {
  it("names price, estimate, budget and key, and orders and registers nothing", async () => {
    const quote = await world.window().quoteForTask(wanted);
    expect(quote).toMatchObject({
      offer: { hourlyUsd: 4.36, region: "us-south-1" },
      estimate: { minutes: 60, usd: 4.36 },
      budgetUsd: 8.72,
      runsMs: 2 * HOUR - 2 * MINUTE,
      sshKey: "CoWork OS's own key",
      endsItself: false,
    });
    expect(world.store.rentals.size).toBe(0);
    expect(world.lambda.requests.every(({ method }) => method === "GET")).toBe(true);
  });

  it("refuses a budget below the estimate and one that lasts longer than a month", async () => {
    const service = world.window();
    await expect(service.quoteForTask({ ...wanted, budgetUsd: 4 })).rejects.toThrow(
      "below the estimated cost of $4.36",
    );
    await expect(service.quoteForTask({ ...wanted, budgetUsd: 90_000 })).rejects.toThrow("31 days");
  });

  it("refuses without an API key before any request", async () => {
    world.keys.remove("lambda");
    await expect(world.window().quoteForTask(wanted)).rejects.toThrow();
    expect(world.lambda.requests).toHaveLength(0);
  });
});

describe("renting for a session", () => {
  it("keeps the session, its estimate and a hard limit with the rental", async () => {
    const { service, id } = await rented();
    const [rental] = await service.ofTask("task-1");
    expect(rental).toMatchObject({
      id,
      state: "ready",
      capUsd: 8.72,
      task: {
        taskId: "task-1",
        estimateMinutes: 60,
        estimateUsd: 4.36,
        stopsAt: T0 + 2 * HOUR - 2 * MINUTE,
      },
    });
    expect(await service.ofTask("task-2")).toEqual([]);
    expect(service.needsAwake()).toBe(true);
    expect(service.openCost()).toMatchObject({ machines: 1, budgetNeedsApp: true });
  });

  it("orders nothing when the price went up after the yes", async () => {
    world.lambda.cents = 500;
    expect(await world.window().rentForTask(yes)).toEqual({ priceChanged: { hourlyUsd: 5 } });
    expect(world.lambda.count(LAUNCH)).toBe(0);
    expect(world.store.rentals.size).toBe(0);
  });

  it("looks for a machine after an unclear answer and never launches a second one", async () => {
    world.lambda.launch = "lost";
    const service = world.window();
    const answer = await service.rentForTask(yes);
    expect(answer).toMatchObject({ rental: { state: "unknown" } });
    world.lambda.hidden.add("i-1");
    await expect(service.quoteForTask(wanted)).rejects.toThrow("not clear yet");
    await expect(service.rentForTask(yes)).rejects.toThrow("not clear yet");
    expect(world.lambda.count(LAUNCH)).toBe(1);

    world.lambda.hidden.clear();
    world.lambda.boot();
    world.now += MINUTE;
    await service.tick(true);
    expect((await service.ofTask("task-1"))[0].state).toBe("ready");
    expect(world.lambda.count(LAUNCH)).toBe(1);
  });
});

describe("the budget stop", () => {
  it("ends the machine at the budget, whatever runs there", async () => {
    const { service } = await rented();
    world.active = [{ id: "a", name: "render" }];
    world.now = T0 + 2 * HOUR - 3 * MINUTE;
    await service.tick(true);
    expect(world.lambda.count(TERMINATE)).toBe(0);
    expect(service.alerts().map(({ kind }) => kind)).toContain("rental_ending");

    world.now = T0 + 2 * HOUR - 2 * MINUTE;
    await service.tick(true);
    expect(world.lambda.count(TERMINATE)).toBe(1);
    await service.tick(true);
    const [rental] = await service.ofTask("task-1");
    expect(rental.state).toBe("ended");
    expect(rental.costUsd).toBeLessThanOrEqual(8.72);
    expect(service.needsAwake()).toBe(false);
  });

  it("ends an overdue machine in the first round after a restart or a sleep", async () => {
    await rented();
    world.now = T0 + 9 * HOUR;
    const restarted = world.window();
    await restarted.tick(true);
    expect(world.lambda.count(TERMINATE)).toBe(1);
  });

  it("keeps ordering the end until the provider takes it", async () => {
    const { service } = await rented();
    world.lambda.terminateFails = true;
    world.now = T0 + 2 * HOUR;
    await service.tick(true);
    expect((await service.ofTask("task-1"))[0].state).not.toBe("ended");
    world.lambda.terminateFails = false;
    world.now += 5 * MINUTE;
    await service.tick(true);
    await service.tick(true);
    expect((await service.ofTask("task-1"))[0].state).toBe("ended");
  });

  it("still orders the end while the provider's list does not answer", async () => {
    const { service } = await rented();
    world.now = T0 + 3 * HOUR;
    const { handle } = world.lambda;
    const asked: string[] = [];
    world.lambda.handle = async (request) => {
      asked.push(request.url.pathname);
      if (request.url.pathname.endsWith("/instances")) throw new TypeError("fetch failed");
      return handle(request);
    };
    await service.tick(true);
    expect(world.lambda.count(TERMINATE)).toBe(1);
  });

  it("comes in time, and is repeated, while the files of another machine are compared", async () => {
    let finish: () => void = () => undefined;
    let comparing = false;
    const service = world.window({
      taskOver: async (taskId) => taskId === "over",
      taskLeft: async () => nothingLeft,
      leftOn: async () => {
        comparing = true;
        await new Promise<void>((resolve) => (finish = resolve));
        return { files: [] };
      },
    });
    await service.rentForTask({ ...yes, name: "Done box", taskId: "over", budgetUsd: 43.6 });
    await service.rentForTask(yes);
    world.now += 5 * MINUTE;
    world.lambda.boot(0);
    world.lambda.boot(1, "198.51.100.3");
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      await service.start();
      await vi.waitFor(() => expect(comparing).toBe(true));

      world.now = T0 + 2 * HOUR - 3 * MINUTE;
      vi.advanceTimersByTime(15_000);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(world.lambda.count(TERMINATE)).toBe(0);

      world.lambda.terminateFails = true;
      world.now = T0 + 2 * HOUR - 2 * MINUTE;
      vi.advanceTimersByTime(15_000);
      await vi.waitFor(() => expect(world.lambda.count(TERMINATE)).toBe(1));
      await vi.waitFor(async () => expect((await service.ofTask("task-1"))[0].error).toBeDefined());

      world.lambda.terminateFails = false;
      vi.advanceTimersByTime(15_000);
      await vi.waitFor(() => expect(world.lambda.instances).toHaveLength(1));
      expect(world.lambda.instances[0].name).toContain("Done");
      expect(world.lambda.count(TERMINATE)).toBe(2);
    } finally {
      const closed = service.close();
      finish();
      await closed;
      vi.useRealTimers();
    }
  });

  it("leaves a person's own rental to warnings, as before", async () => {
    const service = world.window();
    await service.rent({ ...rentInput, hours: 2, capUsd: 8.72 });
    world.now += 5 * MINUTE;
    world.lambda.boot();
    await service.tick(true);
    world.now = T0 + 9 * HOUR;
    await service.tick(true);
    expect(world.lambda.count(TERMINATE)).toBe(0);
    expect(service.alerts().some(({ level }) => level === "urgent")).toBe(true);
    expect(service.needsAwake()).toBe(false);
    expect(service.openCost()?.budgetNeedsApp).toBeUndefined();
  });

  it("moves with a higher budget, which has to be the one that was shown", async () => {
    const { service, id } = await rented();
    await expect(service.quoteExtension(id, "task-1", 8)).rejects.toThrow("higher total");
    const quote = await service.quoteExtension(id, "task-1", 13.08);
    expect(quote.stopsAt).toBe(T0 + 3 * HOUR - 2 * MINUTE);
    await expect(service.extendForTask(id, "task-1", 13.08, 5)).rejects.toThrow("changed");
    await service.extendForTask(id, "task-1", 13.08, 8.72);
    world.now = T0 + 2 * HOUR;
    await service.tick(true);
    expect(world.lambda.count(TERMINATE)).toBe(0);
    world.now = T0 + 3 * HOUR;
    await service.tick(true);
    expect(world.lambda.count(TERMINATE)).toBe(1);
  });
});

describe("ending by the session", () => {
  it("asks what would be lost, ends, and tells the billed time", async () => {
    const { service, id } = await rented();
    const rentals = port(service, async () => ({
      running: [],
      files: [{ name: "out", files: 3, bytes: 10, example: "out/1.png" }],
    }));
    const refused = await rentals.end(id, "task-1", ({ files }) => files.length === 0);
    expect(refused).toMatchObject({ ordered: false, found: { files: [{ name: "out" }] } });
    expect(world.lambda.count(TERMINATE)).toBe(0);

    world.now = T0 + 35 * MINUTE;
    expect((await rentals.end(id, "task-1", () => true)).ordered).toBe(true);
    await service.tick(true);
    const view = await rentals.view(id, "task-1");
    expect(view).toMatchObject({ billedMinutes: 30, rental: { state: "ended", costUsd: 2.18 } });
  });

  it("says when the machine could not be read, and names other work on it", async () => {
    const { service, id } = await rented();
    world.active = [];
    world.unfinished = { running: [{ name: "shot 4" } as never], unsaved: [] };
    const rentals = port(service, async () => {
      throw new Error("unreachable");
    });
    const { ordered, found } = await rentals.end(id, "task-1", () => false);
    expect(ordered).toBe(false);
    expect(found).toMatchObject({ unread: true, others: ["The Studio job shot 4 runs there"] });
  });

  it("names the person's Studio work also when the machine can't be looked at", async () => {
    world.unfinished = { running: [{ name: "shot 4" } as never], unsaved: [] };
    const { service, id } = await rented(
      {},
      {
        leftOn: async () => {
          throw new Error("unreachable");
        },
      },
    );
    expect(await service.othersOn(id, "task-1")).toEqual({
      others: ["The Studio job shot 4 runs there"],
      unread: true,
    });
  });

  it("names Studio folders that can't be checked and work of another session", async () => {
    const { service, id } = await rented(
      {},
      { leftOn: async () => ({ files: [], unchecked: ["film"] }) },
    );
    const rentals = port(service, async () => ({
      ...nothingLeft,
      others: ["The job training runs there"],
    }));
    const { ordered, found } = await rentals.end(id, "task-1", ({ others }) => !others.length);
    expect(ordered).toBe(false);
    expect(found.others).toEqual([
      "Some Studio project folders there can't be checked",
      "The job training runs there",
    ]);
    expect(world.lambda.count(TERMINATE)).toBe(0);
  });

  it("refuses a rental of the person or of another session", async () => {
    const service = world.window();
    const answer = await service.rent(rentInput);
    if (!("rental" in answer)) throw new Error("not rented");
    const rentals = port(service);
    const { id } = answer.rental;
    await expect(rentals.end(id, "task-1", () => true)).rejects.toThrow("did not rent");
    await expect(rentals.view(id, "task-1")).rejects.toThrow("did not rent");
    await expect(rentals.quoteExtension(id, "task-1", 99)).rejects.toThrow("did not rent");
    await expect(rentals.extend(id, "task-1", 99, 25)).rejects.toThrow("did not rent");
    expect(world.lambda.count(TERMINATE)).toBe(0);
  });
});

describe("after the session", () => {
  const over = { taskOver: async () => true };

  it("ends a machine with nothing left after the countdown the person can stop", async () => {
    const { service } = await rented({}, { ...over, taskLeft: async () => nothingLeft });
    expect((await service.ofTask("task-1"))[0].task?.endingAt).toBe(world.now + 10 * MINUTE);
    expect(world.lambda.count(TERMINATE)).toBe(0);
    world.now += 10 * MINUTE;
    await service.tick(true);
    expect(world.lambda.count(TERMINATE)).toBe(1);
  });

  it("keeps a machine whose session goes on while its files are compared", async () => {
    let goesOn = false;
    let comparing = false;
    const { service } = await rented(
      {},
      {
        taskOver: async () => !goesOn,
        taskLeft: async () => {
          if (comparing) goesOn = true;
          return nothingLeft;
        },
      },
    );
    comparing = true;
    world.now += 10 * MINUTE;
    await service.tick(true);
    expect(goesOn).toBe(true);
    expect(world.lambda.count(TERMINATE)).toBe(0);
    expect((await service.ofTask("task-1"))[0].task?.endingAt).toBeUndefined();
  });

  it("keeps a machine on which another session works", async () => {
    const taskLeft = async () => ({ ...nothingLeft, others: ["The job training runs there"] });
    const { service } = await rented({}, { ...over, taskLeft });
    world.now += 20 * MINUTE;
    await service.tick(true);
    expect(world.lambda.count(TERMINATE)).toBe(0);
  });

  it("keeps it until its budget once the person stops the countdown", async () => {
    const { service, id } = await rented({}, { ...over, taskLeft: async () => nothingLeft });
    await service.dismissAlert(`rental:${id}:done`);
    world.now += 30 * MINUTE;
    await service.tick(true);
    expect((await service.ofTask("task-1"))[0].task?.endingAt).toBeUndefined();
    expect(world.lambda.count(TERMINATE)).toBe(0);
    world.now = T0 + 2 * HOUR;
    await service.tick(true);
    expect(world.lambda.count(TERMINATE)).toBe(1);
  });

  it("keeps one with files that are only there, tells the person once, and still has its budget", async () => {
    const tellPerson = vi.fn();
    const { service } = await rented(
      {},
      {
        ...over,
        tellPerson,
        taskLeft: async () => ({
          running: [],
          files: [{ name: "out", files: 240, bytes: 9, example: "out/0001.exr" }],
        }),
      },
    );
    for (let minute = 0; minute < 15; minute++) {
      world.now += MINUTE;
      await service.tick(true);
    }
    expect(world.lambda.count(TERMINATE)).toBe(0);
    const urgent = service.alerts().find(({ level }) => level === "urgent");
    expect(urgent?.title).toContain("was kept after its session ended");
    expect(urgent?.detail).toContain("240 files are only on the machine, among them out/0001.exr");
    expect(tellPerson.mock.calls.filter(([, alert]) => alert.id === urgent?.id)).toHaveLength(1);
    expect((await service.ofTask("task-1"))[0].task?.kept).toContain("240 files");

    world.now = T0 + 2 * HOUR;
    await service.tick(true);
    expect(world.lambda.count(TERMINATE)).toBe(1);
  });

  it("waits while the session goes on, or while nobody can tell", async () => {
    const { service } = await rented(
      {},
      {
        taskLeft: async () => nothingLeft,
        taskOver: async () => {
          throw new Error("locked");
        },
      },
    );
    world.now += 30 * MINUTE;
    await service.tick(true);
    expect((await service.ofTask("task-1"))[0].task?.endingAt).toBeUndefined();
  });
});

describe("disks", () => {
  const disk = (name: string, region: string) => ({
    id: `fs-${name}`,
    name,
    mount_point: `/lambda/nfs/${name}`,
    region: { name: region, description: region },
    is_in_use: false,
    bytes_used: 12_300_000_000,
  });

  it("attaches an existing disk of the region and says where it is", async () => {
    world.lambda.disks = [disk("films", "us-south-1")];
    const { service } = await rented({ disk: "films" });
    const launch = world.lambda.requests.find(({ url }) => url.pathname.endsWith(LAUNCH));
    expect(launch?.body.file_system_names).toEqual(["films"]);
    expect((await service.ofTask("task-1"))[0].disk).toEqual({
      name: "films",
      mountPoint: "/lambda/nfs/films",
    });
  });

  it("refuses a disk of another region and an unknown one before anything is ordered", async () => {
    world.lambda.disks = [disk("films", "us-east-1")];
    const service = world.window();
    await expect(service.quoteForTask({ ...wanted, disk: "films" })).rejects.toThrow(
      "The disk films is in us-east-1 and the machine in us-south-1",
    );
    await expect(service.rentForTask({ ...yes, disk: "other" })).rejects.toThrow("no disk named");
    expect(world.lambda.count(LAUNCH)).toBe(0);
  });
});

describe("an SSH key the person has", () => {
  const keyFile = async (seed: number) => {
    const file = path.join(folder, "my-key");
    await fs.writeFile(file, `PRIVATE\nseed ${seed}\nEND\n`, { mode: 0o600 });
    return file;
  };

  it("matches it with the account and saves the machine with that file", async () => {
    const file = await keyFile(77);
    world.lambda.keys = [{ id: "k", name: "laptop", public_key: `${fakePublicKey(77)} me@home` }];
    const service = world.window();
    expect((await service.setSshKey("lambda", file)).sshKey).toEqual({ file, name: "laptop" });
    expect((await service.quoteForTask(wanted)).sshKey).toBe("laptop");
    await service.rentForTask(yes);
    world.now += 5 * MINUTE;
    world.lambda.boot();
    await service.tick(true);
    const launch = world.lambda.requests.find(({ url }) => url.pathname.endsWith(LAUNCH));
    expect(launch?.body.ssh_key_names).toEqual(["laptop"]);
    expect(world.settings.list()[0].identityFile).toBe(file);
    // Only the path is kept, and the key itself is sent nowhere.
    expect([...world.store.values.values()].join()).not.toContain("PRIVATE");
    expect(
      world.lambda.requests.some(
        ({ url, method }) => url.pathname.endsWith("/ssh-keys") && method === "POST",
      ),
    ).toBe(false);
  });

  it("refuses a key the account does not know, and uploads nothing", async () => {
    const service = world.window();
    await expect(service.setSshKey("lambda", await keyFile(5))).rejects.toThrow(
      "Lambda does not know the key my-key",
    );
    expect(world.lambda.keys).toEqual([]);
    expect(
      (await service.clouds()).find(({ cloud }) => cloud === "lambda")?.sshKey,
    ).toBeUndefined();
  });

  it("refuses to rent once the account lost the key, rather than use another", async () => {
    const file = await keyFile(77);
    world.lambda.keys = [{ id: "k", name: "laptop", public_key: fakePublicKey(77) }];
    const service = world.window();
    await service.setSshKey("lambda", file);
    world.lambda.keys = [];
    await expect(service.rentForTask(yes)).rejects.toThrow("does not know the key");
    expect(world.lambda.count(LAUNCH)).toBe(0);
  });

  it("offers the key files of the person's machines, by machine", () => {
    world.settings.machines = [
      { id: "a", name: "Workstation", host: "h", identityFile: "/keys/one" },
      { id: "b", name: "Other", host: "h", identityFile: "/keys/one" },
      { id: "c", name: "No key", host: "h" },
    ];
    expect(world.window().sshKeyCandidates()).toEqual([
      { machineId: "a", machineName: "Workstation", file: "/keys/one" },
    ]);
  });

  it("does not fall back to another key when the choice can't be read", async () => {
    world.store.values.set("rental-ssh-key:lambda", "{broken");
    const choice = new SshKeyChoice(world.store.api, {} as never, fakeKeygen());
    await expect(choice.chosen("lambda")).rejects.toThrow("Choose it again");
  });
});
