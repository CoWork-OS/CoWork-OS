// node scripts/qa/drive-desktop.mjs scripts/qa/gpu-rental.mjs --sessions=1 --theme=calm --shots=/tmp/cowork-gpu-rental
//
// A session rents a GPU machine: prices, the question with its budget, work over SSH without a
// second question, a refused end while a picture is only on the machine, the download, the end and
// the real cost. With Full access, where nothing else asks. Lambda is answered inside the app and
// the machine is a folder, so no request leaves this computer and nothing is rented.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { RENDER_PY, standInMachines } from "./studio-stand-ins.mjs";

const HOST = "203.0.113.9";
// The driver hands this PATH to the app, so the app finds the pretend ssh first.
const stand = standInMachines([HOST]);
process.on("exit", () => stand.remove());
fs.writeFileSync(path.join(stand.machines[HOST].home, "render.py"), RENDER_PY);

/** Runs in the app's main process: answers for Lambda and lets nothing else out to it. */
function standInLambda(_electron, host) {
  const real = globalThis.fetch;
  const lambda = { launches: 0, ends: 0, keys: [], machines: [], other: [] };
  globalThis.standInLambda = lambda;
  const region = { name: "us-south-1", description: "Dallas, Texas" };
  const type = {
    name: "gpu_4x_a6000",
    description: "4x RTX A6000 (48 GB)",
    gpu_description: "RTX A6000 (48 GB)",
    price_cents_per_hour: 436,
    specs: { vcpus: 56, memory_gib: 400, storage_gib: 1024, gpus: 4 },
    architecture: "x86_64",
  };
  const answer = (data) => new Response(JSON.stringify({ data }), { status: 200 });
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : (input.url ?? String(input)));
    if (url.hostname !== "cloud.lambda.com") return real(input, init);
    const route = `${init.method ?? "GET"} ${url.pathname.replace("/api/v1/", "")}`;
    const body = init.body ? JSON.parse(init.body) : {};
    for (const machine of lambda.machines) {
      if (Date.now() - machine.startedAt > 3_000 && machine.status === "booting")
        Object.assign(machine, {
          status: "active",
          ip: host,
          first_healthy: new Date().toISOString(),
        });
    }
    switch (route) {
      case "GET ssh-keys":
        return answer(lambda.keys);
      case "POST ssh-keys":
        lambda.keys.push({ id: "k1", ...body });
        return answer(lambda.keys.at(-1));
      case "GET file-systems":
        return answer([
          {
            id: "fs1",
            name: "films",
            mount_point: "/lambda/nfs/films",
            region,
            is_in_use: false,
            bytes_used: 48_000_000_000,
          },
        ]);
      case "GET instance-types":
        return answer({
          [type.name]: { instance_type: type, regions_with_capacity_available: [region] },
        });
      case "GET instances":
        return answer(lambda.machines);
      case "POST instance-operations/launch": {
        lambda.launches += 1;
        lambda.launched = body;
        const machine = {
          id: `i-${lambda.launches}`,
          name: body.name,
          status: "booting",
          ssh_key_names: body.ssh_key_names,
          file_system_names: body.file_system_names ?? [],
          region,
          instance_type: type,
          first_healthy: null,
          actions: {},
          tags: body.tags,
          startedAt: Date.now(),
        };
        lambda.machines.push(machine);
        return answer({ instance_ids: [machine.id] });
      }
      case "POST instance-operations/terminate":
        lambda.ends += 1;
        lambda.machines = lambda.machines.filter(({ id }) => !body.instance_ids.includes(id));
        return answer({ terminated_instances: [] });
      default: {
        const machine = lambda.machines.find(({ id }) => route === `GET instances/${id}`);
        if (machine) return answer(machine);
        if (!route.startsWith("GET instances/")) lambda.other.push(route);
        return new Response(
          JSON.stringify({ error: { code: "global/object-does-not-exist", message: "x" } }),
          { status: 404 },
        );
      }
    }
  };
}

