import { describe, expect, it } from "vitest";
import { RECORDER_ACTION_PREFIX, buildRecorderHtml, parseRecorderAction } from "../recorder-page";

describe("meeting recorder page", () => {
  it("allows inline code only and blocks every network and frame sink", () => {
    const html = buildRecorderHtml();
    const csp = /Content-Security-Policy"\s+content="([^"]+)"/.exec(html)?.[1] ?? "";
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain("frame-src 'none'");
    expect(html).not.toMatch(/https?:\/\//);
    expect(html).toContain("window.__recorder");
  });

  it("records only sound: the screen capture's picture is turned off and never recorded", () => {
    const html = buildRecorderHtml();
    expect(html).toContain("track.enabled = false");
    expect(html).toContain("createMediaStreamDestination");
    expect(html).not.toMatch(/new MediaRecorder\(screen/);
  });

  it("records the microphone picked in Settings, through the shared opener", () => {
    const html = buildRecorderHtml();
    expect(html).toContain("async function openPreferredMicrophone(audio, preferred)");
    expect(html).toContain("options.microphone");
    expect(html.match(/getUserMedia\(/g)).toHaveLength(1);
  });

  it("reads only its own button actions from console messages", () => {
    for (const action of ["stop", "discard", "notes", "show", "open", "close"]) {
      expect(parseRecorderAction(`${RECORDER_ACTION_PREFIX}${action}`)).toBe(action);
    }
    expect(parseRecorderAction(`${RECORDER_ACTION_PREFIX}constructor`)).toBeNull();
    expect(parseRecorderAction("cowork-dictation:finish")).toBeNull();
    expect(parseRecorderAction("stop")).toBeNull();
  });
});
