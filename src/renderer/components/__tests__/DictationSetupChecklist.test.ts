import { describe, expect, it, vi } from "vitest";
import type { DictationSetupStatus } from "../../../shared/types";
import { buildDictationChecklist } from "../DictationSetupChecklist";

const ready: DictationSetupStatus = {
  supported: true,
  enabled: true,
  shortcutRegistered: true,
  transcriptionReady: true,
  microphone: "granted",
  accessibility: true,
};

describe("voice task setup checklist", () => {
  it("leaves out Accessibility and checks the voice task shortcut", () => {
    const rows = buildDictationChecklist(
      {
        ...ready,
        accessibility: false,
        voiceTask: { enabled: true, shortcutRegistered: false },
      },
      { allowMicrophone: vi.fn(), openSettings: vi.fn() },
      "voice_task",
    );
    expect(rows.map((row) => row.id)).toEqual(["transcription", "microphone", "shortcut"]);
    expect(rows.at(-1)).toMatchObject({ ok: false, label: "⌃⇧Return shortcut" });
  });

  it("skips the shortcut row while the setting is off", () => {
    const rows = buildDictationChecklist(
      ready,
      { allowMicrophone: vi.fn(), openSettings: vi.fn() },
      "voice_task",
    );
    expect(rows.map((row) => row.id)).toEqual(["transcription", "microphone"]);
  });
});

describe("dictation setup checklist", () => {
  it("shows every part as ready when nothing is missing", () => {
    const rows = buildDictationChecklist(ready, {
      allowMicrophone: vi.fn(),
      openSettings: vi.fn(),
    });
    expect(rows.map((row) => row.id)).toEqual([
      "transcription",
      "microphone",
      "accessibility",
      "shortcut",
    ]);
    expect(rows.every((row) => row.ok && !row.action)).toBe(true);
  });

  it("offers the right fix for each missing part", async () => {
    const allowMicrophone = vi.fn();
    const openSettings = vi.fn();
    const rows = buildDictationChecklist(
      {
        ...ready,
        transcriptionReady: false,
        microphone: "not-determined",
        accessibility: false,
        shortcutRegistered: false,
      },
      { allowMicrophone, openSettings },
    );
    const byId = new Map(rows.map((row) => [row.id, row]));
    expect(byId.get("transcription")?.detail).toContain("Settings > Voice");
    expect(byId.get("microphone")?.action?.label).toBe("Allow");
    await byId.get("microphone")?.action?.run();
    expect(allowMicrophone).toHaveBeenCalled();
    await byId.get("accessibility")?.action?.run();
    expect(openSettings).toHaveBeenCalledWith("accessibility");
    expect(byId.get("shortcut")?.detail).toContain("Another app");
  });

  it("sends a refused microphone to System Settings and leaves the shortcut out when off", async () => {
    const openSettings = vi.fn();
    const rows = buildDictationChecklist(
      { ...ready, enabled: false, microphone: "denied" },
      { allowMicrophone: vi.fn(), openSettings },
    );
    expect(rows.some((row) => row.id === "shortcut")).toBe(false);
    const microphone = rows.find((row) => row.id === "microphone");
    expect(microphone?.action?.label).toBe("Open System Settings");
    await microphone?.action?.run();
    expect(openSettings).toHaveBeenCalledWith("microphone");
  });
});
