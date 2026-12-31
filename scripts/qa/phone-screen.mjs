// node scripts/qa/drive-desktop.mjs scripts/qa/phone-screen.mjs --theme=calm --shots=/tmp/cowork-phone-screen
//
// Opens the phone screen beside a session with phones that are not there: chooses one, sees its
// picture change after a tap, types on it, puts a picture into the message box, unplugs it, starts
// and turns off an emulator and (on a Mac) a simulator, and checks after every way of leaving that
// no process is left. Every tool is answered inside the disposable app and never started.
//
// With a phone's id it measures a real one instead, and changes what is on its screen:
//   COWORK_QA_PHONE=simulator:<UDID> node scripts/qa/drive-desktop.mjs scripts/qa/phone-screen.mjs
//   COWORK_QA_PHONE=phone:<serial>   (or emulator:<name>), for a phone that is on already
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

// drive-desktop.mjs gives the app a throwaway home folder after it has loaded this file.
const REAL_HOME = os.homedir();
const REAL_PHONE = process.env.COWORK_QA_PHONE;
const MAC = process.platform === "darwin";
// Two pictures of 240x480: a blue one that stands alone, and a green one that needs it.
const RECORDING = fs.readFileSync(new URL("fixtures/phone-screen.h264", import.meta.url));
const BLUE = [32, 80, 208];
const GREEN = [32, 160, 96];
const ORANGE = [224, 128, 32];

