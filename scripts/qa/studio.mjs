// node scripts/qa/drive-desktop.mjs scripts/qa/studio.mjs --sessions=2 --theme=calm --shots=/tmp/cowork-studio
//
// A film from an empty Studio to a reviewed cut, with stand-ins for the model, the GPU machine and
// the programs on the server (studio-stand-ins.mjs). Needs python3; a cut that can be played also
// needs ffmpeg.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { standInMachines, writeFilm } from "./studio-stand-ins.mjs";

// The driver hands this PATH to the app, so the app finds the pretend ssh first.
const stand = standInMachines(["atlas", "studio-box"]);
process.on("exit", () => stand.remove());

let calls = 0;
const call = (name, args) => ({
  role: "assistant",
  content: null,
  tool_calls: [
    {
      id: `call_${(calls += 1)}`,
      type: "function",
      function: { name, arguments: JSON.stringify(args) },
    },
  ],
});

/** What each agent of the crew does in its next steps. An empty list ends its turn. */
const acts = { scenes: [], light: [], check: [] };
const seen = { scenes: [], light: [], check: [] };

function reply({ messages, tools }) {
  const text = JSON.stringify(messages);
  const handle = /You are @(\w+) in the crew/.exec(text)?.[1];
  if (!handle || !acts[handle] || !tools.includes("studio_send")) return "Done.";
  seen[handle].push(text);
  const next = acts[handle].shift();
  return next ?? "That is all for now.";
}

