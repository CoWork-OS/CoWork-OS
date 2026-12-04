import { afterEach, describe, expect, it, vi } from "vitest";
import { changeLanguage } from "./index";

describe("changeLanguage", () => {
  afterEach(() => vi.unstubAllGlobals());

  it('calls saveAppearanceSettings once with { language: "en" }', async () => {
    const saveAppearanceSettings = vi.fn(async () => undefined);
    vi.stubGlobal("window", {
      electronAPI: { saveAppearanceSettings },
    } as unknown as Window);

    await expect(changeLanguage("en")).resolves.toBeUndefined();
    expect(saveAppearanceSettings).toHaveBeenCalledTimes(1);
    expect(saveAppearanceSettings).toHaveBeenCalledWith({ language: "en" });
  });

  it("resolves when the renderer bridge is absent", async () => {
    vi.stubGlobal("window", undefined);
    await expect(changeLanguage("en")).resolves.toBeUndefined();

    vi.stubGlobal("window", {} as unknown as Window);
    await expect(changeLanguage("en")).resolves.toBeUndefined();
  });

  it("resolves when saveAppearanceSettings rejects", async () => {
    const saveAppearanceSettings = vi.fn(async () => {
      throw new Error("bridge failure");
    });
    vi.stubGlobal("window", {
      electronAPI: { saveAppearanceSettings },
    } as unknown as Window);

    await expect(changeLanguage("en")).resolves.toBeUndefined();
    expect(saveAppearanceSettings).toHaveBeenCalledTimes(1);
  });
});