export default async function run(context) {
  if (REAL_PHONE) return measure(context);
  const { page, app, profile, model, relaunch, shot } = context;
  const pictures = process.argv.some((argument) => argument.startsWith("--shots"));
  const see = (name) => (pictures ? shot(name) : undefined);

  const tools = await standIn(app, profile);
  // The app asked for the tools once, before they were there.
  await page.reload();
  const panel = page.locator(".phone-screen-panel");
  const screen = panel.getByRole("textbox", { name: /^Screen of/ });
  const button = (name) => panel.getByRole("button", { name, exact: true });

  await openFromSessionMenu(page);
  await panel.getByText("Choose a phone").waitFor();
  const listed = await panel.locator(".phone-screen-chooser li").allInnerTexts();
  assert.deepEqual(
    listed.map((text) => text.split("\n").filter(Boolean)),
    [
      ["Kitchen phone", "Android 14", "On"],
      ["Android phone", "Android", "Not allowed yet"],
      ...(MAC ? [["iPhone 99", "iOS 99.0 simulator", "Start"]] : []),
      ["Test tablet", "Android emulator", "Start"],
    ],
  );
  await see("1-list");

  // A phone that is on: its picture, a tap, and text that would mean something to a shell.
  await panel.getByRole("button", { name: /Kitchen phone/ }).click();
  await shows(page, BLUE);
  await page.waitForFunction(() => document.activeElement?.closest(".phone-screen-glass"));
  await tools.take();
  const box = await screen.boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 4);
  await shows(page, GREEN);
  assert.deepEqual(await tools.take(), [
    "input motionevent DOWN 540 540",
    "input motionevent UP 540 540",
  ]);
  await see("2-phone");
  await page.keyboard.insertText("it's $(reboot); 5 %s");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await eventually(async () => {
    assert.deepEqual(await tools.seen(), [
      "input text 'it'\\''s $(reboot); 5 %'",
      "input text 's'",
      "input keyevent 66",
      "input keyevent 111",
    ]);
  });
  await tools.take();
  await page.keyboard.insertText("Grüße");
  await panel.getByText("Android can't take these characters from a computer: üß").waitFor();
  await see("3-notice");
  await page.keyboard.press("Tab");
  assert(!(await page.evaluate(() => document.activeElement?.closest(".phone-screen-glass"))));
  for (const [name, key] of [
    ["Home", 3],
    ["Back", 4],
    ["Recent apps", 187],
  ]) {
    await tools.take();
    await button(name).click();
    await eventually(async () => assert.deepEqual(await tools.seen(), [`input keyevent ${key}`]));
  }
  // A real phone's settings stay as they are, and it is never turned off from here.
  assert.equal(await button("Turn").count(), 0);
  await button("More").click();
  assert.deepEqual(await panel.getByRole("menuitem").allInnerTexts(), ["Lock"]);
  await page.keyboard.press("Escape");

  await button("Add picture to message").click();
  await page
    .getByRole("button", { name: "Remove Kitchen phone.png" })
    .waitFor({ state: "attached" });
  await page.waitForFunction(() => document.activeElement?.matches(".input-field"));
  assert.equal(model.requests.length, 0);
  await see("4-picture-in-message");

  // Without the cable, and with it again.
  await tools.set({ plugged: false });
  await panel.getByText("Kitchen phone is not connected").waitFor();
  await see("5-unplugged");
  await nothingRuns(tools);
  await tools.set({ plugged: true, allowed: false });
  await panel.getByText("Allow USB debugging on the phone").waitFor();
  await see("6-not-allowed");
  await tools.set({ allowed: true });
  await shows(page, BLUE);

  // A window that nobody sees needs no picture.
  await visibility(page, "hidden");
  await nothingRuns(tools);
  await visibility(page, "visible");
  await panel.locator(".phone-screen-stage[data-state=live]").waitFor();
  await eventually(async () => assert((await tools.running()).length > 0));

  // Loading the window again closes the view, and the phone of this project comes back.
  await page.reload();
  await nothingRuns(tools);
  await openFromMoreMenu(page);
  await shows(page, BLUE);

  // An emulator that is off.
  await tools.set({ slow: true });
  await choose(panel, page, "Test tablet");
  await panel.getByText("Starting Test tablet…").waitFor();
  await see("7-starting");
  await tools.set({ slow: false });
  await shows(page, BLUE);
  await button("Turn").click();
  await eventually(async () =>
    assert((await tools.seen()).some((one) => one.includes("user_rotation 1"))),
  );
  await button("More").click();
  await panel.getByRole("menuitem", { name: "Turn off" }).click();
  await panel.getByText("Test tablet is off").waitFor();
  await see("8-off");
  await nothingRuns(tools);
  await panel.getByRole("button", { name: "Start" }).click();
  await shows(page, BLUE);

  if (MAC) {
    await choose(panel, page, "iPhone 99");
    await shows(page, ORANGE);
    assert.equal(await button("Back").count(), 0);
    await tools.take();
    const glass = await screen.boundingBox();
    await page.mouse.click(glass.x + glass.width / 2, glass.y + glass.height / 4);
    await page.keyboard.insertText("aB");
    await eventually(async () => {
      const orders = (await tools.seen()).map((one) => JSON.parse(one));
      assert.deepEqual(orders.slice(-1), [
        {
          do: "keys",
          keys: [
            [4, 0],
            [5, 2],
          ],
        },
      ]);
      const [down, up] = orders.filter((order) => order.do === "touch");
      assert.deepEqual([down.phase, up.phase], ["down", "up"]);
      assert(Math.abs(down.points[0][1] - 0.25) < 0.01, `tapped at ${down.points[0]}`);
    });
    await see("9-simulator");
    await button("Turn").click();
    await page.waitForFunction(() => {
      const canvas = document.querySelector(".phone-screen-glass canvas");
      return canvas.width > canvas.height;
    });
    await see("10-turned");
    await tools.set({ unsupported: true });
    await panel.getByText("This Xcode version is not supported").waitFor();
    await see("11-unsupported");
    await nothingRuns(tools);
    await tools.set({ unsupported: false });
    await panel.getByRole("button", { name: "Try again" }).click();
    await shows(page, ORANGE);
  }

  await button("Close phone screen").click();
  await panel.waitFor({ state: "detached" });
  await nothingRuns(tools);
  await page.waitForFunction(() => {
    const { activeElement } = document;
    return activeElement !== document.body && !!activeElement?.closest("button, textarea");
  });

  // Quitting turns off what CoWork started, and only that.
  const log = path.join(profile, "phone-tools.log");
  fs.writeFileSync(log, "");
  await relaunch({
    whileClosed: () => {
      const last = fs.readFileSync(log, "utf8").split("\n").filter(Boolean);
      const off = last.filter((line) => /emu kill|shutdown/.test(line));
      assert.equal(off.length, MAC ? 2 : 1, last.join("\n"));
      assert.match(off.join("\n"), /-s emulator-5554 emu kill/);
      if (MAC) assert.match(off.join("\n"), /shutdown 99999999-/);
    },
  });
  console.log("Phone screen passed");
}

