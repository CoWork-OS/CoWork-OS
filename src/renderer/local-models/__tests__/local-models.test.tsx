import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LocalModelsState, LocalModelView } from "../../../shared/local-models";
import { formatSize, LocalModelsView } from "../LocalModels";
import {
  modelInFocus,
  selectionChanged,
  wasJustSetUp,
  type LocalModelsControl,
} from "../use-local-models";

const GIB = 1024 ** 3;
const model = (id: string, more: Partial<LocalModelView> = {}): LocalModelView => ({
  id,
  name: `Model ${id}`,
  maker: "Maker",
  summary: "Good for tests",
  licence: { name: "Apache-2.0", url: "https://example.com/licence" },
  sourceUrl: "https://example.com/source",
  sizeBytes: 5_800_000_000,
  memoryBytes: 7_100_000_000,
  contextTokens: 65_536,
  test: { passed: 12, total: 12, date: "2026-12-31" },
  step: "absent",
  downloadedBytes: 0,
  ...more,
});
const stateOf = (more: Partial<LocalModelsState> = {}): LocalModelsState => ({
  unsupported: null,
  computer: { chip: "Apple M9", memoryBytes: 16 * GIB, freeDiskBytes: 1e12 },
  models: [model("large", { contextTokens: null }), model("small"), model("tiny")],
  recommendedId: "small",
  selectedId: null,
  loadedId: null,
  needsEngine: false,
  setUps: 0,
  oldModelsBytes: 0,
  ...more,
});
const withStep = (
  id: string,
  more: Partial<LocalModelView>,
  rest: Partial<LocalModelsState> = {},
) =>
  stateOf({
    ...rest,
    models: stateOf().models.map((entry) => (entry.id === id ? { ...entry, ...more } : entry)),
  });

