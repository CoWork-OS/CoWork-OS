// Runs inside the container (see ../smoke-linux-computer-use.mjs): the app's own computer-use
// tools and the real driver against real apps. Only the person's answers are played.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import { BuiltinToolsSettingsManager } from "../../../src/electron/agent/tools/builtin-settings";
import { ComputerUseTools } from "../../../src/electron/agent/tools/computer-use-tools";
import { CuaSpaceSettingsManager } from "../../../src/electron/computer-use/cua-space/settings";
import { LinuxDesktopProvider } from "../../../src/electron/computer-use/linux/provider";
import { ComputerUseSessionManager } from "../../../src/electron/computer-use/session-manager";

const wayland = process.env.XDG_SESSION_TYPE === "wayland";
const TASK = "task-1";
const NOTE = "/tmp/note.txt";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let mode = "background";
BuiltinToolsSettingsManager.getComputerUseAutomationSettings = () => ({
  browserAutomationMode: "background",
  nativeComputerUseMode: mode,
});
CuaSpaceSettingsManager.load = () => ({ enabled: false });

let answer = true;
const cards = [];
const daemon = {
  logEvent() {},
  getTaskConsentAuthority: async (_task, details) => JSON.stringify(details),
  requestApproval: async (_task, _type, _text, _details, { appAccess }) => {
    cards.push(appAccess);
    return answer;
  },
};

