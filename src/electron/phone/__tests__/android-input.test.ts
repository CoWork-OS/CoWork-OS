import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import type { PhonePoint } from "../../../shared/phone-screen";
import { AndroidInput } from "../android-input";
import { androidTyping, TYPED_AT_ONCE } from "../android-text";

describe("text for Android", () => {
  const typed = (text: string) => androidTyping(text).commands;

  it("is one quoted argument, whatever is in it", () => {
    expect(typed("it's")).toEqual(["input text 'it'\\''s'"]);
    expect(typed('$(reboot); "a" `b` | c > d & e')).toEqual([
      `input text '$(reboot); "a" \`b\` | c > d & e'`,
    ]);
  });

  // The phone's shell follows the same quoting rules as this one.
  it.runIf(process.platform !== "win32")("comes out of a shell as it went in", () => {
    for (const text of [
      `a'b "c" $(id) ; %s 100%`,
      "`id` \\ && | < > ~ * ? # ! { } [ ] $HOME end",
      "%%s%s '%s' \\'",
      "''",
      "-rf --help",
      "x".repeat(TYPED_AT_ONCE * 2 + 3),
    ]) {
      const script = typed(text)
        .map((command) => command.replace(/^input text /, "printf %s "))
        .join("\n");
      expect(execFileSync("/bin/sh", ["-c", script], { encoding: "utf8" })).toBe(text);
    }
  });

  it("never sends the two characters that Android reads as a space together", () => {
    const commands = typed("50%s off %s");
    expect(commands).toEqual(["input text '50%'", "input text 's off %'", "input text 's'"]);
  });

  it("presses Enter for a new line and leaves out what it can't type", () => {
    expect(androidTyping("one\r\ntwo\n")).toEqual({
      commands: ["input text 'one'", "input keyevent 66", "input text 'two'", "input keyevent 66"],
      skipped: "",
    });
    expect(androidTyping("Grüße, 日日!\x07")).toEqual({
      commands: ["input text 'Gre, !'"],
      skipped: "üß日\x07",
    });
    expect(androidTyping("日")).toEqual({ commands: [], skipped: "日" });
  });
});

/** A shell that runs a command only when the test says so. */
function slowShell() {
  const waiting: Array<() => void> = [];
  const ran: string[] = [];
  return {
    ran,
    run: (command: string | (() => string)) =>
      new Promise<string>((resolve) => {
        waiting.push(() => {
          ran.push(typeof command === "string" ? command : command());
          resolve("");
        });
      }),
    finish: () => {
      while (waiting.length) waiting.shift()!();
      return ran.splice(0);
    },
    next: () => waiting.shift()!(),
  };
}
const size = { width: 1080, height: 2220 };
const touch = (phase: "down" | "move" | "up", ...point: PhonePoint) =>
  ({ kind: "touch", phase, points: [point] }) as const;

describe("fingers and keys on Android", () => {
  it("sends one move for all that came while the phone was busy", () => {
    const shell = slowShell();
    const input = new AndroidInput(shell, () => size, true);
    void input.send(touch("down", 0.5, 0.5));
    for (let y = 0.5; y > 0.1; y -= 0.1) void input.send(touch("move", 0.5, y));
    void input.send(touch("up", 0.5, 0.1));
    void input.send(touch("down", 0, 1));
    expect(shell.finish()).toEqual([
      "input motionevent DOWN 540 1110",
      expect.stringMatching(/^input motionevent MOVE 540 (2[2-9]\d|4[34]\d)$/),
      "input motionevent UP 540 222",
      "input motionevent DOWN 0 2219",
    ]);
  });

  it("taps, holds and swipes when the finger lifts, on phones without single finger events", () => {
    const shell = slowShell();
    let now = 0;
    const input = new AndroidInput(
      shell,
      () => size,
      false,
      () => now,
    );
    const gesture = (time: number, to: PhonePoint) => {
      void input.send(touch("down", 0.5, 0.5));
      void input.send(touch("move", ...to));
      now += time;
      void input.send(touch("up", ...to));
      return shell.finish();
    };
    expect(gesture(90, [0.5, 0.5])).toEqual(["input tap 540 1110"]);
    expect(gesture(900, [0.501, 0.5])).toEqual(["input swipe 540 1110 540 1110 900"]);
    expect(gesture(20, [0.5, 0.25])).toEqual(["input swipe 540 1110 540 555 80"]);
    void input.send(touch("up", 0.5, 0.5));
    expect(shell.finish()).toEqual([]);
  });

  it("types letters that came meanwhile together, and keeps the order with other keys", async () => {
    const shell = slowShell();
    const input = new AndroidInput(shell, () => size, true);
    for (const letter of "hello") void input.send({ kind: "text", text: letter });
    void input.send({ kind: "key", key: "enter" });
    expect(await input.send({ kind: "text", text: "ü" })).toEqual({ skipped: "ü" });
    void input.send({ kind: "text", text: "x" });
    shell.next();
    // The first text was taken, so this one waits for its own turn.
    void input.send({ kind: "text", text: "y" });
    void input.send({ kind: "button", button: "home" });
    expect(shell.finish()).toEqual([
      "input text 'hello'",
      "input keyevent 66",
      "input text 'xy'",
      "input keyevent 3",
    ]);
  });

  it("splits what was typed together so that it never makes a space of percent s", () => {
    const shell = slowShell();
    const input = new AndroidInput(shell, () => size, true);
    void input.send({ kind: "text", text: "%" });
    void input.send({ kind: "text", text: "s" });
    expect(shell.finish()).toEqual(["input text '%'\ninput text 's'"]);
  });
});