export default async function run(context) {
  const { model, relaunch, seeded, shot } = context;
  let { app, page } = context;
  model.names = ["scripted-model", "opus-5.6", "gemini-3.5-pro", "glm-5.2"];
  // @light copies frames in its first turn, and a step has tools for writing only when its plan
  // names the files. That plan is asked for between the first answers of @scenes and @light.
  const copies = ["0144", "0150", "0163"].map((frame) => `first-light/looks/s4-${frame}.png`);
  model.reply = (request) => {
    const answer = reply(request);
    const lightIsNext = seen.scenes.length > 0 && seen.light.length === 0;
    model.plan = lightIsNext ? `Save ${copies.join(", ")} and compare them` : undefined;
    return answer;
  };

  const folder = path.join(seeded.workspace.path, "first-light");
  writeFilm(folder);
  const ask = (method, input) =>
    page.evaluate(([name, data]) => window.electronAPI.studio.request(name, data), [method, input]);
  const until = async (what, test, seconds = 60) => {
    const end = Date.now() + seconds * 1000;
    let last;
    while (Date.now() < end) {
      last = await test();
      if (last) return last;
      await page.waitForTimeout(400);
    }
    throw new Error(`${what} did not happen within ${seconds} s`);
  };
  const button = (name, options) => page.getByRole("button", { name, ...options });
  const tab = (name) => page.getByRole("tab", { name });
  const film = async () => {
    const [first] = await ask("films.list", { archived: false });
    return ask("films.get", { filmId: first.id });
  };

  await page.evaluate(async (baseUrl) => {
    await window.electronAPI.getOpenAICompatibleModels(baseUrl, "local-fixture");
    await window.electronAPI.saveGpuMachine({ name: "Atlas", host: "atlas", hourlyUsd: 4.36 });
    await window.electronAPI.saveGpuMachine({ name: "Studio box", host: "studio-box" });
  }, model.baseUrl);

  // ---- An empty Studio, and a film from a folder that already has frames.
  await button("Studio", { exact: true }).first().click();
  await page.getByRole("heading", { name: "Studio", exact: true }).waitFor();
  await button("New film").first().waitFor();
  await shot("01-empty");
  await app.evaluate(({ dialog }, picked) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] });
  }, folder);
  await button("New film").first().click();
  await button("Choose folder").click();
  // The name of the folder arrives a moment after the choice; typing before that mixes the two.
  const filmName = page.getByLabel("Name", { exact: true });
  await until("the suggested name", async () => (await filmName.inputValue()) === "first-light");
  await filmName.fill("First light");
  await page
    .getByLabel("Brief")
    .fill(
      "One day over the hills in six shots, from the first light to the stars. Quiet, wide, no people.",
    );
  await shot("02-new-film");
  await button("Make film").click();
  await page.getByText(/Found \d+ shots/).waitFor();
  await shot("03-found-shots");
  await button(/^Add \d+ shots$/).click();
  await page.locator(".fs-tabs").first().waitFor();
  let state = await film();
  assert.deepEqual(state.shots.map((entry) => entry.code).toSorted(), ["s1", "s2", "s3", "s4"]);
  const filmId = state.film.id;

  // The last shot is longer than what exists of it, and two more are only planned.
  const s4 = state.shots.find((entry) => entry.code === "s4");
  const titles = {
    s1: "First light",
    s2: "The sun clears the ridge",
    s3: "Noon haze",
    s4: "Rain comes in",
  };
  for (const entry of state.shots) {
    await ask("shots.save", {
      ...pick(entry),
      filmId,
      title: titles[entry.code],
      ...(entry.id === s4.id ? { frameEnd: 191 } : {}),
      status: entry.code < "s3" ? "approved" : "working",
    });
  }
  await ask("shots.save", {
    filmId,
    code: "s5",
    title: "The last red",
    frameStart: 192,
    frameEnd: 239,
    framesDir: "frames/s5",
    status: "todo",
    notes: "",
    ownerSeatId: null,
  });
  await ask("shots.save", {
    filmId,
    code: "s6",
    title: "Stars",
    frameStart: 240,
    frameEnd: 287,
    framesDir: "frames/s6",
    status: "todo",
    notes: "",
    ownerSeatId: null,
  });
  state = await until("the counted frames", async () => {
    const now = await film();
    const gap = now.progress.find((entry) => entry.shotId === byCode(now, "s3").id);
    return gap?.gaps.length ? now : null;
  });
  const done = Object.fromEntries(
    state.progress.map((entry) => [
      state.shots.find((one) => one.id === entry.shotId).code,
      entry.done,
    ]),
  );
  assert.deepEqual([done.s1, done.s2, done.s3, done.s4, done.s5], [48, 48, 45, 20, 0]);
  await tab("Shots").click();
  await page.waitForTimeout(1500);
  await page.locator(".fs-shot-open[aria-label^=s3]").click();
  await page.waitForTimeout(900);
  const layout = await page.locator(".fs-shots").evaluate((shots) => {
    const list = shots.querySelector(".fs-shots-list");
    const detail = shots.querySelector(":scope > .fs-shot-detail");
    const channel = document.querySelector(".fs-film-body[data-channel='side'] .fs-channel-side");
    const rows = [...list.querySelectorAll(".fs-shot-open")];
    return {
      window: window.innerWidth,
      width: shots.clientWidth,
      channel: Boolean(channel?.clientWidth),
      beside: Boolean(
        detail && list.getBoundingClientRect().right <= detail.getBoundingClientRect().left + 1,
      ),
      visible: rows.filter(
        (row) =>
          row.getBoundingClientRect().bottom <= list.getBoundingClientRect().bottom + 1 &&
          row.getBoundingClientRect().top >= list.getBoundingClientRect().top - 1,
      ).length,
    };
  });
  if (layout.window >= 1440) {
    assert.ok(
      layout.channel && layout.beside,
      "The shot list, detail and channel must fit side by side.",
    );
    assert.ok(layout.visible >= 4, "Opening a shot must leave the other rows in view.");
  }
  console.log("Shot layout", JSON.stringify(layout));
  await shot("04-shots");

  // ---- A crew of two that wake each other, and one on a server that waits for a click.
  await tab("Crew").click();
  await button("Add agent").first().waitFor();
  await shot("05-crew-empty");
  // By keyboard, and with the ring around the name of the tab.
  await page.keyboard.press("ArrowRight");
  await page.locator('[role="tab"][aria-selected="true"]', { hasText: "Shots" }).waitFor();
  await page.keyboard.press("ArrowLeft");
  await button("Add agent").first().waitFor();
  await shot("05a-tab-by-keyboard");
  acts.scenes = [
    call("studio_status", {}),
    call("studio_claim", { target: "shot:s3", note: "Rendering the gap 117-119", minutes: 30 }),
    call("studio_send", {
      to: ["light"],
      shot: "s3",
      body: "s3 has a gap at 117-119. I claimed it and render it now. Can you look at the haze in s4 meanwhile? Frames 144-163 are in `frames/s4`.",
    }),
  ];
  acts.light = [
    call("studio_inbox", {}),
    ...copies.map((copy) =>
      call("copy_file", {
        sourcePath: `first-light/frames/s4/${copy.slice(-8)}`,
        destPath: copy,
      }),
    ),
    call("studio_send", {
      to: ["scenes", "director"],
      shot: "s4",
      body: "s4 is too bright near the horizon. Suggest lowering the haze by a third. I have not changed anything yet. Director: shall I?",
    }),
    "I compared three frames of **s4**. The sky near the horizon is almost white from frame 150 on, so the hills lose their edge. A third less haze should bring them back.",
  ];
  const addAgent = async ({ model: name, handle, role, first }) => {
    await button("Add agent").first().click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Model").waitFor();
    await dialog.getByLabel("Model").selectOption(name);
    await dialog.getByLabel("Name", { exact: true }).fill(handle);
    await dialog.getByLabel("What it does in this film").fill(role);
    if (first) await dialog.getByLabel("First task").fill(first);
    if (handle === "scenes") await shot("06-add-agent");
    await dialog.getByRole("button", { name: /^Add (agent|and start)$/ }).click();
    await dialog.waitFor({ state: "detached", timeout: 30_000 });
  };
  await addAgent({
    model: "gemini-3.5-pro",
    handle: "light",
    role: "Light, sky and colour of every shot.",
  });
  await addAgent({
    model: "opus-5.6",
    handle: "scenes",
    role: "Builds the hills and renders the shots.",
    first: "Fill the gap in s3, then ask @light to check s4.",
  });
  state = await until(
    "the answer of @light",
    async () => {
      const now = await film();
      return now.messages.some((entry) => /too bright near the horizon/.test(entry.body))
        ? now
        : null;
    },
    90,
  );
  // Tools in the very first turn, a reservation, and an agent woken by another one.
  assert(
    state.claims.some((claim) => claim.target === "shot:s3"),
    "the shot is reserved",
  );
  assert.match(seen.light.join("\n"), /From @scenes \(agent\)/);
  await until("a quiet crew", async () =>
    (await film()).seats.every((seat) => seat.state === "idle"),
  );
  // What @light wrote and made in its own session shows here as well.
  const update = page.locator(".fs-update", { hasText: "I compared three frames of s4" });
  await update.first().waitFor();
  const made = page.getByRole("button", { name: /^Made s4-\d+\.png$/ });
  await until("the pictures of @light", async () => (await made.locator("img").count()) === 3);
  await page.waitForTimeout(800);
  await shot("07-crew");
  await made.first().click();
  await page.getByRole("dialog").locator("img").first().waitFor();
  await page.waitForTimeout(400);
  await shot("07c-picture");
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" });

  // Words selected there go to the agent that wrote them, as a quote.
  const quoted = "almost white from frame 150 on";
  const drag = async (from, to) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 5 });
    await page.mouse.move(to.x, to.y, { steps: 5 });
    await page.mouse.up();
  };
  // Measured right before each use, because a click or a drag can scroll the page.
  const findWords = () =>
    update.first().evaluate((entry, words) => {
      const walker = document.createTreeWalker(entry, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const from = walker.currentNode.data.indexOf(words);
        if (from < 0) continue;
        const range = document.createRange();
        range.setStart(walker.currentNode, from);
        range.setEnd(walker.currentNode, from + words.length);
        const [first, last] = [range.getClientRects()[0], [...range.getClientRects()].at(-1)];
        return [
          { x: first.left + 0.5, y: first.top + first.height / 2 },
          { x: last.right + 0.5, y: last.top + last.height / 2 },
        ];
      }
      return null;
    }, quoted);
  const wordEnds = async () => {
    await update.first().scrollIntoViewIfNeeded();
    const ends = await findWords();
    assert(ends, "the words of @light are on the page");
    return ends;
  };
  const quoteButton = button("Quote", { exact: true });
  // Two entries are not one agent's words.
  const [start] = await wordEnds();
  const other = await page.locator(".fs-update", { hasNot: made }).last().boundingBox();
  await drag(start, { x: other.x + 60, y: other.y + other.height - 16 });
  await page.waitForTimeout(300);
  assert.equal(await quoteButton.count(), 0, "a selection over two entries can't be quoted");
  // A click ends each selection: a drag that starts on selected words would move them.
  const unselect = () => page.getByRole("heading", { name: "Latest work", exact: true }).click();
  await unselect();
  // A triple click selects the whole paragraph.
  const [inWords] = await wordEnds();
  await page.mouse.click(inWords.x, inWords.y, { clickCount: 3 });
  await quoteButton.waitFor();
  await unselect();
  await quoteButton.waitFor({ state: "detached" });
  await drag(...(await wordEnds()));
  await quoteButton.waitFor();
  await shot("07f-selected");
  await quoteButton.click();
  const quoteReply = page.getByRole("textbox", { name: "Reply to @light", exact: true });
  await quoteReply.fill("Lower it by a quarter first.");
  await page.getByText("Starts @light.", { exact: true }).waitFor();
  await shot("07g-quote");
  // The reply stays when newer work pushes the quoted entry out of the list.
  const quotedEntry = page.locator(".fs-update", { hasText: quoted }).first();
  await quotedEntry.evaluate((entry) => (entry.style.display = "none"));
  await page.waitForTimeout(300);
  assert(await quoteReply.isVisible(), "a reply being written stays without its entry");
  await quotedEntry.evaluate((entry) => (entry.style.display = ""));
  await quoteReply.press("Enter");
  await quoteReply.waitFor({ state: "detached" });
  const quoting = await until("the quote in the channel", async () =>
    (await film()).messages.find((entry) => entry.body.includes("a quarter first")),
  );
  assert.equal(quoting.body, `> ${quoted}\n\nLower it by a quarter first.`);
  const light = (await film()).seats.find((seat) => seat.handle === "light");
  assert.deepEqual([quoting.toSeatIds, quoting.toEveryone], [[light.id], false]);
  await until("the quote in front of @light", () => seen.light.join("\n").includes(`> ${quoted}`));
  await until("a quiet crew after the quote", async () =>
    (await film()).seats.every((seat) => seat.state === "idle"),
  );
  await shot("07h-quoted");
  console.log("Words selected in Latest work went to their agent as a quote.");

  // From the session of an agent, one click leads back to its crew, also from the sidebar.
  const backToCrew = button("Back to the crew of First light", { exact: true });
  const crewShows = () =>
    page.locator('[role="tab"][aria-selected="true"]', { hasText: "Crew" }).waitFor();
  const lightCard = page.locator(".fs-agent-card", { hasText: "@light" });
  await lightCard.getByRole("button", { name: "Open", exact: true }).click();
  await backToCrew.waitFor();
  await page.waitForTimeout(800);
  await shot("07a-agent-session");
  await backToCrew.click();
  await crewShows();
  await shot("07b-back-at-crew");
  await tab("Shots").click();
  await page
    .getByText(/^@scenes · First light/)
    .first()
    .click();
  await backToCrew.click();
  await crewShows();
  console.log("An agent's session leads back to its crew, from Studio and from the sidebar.");

  // A pause shows on every card and in the session of an agent, which can end it.
  const pauseSigns = page.locator(".fs-agent-card").getByLabel("Crew paused");
  await page.getByRole("switch", { name: "Pause crew" }).click();
  await until("a pause sign on both cards", async () => (await pauseSigns.count()) === 2);
  await shot("07d-paused");
  await lightCard.getByRole("button", { name: "Open", exact: true }).click();
  const pausedNotice = page.getByText("Paused by the director", { exact: true });
  await pausedNotice.waitFor();
  await page.waitForTimeout(800);
  await shot("07e-paused-session");
  await button("End pause", { exact: true }).click();
  await pausedNotice.waitFor({ state: "detached" });
  await backToCrew.click();
  await crewShows();
  await until("no pause sign", async () => (await pauseSigns.count()) === 0);
  console.log("A paused crew says so on its cards and in a session, which ends the pause.");

  // Two agents that always answer each other are stopped, and the channel says so.
  const chatter = (to) => [
    call("studio_send", { to: [to], body: `Over to you, @${to}.` }),
    "Sent.",
  ];
  acts.scenes = Array.from({ length: 12 }, () => chatter("light")).flat();
  acts.light = Array.from({ length: 12 }, () => chatter("scenes")).flat();
  const before = (await film()).messages.length;
  await page
    .getByRole("textbox", { name: "Message", exact: true })
    // One name only: every agent named in the text gets the message, and would start a chain of its own.
    .fill("@scenes check the seam between s3 and s4.");
  await page.waitForTimeout(300);
  await shot("08-composer");
  await page.keyboard.press("Enter");
  state = await until(
    "the end of a chain of messages",
    async () => {
      const now = await film();
      return now.messages.slice(before).some((entry) => entry.kind === "system") ? now : null;
    },
    150,
  );
  const chain = state.messages.slice(before).filter((entry) => entry.kind === "message");
  assert(chain.length <= 12, `the chain stopped after ${chain.length} messages`);
  acts.scenes = [];
  acts.light = [];
  await shot("09-limit");

  // ---- Machines: load, a render that brings its frames home.
  await tab("Machines").click();
  await page.getByText("Atlas").first().waitFor();
  stand.machines.atlas.busy(true);
  await until(
    "live readings",
    async () => {
      const now = await ask("machines.get", {});
      return now.machines
        .find((entry) => entry.name === "Atlas")
        ?.gpus.some((gpu) => gpu.utilization > 50);
    },
    60,
  );
  await button(/New render/)
    .first()
    .click();
  const render = page.getByRole("dialog");
  await render.getByLabel("Shot").selectOption(byCode(state, "s4").id);
  const options = await render.getByLabel("Machine").locator("option").allTextContents();
  await render
    .getByLabel("Machine")
    .selectOption({ index: options.findIndex((text) => text.startsWith("Atlas")) });
  await render.getByLabel("Command").fill("python3 src/render.py s4 144 191 frames/s4 0.25");
  await render.getByLabel("Files to send first").fill("src\nframes/s4");
  await render.getByLabel("Folder of the frames").fill("frames/s4");
  // Escape in a filled form must let the person get their command and uploads back.
  await page.keyboard.press("Escape");
  await button("Keep writing", { exact: true }).click();
  assert.equal(
    await render.getByLabel("Command").inputValue(),
    "python3 src/render.py s4 144 191 frames/s4 0.25",
  );
  assert.equal(await render.getByLabel("Files to send first").inputValue(), "src\nframes/s4");
  console.log("Kept the render command and both upload paths after Escape.");
  await shot("10-new-render");
  await render.getByRole("button", { name: "Start on Atlas" }).click();
  await render.waitFor({ state: "detached", timeout: 60_000 });
  await until(
    "the first new frame",
    async () => {
      const [job] = (await film()).jobs;
      return job && job.framesDone > 24;
    },
    90,
  );
  await page.waitForTimeout(6_000);
  await shot("11-machines");
  // Quitting stops nothing there. Afterwards everything is picked up again.
  ({ app, page } = await relaunch());
  await page.getByRole("button", { name: "Studio", exact: true }).first().click();
  state = await until(
    "every frame of s4 at home",
    async () => {
      const now = await film();
      const [job] = now.jobs;
      return job?.state === "finished" && job.sync.state === "verified" ? now : null;
    },
    180,
  );
  const here = path.join(folder, "frames", "s4");
  const there = fs.readdirSync(path.dirname(find(stand.machines.atlas.home, "0191.png")));
  assert.equal(there.filter((name) => name.endsWith(".png")).length, 48);
  for (const name of there.filter((one) => one.endsWith(".png"))) {
    const remote = fs.readFileSync(
      path.join(path.dirname(find(stand.machines.atlas.home, "0191.png")), name),
    );
    assert(remote.equals(fs.readFileSync(path.join(here, name))), `${name} is the same here`);
  }
  assert(!fs.readdirSync(here).some((name) => /tmp|part/.test(name)), "no half files stay behind");
  console.log("Verified all 48 frames against the machine after restarting the app.");

  // ---- A program on the person's own server.
  await page
    .locator(`[data-film-id="${filmId}"]`)
    .first()
    .click()
    .catch(() => {});
  await tab("Machines").click();
  await button(/Add a sign-in/)
    .first()
    .click();
  const signIn = page.getByRole("dialog");
  await signIn.getByLabel("Machine").selectOption({ index: 1 });
  await signIn.getByText("Codex", { exact: true }).click();
  await signIn.getByLabel("Name", { exact: true }).fill("Codex on the studio box");
  await shot("12-sign-in");
  await signIn.getByRole("button", { name: "Save and check" }).click();
  await signIn.getByText("Signed in").waitFor({ timeout: 60_000 });
  await shot("13-signed-in");
  await signIn.getByRole("button", { name: "Done" }).click();
  await tab("Crew").click();
  await button("Add agent").first().click();
  const add = page.getByRole("dialog");
  await add.getByText("On a server").click();
  await add.getByLabel("Name", { exact: true }).fill("sound");
  await add.getByLabel("What it does in this film").fill("Wind, rain and the low drone under it.");
  await add.getByLabel("First task").fill("Make the sound bed up to the end of s4.");
  await shot("14-server-agent");
  await add.getByRole("button", { name: "Add and start" }).click();
  await add.waitFor({ state: "detached", timeout: 60_000 });
  state = await until(
    "the message from the server",
    async () => {
      const now = await film();
      return now.messages.some((entry) => /low drone/.test(entry.body)) ? now : null;
    },
    90,
  );
  await until(
    "the end of the turn on the server",
    async () => {
      const seat = (await film()).seats.find((entry) => entry.handle === "sound");
      return seat.state === "idle";
    },
    90,
  );
  const sound = page.locator(".fs-agent-card", { hasText: "@sound" });
  await sound.getByRole("button", { name: "Conversation" }).click();
  await page.getByText("The sound bed is in place").first().waitFor();
  await page.waitForTimeout(500);
  await shot("15-server-conversation");
  await page.keyboard.press("Escape");
  // Its program uses the person's plan: a message waits for the click.
  acts.scenes = [
    call("studio_send", {
      to: ["sound"],
      body: "Yes, the last frame of s6 is 287. End the fade at 0:12.00.",
    }),
    "Sent.",
  ];
  await ask("messages.send", {
    filmId,
    body: "Tell @sound where the film ends.",
    toSeatIds: [state.seats.find((seat) => seat.handle === "scenes").id],
    toEveryone: false,
  });
  await sound.getByRole("button", { name: /Hand over 1 message/ }).waitFor({ timeout: 60_000 });
  await shot("16-hand-over");
  await sound.getByRole("button", { name: /Hand over 1 message/ }).click();
  await until(
    "the turn after the click",
    async () => {
      const seat = (await film()).seats.find((entry) => entry.handle === "sound");
      return seat.waiting === 0 && seat.state === "idle";
    },
    90,
  );

  // The project's switch: now the next message starts it without a click.
  const soundId = state.seats.find((seat) => seat.handle === "sound").id;
  const soundHasDone = async (count) => {
    const turns = await ask("seats.turns", { filmId, seatId: soundId });
    return turns.length === count && turns.every((turn) => turn.state === "done");
  };
  await until("the turn of the handover", () => soundHasDone(2), 90);
  const planStarts = page.getByRole("switch", { name: "Messages start agents on your plans" });
  assert.equal(await planStarts.getAttribute("aria-checked"), "false", "the switch is on at first");
  await planStarts.click();
  await page.getByText(/Messages start @sound without your click/).waitFor();
  await shot("16a-plan-starts");
  acts.scenes = [
    call("studio_send", { to: ["sound"], body: "s6 is final now. Close the fade on 287." }),
    "Sent.",
  ];
  await ask("messages.send", {
    filmId,
    body: "Tell @sound that s6 is final.",
    toSeatIds: [state.seats.find((seat) => seat.handle === "scenes").id],
    toEveryone: false,
  });
  await until("the turn that the message started by itself", () => soundHasDone(3), 90);
  await shot("16b-started-by-message");
  await planStarts.click();
  await page.getByText("Messages to @sound wait until you hand them over.").waitFor();

  // ---- Review.
  // A cut that is only sound has no picture to follow, and its time still runs.
  const soundOnly = makeSound(folder);
  if (soundOnly) {
    await ask("cuts.addPaths", {
      filmId,
      paths: [path.join("first-light", soundOnly)],
      shotId: null,
    });
    await tab("Review").click();
    await page
      .getByRole("button", { name: /^sound only/i })
      .first()
      .click();
    const frame = page.getByRole("slider", { name: "Frame", exact: true });
    await until("the length of the sound", async () => (await frame.getAttribute("max")) === "95");
    await button("Play (Space)", { exact: true }).click();
    await page.waitForTimeout(1500);
    const at = Number(await frame.inputValue());
    await shot("16a-sound-only");
    assert(at > 12 && at < 72, `the bar follows the sound: frame ${at}`);
    await until("the end of the sound", async () => (await frame.inputValue()) === "95");
    await button("Play (Space)", { exact: true }).waitFor();
    console.log("The bar follows a cut that is only sound.");
  }
  const cut = makeCut(folder);
  await ask("cuts.addPaths", {
    filmId,
    paths: [path.join("first-light", cut)],
    shotId: null,
  });
  await tab("Review").click();
  await page
    .getByRole("button", { name: /^first cut/i })
    .first()
    .click();
  await page.waitForTimeout(1500);
  const note = page.getByRole("textbox", { name: /note/i }).first();
  await note.fill("Temporary text pending review.");
  await note.press("Enter");
  await until("the note", async () => (await film()).notes.length === 1);
  await page.waitForTimeout(500);
  const corrected = "The ridge jumps here. Match the first frame of s3 to the end of s2.";
  const editNote = page.getByRole("textbox", { name: /Text of the note/i }).first();
  await editNote.fill(corrected);
  await editNote.blur();
  await until("the edited note", async () => (await film()).notes[0]?.body === corrected);
  await shot("17-review");
  // Follow the click to the channel, the persisted note and the selected agent's model.
  const recipients = page.getByRole("group", { name: "Send the notes to" }).getByRole("button");
  for (const recipient of await recipients.all()) {
    const pick = (await recipient.textContent()).includes("scenes");
    if (((await recipient.getAttribute("aria-pressed")) === "true") !== pick)
      await recipient.click();
  }
  // Another window removes one selected agent while the note is still on screen.
  const guest = await ask("seats.add", {
    filmId,
    handle: "guest",
    role: "Read the review",
    firstMessage: "",
    runtime: { kind: "provider", providerType: "openai-compatible", modelKey: "scripted-model" },
  });
  await recipients.filter({ hasText: "@guest" }).click();
  await ask("seats.remove", { filmId, seatId: guest.id });
  const sendArea = page.locator(".fs-note-send");
  await sendArea.getByText("A selected agent left the crew.", { exact: false }).waitFor();
  assert(await sendArea.getByRole("button", { name: /^Send 1 note/ }).isDisabled());
  assert(!(await film()).notes[0].messageId);
  await shot("17a-recipient-left");
  await sendArea.getByRole("button", { name: "Remove former recipients" }).click();
  const requestsBeforeReview = model.requests.length;
  await button("Send 1 note to @scenes", { exact: true }).click();
  await page.getByText("Sent to @scenes", { exact: true }).first().waitFor();
  const review = await until("the note linked to its channel message", async () => {
    const now = await film();
    const message = now.messages.find((item) => item.id === now.notes[0]?.messageId);
    return message && { message, recipient: now.seats.find((seat) => seat.handle === "scenes") };
  });
  assert.equal(review.message.kind, "review");
  assert(review.message.body.includes(corrected));
  assert(!review.message.body.includes("Temporary text pending review."));
  console.log(
    "A departed reviewer blocked a partial send. The remaining agent received the edited note.",
  );
  assert.deepEqual(review.message.toSeatIds, [review.recipient.id]);
  assert.equal(review.message.toEveryone, false);
  await until("the frame note in a model request", () =>
    model.requests.slice(requestsBeforeReview).some(({ messages }) => {
      const request = JSON.stringify(messages);
      return (
        request.includes("the director's cut review") && request.includes("The ridge jumps here")
      );
    }),
  );
  console.log("The review reached @scenes and the frame note points to its channel message.");
  await shot("17b-review-sent");
  await tab("Shots").click();
  await page.waitForTimeout(800);
  await shot("18-shots-later");
  await button("All projects").click();
  await page.waitForTimeout(1200);
  await shot("19-home");

  // A machine that does not answer is unknown, never finished or lost.
  stand.machines.atlas.off(true);
  await button(/Machines|Open machines/)
    .first()
    .click();
  await until(
    "a machine that does not answer",
    async () => {
      const now = await ask("machines.get", {});
      return now.machines.find((entry) => entry.name === "Atlas")?.reachable === "no";
    },
    150,
  );
  await page.waitForTimeout(500);
  await shot("20-unreachable");

  stand.machines.atlas.off(false);
  if (process.env.STUDIO_LOOKS) await looks(context, { app, page });

  // The programs that can join a crew, each with its own logo.
  await page.getByRole("button", { name: "Settings", exact: true }).first().click();
  await page
    .getByRole("searchbox")
    .or(page.getByPlaceholder(/search/i))
    .first()
    .fill("Agents");
  await page.getByText("AI & Models", { exact: true }).first().click();
  await page
    .getByRole("tab", { name: "Agents" })
    .or(page.getByRole("button", { name: "Agents", exact: true }))
    .first()
    .click();
  const rows = page.locator(".connected-agent-programs > li");
  await rows.filter({ hasText: "Factory Droid" }).first().waitFor({ state: "attached" });
  const collapsed = page.locator(".connected-agent-missing:not([open]) > summary");
  if (await collapsed.count()) await collapsed.click();
  const logos = await rows.evaluateAll(async (items) =>
    Promise.all(
      items.map(async (row) => {
        const label = row.querySelector("strong")?.textContent;
        const icon = row.querySelector(":scope > .llm-provider-icon");
        const svg = icon?.querySelector("svg");
        if (icon instanceof HTMLImageElement) {
          await icon.decode();
          if (icon.naturalWidth && icon.naturalHeight) return { label, logo: icon.src };
        } else if (svg && svg.getBBox().width && svg.getBBox().height) {
          return { label, logo: svg.outerHTML };
        }
        throw new Error(`The logo for ${label} is missing`);
      }),
    ),
  );
  assert.ok(logos.length >= 11, "All built-in coding agents should be listed");
  assert.equal(new Set(logos.map(({ logo }) => logo)).size, logos.length);
  console.log("Loaded distinct logos for", logos.map(({ label }) => label).join(", "));
  await rows.filter({ hasText: "Factory Droid" }).first().scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  await shot("21-programs");
  await rows.last().scrollIntoViewIfNeeded();
  await shot("22-more-programs");
  console.log("A film went from a folder to a reviewed cut with a crew in three programs.");
}

