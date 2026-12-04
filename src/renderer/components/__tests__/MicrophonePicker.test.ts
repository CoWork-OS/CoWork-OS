import { describe, expect, it } from "vitest";
import { microphonePickerOptions } from "../MicrophonePicker/MicrophonePicker";

describe("microphone picker options", () => {
  it("offers the system default first, then each connected microphone", () => {
    expect(microphonePickerOptions(["MacBook Pro Microphone", "Studio Mic"], undefined)).toEqual([
      { value: "", label: "System default" },
      { value: "MacBook Pro Microphone", label: "MacBook Pro Microphone" },
      { value: "Studio Mic", label: "Studio Mic" },
    ]);
  });

  it("keeps a saved microphone that isn't connected, marked as such", () => {
    expect(microphonePickerOptions(["MacBook Pro Microphone"], "Studio Mic")).toEqual([
      { value: "", label: "System default" },
      { value: "MacBook Pro Microphone", label: "MacBook Pro Microphone" },
      { value: "Studio Mic", label: "Studio Mic (not connected)" },
    ]);
    expect(microphonePickerOptions(["Studio Mic"], "Studio Mic")).toHaveLength(2);
  });
});