export default async function gpuRental({ app, page, model, seeded, shot, relaunch }) {
  const lambda = (from = app) => from.evaluate(() => globalThis.standInLambda);
  const until = async (what, test, seconds = 60) => {
    const end = Date.now() + seconds * 1000;
    while (Date.now() < end) {
      const found = await test();
      if (found) return found;
      await page.waitForTimeout(300);
    }
    throw new Error(`${what} did not happen within ${seconds} s`);
  };
  const call = (name, args) => ({
    role: "assistant",
    content: "",
    tool_calls: [
      {
        id: `call-${model.requests.length}`,
        type: "function",
        function: { name, arguments: JSON.stringify(args) },
      },
    ],
  });

  // ---- The account, and the SSH key for its machines.
  await app.evaluate(standInLambda, HOST);
  await page.evaluate(() =>
    window.electronAPI.studio.request("clouds.saveKey", { cloud: "lambda", key: "stand-in-key" }),
  );
  await page.getByRole("button", { name: "Studio", exact: true }).first().click();
  await page.getByRole("button", { name: "Open machines" }).click();
  const keyMenu = page.getByRole("button", { name: "SSH key for new machines at Lambda" });
  await keyMenu.scrollIntoViewIfNeeded();
  await keyMenu.click();
  await page.getByRole("menuitemradio", { name: /Choose a key file/ }).waitFor();
  await shot("1-ssh-key");
  await page.keyboard.press("Escape");

  // ---- The session.
  const results = [];
  const work = [
    () => call("gpu_rental_offers", { work_minutes: 45, cloud: "lambda" }),
    ({ offers: [offer] }) =>
      call("gpu_rent", {
        offer_id: offer.offer_id,
        name: "render-box",
        work_minutes: 45,
        budget_usd: 8.72,
        disk: offer.disks[0].name,
        estimate_reason:
          "One test frame took 90 s on this Mac. 240 frames on four A6000 should take about 45 minutes.",
      }),
    ({ machine }) =>
      call("gpu_run_command", {
        machine,
        // Long enough to see the machine running in the task panel.
        command: 'python3 "$HOME/render.py" s4 150 150 out && sleep 6',
      }),
    () => call("gpu_end_rental", {}),
    () => call("gpu_download", { machine: "render-box", path: "out", to: "renders" }),
    () => call("gpu_end_rental", {}),
    ({ final_cost_usd: cost }) =>
      `The render is renders/0150.png. Lambda confirmed the end of the machine; it cost $${cost.toFixed(2)}.`,
  ];
  model.plan = "Rent a GPU, render the clip into renders/0150.png and end the machine";
  model.reply = ({ messages, tools }) => {
    if (!tools.includes("gpu_rent")) return "Render the clip";
    const answers = messages.filter(({ role }) => role === "tool");
    const last = answers.at(-1)?.content ?? "{}";
    const json = /\{[\s\S]*\}/.exec(typeof last === "string" ? last : JSON.stringify(last))?.[0];
    const result = JSON.parse(json ?? "{}");
    results[answers.length] = result;
    return (work[answers.length] ?? (() => "Done."))(result);
  };
  const task = await page.evaluate(
    (workspaceId) =>
      window.electronAPI.createTask({
        title: "Render the clip on a rented GPU",
        prompt: "Rent a Lambda GPU, render the clip there, bring it back and end the machine.",
        workspaceId,
        agentConfig: { accessProfileId: "full_access" },
      }),
    seeded.workspace.id,
  );
  await page.locator(`[data-task-id="${task.id}"]`).first().click();

  const allow = page.getByRole("button", { name: /^Rent for up to \$8\.72/ });
  await allow.waitFor({ timeout: 60_000 });
  assert.equal((await lambda()).launches, 0, "Nothing is ordered before the answer");
  const card = page.locator(".input-request-card-app");
  const facts = await card.innerText();
  for (const fact of ["$4.36", "$8.72", "1 h", "Dallas, Texas", "films", "own key", "keep CoWork OS open"])
    assert(facts.includes(fact), `The card says ${fact}`);
  assert(!/always/i.test(facts), "No lasting yes is offered");
  await shot("2-question");
  await allow.click();

  const panel = page.locator(".gpu-rental-section");
  await panel.waitFor({ timeout: 30_000 });
  for (const step of ["Waiting for an address", "Connecting"]) {
    await until(`The start-up step "${step}"`, async () => (await panel.innerText()).includes(step));
    await shot(`3-${step.split(" ")[0].toLowerCase()}`);
  }
  await until("The line of the running machine", async () =>
    /Running[\s\S]*The budget ends it in/.test(await panel.innerText()),
  );
  await shot("3-running");

  await page.getByText("Lambda confirmed the end of the machine").first().waitFor({
    timeout: 120_000,
  });
  const state = await lambda();
  assert.equal(state.launches, 1, "One machine was ordered");
  assert.deepEqual(state.launched.file_system_names, ["films"]);
  assert.deepEqual(state.other, [], "No other request went to Lambda");
  assert.equal(state.machines.length, 0, "Nothing runs any more");
  assert.match(results[4].error, /out: 1 file, .*not downloaded/, "The first end was refused");
  assert.equal(results[6].state, "ended");
  const files = fs.readdirSync(path.join(seeded.workspace.path, "renders"), { recursive: true });
  assert(files.some((file) => String(file).endsWith("0150.png")), "The picture is here");
  await until("The final cost", async () => (await panel.innerText()).includes("Final cost"));
  await shot("4-ended");

  // ---- After a restart the session still shows what it cost, and nothing is ordered again.
  ({ app, page } = await relaunch());
  await app.evaluate(standInLambda, HOST);
  await page.locator(`[data-task-id="${task.id}"]`).first().click();
  await page.locator(".gpu-rental-section").getByText("Final cost").waitFor();
  assert.equal((await lambda(app)).launches, 0);
}
