// Run with drive-desktop.mjs in an isolated profile. All model replies, accounts and SSH
// endpoints are fixtures. The app, project store, shell commands and transfer checks are real.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { standInMachines } from "./studio-stand-ins.mjs";

const stand = standInMachines(["workshop"]);
const home = stand.machines.workshop.home;
fs.writeFileSync(path.join(home, "cpu-only"), "");
process.on("exit", () => stand.remove());

let nextId = 0;
const call = (name, args) => ({
  role: "assistant",
  content: null,
  tool_calls: [
    {
      id: "call_" + ++nextId,
      type: "function",
      function: { name, arguments: JSON.stringify(args) },
    },
  ],
});

export default async function run({ model, relaunch, seeded, shot, app, page }) {
  const author = [],
    editor = [],
    turns = { author, editor };
  const seen = { author: [], editor: [] };
  const toolsByAgent = {};
  model.names = ["scripted-model", "opus-5.6", "gemini-3.5-pro"];
  model.reply = ({ messages, tools }) => {
    const text = JSON.stringify(messages);
    const handle = /You are @(\w+) on the writing project/.exec(text)?.[1];
    if (!turns[handle] || !tools.includes("studio_send")) return "Done.";
    seen[handle].push(text);
    toolsByAgent[handle] = [...tools];
    return turns[handle].shift() ?? "Finished for now.";
  };
  const button = (name, scope = page) =>
    scope.getByRole("button", { name, exact: typeof name === "string" }).first();
  const tab = (name) => page.getByRole("tab", { name });
  const radio = (name) => dialog().getByRole("radio", { name, exact: true });
  const dialog = () => page.getByRole("dialog").last();
  const dismiss = async () =>
    page.getByRole("dialog").first().waitFor({ state: "detached", timeout: 30_000 });
  const ask = (method, input) =>
    page.evaluate(([name, data]) => window.electronAPI.studio.request(name, data), [method, input]);
  const until = async (label, check, seconds = 65) => {
    const end = Date.now() + seconds * 1000;
    while (Date.now() < end) {
      const result = await check();
      if (result) return result;
      await page.waitForTimeout(300);
    }
    throw new Error("Timed out waiting for " + label);
  };
  const capture = async (name) => {
    await page.waitForTimeout(400);
    console.log("Studio projects", name);
    await shot(name);
  };
  const folder = path.join(seeded.workspace.path, "book");
  fs.mkdirSync(folder);
  const draft = "# Westbound\n\nWe boarded the train on Tuesday and arrived on Friday.\n";
  fs.writeFileSync(path.join(folder, "chapter.md"), draft);
  fs.writeFileSync(path.join(folder, "unselected.md"), "Must stay on this computer.");
  const digest = createHash("sha256").update(draft).digest("hex");
  await page.evaluate(async (url) => {
    await window.electronAPI.getOpenAICompatibleModels(url, "local-fixture");
    await window.electronAPI.saveGpuMachine({ name: "Workshop", host: "workshop" });
  }, model.baseUrl);
  const enter = async () => {
    await button("Studio").click();
    await page.getByRole("heading", { name: "Studio", exact: true }).waitFor();
  };
  await enter();
  const create = async (kind, name, folderPath, brief, shotName) => {
    fs.mkdirSync(folderPath, { recursive: true });
    await app.evaluate(({ dialog }, picked) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] });
    }, folderPath);
    await button("New project").click();
    await button("Options", dialog()).click();
    await button("Set it up myself", dialog()).click();
    await radio(kind).click();
    assert.equal(await dialog().getByText("Frames per second").count(), 0);
    await button("Choose folder", dialog()).click();
    await button("Change", dialog()).waitFor();
    await dialog().getByLabel("Name", { exact: true }).fill(name);
    await dialog().getByLabel("Brief").fill(brief);
    if (shotName) await capture(shotName);
    await button("Create project", dialog()).click();
    await dismiss();
    await button("Add work item").waitFor();
    assert.equal(await tab("Shots").count(), 0);
    assert.equal(await tab("Review").count(), 0);
    const saved = (await ask("projects.list", { archived: false })).find((p) => p.name === name);
    assert.equal(saved.kind, kind.toLowerCase());
    assert(!("fps" in saved));
    return saved.id;
  };
  const projectId = await create(
    "Writing",
    "Westbound",
    folder,
    "A travel memoir for first-time railway passengers. Keep the narrator in the first person. Review each chapter before compiling the manuscript.",
    "01-writing",
  );
  const read = async () => {
    const snapshot = await ask("projects.get", { projectId });
    const failed = snapshot.seats.find((row) => row.state === "failed");
    if (failed)
      throw new Error(`@${failed.handle} failed: ${failed.detail || "see the agent session"}`);
    return snapshot;
  };
  assert.equal((await read()).media, null);
  const add = async (handle, name, role) => {
    await button("Add agent").click();
    if (name) await dialog().getByLabel("Model").selectOption(name);
    else await dialog().getByText("On a server", { exact: true }).click();
    await button(role, dialog()).click();
    await dialog().getByLabel("Name", { exact: true }).fill(handle);
    assert((await dialog().getByLabel("Project role").inputValue()).length > 15);
    if (handle === "editor") await capture("02-editor");
    await button("Add agent", dialog()).click();
    await dismiss();
    await until("agent " + handle, async () =>
      (await read()).seats.some((s) => s.handle === handle),
    );
  };
  await tab("Crew").click();
  await add("author", "opus-5.6", "Author");
  await add("editor", "gemini-3.5-pro", "Editor");
  const seats = (await read()).seats;
  const writer = seats.find((s) => s.handle === "author");
  const reviewer = seats.find((s) => s.handle === "editor");
  assert.notEqual(writer.runtime.modelKey, reviewer.runtime.modelKey);
  const addWork = async (board, title, code, owner, notes) => {
    await button("Add work item").click();
    await dialog().getByLabel("Title").fill(title);
    await dialog().getByLabel("Code").fill(code);
    if (owner) await dialog().getByLabel("Assigned agent").selectOption(owner);
    await dialog().getByLabel("Instructions").fill(notes);
    await button("Save work item", dialog()).click();
    await dismiss();
    const saved = await ask("projects.get", { projectId: board });
    const row = saved.items.find((row) => row.code === code);
    assert.equal(row?.projectId, board, "Work must be stored on the intended project");
    assert.equal(row?.ownerSeatId, owner);
    assert(Number.isSafeInteger(row?.revision));
    return row;
  };
  await tab("Work").click();
  const chapterItem = await addWork(
    projectId,
    "Opening chapter",
    "ch1",
    writer.id,
    "Read the opening chapter and check the chronology. Send it to the editor.",
  );
  const style = await addWork(
    projectId,
    "Editorial pass",
    "style",
    reviewer.id,
    "Check point of view, tone and continuity. Return editorial notes.",
  );
  assert.equal((await read()).messages.length, 0);
  assert.equal(seen.author.length + seen.editor.length, 0);
  await capture("03-assignments");
  author.push(
    call("studio_status", { item: "ch1" }),
    call("studio_claim", { target: "item:ch1", minutes: 10 }),
    call("read_file", { path: "book/chapter.md" }),
    call("studio_item_update", { code: "ch1", revision: chapterItem.revision, status: "review" }),
    call("studio_submit", {
      item: "ch1",
      revision: chapterItem.revision + 1,
      path: "chapter.md",
      label: "Opening chapter · draft one",
    }),
    call("studio_send", {
      to: ["editor"],
      body: "**Editorial check**\n\n- The opening is ready in `chapter.md`.\n- Check the first-person account.",
    }),
    "I checked chapter.md. The train departs on Tuesday and arrives on Friday. I submitted the chapter and sent it to @editor.",
  );
  editor.push(
    call("studio_inbox", {}),
    call("read_file", { path: "book/chapter.md" }),
    call("studio_status", { item: "style" }),
    call("studio_item_update", { code: "style", revision: style.revision, status: "review" }),
    call("studio_send", {
      to: ["director"],
      body: "The narrator stays in the first person. Dates need one more check.",
    }),
    "I reviewed the opening of chapter.md. The narrator uses 'we' throughout the train journey. I sent the owner a note on the dates.",
  );
  await button("Message @author").click();
  assert.match(await dialog().getByLabel("Message").inputValue(), /ch1/);
  await button("Send to @author", dialog()).click();
  await dismiss();
  const reviewed = await until(
    "two agents and their submissions",
    async () => {
      const now = await read();
      return (
        now.outputs.length === 1 &&
        now.messages.some((m) => m.body.includes("Dates need one more check")) &&
        now.seats.every((s) => s.state === "idle") &&
        now
      );
    },
    100,
  );
  assert.equal(reviewed.outputs[0].digest, digest);
  assert.equal(reviewed.outputs[0].fromSeatId, writer.id);
  assert.equal(reviewed.outputs[0].itemId, chapterItem.id);
  assert.equal(
    reviewed.items.find((item) => item.id === chapterItem.id).revision,
    chapterItem.revision + 1,
  );
  assert.equal(reviewed.items.find((item) => item.id === style.id).revision, style.revision + 1);
  assert(reviewed.items.every((item) => item.status === "review"));
  assert.match(seen.editor.join(" "), /From @author \(agent\)/);
  for (const catalog of [toolsByAgent.author, toolsByAgent.editor]) {
    assert(catalog.includes("studio_item_update"));
    assert(!catalog.includes("studio_shot_update"));
  }
  for (const history of [seen.author, seen.editor]) {
    assert.match(history.join(" "), /We boarded the train on Tuesday and arrived on Friday/);
  }
  await capture("04-handover");
  console.log("Two models exchanged the assignment. Both had project tools. Saved version", digest);
  await tab("Crew").click();
  const exchange = page
    .locator("details.fs-exchange")
    .filter({ hasText: "Editorial check" })
    .first();
  const summary = exchange.locator("summary");
  await summary.waitFor();
  assert(!(await summary.textContent()).includes("**"));
  await summary.click();
  const formatted = async (container) => {
    const message = container
      .locator(".fs-markdown")
      .filter({ hasText: "Editorial check" })
      .first();
    await message.locator("strong").filter({ hasText: "Editorial check" }).first().waitFor();
    assert.equal(await message.locator("li").count(), 2);
    assert.equal(await message.locator("code").first().textContent(), "chapter.md");
    assert(!(await message.textContent()).includes("**"));
  };
  await formatted(exchange);
  const authorHolds = page
    .locator("li.fs-agent-card")
    .filter({ hasText: "@author" })
    .locator(".fs-agent-holds");
  await authorHolds.getByText("Assigned ch1", { exact: true }).waitFor();
  await authorHolds.getByText("Reserved ch1", { exact: true }).waitFor();
  if (await button("Show the channel").isVisible()) await button("Show the channel").click();
  if (await tab("Channel").isVisible()) await tab("Channel").click();
  await formatted(page.locator(".fs-channel-messages"));
  await capture("04b-message-format");
  console.log(
    "The crew and channel rendered the same saved Markdown as a list, bold text and code.",
  );
  await tab("Work").click();
  await button("1 submission").click();
  await button("Review file").click();
  const preview = dialog().locator(".fs-work-preview");
  await preview.locator(".fs-markdown-heading").waitFor();
  assert.equal(await preview.locator(".fs-markdown-heading").textContent(), "Westbound");
  assert(!(await preview.textContent()).includes("# Westbound"));
  await button("Show source", dialog()).click();
  assert.equal(await dialog().locator("pre.fs-work-preview").textContent(), draft);
  await button("Show formatted text", dialog()).click();
  await preview.locator(".fs-markdown-heading").waitFor();
  await radio("Approve").click();
  await dialog()
    .getByLabel("Review notes")
    .fill("Approved for the first editorial pass. Keep the Tuesday opening.");
  await capture("05-review");
  // Exercise the footer Close separately from the icon and the Escape shortcut.
  await button("Close", dialog().locator("footer")).click();
  const discard = page.getByRole("alertdialog");
  await button("Keep writing", discard).waitFor();
  await capture("05a-keep-writing");
  await button("Keep writing", discard).click();
  assert.equal(
    await dialog().getByLabel("Review notes").inputValue(),
    "Approved for the first editorial pass. Keep the Tuesday opening.",
  );
  assert.equal((await read()).outputs[0].state, "new");
  await button("Save review", dialog()).click();
  await dismiss();
  await until("approval", async () => (await read()).outputs[0].state === "approved");
  const file = reviewed.outputs[0];
  const before = seen.editor.length;
  editor.push(
    call("studio_status", { output: file.id }),
    call("read_file", { path: "book/chapter.md" }),
    "I compared the owner's note with chapter.md. The Tuesday opening is intact and I will keep it in the next edit.",
  );
  await button("Message @author").click();
  await dialog().getByLabel("Send this review to").selectOption(reviewer.id);
  // A local editor saves a same-length change while the handover is open.
  const chapter = path.join(folder, "chapter.md");
  fs.writeFileSync(chapter, draft.replace("Tuesday", "TUESDAY"));
  await button("Send to @editor", dialog()).click();
  await dialog()
    .getByRole("alert")
    .filter({ hasText: /file has changed/i })
    .waitFor();
  assert(!(await read()).messages.some((m) => m.kind === "review" && m.body.includes(file.id)));
  assert.equal(seen.editor.length, before);
  await capture("05b-changed-file");
  fs.writeFileSync(chapter, draft);
  console.log("A changed approved chapter blocked the handover before a message or model turn.");
  await button("Send to @editor", dialog()).click();
  await dismiss();
  await until(
    "review details in the editor's model",
    async () =>
      seen.editor.slice(before).some((text) => text.includes("Keep the Tuesday opening.")) &&
      (await read()).seats.every((s) => s.state === "idle"),
  );
  const approval = (await read()).messages.find(
    (m) => m.kind === "review" && m.body.includes(file.id),
  );
  assert.deepEqual(approval.toSeatIds, [reviewer.id]);
  assert(!approval.toEveryone);
  console.log("Review receipt matched only the chosen editor and the digest.");
  await tab("Work").click();
  await button("Edit ch1").click();
  await radio("Done").click();
  await button("Save changes", dialog()).click();
  await dismiss();
  await until(
    "closed assignment",
    async () => (await read()).items.find((i) => i.code === "ch1")?.status === "done",
  );
  assert(!(await read()).claims.some((c) => c.target === "item:ch1"));

  // A CPU host, with neither a paid rental nor a server agent yet.
  await tab("Machines").click();
  await page.locator(".fs-machine-list").getByText("Workshop", { exact: true }).first().waitFor();
  let connection;
  const cpu = await until("Linux host without a GPU", async () => {
    const result = (await ask("machines.get", {})).machines.find((m) => m.name === "Workshop");
    if (connection !== result?.reachable) {
      connection = result?.reachable;
      console.log("Workshop", connection, result?.error ?? "");
    }
    return result?.reachable === "yes" && result;
  });
  assert.equal(cpu.gpus.length, 0);
  await button(/New job/).click();
  const select = dialog().getByLabel("Machine", { exact: true });
  await select.selectOption(cpu.id);
  await dialog().getByLabel("Name", { exact: true }).fill("Word count");
  await dialog().getByLabel("Command", { exact: true }).fill("wc -w < chapter.md > count.txt");
  await dialog().getByLabel("Input files and folders").fill("chapter.md");
  assert.equal(await dialog().getByLabel("Folder of the frames").count(), 0);
  await capture("06-linux-job");
  await button("Start on Workshop", dialog()).click();
  await dismiss();
  const job = await until("completed word count", async () => {
    const first = (await read()).jobs[0];
    if (["lost", "failed", "stopped"].includes(first?.state)) {
      throw new Error(
        `Word count ${first.state}: ${first.error || first.log || "see the job row"}`,
      );
    }
    return first?.state === "finished" && first;
  });
  assert(!job.frames && !job.sendCode);
  assert.deepEqual(job.upload, ["chapter.md"]);
  const remote = path.join(home, (await read()).serverFolder);
  assert(!fs.existsSync(path.join(remote, "unselected.md")));
  assert.equal(fs.readFileSync(path.join(remote, "chapter.md"), "utf8"), draft);
  assert(!fs.existsSync(path.join(folder, "count.txt")));
  const row = button(/^Word count on Workshop/);
  if ((await row.getAttribute("aria-expanded")) !== "true") await row.click();
  await button("Server files").click();
  const count = dialog().getByText("count.txt", { exact: true });
  await count.waitFor();
  assert(await button("Bring back", dialog()).isDisabled());
  await count.click();
  await capture("07-remote-files");
  await button("Bring back 1 file", dialog()).click();
  await dialog().getByText("Brought back 1 file.").waitFor();
  assert.equal(
    Number(fs.readFileSync(path.join(folder, "count.txt"), "utf8").trim()),
    draft.trim().split(/\s+/).length,
  );
  // Protect an edit made after the person saw the two conflicting versions.
  const localNote = path.join(folder, "proof.txt");
  fs.writeFileSync(localNote, "here");
  fs.writeFileSync(path.join(remote, "proof.txt"), "away");
  await button("Look again", dialog()).click();
  const compare = async () => {
    await dialog().locator(".fs-files").getByText("proof.txt", { exact: true }).click();
    await button("Bring back 1 file", dialog()).click();
    await button("Replace 1 file here…", dialog()).click();
    const confirm = page.getByRole("alertdialog");
    await confirm.waitFor();
    return button("Replace", confirm);
  };
  const stale = await compare();
  fs.writeFileSync(localNote, "edit");
  await stale.click();
  await dialog()
    .getByRole("alert")
    .filter({ hasText: /nothing was replaced/i })
    .waitFor();
  assert.equal(fs.readFileSync(localNote, "utf8"), "edit");
  await capture("07b-stale-confirmation");
  await (await compare()).click();
  await dialog().getByText("Brought back 1 file.").waitFor();
  assert.equal(fs.readFileSync(localNote, "utf8"), "away");
  console.log(
    "A stale replacement kept the local edit. Fresh confirmation copied the server file.",
  );
  await button("Close", dialog()).click();
  await dismiss();
  console.log(
    "CPU job sent only the selected input. wc output verified after selective retrieval.",
  );

  // Account check and a separate, explicit handover to the server program.
  await button(/Add a sign-in/).click();
  await dialog().getByLabel("Machine").selectOption(cpu.id);
  await dialog().getByText("Codex", { exact: true }).click();
  await dialog().getByLabel("Name", { exact: true }).fill("Workshop editorial account");
  await button("Save and check", dialog()).click();
  await dialog().getByText("Signed in").waitFor({ timeout: 60_000 });
  await button("Done", dialog()).click();
  await dismiss();
  await tab("Crew").click();
  await add("checker", null, "Checker");
  const remoteSeat = (await read()).seats.find((s) => s.handle === "checker");
  assert.equal(remoteSeat.runtime.kind, "server");
  await capture("08-crew");
  await tab("Work").click();
  const checks = await addWork(
    projectId,
    "Check the dates",
    "checks",
    remoteSeat.id,
    "Submit a short continuity report for the opening.",
  );
  assert(!fs.existsSync(path.join(folder, "continuity.md")));
  await button("Message @checker").click();
  await button("Send to @checker", dialog()).click();
  await dismiss();
  const finalBook = await until(
    "independent Linux program result",
    async () => {
      const now = await read();
      return (
        now.outputs.some((o) => o.path === "continuity.md" && o.fromSeatId === remoteSeat.id) &&
        now.messages.some((m) => m.body.includes("continuity report is ready")) &&
        now.seats.find((s) => s.handle === "checker").state === "idle" &&
        now
      );
    },
    100,
  );
  assert.equal(finalBook.items.find((i) => i.code === "checks").status, "review");
  assert.equal(finalBook.items.find((i) => i.id === checks.id).revision, checks.revision + 2);
  assert.equal(finalBook.outputs.find((o) => o.path === "continuity.md").itemId, checks.id);
  assert.match(fs.readFileSync(path.join(folder, "continuity.md"), "utf8"), /dates agree/);
  await tab("Files").click();
  await page.getByText("Continuity report", { exact: true }).first().waitFor();
  await capture("09-files");
  console.log("Server agent submitted one version through the project mailbox.");

  // Check that an unrelated saved project does not acquire the book's crew, work or data.
  await button("All projects").click();
  const researchId = await create(
    "Research",
    "Reading room",
    path.join(seeded.workspace.path, "reading"),
    "Compare the supplied sources. Keep page references and separate quotes from interpretation.",
    "10-research",
  );
  const other = await ask("projects.get", { projectId: researchId });
  for (const key of ["items", "outputs", "seats", "jobs", "claims", "messages"])
    assert.deepEqual(other[key], []);
  await tab("Crew").click();
  await button("Add agent").click();
  await button("Analyst", dialog()).waitFor();
  assert.equal(await dialog().getByText("Author", { exact: true }).count(), 0);
  await button("Cancel", dialog()).click();
  await dismiss();
  await tab("Work").click();
  await addWork(
    researchId,
    "Compare source editions",
    "sources",
    null,
    "Record page references and edition dates.",
  );
  assert(!(await read()).items.some((item) => item.code === "sources"));
  await capture("10b-sources");
  await button("All projects").click();
  await create(
    "General",
    "Release checklist",
    path.join(seeded.workspace.path, "release"),
    "Prepare release notes and record the verification steps.",
  );
  await button("All projects").click();
  assert.equal((await ask("films.list", { archived: false })).length, 0);
  assert.equal((await ask("projects.list", { archived: false })).length, 3);
  await button("Open Westbound").waitFor();
  await capture("11-projects");
  console.log("Research, writing and general boards are separate. No films created.");

  ({ page, app } = await relaunch());
  await enter();
  await button("Open Westbound").click();
  await button("Edit ch1").waitFor();
  const restored = await read();
  assert.equal(restored.media, null);
  assert.equal(restored.seats.length, 3);
  assert.equal(restored.items.length, 3);
  assert.equal(restored.jobs[0].state, "finished");
  assert.equal(restored.items.find((i) => i.code === "ch1").status, "done");
  assert.equal(restored.outputs.find((o) => o.digest === digest).state, "approved");
  await capture("12-restored");
  fs.appendFileSync(path.join(folder, "chapter.md"), "\nAn extra line in a later version.\n");
  await tab("Files").click();
  const firstVersion = page.locator("li.fs-work-entry", { hasText: "Opening chapter · draft one" });
  await button("Review file", firstVersion).click();
  await dialog()
    .getByText(/This path now contains a different version/)
    .waitFor();
  assert.equal(await dialog().locator(".fs-work-preview").count(), 0);
  await capture("13-version-guard");
  await button("Close", dialog()).click();
  await dismiss();
  // A second window removes the selected work while this submission is open.
  const temporary = await ask("items.save", {
    projectId,
    code: "appendix",
    title: "Appendix",
    notes: "",
    status: "todo",
    ownerSeatId: null,
  });
  await button("Add file").click();
  await dialog().getByLabel("Project path").fill("chapter.md");
  await dialog().getByLabel("Version name").fill("Opening chapter · draft two");
  const selection = dialog().getByLabel("Work item");
  await selection.selectOption(temporary.id);
  await ask("items.remove", { projectId, id: temporary.id, revision: temporary.revision });
  await selection
    .locator("option:checked")
    .filter({ hasText: "Work item removed" })
    .waitFor({ state: "attached" });
  assert(await button("Submit file", dialog()).isDisabled());
  await capture("13b-item-removed");
  console.log(
    "Review draft survived Close. Removing a work item blocked submission until reselection.",
  );
  await dialog()
    .getByLabel("Work item")
    .selectOption(restored.items.find((i) => i.code === "ch1").id);
  await button("Submit file", dialog()).click();
  await dismiss();
  const versions = await until("new submission", async () => {
    const files = (await read()).outputs.filter((o) => o.path === "chapter.md");
    return files.length === 2 && files;
  });
  assert.equal(versions.find((v) => v.digest === digest).state, "approved");
  assert.equal(versions.find((v) => v.digest === digest).superseded, true);
  await firstVersion.getByText("Superseded", { exact: true }).waitFor();
  assert.equal(await button("Review file", firstVersion).count(), 0);
  assert.equal(versions.find((v) => v.digest !== digest).state, "new");
  console.log(
    "Restart retained assignments, agents, job and approval. A changed file was not approved.",
  );

  await button("All projects").click();
  // The drive profile seeds a workspace, but its sidebar starts with no pinned folders.
  await button("Organize projects").click();
  await page.getByRole("menuitem", { name: "Add all worked-on projects" }).click();
  const menu = button(/Project actions for Sample project/i);
  await menu.waitFor();
  await menu.click();
  await page.getByRole("menuitem", { name: "Open in Studio", exact: true }).click();
  await page.getByText("Showing projects in this folder").waitFor();
  await button("New project").click();
  await dialog().getByText(`In ${seeded.workspace.name}`, { exact: true }).waitFor();
  await button("Options", dialog()).click();
  await button("Set it up myself", dialog()).click();
  assert.equal(
    await dialog().getByLabel("Name", { exact: true }).inputValue(),
    seeded.workspace.name,
  );
  await capture("14-workspace");
  await button("Cancel", dialog()).click();
  await dismiss();
  await button("Open Westbound").click();
  await button("Edit ch1").waitFor();
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((w) =>
      w.webContents.getURL().includes("/renderer/index.html"),
    );
    win?.setSize(1000, 790);
  });
  await capture("15-compact");
  const overflow = await page
    .locator("main.film-studio")
    .evaluate((el) => el.scrollWidth > el.clientWidth + 2);
  assert(!overflow, "Project view must fit the desktop pane");
  console.log("Saved folder, project form and compact desktop layout verified.");
}
