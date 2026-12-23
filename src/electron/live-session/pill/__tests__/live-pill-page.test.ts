import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  BrowserWindow: vi.fn(),
  screen: { getAllDisplays: () => [] },
  session: { fromPartition: vi.fn() },
}));

import type { LiveSessionViewState } from "../../../../shared/live-session";
import { IPC_CHANNELS } from "../../../../shared/types";
import {
  LIVE_HIGHLIGHT_MIN_SIZE,
  LIVE_HIGHLIGHT_PADDING,
  highlightBoundsFor,
} from "../highlight-window";
import {
  LIVE_PILL_MIC_WORKLET,
  LIVE_PILL_PORT_MESSAGE,
  LIVE_PILL_RESAMPLER_SCRIPT,
  LIVE_PILL_URL,
  buildLivePillHtml,
} from "../live-pill-html";
import { parseLivePillMessage, pillText, spendLabel, toLivePillView } from "../live-pill-protocol";

/** Written as code points: a formatter would turn escapes into invisible characters. */
const RLO = String.fromCharCode(0x202e);
const NUL = String.fromCharCode(0);

type Resampler = { push(block: Float32Array): Int16Array };
const createPcm16Resampler = new Function(
  `${LIVE_PILL_RESAMPLER_SCRIPT}\nreturn createPcm16Resampler;`,
)() as (inRate: number, outRate: number) => Resampler;

function sine(frequency: number, rate: number, seconds: number, amplitude = 0.5): Float32Array {
  const samples = new Float32Array(Math.round(rate * seconds));
  for (let i = 0; i < samples.length; i++) {
    samples[i] = amplitude * Math.sin((2 * Math.PI * frequency * i) / rate);
  }
  return samples;
}

function rms(samples: Int16Array, skip: number): number {
  let sum = 0;
  let count = 0;
  for (let i = skip; i < samples.length - skip; i++) {
    const value = samples[i] / 32768;
    sum += value * value;
    count += 1;
  }
  return Math.sqrt(sum / count);
}

