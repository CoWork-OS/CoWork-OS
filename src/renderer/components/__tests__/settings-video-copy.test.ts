import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { getCatalog, translate } from "../../i18n/catalog";

const source = readFileSync(fileURLToPath(new URL("../Settings.tsx", import.meta.url)), "utf8");
const normalized = source.replace(/\s+/g, " ");
const videoKeys = Object.keys(getCatalog("en"))
  .filter((key) => key.startsWith("settings.video."))
  .sort();

describe("settings video copy", () => {
  it("keeps the video catalog keys in both languages with literal source copy", () => {
    expect(videoKeys.length).toBeGreaterThan(0);
    expect(
      Object.keys(getCatalog("es-ES"))
        .filter((key) => key.startsWith("settings.video."))
        .sort(),
    ).toEqual(videoKeys);
    expect(translate("en", "settings.video.heading")).toBe("Video Provider");
    expect(translate("en", "settings.video.openaiHint")).toContain("POST /videos");
    expect(translate("en", "settings.video.oauthTokenHint")).toContain("~1 hour");
    expect(translate("es-ES", "settings.video.heading")).toBe("Proveedor de vídeo");
    expect(translate("es-ES", "settings.video.openaiHint")).toContain("POST /videos");
    expect(translate("es-ES", "settings.video.localHint")).toContain("Wan 2.2");
    expect(translate("es-ES", "settings.video.localHint")).toContain("mlx-video");
  });

  it("wires every video catalog entry into the settings screen", () => {
    for (const key of videoKeys) {
      expect(source).toContain(`t("${key}")`);
    }
  });

  it("removes hardcoded video copy while preserving brands and protocol values", () => {
    for (const text of [
      "Video Provider",
      "Choose which service to use for video generation",
      "Any service that speaks the OpenAI Videos API",
      "Default duration (seconds)",
      "Default aspect ratio",
      "Default resolution",
      "OAuth access tokens expire",
      "Runs an open video model on this computer",
      "Python interpreter",
      "Sampling steps",
      "Video provider configuration is unavailable on this browser host.",
    ]) {
      expect(source).not.toContain(text);
    }
    expect(source).toContain("{providerHeadingsCopy.openaiCompatible}");
    expect(source).toContain("{providerHeadingsCopy.kling}");
    expect(source).toContain('value="16:9"');
    expect(source).toContain('value="veo-3.1"');
    expect(source).toContain('placeholder="gs://my-bucket/videos/"');
  });

  it("marks the static video regions and shares fallback copy with image", () => {
    expect(normalized).toContain(
      '<div className="llm-provider-header" lang={language}> <h2>{t("settings.video.heading")}</h2>',
    );
    for (const tab of ["openai-compatible", "gemini", "vertex", "kling", "local"]) {
      expect(normalized).toContain(
        `{activeVideoTab === "${tab}" && ( <div className="settings-section" lang={language}>`,
      );
    }
    expect(source).toMatch(
      /<p role="status" lang=\{language\}>\s*\{t\("settings\.video\.unavailableHost"\)\}\s*<\/p>/,
    );
    expect(source).toContain("commonCopy.fallbackProvider");
    expect(source).toContain("commonCopy.fallbackModel");
    expect(source).not.toContain("aiCopy.aiModels.image.shared.fallback");
  });
});
