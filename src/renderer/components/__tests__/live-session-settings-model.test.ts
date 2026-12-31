import { describe, expect, it } from "vitest";
import type { LiveReadiness } from "../../../shared/live-session";
import {
  buildLiveReadinessRows,
  formatUsd,
  liveStatusLine,
  parseNumberInput,
  shortcutProblem,
  speakRepliesHint,
} from "../VoiceSettings/live-session-settings-model";

const READY: LiveReadiness = {
  enabled: true,
  platformSupported: true,
  microphone: { ok: true },
  screenRecording: { ok: true },
  accessibility: { ok: true },
  realtimeKey: { ok: true },
  realtimePriced: { ok: true },
  deciderKey: { ok: true },
  shortcutRegistered: { ok: true },
  budget: { lifetimeSpentUsd: 1.5, lifetimeCapUsd: 20, blocked: false },
};

describe("buildLiveReadinessRows", () => {
  it("lists every part, all ready", () => {
    const rows = buildLiveReadinessRows(READY, "Control+Shift+L");
    expect(rows.map((row) => row.id)).toEqual([
      "microphone",
      "screenRecording",
      "accessibility",
      "realtimeKey",
      "realtimePriced",
      "deciderKey",
      "shortcut",
      "budget",
    ]);
    expect(rows.every((row) => row.ok && !row.detail && !row.action)).toBe(true);
    expect(rows.find((row) => row.id === "shortcut")?.label).toBe("⌃⇧L shortcut");
    expect(rows.at(-1)?.label).toBe("Spent so far: $1.50 of $20.00");
  });

  it("gives a plain fix, preferring the main process's own hint", () => {
    const rows = buildLiveReadinessRows(
      {
        ...READY,
        microphone: { ok: false },
        screenRecording: { ok: false, hint: "Allow Screen Recording, then reopen CoWork OS." },
        realtimeKey: { ok: false, hint: "Add an OpenAI key in Settings > AI Models." },
        budget: { lifetimeSpentUsd: 20, lifetimeCapUsd: 20, blocked: true },
      },
      "Control+Shift+L",
    );
    const byId = Object.fromEntries(rows.map((row) => [row.id, row]));
    expect(byId.microphone.detail).toMatch(/Microphone/);
    expect(byId.microphone.action).toEqual({
      label: "Open System Settings",
      target: "microphone",
    });
    expect(byId.screenRecording.detail).toBe("Allow Screen Recording, then reopen CoWork OS.");
    expect(byId.screenRecording.action?.target).toBe("screenRecording");
    expect(byId.realtimeKey.detail).toBe("Add an OpenAI key in Settings > AI Models.");
    expect(byId.realtimeKey.action).toBeUndefined();
    expect(byId.budget.ok).toBe(false);
    expect(byId.budget.detail).toMatch(/Raise it/);
  });

  it("leaves out the shortcut while turned off, and says when it isn't macOS", () => {
    const off = buildLiveReadinessRows({ ...READY, enabled: false }, "Control+Shift+L");
    expect(off.some((row) => row.id === "shortcut")).toBe(false);
    const other = buildLiveReadinessRows({ ...READY, platformSupported: false }, "x");
    expect(other).toEqual([
      { id: "platform", ok: false, label: "macOS", detail: "Live session needs macOS." },
    ]);
  });
});

describe("live session settings helpers", () => {
  it("describes a running session", () => {
    expect(liveStatusLine(null)).toBeNull();
    expect(liveStatusLine({ active: false })).toBeNull();
    expect(
      liveStatusLine({ active: true, phase: "listening", target: { appName: "Numbers" } }),
    ).toBe("Live in Numbers · listening");
    expect(liveStatusLine({ active: true, phase: "waiting" })).toBe(
      "Live session · waiting for you",
    );
    expect(liveStatusLine({ active: true, phase: "done", target: { appName: "Calculator" } })).toBe(
      "Live in Calculator · done",
    );
  });

  it("explains Speak replies for the chosen voice model", () => {
    const off = speakRepliesHint({ spokenReplies: false, realtime: { provider: "openai" } });
    expect(off).toMatch(/works without talking/);
    expect(off).not.toMatch(/billed/);
    expect(speakRepliesHint({ spokenReplies: false, realtime: { provider: "gemini" } })).toMatch(
      /still made as audio and billed, just not played/,
    );
    expect(speakRepliesHint({ spokenReplies: false, realtime: { provider: "xai" } })).toMatch(
      /just not played/,
    );
    expect(speakRepliesHint({ spokenReplies: true, realtime: { provider: "openai" } })).toMatch(
      /aloud in the voice above/,
    );
    expect(
      speakRepliesHint({ spokenReplies: true, realtime: { provider: "voice-pipeline" } }),
    ).toMatch(/text-to-speech provider in Settings > Voice/);
  });

  it("explains a shortcut that isn't working", () => {
    expect(shortcutProblem({ state: "registered", accelerator: "Control+Shift+L" })).toBeNull();
    expect(shortcutProblem({ state: "off", accelerator: "Control+Shift+L" })).toBeNull();
    expect(
      shortcutProblem({ state: "in_use", accelerator: "Control+Shift+L", message: "Taken." }),
    ).toBe("Taken.");
    expect(shortcutProblem({ state: "invalid", accelerator: "x" })).toBeTruthy();
  });

  it("reads numbers people type", () => {
    expect(parseNumberInput("2")).toBe(2);
    expect(parseNumberInput(" $2.50 ")).toBe(2.5);
    expect(parseNumberInput("1,200")).toBe(1200);
    expect(parseNumberInput(".5")).toBe(0.5);
    expect(parseNumberInput("")).toBeNull();
    expect(parseNumberInput("two")).toBeNull();
    expect(parseNumberInput("1e9")).toBeNull();
    expect(parseNumberInput("Infinity")).toBeNull();
    expect(formatUsd(3)).toBe("$3.00");
    expect(formatUsd(Number.NaN)).toBe("$0.00");
  });
});