function pushAll(resampler: Resampler, input: Float32Array, chunk: number): Int16Array {
  const parts: Int16Array[] = [];
  for (let offset = 0; offset < input.length; offset += chunk) {
    parts.push(resampler.push(input.subarray(offset, offset + chunk)));
  }
  const out = new Int16Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

describe("PCM16 resampler", () => {
  it("keeps the sample count in proportion to the rates", () => {
    const out = createPcm16Resampler(48_000, 24_000).push(new Float32Array(48_000));
    expect(Math.abs(out.length - 24_000)).toBeLessThan(100);
  });

  it("passes a steady level through unchanged", () => {
    const input = new Float32Array(9600).fill(0.5);
    const out = createPcm16Resampler(48_000, 24_000).push(input);
    const middle = out[Math.floor(out.length / 2)];
    expect(Math.abs(middle - 0.5 * 32767)).toBeLessThan(40);
  });

  it("keeps speech-band tones at full level", () => {
    const out = createPcm16Resampler(48_000, 16_000).push(sine(1000, 48_000, 0.5));
    expect(rms(out, 200)).toBeCloseTo(0.5 / Math.SQRT2, 2);
  });

  it("filters tones above the new Nyquist instead of folding them into speech", () => {
    // 10 kHz at 48 kHz would alias to 6 kHz at 16 kHz if the input were only decimated.
    const out = createPcm16Resampler(48_000, 16_000).push(sine(10_000, 48_000, 0.5));
    expect(rms(out, 200)).toBeLessThan(0.005);
  });

  it("upsamples too", () => {
    const out = createPcm16Resampler(16_000, 24_000).push(sine(500, 16_000, 0.5));
    expect(Math.abs(out.length - 12_000)).toBeLessThan(100);
    expect(rms(out, 200)).toBeCloseTo(0.5 / Math.SQRT2, 2);
  });

  it("gives the same output however the input is split", () => {
    const input = sine(700, 44_100, 0.25);
    const whole = createPcm16Resampler(44_100, 24_000).push(input);
    const pieces = pushAll(createPcm16Resampler(44_100, 24_000), input, 128);
    const odd = pushAll(createPcm16Resampler(44_100, 24_000), input, 997);
    expect(Array.from(pieces)).toEqual(Array.from(whole));
    expect(Array.from(odd)).toEqual(Array.from(whole));
  });

  it("clips at full scale", () => {
    const out = createPcm16Resampler(24_000, 24_000).push(new Float32Array(2000).fill(2));
    expect(Math.max(...out)).toBe(32767);
  });
});

describe("pill page", () => {
  const html = buildLivePillHtml();

  it("allows no network and only its own inline code", () => {
    const csp = /Content-Security-Policy"\s+content="([^"]+)"/.exec(html)?.[1] ?? "";
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain("script-src 'unsafe-inline' blob:");
    expect(csp).not.toMatch(/https?:/);
    expect(html).not.toMatch(/(src|href)="https?:/);
    expect(html).not.toContain("innerHTML");
  });

  it("has an inline script and worklet that parse", () => {
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1]);
    expect(scripts).toHaveLength(1);
    expect(() => new Function(scripts[0])).not.toThrow();
    expect(() => new Function(LIVE_PILL_MIC_WORKLET)).not.toThrow();
    expect(html).toContain(JSON.stringify(LIVE_PILL_PORT_MESSAGE));
  });

  it("respects reduced motion and says how to stop", () => {
    expect(html).toContain("prefers-reduced-motion: reduce");
    expect(html).toContain("Esc twice to stop");
  });

  it("matches the constants the sandboxed preload writes out", () => {
    const preload = fs.readFileSync(path.join(__dirname, "..", "live-pill-preload.ts"), "utf8");
    expect(preload).toContain(`"${IPC_CHANNELS.LIVE_PILL_PORT}"`);
    expect(preload).toContain(`"${LIVE_PILL_URL}"`);
    expect(preload).toContain(`"${LIVE_PILL_PORT_MESSAGE}"`);
    // Sandboxed preloads can only require "electron".
    const imports = [...preload.matchAll(/^import (?!type )[^"]*"([^"]+)"/gm)].map((m) => m[1]);
    expect(imports).toEqual(["electron"]);
  });
});

describe("pill protocol", () => {
  it("accepts only the four page messages", () => {
    expect(parseLivePillMessage({ type: "button", button: "stop" })).toEqual({
      type: "button",
      button: "stop",
    });
    expect(parseLivePillMessage({ type: "played", itemId: "a", ms: 10 })).not.toBeNull();
    expect(parseLivePillMessage({ type: "mic", data: new ArrayBuffer(2) })).not.toBeNull();
    for (const bad of [
      null,
      "button",
      { type: "button", button: "approve_everything" },
      { type: "button", button: "allow", seq: 0 },
      { type: "button", button: "allow", seq: 1.5 },
      { type: "mic-started", requestId: 1, ok: true, error: "<img onerror>" },
      { type: "played", itemId: "a".repeat(200), ms: 1 },
      { type: "navigate", url: "https://example.com" },
    ]) {
      expect(parseLivePillMessage(bad)).toBeNull();
    }
  });

  it("cleans and caps text for the page", () => {
    expect(pillText(`a${RLO}b${NUL}c\n d`, 50)).toBe("a b c d");
    expect(pillText("one two three", 8)).toBe("one two…");
    expect(pillText("one two three", 8, "end")).toBe("…o three");
    expect(pillText(42, 10)).toBe("");
    expect(spendLabel(0.004, 2)).toBe("<$0.01 of $2.00");
    expect(spendLabel(Number.NaN, 2)).toBe("$0.00 of $2.00");
    expect(spendLabel(0.5, 2, false)).toBe("$0.50 of $2.00, not fully tracked");
  });

  it("turns a state into a view with the prompt's two buttons", () => {
    const state: LiveSessionViewState = {
      sessionId: "s",
      phase: "waiting",
      spendUsd: 1,
      capUsd: 2,
      caption: { role: "agent", text: "x".repeat(400) },
      pending: { id: "c1", kind: "confirm", title: "Send the email?", detail: "To: team" },
    };
    const view = toLivePillView(state, 3);
    expect(view.running).toBe(true);
    expect(view.caption?.text.length).toBe(280);
    expect(view.prompt?.seq).toBe(3);
    expect(view.prompt?.buttons.map((button) => button.id)).toEqual(["do_it", "cancel"]);
    expect(toLivePillView({ ...state, phase: "ended", pending: undefined }, 0).running).toBe(false);
    expect(view.spend).toBe("$1.00 of $2.00");
    expect(toLivePillView({ ...state, spendFullyTracked: false }, 3).spend).toMatch(
      /not fully tracked/,
    );
  });

  it("shows Done briefly after a request, still running, with the reply as its caption", () => {
    const view = toLivePillView(
      {
        sessionId: "s",
        phase: "done",
        spendUsd: 0,
        capUsd: 2,
        caption: { role: "agent", text: "144" },
      },
      0,
    );
    expect(view).toMatchObject({ phase: "done", phaseLabel: "Done", running: true });
    expect(view.caption).toEqual({ role: "agent", text: "144" });
  });
});

describe("highlightBoundsFor", () => {
  const displays = [
    { x: 0, y: 0, width: 1440, height: 900 },
    { x: 1440, y: -200, width: 1920, height: 1080 },
  ];

  it("pads the rectangle for the ring", () => {
    expect(highlightBoundsFor({ x: 100, y: 200, width: 80, height: 30 }, displays)).toEqual({
      x: 100 - LIVE_HIGHLIGHT_PADDING,
      y: 200 - LIVE_HIGHLIGHT_PADDING,
      width: 80 + 2 * LIVE_HIGHLIGHT_PADDING,
      height: 30 + 2 * LIVE_HIGHLIGHT_PADDING,
    });
  });

  it("gives a tiny element a ring of the minimum size", () => {
    const bounds = highlightBoundsFor({ x: 500, y: 500, width: 2, height: 2 }, displays);
    expect(bounds?.width).toBe(LIVE_HIGHLIGHT_MIN_SIZE + 2 * LIVE_HIGHLIGHT_PADDING);
    expect(bounds?.height).toBe(LIVE_HIGHLIGHT_MIN_SIZE + 2 * LIVE_HIGHLIGHT_PADDING);
  });

  it("stays on the display the element is on, including one above the main display", () => {
    const edge = highlightBoundsFor({ x: 0, y: 0, width: 40, height: 40 }, displays);
    expect(edge).toEqual({ x: 0, y: 0, width: 40 + LIVE_HIGHLIGHT_PADDING, height: 46 });
    const second = highlightBoundsFor({ x: 1500, y: -150, width: 40, height: 40 }, displays);
    expect(second).toEqual({ x: 1494, y: -156, width: 52, height: 52 });
  });

  it("is null for nothing usable", () => {
    expect(highlightBoundsFor(null, displays)).toBeNull();
    expect(highlightBoundsFor({ x: 5000, y: 5000, width: 10, height: 10 }, displays)).toBeNull();
    expect(highlightBoundsFor({ x: 10, y: 10, width: 0, height: 10 }, displays)).toBeNull();
    expect(highlightBoundsFor({ x: Number.NaN, y: 10, width: 5, height: 5 }, displays)).toBeNull();
    expect(highlightBoundsFor({ x: 0, y: 0, width: 50_000, height: 10 }, displays)).toBeNull();
  });
});
