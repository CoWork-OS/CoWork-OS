import { afterEach, describe, expect, it, vi } from "vitest";
import { changeLanguage, getLanguage, prepareLanguageRestore, subscribeLanguage } from "./index";

describe("changeLanguage", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    prepareLanguageRestore()(undefined);
  });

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

    await expect(changeLanguage("es-ES")).resolves.toBeUndefined();
    expect(saveAppearanceSettings).toHaveBeenCalledTimes(1);
    expect(getLanguage()).toBe("es-ES");
  });

  it("applies Spanish immediately and persists the selection", async () => {
    const saveAppearanceSettings = vi.fn(async () => undefined);
    vi.stubGlobal("window", { electronAPI: { saveAppearanceSettings } });
    const listener = vi.fn();
    const unsubscribe = subscribeLanguage(listener);

    const saving = changeLanguage("es-ES");
    expect(getLanguage()).toBe("es-ES");
    expect(listener).toHaveBeenCalledOnce();
    await saving;
    expect(saveAppearanceSettings).toHaveBeenCalledWith({ language: "es-ES" });

    unsubscribe();
    await changeLanguage("en");
    expect(getLanguage()).toBe("en");
    expect(listener).toHaveBeenCalledOnce();
  });

  it("restores a supported language without saving it and falls back for unknown values", () => {
    const saveAppearanceSettings = vi.fn();
    vi.stubGlobal("window", { electronAPI: { saveAppearanceSettings } });

    prepareLanguageRestore()("es-ES");
    expect(getLanguage()).toBe("es-ES");
    prepareLanguageRestore()("fr-FR");
    expect(getLanguage()).toBe("en");
    expect(saveAppearanceSettings).not.toHaveBeenCalled();
  });

  it("does not overwrite a newer selection when saved settings arrive", async () => {
    const restore = prepareLanguageRestore();
    await changeLanguage("es-ES");
    restore("en");
    expect(getLanguage()).toBe("es-ES");
  });
});