async function openFromSessionMenu(page) {
  await page.locator("[data-task-id]").first().click();
  await page.locator(".main-header-task-menu-btn").click();
  const items = await page.locator(".main-header-task-menu [role=menuitem]").allInnerTexts();
  assert.equal(items.indexOf("Open phone screen"), items.indexOf("Open browser") + 1);
  await page.getByRole("menuitem", { name: "Open phone screen" }).click();
}

async function openFromMoreMenu(page) {
  await page.locator("[data-task-id]").first().click();
  await page.locator(".main-header-task-menu-btn").waitFor();
  await page.locator(".title-bar-more-btn").click();
  await page.getByRole("menuitem", { name: "Open phone screen" }).click();
}

async function choose(panel, page, name) {
  await panel.getByRole("button", { name: /Choose another phone$/ }).click();
  await page.getByRole("menuitemradio", { name: new RegExp(name) }).click();
}

/** Waits until the middle of the phone's picture has this color, more or less. */
const shows = (page, color) =>
  page.waitForFunction((wanted) => {
    const canvas = document.querySelector(".phone-screen-stage[data-state=live] canvas");
    if (!canvas?.width) return false;
    const { data } = canvas
      .getContext("2d")
      .getImageData(canvas.width / 2, canvas.height / 2, 1, 1);
    return wanted.every((value, index) => Math.abs(value - data[index]) < 24);
  }, color);

async function eventually(check) {
  for (let i = 0; ; i += 1) {
    try {
      return await check();
    } catch (error) {
      if (i === 100) throw error;
      await delay(100);
    }
  }
}

const nothingRuns = (tools) =>
  eventually(async () => assert.deepEqual(await tools.running(), [], "still running"));

const visibility = (page, state) =>
  page.evaluate((value) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);