let failed = 0;
function check(name, ok, detail = "") {
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`);
}
/** What an action did: its result, or the message it failed with. */
async function attempt(action) {
  try {
    return { result: await action(), error: "" };
  } catch (error) {
    return { result: null, error: String(error?.message ?? error) };
  }
}
function savePicture(name, result) {
  if (result?.imageBase64)
    fs.writeFileSync(`/out/${name}.png`, Buffer.from(result.imageBase64, "base64"));
}
function driversRunning() {
  try {
    return Number(execFileSync("pgrep", ["-c", "cua-driver"]).toString());
  } catch {
    return 0;
  }
}
const apps = [];
function open(command, ...args) {
  const app = spawn(command, args, { stdio: ["ignore", "pipe", "ignore"] });
  app.said = "";
  app.stdout.on("data", (chunk) => (app.said += chunk));
  apps.push(app);
  return app;
}

/** Runs xdotool on the window an app shows, not on the hidden ones it also has. */
const onWindow = (name, ...action) =>
  execFileSync("xdotool", ["search", "--onlyvisible", "--class", name, ...action]);
/** Puts an app's window at a place on the X11 screen and in front of the others. */
function place(name, x, y) {
  onWindow(name, "windowmove", String(x), String(y));
  onWindow(name, "windowactivate");
}

const provider = LinuxDesktopProvider.getInstance();
const sessions = ComputerUseSessionManager.getInstance();
const tools = new ComputerUseTools(
  { id: "w", name: "W", path: "/tmp", permissions: {} },
  daemon,
  TASK,
);

async function checkBoth() {
  const { linux } = await provider.getStatus();
  check("the desktop's state", linux.kind === (wayland ? "limited" : "ready"), linux.title);
  await sleep(300);
  check("no driver is left after the check", driversRunning() === 0);

  const calculator = await attempt(() => tools.screenshot({ app: "galculator" }));
  check("a picture of the calculator", Boolean(calculator.result), calculator.error);
  const digit = wayland ? [66, 330] : [35, 200];
  const seven = await attempt(() => tools.click(...digit));
  savePicture("calculator", seven.result);
  check(
    "a click changes the calculator, and says it isn't confirmed",
    seven.result?.imageBase64 !== calculator.result?.imageBase64 &&
      /didn't confirm/.test(seven.result?.note ?? ""),
    seven.error || seven.result?.note,
  );
  check("the app was asked about once", cards.length === 1, JSON.stringify(cards));

  await tools.screenshot({ app: "mousepad" });
  const field = await attempt(() => tools.click(200, 200));
  check("a click chooses the text", /is chosen/.test(field.result?.note ?? ""), field.error);
  const typed = await attempt(() => tools.typeText("CoWork OS was here. "));
  savePicture("editor", typed.result);
  // The note already says hello, so the text can land in front of that.
  check(
    "text is typed in the background, with a word on its place",
    /^The field already held text\./.test(typed.result?.note ?? ""),
    typed.error || typed.result?.note,
  );
  const key = await attempt(() => tools.pressKeys(["ctrl", "s"]));
  check("a refused key is not called done", /Nothing was done/.test(key.error), key.error);
  const closed = await attempt(() => tools.pressKeys(["alt", "F4"]));
  check("a blocked combination is refused", /^Blocked/.test(closed.error), closed.error);
}

async function checkWayland() {
  const menu = await attempt(() => tools.click(20, 13));
  savePicture("menu", menu.result);
  check("a click opens the menu in the corner", Boolean(menu.result), menu.error);
  const beside = await attempt(() => tools.click(60, 13));
  check("a click opens the menu beside it", Boolean(beside.result), beside.error);
  mode = "visible";
  for (const [name, action] of [
    ["a key", () => tools.pressKeys(["ctrl", "s"])],
    ["scrolling", () => tools.scroll(200, 200, 0, 5)],
    [
      "dragging",
      () =>
        tools.drag([
          { x: 50, y: 100 },
          { x: 90, y: 100 },
        ]),
    ],
    ["a right click", () => tools.click(200, 200, "right")],
  ]) {
    const { error } = await attempt(action);
    check(`${name} is refused with the reason`, /Nothing was done.*Wayland/.test(error), error);
  }
}

async function checkX11() {
  mode = "ask_visible";
  const saved = await attempt(() => tools.pressKeys(["ctrl", "s"]));
  await sleep(300);
  check(
    "ctrl+s saves the file once the keyboard is allowed",
    fs.readFileSync(NOTE, "utf8").includes("CoWork OS was here."),
    saved.error,
  );
  check("the keyboard was asked about", cards.at(-1).level === "visible");
  const escape = await attempt(() => tools.pressKeys(["escape"]));
  check("the agent can press Escape", Boolean(escape.result), escape.error);

  answer = false;
  const refused = await attempt(() => tools.screenshot({ app: "KeePassXC" }));
  check("a no means no picture", !refused.result, refused.error);
  check("the password manager has a warning", cards.at(-1).sensitive === "passwords");
  answer = true;

  onWindow("galculator", "windowminimize");
  await sleep(800);
  mode = "background";
  const hidden = await attempt(() => tools.screenshot({ app: "galculator" }));
  check("a minimized window is explained", /minimized/.test(hidden.error), hidden.error);
  mode = "ask_visible";
  const shown = await attempt(() => tools.screenshot({ app: "galculator" }));
  check("a minimized window opens after a yes", Boolean(shown.result), shown.error);

  const form = open("zenity", "--entry", "--text", "Name?");
  await sleep(1_200);
  await tools.screenshot({ app: "zenity" });
  await attempt(() => tools.click(100, 62));
  await sleep(300);
  check("a click in a field doesn't send the form", form.exitCode === null);
  await attempt(() => tools.typeText("Ada"));
  await attempt(() => tools.pressKeys(["enter"]));
  await sleep(400);
  check("the form got the text", form.said.trim() === "Ada", form.said.trim());

  const names = open(
    "zenity",
    "--forms",
    "--text=Who?",
    "--add-entry=First",
    "--add-entry=Last",
    "--add-password=Secret",
  );
  await sleep(1_200);
  savePicture("form", await tools.screenshot({ app: "zenity" }));
  await tools.click(200, 62);
  await tools.typeText("Ada");
  const next = await attempt(() => tools.pressKeys(["tab"]));
  const last = await attempt(() => tools.typeText("Lovelace"));
  savePicture("form-typed", last.result);
  // Written into the field without keys, so the tab stays in it.
  const onward = await attempt(() => tools.typeText("x\ty"));
  await attempt(() => tools.pressKeys(["tab"]));
  const letter = await attempt(() => tools.pressKeys(["s"]));
  check("a single key is refused in a password field", /password/.test(letter.error), letter.error);
  await attempt(() => tools.click(202, 176));
  await sleep(400);
  check(
    "text after Tab goes to the next field, and nothing to the password",
    names.said.trimEnd() === "Ada|Lovelacex\ty|",
    [JSON.stringify(names.said), next.error, last.error, onward.error].filter(Boolean).join(" "),
  );
  names.kill();

  open("zenity", "--password");
  await sleep(1_200);
  await tools.screenshot({ app: "zenity" });
  const secret = await attempt(() => tools.typeText("test"));
  check("a password field is refused", /password fields/.test(secret.error), secret.error);

  await tools.screenshot({ app: "xterm" });
  check("the terminal has a warning", cards.at(-1).sensitive === "commands");
  const typing = attempt(() => tools.typeText("stop ".repeat(2_000)));
  await sleep(700);
  const stoppedAt = Date.now();
  await sessions.abortSession(TASK);
  const stopped = await typing;
  check(
    "stopping ends the typing at once",
    /stopped/.test(stopped.error) && Date.now() - stoppedAt < 300,
    stopped.error,
  );
  await sleep(1_800);
  check("no driver is left after a stop", driversRunning() === 0);
  const asked = cards.length;
  const after = await attempt(() => tools.screenshot({ app: "xterm" }));
  savePicture("terminal", after.result);
  check("the app is asked about again after a stop", cards.length === asked + 1, after.error);
  const later = await attempt(() => tools.wait(1_500));
  check(
    "nothing more is typed after a stop",
    after.result?.imageBase64 === later.result?.imageBase64,
  );
}

async function main() {
  fs.writeFileSync(NOTE, "hello\n");
  open("galculator");
  open("mousepad", NOTE);
  if (!wayland) {
    open("keepassxc");
    open("xterm");
  }
  await sleep(4_000);
  if (!wayland) {
    // Without a compositor a covered window has black parts, and the windows open in any order.
    place("mousepad", 0, 0);
    place("galculator", 900, 0);
    await sleep(500);
  }
  await checkBoth();
  await (wayland ? checkWayland() : checkX11());
  sessions.endSessionIfOwner(TASK);
  await sleep(1_700);
  check("no driver is left after the task", driversRunning() === 0);
}

main()
  .catch((error) => check("the run", false, String(error?.stack ?? error)))
  .finally(() => {
    for (const app of apps) app.kill();
    process.exit(failed > 0 ? 1 : 0);
  });