describe("Run a model on this computer", () => {
  const show = (
    state: LocalModelsState | null,
    more: Partial<LocalModelsControl> &
      Partial<
        Pick<ComponentProps<typeof LocalModelsView>, "place" | "showsProblems" | "isAgentChosen">
      > = {},
  ) => {
    const { place = "settings", showsProblems, isAgentChosen, ...control } = more;
    const nothing = vi.fn();
    const markup = renderToStaticMarkup(
      <LocalModelsView
        place={place}
        showsProblems={showsProblems}
        isAgentChosen={isAgentChosen}
        control={{
          state,
          error: "",
          hasFailed: false,
          setUp: nothing,
          pause: nothing,
          cancel: nothing,
          remove: nothing,
          removeOld: nothing,
          unload: nothing,
          ...control,
        }}
      />,
    );
    const [line, options = ""] = markup.split("<details");
    const buttons = (part: string) =>
      [...part.matchAll(/<button([^>]*)>([^<]*)</g)].map(
        ([, attributes, text]) => /aria-label="([^"]*)"/.exec(attributes)?.[1] ?? text,
      );
    return {
      markup,
      line,
      options,
      text: line.replace(/<[^>]*>/g, " "),
      lineButtons: buttons(line),
      optionButtons: buttons(options),
    };
  };

  beforeEach(() => {
    vi.stubGlobal("window", {
      electronAPI: {
        getLocalModels: vi.fn(),
        setUpLocalModel: vi.fn(),
        onLocalModelsChanged: vi.fn(),
      },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("offers the recommended model with its size and one button", () => {
    const { text, lineButtons } = show(stateOf());
    expect(text).toMatch(/Model small\s+5.8 GB download/);
    expect(lineButtons).toEqual(["Download"]);

    const first = show(stateOf(), { place: "welcome" }).text;
    expect(first).toContain("Run a model on this computer");
    expect(first).toContain("Model small · 5.8 GB download");
  });

  it("shows the progress, with Pause and Cancel, then Resume", () => {
    const downloadedBytes = 1_200_000_000;
    const running = show(withStep("small", { step: "downloading", downloadedBytes }));
    expect(running.text).toContain("1.2 GB of 5.8 GB");
    expect(running.line).toContain('max="5800000000" value="1200000000"');
    expect(running.lineButtons).toEqual(["Pause", "Cancel"]);

    const paused = show(withStep("small", { step: "paused", downloadedBytes }));
    expect(paused.text).toContain("Paused at 1.2 GB of 5.8 GB");
    expect(paused.lineButtons).toEqual(["Cancel", "Resume"]);

    expect(show(withStep("small", { step: "checking" })).lineButtons).toEqual(["Cancel"]);
    expect(show(withStep("small", { step: "starting" })).lineButtons).toEqual([]);
  });

  it("says when it is ready, and keeps Remove and the memory behind Options", () => {
    const { text, lineButtons, options, optionButtons } = show(
      withStep("small", { step: "ready" }, { selectedId: "small", loadedId: "small" }),
    );
    expect(text).toContain("Ready");
    expect(lineButtons).toEqual([]);
    expect(options).not.toMatch(/^[^>]*open/);
    expect(optionButtons).toEqual(["Remove Model small", "Download Model tiny", "Free the memory"]);
  });

  it("goes back to a downloaded model with one click", () => {
    const { lineButtons } = show(withStep("small", { step: "ready" }));
    expect(lineButtons).toEqual(["Use"]);
  });

  it("offers no download of a model that does not fit", () => {
    const { options, optionButtons } = show(stateOf());
    expect(options).toContain("Needs 7.1 GB of memory for itself");
    expect(optionButtons).toEqual(["Download Model small", "Download Model tiny"]);
  });

  it("shows why something failed", () => {
    const failed = withStep("small", { error: "The disk is full." });
    expect(show(failed).line).toContain('role="alert">The disk is full.');
    expect(show(failed, { error: "Not enough space." }).line).toContain("Not enough space.");
  });

  it("shows why another model failed while one is in use", () => {
    const state = withStep("tiny", { error: "The disk is full." }, { selectedId: "small" });
    const { line, options } = show(state);
    expect(line).toContain('role="alert">Model tiny: The disk is full.');
    expect(options).not.toContain("The disk is full.");
  });

  it("cancels the paused download of another model than the one in use", () => {
    const state = withStep(
      "tiny",
      { step: "paused", downloadedBytes: 1_200_000_000 },
      { selectedId: "small" },
    );
    expect(show(state).optionButtons).toEqual([
      "Download Model small",
      "Resume the download of Model tiny",
      "Cancel the download of Model tiny",
    ]);
  });

  it("says plainly when nothing fits, unless the page asks it not to", () => {
    const nothing = stateOf({
      recommendedId: null,
      models: [model("large", { contextTokens: null })],
    });
    expect(show(nothing).text).toContain("needs a computer with more than 16 GB of memory");
    expect(show(nothing, { showsProblems: false }).markup).toBe("");
    expect(show(stateOf({ unsupported: "Needs Apple silicon." })).text).toContain("Apple silicon");
  });

  it("points to the desktop app where nothing can be downloaded", () => {
    vi.stubGlobal("window", { electronAPI: {}, coworkBrowserHost: true });
    expect(show(null).text).toContain("desktop app");
  });

  it("follows the model being worked on, then the one in use, then the recommended one", () => {
    const focus = (state: LocalModelsState) => modelInFocus(state)?.id;
    expect(focus(stateOf())).toBe("small");
    expect(focus(withStep("tiny", { step: "ready" }))).toBe("tiny");
    expect(focus(withStep("tiny", { step: "paused" }, { selectedId: "small" }))).toBe("small");
    expect(focus(withStep("tiny", { step: "downloading" }, { selectedId: "small" }))).toBe("tiny");
  });

  it("knows when new sessions get another model", () => {
    const starting = withStep("small", { step: "starting" });
    const ready = withStep("small", { step: "ready" }, { selectedId: "small", setUps: 1 });
    expect(selectionChanged(null, ready)).toBe(false);
    expect(selectionChanged(starting, ready)).toBe(true);
    // Set up again while it is selected and in memory, which has no step in between.
    expect(selectionChanged(ready, { ...ready, setUps: 2 })).toBe(true);
    expect(selectionChanged(ready, ready)).toBe(false);
    expect(selectionChanged(ready, stateOf())).toBe(true);
  });

  it("does not take a choice in another menu for a model that was just set up", () => {
    const ready = withStep("small", { step: "ready" }, { selectedId: "small", setUps: 1 });
    expect(wasJustSetUp(withStep("small", { step: "starting" }), ready)).toBe(true);
    expect(wasJustSetUp(ready, { ...ready, setUps: 2 })).toBe(true);
    // Chosen in a menu some time ago; this event only says that it was loaded.
    const elsewhere = { ...ready, selectedId: null };
    expect(selectionChanged(elsewhere, { ...ready, loadedId: "small" })).toBe(true);
    expect(wasJustSetUp(elsewhere, { ...ready, loadedId: "small" })).toBe(false);
  });

  it("offers the way back while new sessions start in an agent", () => {
    const ready = withStep("small", { step: "ready" }, { selectedId: "small" });
    const { text, lineButtons } = show(ready, { place: "welcome", isAgentChosen: true });
    expect(text).toContain("Model small · On this computer");
    expect(lineButtons).toEqual(["Use"]);
  });

  it("offers the update that a newer engine needs", () => {
    const ready = withStep("small", { step: "ready" }, { selectedId: "small", needsEngine: true });
    const { text, lineButtons } = show(ready);
    expect(text).toContain("Needs a small update before it can run");
    expect(lineButtons).toEqual(["Update"]);
  });

  it("offers to remove models that are no longer offered, also when none is", () => {
    const old = { oldModelsBytes: 15.7e9 };
    expect(show(stateOf(old)).text).toContain("15.7 GB on the disk belong to models");
    expect(show(stateOf({ ...old, models: [] })).text).toContain("Remove them");
    expect(show(stateOf(old), { place: "welcome" }).text).not.toContain("Remove them");
  });

  it("writes sizes as downloads and disks do", () => {
    expect([18e6, 3_032_091_584, 37_308_182_816].map(formatSize)).toEqual([
      "18 MB",
      "3.0 GB",
      "37.3 GB",
    ]);
  });
});