/** Puts tools that are not there into the disposable home, and answers for them in the app. */
async function standIn(app, profile) {
  const home = path.join(profile, "home");
  const exe = process.platform === "win32" ? ".exe" : "";
  const sdk = path.join(home, "sdk");
  const xcode = path.join(home, "Xcode.app/Contents/Developer");
  for (const file of [
    path.join(sdk, `platform-tools/adb${exe}`),
    path.join(sdk, `emulator/emulator${exe}`),
    path.join(xcode, "usr/bin/simctl"),
  ]) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "", { mode: 0o755 });
  }
  await app.evaluate(
    ({ nativeImage }, { sdk, xcode, log, recording, orange }) => {
      const { EventEmitter } = process.getBuiltinModule("events");
      const { PassThrough } = process.getBuiltinModule("stream");
      const disk = process.getBuiltinModule("fs");
      const child = process.getBuiltinModule("child_process");
      const { spawn } = child;
      process.env.ANDROID_HOME = sdk;
      const video = Buffer.from(recording, "base64");
      const second = video.indexOf(Buffer.from([0, 0, 1, 0x41]));
      // The start code of the second picture may have a zero more in front.
      const cut = video[second - 1] === 0 ? second - 1 : second;
      const picture = (width, height) => {
        const [red, green, blue] = orange;
        const pixels = Buffer.alloc(width * height * 4);
        for (let at = 0; at < pixels.length; at += 4) pixels.set([blue, green, red, 255], at);
        return nativeImage.createFromBitmap(pixels, { width, height });
      };
      const UDID = "99999999-9999-9999-9999-999999999999";
      const qa = {
        plugged: true,
        allowed: true,
        emulator: false,
        simulator: false,
        slow: false,
        unsupported: false,
        orientation: 1,
        orders: [],
        children: new Set(),
      };
      globalThis.__phoneQa = qa;

      class Child extends EventEmitter {
        constructor(file, args) {
          super();
          this.words = [file, ...args].join(" ");
          this.pid = 999_999_999;
          this.exitCode = null;
          this.signalCode = null;
          this.stdin = new PassThrough();
          this.stdout = new PassThrough();
          this.stderr = new PassThrough();
          this.unref = () => {};
          qa.children.add(this);
        }
        end(code) {
          if (!qa.children.delete(this)) return;
          this.exitCode = code;
          this.stdout.end();
          setImmediate(() => {
            this.emit("exit", code, null);
            this.emit("close", code, null);
          });
        }
        kill() {
          this.signalCode = "SIGKILL";
          this.end(null);
          return true;
        }
        /** Prints an answer and ends. */
        say(text) {
          this.stdout.write(text);
          setImmediate(() => this.end(0));
          return this;
        }
      }

      const about = (serial) =>
        serial === "PHONE1" ? "14\n\n\nKitchen phone\n" : "16\nTest_tablet\n\nsdk\n";
      const shell = (one, serial) => {
        const answer = (command) => {
          if (command.includes("grep -c motionevent"))
            return "1\n1\n  cur=1080x2160 app=1080x2000\n";
          if (command.startsWith("dumpsys")) return "  cur=1080x2160\n";
          if (command.startsWith("settings get")) return "1\n0\n";
          if (command !== "input keyevent 224") qa.orders.push(command);
          // The first touch changes what is on the screen.
          if (command.includes("motionevent UP"))
            for (const other of qa.children)
              if (other.recordingOf === serial) other.stdout.write(video.subarray(cut));
          return "";
        };
        one.stdin.on("data", (chunk) => {
          const [, command, mark] = /^([\s\S]*)\necho (\S+)\n$/.exec(chunk.toString());
          setTimeout(() => one.stdout.write(`${answer(command)}${mark}\n`), 5);
        });
        return one;
      };
      const adb = (one, args) => {
        if (args[0] === "devices")
          return one.say(
            [
              "List of devices attached",
              ...(qa.plugged ? [`PHONE1 ${qa.allowed ? "device" : "unauthorized"} usb:1`] : []),
              "PHONE2 unauthorized usb:2",
              ...(qa.emulator ? ["emulator-5554 device"] : []),
              "",
            ].join("\n"),
          );
        const [, serial, what, ...rest] = args;
        if (what === "emu") {
          qa.emulator = false;
          for (const other of qa.children)
            if (other.words.includes("-avd") || other.words.includes(`-s ${serial} `))
              if (other !== one) other.end(0);
          return one.say("OK\n");
        }
        if (what === "exec-out") return one.say(picture(1080, 2160).toPNG());
        if (rest.includes("sys.boot_completed")) return one.say(qa.slow ? "\n" : "1\n");
        if (rest[0]?.startsWith("getprop ro.build")) return one.say(about(serial));
        if (rest.length > 1) {
          one.recordingOf = serial;
          setTimeout(() => one.stdout.write(video.subarray(0, cut)), 20);
          return one;
        }
        return shell(one, serial);
      };
      const simulator = (one, args) => {
        if (args[0] === "list") {
          const state = qa.simulator ? "Booted" : "Shutdown";
          const device = { udid: UDID, name: "iPhone 99", state, isAvailable: true };
          return one.say(
            JSON.stringify({
              devices: { "com.apple.CoreSimulator.SimRuntime.iOS-99-0": [device] },
            }),
          );
        }
        if (args[0] === "boot") qa.simulator = true;
        if (args[0] === "shutdown") qa.simulator = false;
        return one.say("");
      };
      const viewer = (one) => {
        const send = (kind, content) => {
          const body = Buffer.concat([Buffer.from(kind), content]);
          const length = Buffer.alloc(4);
          length.writeUInt32BE(body.length);
          one.stdout.write(Buffer.concat([length, body]));
        };
        const show = () =>
          send("f", Buffer.concat([Buffer.from([qa.orientation]), picture(600, 1300).toJPEG(90)]));
        one.fail = () =>
          send(
            "e",
            Buffer.from(
              '{"event":"error","code":"unsupported","message":"SimDeviceScreen is missing"}',
            ),
          );
        setTimeout(() => (qa.unsupported ? one.fail() : show()), 20);
        one.stdin.on("data", (chunk) => {
          for (const line of chunk.toString().split("\n").filter(Boolean)) {
            const order = JSON.parse(line);
            if (order.do === "frame" || order.do === "size") continue;
            qa.orders.push(line);
            if (order.do !== "turn") continue;
            qa.orientation = qa.orientation === 1 ? 4 : 1;
            show();
          }
        });
        return one;
      };

      child.spawn = (file, args, options) => {
        const name = file
          .split(/[\\/]/)
          .pop()
          .replace(/\.exe$/, "");
        const known = [
          "adb",
          "emulator",
          "simctl",
          "xcode-select",
          "xcrun",
          "ios-simulator-bridge",
        ];
        if (!known.includes(name)) return spawn.call(child, file, args, options);
        const one = new Child(name, args);
        disk.appendFileSync(log, `${one.words.replaceAll("\n", " ")}\n`);
        if (name === "adb") return adb(one, args);
        if (name === "simctl") return simulator(one, args);
        if (name === "xcode-select") return one.say(`${xcode}\n`);
        if (name === "xcrun") {
          disk.writeFileSync(args[args.indexOf("-o") + 1], "");
          return one.say("");
        }
        if (name === "ios-simulator-bridge") return viewer(one);
        if (args[0] === "-list-avds") return one.say("Test_tablet\n");
        qa.emulator = true;
        return one;
      };
    },
    {
      sdk,
      xcode,
      log: path.join(profile, "phone-tools.log"),
      recording: RECORDING.toString("base64"),
      orange: ORANGE,
    },
  );
  return {
    /** What reached a phone since the last `take`. */
    seen: () => app.evaluate(() => globalThis.__phoneQa.orders.slice()),
    take: () => app.evaluate(() => globalThis.__phoneQa.orders.splice(0)),
    /** The processes that show a phone; an emulator itself runs until it is turned off. */
    running: () =>
      app.evaluate(() =>
        [...globalThis.__phoneQa.children]
          .map((one) => one.words)
          .filter((one) => !/-avd/.test(one)),
      ),
    set: (change) =>
      app.evaluate((_electron, next) => {
        const qa = Object.assign(globalThis.__phoneQa, next);
        for (const one of qa.children) {
          if (next.plugged === false && one.words.includes("-s PHONE1 ")) one.end(1);
          if (next.unsupported) one.fail?.();
        }
      }, change),
  };
}

