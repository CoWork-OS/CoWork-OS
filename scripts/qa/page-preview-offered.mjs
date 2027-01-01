// An agent that makes a web game or a page in the Build view is offered preview_web_page, and can
// play what it made with it. A step that asks for a look in the browser accepts it. A task that has nothing to do with a page is not offered the tool.
//   node scripts/qa/drive-desktop.mjs scripts/qa/page-preview-offered.mjs --sessions=1 --theme=calm --shots=<folder>
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { readFileSync } from "node:fs";

const TOOL = "preview_web_page";
const GAME = `<!doctype html><title>Hop</title><h1>Hop</h1><p id="out">x 0</p><script>
let x = 0;
window.__coworkGame = { state: () => ({ x }) };
addEventListener("keydown", (e) => { if (e.key === "ArrowRight") { x += 1; out.textContent = "x " + x; } });
</script>`;
const buildBrief = readFileSync("src/shared/build-task.ts", "utf8")
  .split("export const BUILD_INSTRUCTIONS =")[1]
  .split(";\n")[0]
  .match(/"([^"]+)"/g)
  .map((part) => part.slice(1, -1))
  .join("");

export default async function steps({ page, model, seeded, shot }) {
  async function run(title, prompt, plan, reply) {
    const turns = [];
    model.plan = plan;
    model.reply = ({ tools, messages }) => {
      if (tools.length > 0) turns.push(tools.includes(TOOL));
      return reply?.({ tools, messages }) ?? "Done.";
    };
    const task = await page.evaluate((options) => window.electronAPI.createTask(options), {
      workspaceId: seeded.workspace.id,
      title,
      prompt,
      generateTitle: false,
      agentConfig: { accessProfileId: "full_access", executionMode: "execute" },
    });
    let status;
    for (let i = 0; i < 150; i += 1) {
      await delay(200);
      ({ status } = await page.evaluate((id) => window.electronAPI.getTask(id), task.id));
      if (["completed", "failed", "paused", "blocked"].includes(status)) break;
    }
    assert(turns.length > 0, `${title}: the agent never had tools`);
    return { id: task.id, status, turns };
  }

  let played = "";
  const call = (name, args) => ({
    role: "assistant",
    content: "",
    tool_calls: [
      { id: `call_${name}`, type: "function", function: { name, arguments: JSON.stringify(args) } },
    ],
  });
  const game = await run(
    "Hop",
    "Build a tiny platformer game for the browser and save it as hop.html.",
    "Write the game to hop.html",
    ({ tools, messages }) => {
      const results = messages.filter(({ role }) => role === "tool");
      if (tools.length === 0) return undefined;
      if (results.length === 0) return call("write_file", { path: "hop.html", content: GAME });
      if (results.length === 1 && tools.includes(TOOL)) {
        return call(TOOL, {
          path: "hop.html",
          actions: [{ type: "state" }, { type: "key", key: "ArrowRight" }, { type: "state" }],
        });
      }
      if (results.length > 1) played ||= JSON.stringify(results.at(-1).content);
      return "I built hop.html and played it: the right arrow moves the player.";
    },
  );
  assert(game.turns.every(Boolean), `web game: offered per turn ${game.turns}`);
  assert(/x 1/.test(played), `the agent did not get the played page back: ${played.slice(0, 600)}`);
  await page.getByText("Hop", { exact: true }).first().click();
  await delay(800);
  await shot("played");

  const look = "Open hop.html in the browser and verify that it works";
  const step = { description: look, kind: "verification" };
  const checked = await run("Look", look, step, ({ tools, messages }) =>
    tools.includes(TOOL) && !messages.some(({ role }) => role === "tool")
      ? call(TOOL, { path: "hop.html" })
      : "OK",
  );
  const events = await page.evaluate((id) => window.electronAPI.getTaskEvents(id), checked.id);
  assert(
    events.some(({ payload }) => payload?.stepId && payload.mode === "browser_session"),
    "the step was not held to the browser rule, so this proves nothing",
  );
  assert.equal(checked.status, "completed", "the preview did not count as the look in the browser");

  const build = await run("Tips", `Make a tip calculator.\n\n${buildBrief}`, "Make the calculator");
  assert(build.turns.every(Boolean), `Build view: offered per turn ${build.turns}`);
  const report = await run("Report", "Write two sentences about our third quarter.", "Write them");
  assert(!report.turns.some(Boolean), `report: offered per turn ${report.turns}`);
  console.log("ok: offered for a web game and a Build page, played the game, not offered for a report");
}
