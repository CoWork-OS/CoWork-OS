import { describe, expect, it } from "vitest";
import {
  GAME_BRIEF_FIELD_MAX_CHARS,
  GAME_BRIEF_FIELDS,
  GAME_BRIEF_FIVE_LINES,
  GAME_BRIEF_GUIDE_BYTES,
  GAME_BRIEF_MAX_RULES,
  buildDefaultGameBriefMarkdown,
  classifyGameDoc,
  parseGameBrief,
  parseSpendCeiling,
  summarizeGameBrief,
} from "../game-brief";

const size = (text: string) => Buffer.byteLength(text, "utf8");

const FILLED = `# Game brief

## The game
> hint text is never a value
- Engine: Godot 4.3
- Runs on: macOS desktop
- Launch: godot --path . res://main.tscn
- Controls: arrows move, space jumps

## Core loop
- Player fantasy: a courier fox racing across rooftops
- Key choice: jump early for the shortcut or wait for the safe ledge
- Feedback: a paw-print trail flashes gold on a clean landing
- Retry: a fall puts you back on the last roof within a second
- Proof runs: a short jump misses the gap and a long jump clears it

## Two takes
- Start: level 1, first roof, full health
- Run A: hold right, tap space at the edge
- Run B: hold right, hold space at the edge
- Retry run: fall on purpose, then retry
- Send back if: both runs end the same way

## Limits
- Paid generation ceiling: $5
- Keep playable: builds/2026-12-01
- Leave alone: addons/
- Rule: keep the build under 50 MB
- Rule: no online features
`;

describe("game brief template", () => {
  it("parses to no values and no rules and classifies as empty", () => {
    const template = buildDefaultGameBriefMarkdown();
    const parsed = parseGameBrief(template);
    expect(parsed.rules).toEqual([]);
    // The only prefilled value is the $0 ceiling.
    expect(parsed.values).toEqual({ spendCeiling: "$0" });
    expect(classifyGameDoc(template, size(template))).toBe("empty");
    expect(template.startsWith("# Game brief")).toBe(true);
    expect(template).not.toMatch(/^---/);
  });

  it("names every field label and uses the core-loop wording", () => {
    const template = buildDefaultGameBriefMarkdown();
    for (const field of GAME_BRIEF_FIELDS) {
      expect(template).toContain(`- ${field.label}:`);
    }
    expect(template).toContain("## Core loop");
    expect(template).not.toContain("## Five lines");
    expect(template).toContain("- Rule:");
    for (const old of ["Fantasy:", "Decision:", "Signal:", "Recovery:", "Proof:"]) {
      expect(template).not.toContain(`- ${old}`);
    }
  });

  it("never calls the ceiling an approval", () => {
    expect(buildDefaultGameBriefMarkdown()).not.toMatch(
      /approved[_ ]?(cap|budget|spend)|pre-?approved|auto-?approve/i,
    );
  });
});

describe("parseGameBrief", () => {
  it("reads every filled field and the rules", () => {
    const { values, rules } = parseGameBrief(FILLED);
    expect(values.engine).toBe("Godot 4.3");
    expect(values.launch).toBe("godot --path . res://main.tscn");
    expect(values.controls).toBe("arrows move, space jumps");
    for (const id of GAME_BRIEF_FIVE_LINES) expect(values[id]).toBeTruthy();
    expect(values.recovery).toBe("a fall puts you back on the last roof within a second");
    expect(values.recoveryRun).toBe("fall on purpose, then retry");
    expect(values.start).toBe("level 1, first roof, full health");
    expect(values.runA).toBeTruthy();
    expect(values.runB).toBeTruthy();
    expect(values.sendBackIf).toBe("both runs end the same way");
    expect(values.spendCeiling).toBe("$5");
    expect(rules).toEqual(["keep the build under 50 MB", "no online features"]);
  });

  it("caps rules, clamps values to one line and keeps the first repeat", () => {
    const long = "x".repeat(400);
    const body = [
      ...Array.from({ length: 9 }, (_, i) => `- Rule: rule ${i}`),
      `- Engine: ${long}`,
      "- Engine: second engine",
      "- Controls:   arrows    and\tspace  ",
      "- Unknown label: ignored",
      "> - Launch: inside a quote",
      "A paragraph with Launch: words",
      "```",
      "- Launch: inside a fence",
      "```",
    ].join("\n");
    const { values, rules } = parseGameBrief(body);
    expect(rules).toHaveLength(GAME_BRIEF_MAX_RULES);
    expect(values.engine!.length).toBeLessThanOrEqual(GAME_BRIEF_FIELD_MAX_CHARS);
    expect(values.engine).not.toContain("\n");
    expect(values.engine!.startsWith("xxx")).toBe(true);
    expect(values.controls).toBe("arrows and space");
    expect(values.launch).toBeUndefined();
    expect(Object.keys(values)).toEqual(["engine", "controls"]);
  });

  it("keeps Retry and Retry run apart, and their earlier names too", () => {
    expect(parseGameBrief("- Retry: quick\n- Retry run: fall then retry").values).toEqual({
      recovery: "quick",
      recoveryRun: "fall then retry",
    });
    expect(parseGameBrief("- Recovery run: fall then retry").values).toEqual({
      recoveryRun: "fall then retry",
    });
    expect(parseGameBrief("- Recovery: quick").values).toEqual({ recovery: "quick" });
  });

  it("reads the earlier single-word labels under the new fields", () => {
    const { values } = parseGameBrief(
      [
        "- Fantasy: a",
        "- Decision: b",
        "- Signal: c",
        "- Recovery: d",
        "- proof: e",
        "* **Engine:** Godot",
      ].join("\n"),
    );
    expect(values).toEqual({
      fantasy: "a",
      decision: "b",
      signal: "c",
      recovery: "d",
      proof: "e",
      engine: "Godot",
    });
  });

  it("maps aliases", () => {
    expect(parseGameBrief("- Spend cap: $2").values.spendCeiling).toBe("$2");
    expect(parseGameBrief("- Spend ceiling: 3").values.spendCeiling).toBe("3");
    expect(parseGameBrief("- Last good build: v3").values.keepPlayable).toBe("v3");
    expect(parseGameBrief("- Launch path: index.html").values.launch).toBe("index.html");
    expect(parseGameBrief("- Run with: npm run dev").values.launch).toBe("npm run dev");
  });
});