/** Uses and measures a real phone. Everything it prints is about this computer and this phone. */
async function measure({ page, app }) {
  await app.evaluate((_electron, home) => {
    // simctl keeps its phones in the person's home folder.
    process.env.HOME = home;
  }, REAL_HOME);
  await page.reload();
  await openFromSessionMenu(page);
  const panel = page.locator(".phone-screen-panel");
  const { devices } = await page.evaluate(() => window.electronAPI.phoneScreen.list());
  const device = devices.find(({ id }) => id === REAL_PHONE);
  assert(device?.state === "on", `${REAL_PHONE} is not on. Found: ${devices.map(({ id }) => id)}`);
  // Counts every picture as it is drawn.
  await page.evaluate(() => {
    const draw = CanvasRenderingContext2D.prototype.drawImage;
    window.__drawn = [];
    CanvasRenderingContext2D.prototype.drawImage = function drawImage(...args) {
      if (this.canvas.closest(".phone-screen-glass")) window.__drawn.push(performance.now());
      return draw.apply(this, args);
    };
  });
  const chosen = Date.now();
  await panel
    .getByRole("button", { name: new RegExp(`^${device.name}`) })
    .first()
    .click();
  await panel.locator(".phone-screen-stage[data-state=live] [data-ready]").waitFor();
  console.log(`First picture after ${Date.now() - chosen} ms`);
  const child = app.process().pid;
  const box = await panel.locator(".phone-screen-glass").boundingBox();
  const at = (x, y) => [box.x + box.width * x, box.y + box.height * y];
  const drawn = () => page.evaluate(() => window.__drawn.splice(0));

  /** The CPU time of the app's processes and of the tools it started, in seconds. */
  const cpu = async () => {
    const metrics = await app.evaluate(({ app: electron }) =>
      electron.getAppMetrics().map(({ pid, type }) => ({ pid, type })),
    );
    const names = new Map(metrics.map(({ pid, type }) => [pid, type]));
    const table = execFileSync("ps", ["-Ao", "pid=,ppid=,rss=,time=,comm="], { encoding: "utf8" });
    const rows = table.split("\n").flatMap((line) => {
      const [, pid, parent, rss, time, command] =
        /^\s*(\d+)\s+(\d+)\s+(\d+)\s+([\d:.-]+)\s+(.*)$/.exec(line) ?? [];
      if (!pid) return [];
      const seconds = time.split(":").reduce((sum, part) => sum * 60 + Number(part), 0);
      const tool = Number(parent) === child && /adb|simulator-bridge/.test(command);
      const name = names.get(Number(pid)) ?? (tool ? path.basename(command) : undefined);
      return name ? [{ name, seconds, mb: Number(rss) / 1024 }] : [];
    });
    const sums = {};
    for (const { name, seconds, mb } of rows) {
      sums[name] ??= { seconds: 0, mb: 0 };
      sums[name].seconds += seconds;
      sums[name].mb += mb;
    }
    return sums;
  };
  const during = async (name, action) => {
    const before = await cpu();
    await drawn();
    const from = Date.now();
    await action();
    const seconds = (Date.now() - from) / 1000;
    const after = await cpu();
    const pictures = (await drawn()).length;
    const used = Object.entries(after).map(([key, { seconds: total, mb }]) => {
      const percent = ((total - (before[key]?.seconds ?? 0)) / seconds) * 100;
      return `${key} ${percent.toFixed(1)}% ${mb.toFixed(0)} MB`;
    });
    console.log(`${name}: ${(pictures / seconds).toFixed(1)} pictures/s; ${used.join(", ")}`);
  };

  await delay(2_000);
  await during("Still for 10 s", () => delay(10_000));
  if (process.env.COWORK_QA_LOOK_ONLY !== "1") {
    await page.mouse.move(...at(0.5, 0.5));
    await during("Scrolling for 10 s", async () => {
      for (const until = Date.now() + 10_000; Date.now() < until;) {
        const down = Math.floor(Date.now() / 1500) % 2;
        await page.mouse.wheel(0, down ? 40 : -40);
        await delay(16);
      }
    });
    await delay(1_500);
    const waits = [];
    for (let i = 0; i < 10; i += 1) {
      await panel.getByRole("button", { name: "Home", exact: true }).click();
      await delay(1_500);
      await drawn();
      // From one page of the home screen to the next, where every move shows.
      const start = await page.evaluate(() => performance.now());
      await page.mouse.move(...at(i % 2 ? 0.3 : 0.7, 0.5));
      await page.mouse.down();
      await page.mouse.move(...at(i % 2 ? 0.7 : 0.3, 0.5), { steps: 4 });
      await page.mouse.up();
      await delay(700);
      const [first] = await drawn();
      if (first) waits.push(first - start);
    }
    waits.sort((a, b) => a - b);
    const middle = waits[Math.floor(waits.length / 2)];
    console.log(
      `Press to a changed picture: ${middle?.toFixed(0)} ms in the middle, ${waits.at(-1)?.toFixed(0)} ms at most, ${waits.length} of 10 seen`,
    );
  }
  await during("Then still for 45 s", () => delay(45_000));
  await panel.getByRole("button", { name: "Close phone screen" }).click();
  await delay(1_000);
  const left = Object.keys(await cpu()).filter((name) => /adb|bridge/.test(name));
  assert.deepEqual(left, [], "still running after closing");
  console.log("Nothing is left running after closing");
}