/** The finished film in the other themes and in small windows: STUDIO_LOOKS=1. */
async function looks({ shot }, { app, page }) {
  const wanted = [
    ["warm", "dark", 1440, 900],
    ["calm", "light", 1200, 820],
    ["calm", "dark", 1440, 900],
    ["warm", "light", 680, 560],
  ];
  for (const [visualTheme, themeMode, width, height] of wanted) {
    await page.evaluate(
      async (look) => {
        const now = await window.electronAPI.getAppearanceSettings();
        await window.electronAPI.saveAppearanceSettings({ ...now, ...look });
      },
      { visualTheme, themeMode },
    );
    await app.evaluate(
      ({ BrowserWindow }, size) => {
        BrowserWindow.getAllWindows()
          .find((window) => window.webContents.getURL().includes("/renderer/index.html"))
          .setContentSize(size.width, size.height);
      },
      { width, height },
    );
    await page.reload();
    const studio = page.getByRole("button", { name: "Studio", exact: true }).first();
    await studio.waitFor();
    await page.waitForTimeout(1500);
    await studio.click();
    const name = (part) => `look-${visualTheme}-${themeMode}-${width}-${part}`;
    const film = page
      .getByRole("button", { name: /First light/ })
      .and(page.locator(".film-studio *"));
    const back = page.getByRole("button", { name: "All projects" });
    await film.first().or(back).first().waitFor();
    if (await back.count()) await back.first().click();
    await page.waitForTimeout(1200);
    await shot(name("home"));
    await film.first().click();
    for (const part of ["Shots", "Crew", "Machines", "Review"]) {
      await page.getByRole("tab", { name: part }).click();
      await page.waitForTimeout(900);
      await shot(name(part.toLowerCase()));
    }
    await page.getByRole("tab", { name: "Crew" }).click();
    await page.getByRole("button", { name: "Add agent" }).first().click();
    await page.waitForTimeout(700);
    await shot(name("add-agent"));
    await page.keyboard.press("Escape");
  }
}

