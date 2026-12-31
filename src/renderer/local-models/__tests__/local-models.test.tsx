import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LocalModelsState, LocalModelView } from "../../../shared/local-models";
import { formatSize, LocalModelsView } from "../LocalModels";
import { modelInFocus, selectionChanged, type LocalModelsControl } from "../use-local-models";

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
    more: Partial<LocalModelsControl> & { showsProblems?: boolean; disabled?: boolean } = {},
  ) => {
    const { showsProblems, disabled, ...control } = more;
    const nothing = vi.fn();
    const markup = renderToStaticMarkup(
      <LocalModelsView
        place="settings"
        showsProblems={showsProblems}
        disabled={disabled}
        control={{
          state,
          error: "",
          hasFailed: false,
          setUp: nothing,
          pause: nothing,
          cancel: nothing,
          remove: nothing,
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
    expect(text).toContain("Model small · 5.8 GB download");
    expect(lineButtons).toEqual(["Download"]);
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
    const ready = withStep("small", { step: "ready" }, { selectedId: "small" });
    expect(selectionChanged(null, ready)).toBe(false);
    expect(selectionChanged(starting, ready)).toBe(true);
    expect(selectionChanged({ ...starting, selectedId: "small" }, ready)).toBe(true);
    expect(selectionChanged(ready, ready)).toBe(false);
    expect(selectionChanged(ready, stateOf())).toBe(true);
  });

  it("writes sizes as downloads and disks do", () => {
    expect([18e6, 3_032_091_584, 37_308_182_816].map(formatSize)).toEqual([
      "18 MB",
      "3.0 GB",
      "37.3 GB",
    ]);
  });
});
