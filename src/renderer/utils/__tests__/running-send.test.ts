import { describe, expect, it } from "vitest";
import {
  isAlternateSendChord,
  isBackgroundSendChord,
  isRunningSendMode,
  isSteeringJump,
  runningSendPlaceholder,
  runningSendHint,
  shouldWaitForTurn,
} from "../running-send";

describe("runningSendHint", () => {
  it("keeps the active default first and only offers background sessions where supported", () => {
    expect(runningSendHint("steer", true, true)).toBe(
      "Steer next step ↵  ·  Queue after run ⌘↵  ·  New session ⌘⇧↵",
    );
    expect(runningSendHint("queue", false)).toBe(
      "Queue after run ↵  ·  Steer next step Ctrl+Enter",
    );
  });
});

const enter = (mods: Partial<Record<"metaKey" | "ctrlKey" | "altKey" | "shiftKey", boolean>>) => ({
  key: "Enter",
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});

describe("isAlternateSendChord", () => {
  it("is Cmd+Enter on macOS and Ctrl+Enter elsewhere", () => {
    expect(isAlternateSendChord(enter({ metaKey: true }), true)).toBe(true);
    expect(isAlternateSendChord(enter({ ctrlKey: true }), true)).toBe(false);
    expect(isAlternateSendChord(enter({ ctrlKey: true }), false)).toBe(true);
    expect(isAlternateSendChord(enter({ metaKey: true }), false)).toBe(false);
  });

  it("ignores plain Enter, Shift, Alt and other keys", () => {
    expect(isAlternateSendChord(enter({}), true)).toBe(false);
    expect(isAlternateSendChord(enter({ metaKey: true, shiftKey: true }), true)).toBe(false);
    expect(isAlternateSendChord(enter({ metaKey: true, altKey: true }), true)).toBe(false);
    expect(isAlternateSendChord({ ...enter({ metaKey: true }), key: "k" }, true)).toBe(false);
  });
});

describe("returning to steering controls", () => {
  it("uses only plain Up from an empty composer and never takes movement keys from a draft", () => {
    const up = { ...enter({}), key: "ArrowUp" };
    expect(isSteeringJump(up, "")).toBe(true);
    for (const draft of [" ", "a draft", "\n"]) expect(isSteeringJump(up, draft)).toBe(false);
    for (const key of ["shiftKey", "ctrlKey", "metaKey", "altKey"])
      expect(isSteeringJump({ ...up, [key]: true }, "")).toBe(false);
    expect(isSteeringJump(enter({}), "")).toBe(false);
  });
});

describe("isBackgroundSendChord", () => {
  it("is Cmd+Shift+Enter on macOS and Ctrl+Shift+Enter elsewhere", () => {
    expect(isBackgroundSendChord(enter({ metaKey: true, shiftKey: true }), true)).toBe(true);
    expect(isBackgroundSendChord(enter({ ctrlKey: true, shiftKey: true }), false)).toBe(true);
    expect(isBackgroundSendChord(enter({ ctrlKey: true, shiftKey: true }), true)).toBe(false);
    expect(isBackgroundSendChord(enter({ metaKey: true, shiftKey: true }), false)).toBe(false);
  });

  it("leaves Shift+Enter (new line), Cmd+Enter and Alt chords alone", () => {
    expect(isBackgroundSendChord(enter({ shiftKey: true }), true)).toBe(false);
    expect(isBackgroundSendChord(enter({ metaKey: true }), true)).toBe(false);
    expect(
      isBackgroundSendChord(enter({ metaKey: true, shiftKey: true, altKey: true }), true),
    ).toBe(false);
    expect(
      isBackgroundSendChord({ ...enter({ metaKey: true, shiftKey: true }), key: "k" }, true),
    ).toBe(false);
  });
});

describe("shouldWaitForTurn", () => {
  it("never waits when the agent is idle", () => {
    expect(shouldWaitForTurn({ working: false, mode: "queue", alternate: false })).toBe(false);
    expect(shouldWaitForTurn({ working: false, mode: "steer", alternate: true })).toBe(false);
  });

  it("follows the setting, and the alternate chord flips it", () => {
    expect(shouldWaitForTurn({ working: true, mode: "steer", alternate: false })).toBe(false);
    expect(shouldWaitForTurn({ working: true, mode: "steer", alternate: true })).toBe(true);
    expect(shouldWaitForTurn({ working: true, mode: "queue", alternate: false })).toBe(true);
    expect(shouldWaitForTurn({ working: true, mode: "queue", alternate: true })).toBe(false);
  });
});

describe("isRunningSendMode", () => {
  it("accepts only the two modes", () => {
    expect(isRunningSendMode("steer")).toBe(true);
    expect(isRunningSendMode("queue")).toBe(true);
    expect(isRunningSendMode("later")).toBe(false);
    expect(isRunningSendMode(undefined)).toBe(false);
  });
});

describe("runningSendPlaceholder", () => {
  it("names the default and alternate actions in keyboard order", () => {
    const base = { mode: "steer", isMac: true } as const;
    expect(runningSendPlaceholder(base)).toBe("Steer ↵ · Queue ⌘↵");
    expect(runningSendPlaceholder({ ...base, isMac: false })).toBe("Steer ↵ · Queue Ctrl+Enter");
    expect(runningSendPlaceholder({ ...base, mode: "queue" })).toBe("Queue ↵ · Steer ⌘↵");
  });
});