describe("parseSpendCeiling", () => {
  it.each([
    ["$0", 0],
    ["0", 0],
    ["$5", 5],
    ["5 USD", 5],
    ["5.50", 5.5],
  ])("reads %s as an amount", (text, usd) => {
    expect(parseSpendCeiling(text)).toEqual({ kind: "amount", usd, text });
  });

  it("treats blank and none as the zero default", () => {
    expect(parseSpendCeiling(undefined).kind).toBe("default_zero");
    expect(parseSpendCeiling("  ").kind).toBe("default_zero");
    expect(parseSpendCeiling("None").kind).toBe("default_zero");
  });

  it("marks anything else invalid", () => {
    for (const text of ["lots", "$5 a day", "-3", "five dollars", "$1e9"]) {
      expect(parseSpendCeiling(text)).toEqual({ kind: "invalid", text });
    }
  });
});

describe("classifyGameDoc", () => {
  it("treats a big document as a guide", () => {
    const big = `# Notes\n\n${"Some long guidance paragraph.\n".repeat(600)}`;
    expect(size(big)).toBeGreaterThan(GAME_BRIEF_GUIDE_BYTES);
    expect(big.length).toBeGreaterThan(15_000);
    expect(classifyGameDoc(big, size(big))).toBe("guide");
  });

  it("treats a document addressed to the agent as a guide", () => {
    const text = "# Playbook\n\n## Start here if you're the agent\nDo things.\n- Engine: Godot\n";
    expect(classifyGameDoc(text, size(text))).toBe("guide");
    const curly = "## Start here if you’re the agent\n";
    expect(classifyGameDoc(curly, size(curly))).toBe("guide");
  });

  it("treats many sections with almost no fields as a guide", () => {
    const text = Array.from({ length: 8 }, (_, i) => `## Part ${i}\nprose`).join("\n");
    expect(classifyGameDoc(text, size(text))).toBe("guide");
  });

  it("is a brief once anything beyond a zero ceiling is filled", () => {
    expect(classifyGameDoc(FILLED, size(FILLED))).toBe("brief");
    expect(classifyGameDoc("- Rule: keep it small", 20)).toBe("brief");
    expect(classifyGameDoc("- Paid generation ceiling: $3", 30)).toBe("brief");
    expect(classifyGameDoc("- Paid generation ceiling: none", 30)).toBe("empty");
    expect(classifyGameDoc("", 0)).toBe("empty");
  });
});

describe("summarizeGameBrief", () => {
  it("summarizes a filled brief", () => {
    const summary = summarizeGameBrief(FILLED, size(FILLED));
    expect(summary).toEqual({
      kind: "brief",
      fiveLinesFilled: 5,
      missingFiveLines: [],
      hasLaunch: true,
      hasControls: true,
      hasTwoTakes: true,
      engine: "Godot 4.3",
      spendCeiling: { kind: "amount", usd: 5, text: "$5" },
      sizeBytes: size(FILLED),
    });
  });

  it("lists the missing core-loop lines by their labels", () => {
    const text = "- Player fantasy: a fox\n- Retry: instant\n- Start: roof\n- Run A: left";
    const summary = summarizeGameBrief(text, size(text));
    expect(summary.fiveLinesFilled).toBe(2);
    expect(summary.missingFiveLines).toEqual(["Key choice", "Feedback", "Proof runs"]);
    expect(summary.hasTwoTakes).toBe(false);
    expect(summary.hasLaunch).toBe(false);
    expect(summary.engine).toBeUndefined();
    expect(summary.spendCeiling.kind).toBe("default_zero");
  });

  it("summarizes the template as empty with all five lines missing", () => {
    const template = buildDefaultGameBriefMarkdown();
    const summary = summarizeGameBrief(template, size(template));
    expect(summary.kind).toBe("empty");
    expect(summary.fiveLinesFilled).toBe(0);
    expect(summary.missingFiveLines).toEqual([
      "Player fantasy",
      "Key choice",
      "Feedback",
      "Retry",
      "Proof runs",
    ]);
    expect(summary.spendCeiling).toEqual({ kind: "amount", usd: 0, text: "$0" });
  });
});
