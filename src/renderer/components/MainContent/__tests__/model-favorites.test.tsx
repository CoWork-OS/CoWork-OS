import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readModelFavorites } from "../ModelFavorites";
import { ModelSourcePicker } from "../ModelSourcePicker";

describe("local favorite shortcuts", () => {
  it("discards damaged, duplicate and extra fields and separates identical keys on different providers", () => {
    const first = { provider: "ollama", key: "small", label: "Small" };
    const other = { ...first, provider: "openai-compatible" };
    expect(readModelFavorites(null)).toEqual([]);
    expect(readModelFavorites("not-a-list")).toEqual([]);
    expect(
      readModelFavorites(
        JSON.stringify([
          first,
          first,
          null,
          { ...other, approval: true },
          { ...first, key: "" },
          { ...other, provider: "test\n" },
        ]),
      ),
    ).toEqual([first, other]);
    expect(
      readModelFavorites(
        JSON.stringify(Array.from({ length: 10 }, (_, i) => ({ ...first, key: "a" + i }))),
      ),
    ).toHaveLength(8);
  });
  it("allows saving a configured source only, without selecting or loading any model", () => {
    const select = vi.fn();
    const render = (configured: boolean) =>
      renderToStaticMarkup(
        <ModelSourcePicker
          modelInUse
          onBack={vi.fn()}
          onClose={vi.fn()}
          onManageSources={vi.fn()}
          onLoadProvider={select}
          onReasoningEffortChange={select}
          onSelectModel={select}
          reasoningOptions={[]}
          providerLoads={{}}
          providers={[{ type: "ollama", name: "Local", configured }]}
          selectedModel="small"
          selectedProvider="ollama"
          modelsByProvider={{
            ollama: [{ displayName: "Small", description: "Local model", key: "small" }],
          }}
        />,
      );
    expect(render(true)).toContain("Save favorite Small");
    expect(render(false)).not.toContain("Save favorite");
    expect(select).not.toHaveBeenCalled();
  });
});