const byCode = (state, code) => state.shots.find((entry) => entry.code === code);

function pick(shot) {
  const { id, code, title, notes, frameStart, frameEnd, framesDir, ownerSeatId } = shot;
  return { id, code, title, notes, frameStart, frameEnd, framesDir, ownerSeatId };
}

function find(root, name) {
  return execFileSync("find", [root, "-name", name], { encoding: "utf8" }).split("\n")[0];
}

/** Four seconds of sound without a picture, as an agent hands in music; null without ffmpeg. */
function makeSound(folder) {
  fs.mkdirSync(path.join(folder, "cuts"), { recursive: true });
  const sound = path.join("cuts", "sound only.mov");
  const made = spawnSync("ffmpeg", [
    ...["-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=220:duration=4"],
    ...["-c:a", "pcm_s24le", path.join(folder, sound)],
  ]);
  return made.status === 0 ? sound : null;
}

/** The shots so far as one video, or a still picture without ffmpeg. */
function makeCut(folder) {
  fs.mkdirSync(path.join(folder, "cuts"), { recursive: true });
  const video = path.join("cuts", "first cut.mp4");
  const list = path.join(folder, "cuts", "list.txt");
  const frames = ["s1", "s2", "s3", "s4"].flatMap((shot) =>
    fs
      .readdirSync(path.join(folder, "frames", shot))
      .filter((name) => /^\d+\.png$/.test(name))
      .toSorted()
      .map((name) => `file '../frames/${shot}/${name}'\nduration 0.0416667`),
  );
  fs.writeFileSync(list, frames.join("\n"));
  const made = spawnSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-y",
      "-f",
      "concat",
      "-safe",
      "0",
      "-i",
      list,
      "-vf",
      "format=yuv420p",
      "-r",
      "24",
      path.join(folder, video),
    ],
    { stdio: "inherit" },
  );
  fs.rmSync(list);
  if (made.status === 0) return video;
  const still = path.join("cuts", "first cut.png");
  fs.copyFileSync(path.join(folder, "frames", "s1", "0010.png"), path.join(folder, still));
  return still;
}
