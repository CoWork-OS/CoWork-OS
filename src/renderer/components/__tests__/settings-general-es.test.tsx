import { readFileSync as read } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DictationSetupStatus } from "../../../shared/types";
import type { LiveReadiness } from "../../../shared/live-session";
import type { UsageSessionBreakdown } from "../../../shared/usageSessionBreakdown";
import { changeLanguage, getLanguage, prepareLanguageRestore } from "../../i18n";
import { translate } from "../../i18n/catalog";
import { permissionLabel } from "../BrowserSettingsPanel";
import { DeclaredAgentSettingsGroup } from "../DeclaredAgentSettings";
import { buildDictationChecklist } from "../DictationSetupChecklist";
import { microphonePickerOptions } from "../MicrophonePicker/MicrophonePicker";
import { ProfileSettings } from "../ProfileSettings";
import {
  DEFAULT_MOA_PRESET_NAME,
  findSettingsSidebarSearchEntry,
  settingsSidebarItems,
  sidebarSearchEntries,
} from "../Settings";
import { UsageInsightsSessionsSection } from "../UsageInsightsSessionsSection";
import {
  buildLiveReadinessRows,
  liveStatusLine,
  shortcutProblem,
  speakRepliesHint,
} from "../VoiceSettings/live-session-settings-model";

// Server rendering reads the getServerSnapshot branch of useSyncExternalStore, which always
// returns the default language. Point the hook at the live store snapshot instead so these
// tests exercise the same read path a mounted client re-render takes after a language change.
vi.mock("../../i18n/useLanguage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../i18n/useLanguage")>();
  const { getLanguage: readLanguage } = await import("../../i18n");
  return {
    ...actual,
    useLanguage: () => readLanguage(),
  };
});

const READY_LIVE_READINESS: LiveReadiness = {
  enabled: true,
  platformSupported: true,
  microphone: { ok: true },
  screenRecording: { ok: true },
  accessibility: { ok: true },
  realtimeKey: { ok: true },
  realtimePriced: { ok: true },
  deciderKey: { ok: true },
  shortcutRegistered: { ok: true },
  budget: { lifetimeSpentUsd: 1.5, lifetimeCapUsd: 20, blocked: false },
};

const DICTATION_STATUS: DictationSetupStatus = {
  supported: true,
  enabled: true,
  shortcutRegistered: false,
  transcriptionReady: false,
  microphone: "not-determined",
  accessibility: false,
};

const SESSION_USAGE: UsageSessionBreakdown = {
  byCategory: [
    { category: "yours", cost: 3, tokens: 9000, calls: 10, sessions: 2 },
    { category: "background", cost: 0.005, tokens: 400, calls: 30, sessions: 0 },
  ],
  topSessions: [
    {
      taskId: "t1",
      title: "Ship the report",
      status: "completed",
      category: "yours",
      cost: 3.5,
      tokens: 10_500,
      calls: 12,
      subagentCount: 1,
    },
  ],
};

describe("settings navigation and search in Spanish", () => {
  it("finds general settings sections through Spanish aliases without changing their targets", () => {
    const system = findSettingsSidebarSearchEntry(
      sidebarSearchEntries.system ?? [],
      "bandeja del sistema",
    );
    expect(system?.terms).toContain("bandeja del sistema");
    const profile = findSettingsSidebarSearchEntry(sidebarSearchEntries.system ?? [], "perfil");
    expect(profile?.terms).toContain("perfiles");
    const voice = findSettingsSidebarSearchEntry(
      sidebarSearchEntries.voice ?? [],
      "sesion en directo",
    );
    expect(voice?.terms).toContain("sesión en directo");
    const video = findSettingsSidebarSearchEntry(sidebarSearchEntries.aimodels ?? [], "video");
    expect(video?.target).toEqual({ tab: "aimodels", aiModelsSubTab: "video" });
    const browser = findSettingsSidebarSearchEntry(
      sidebarSearchEntries.browser ?? [],
      "perfil del navegador",
    );
    expect(browser?.terms).toContain("perfil del navegador");
    const updates = findSettingsSidebarSearchEntry(
      sidebarSearchEntries.updates ?? [],
      "actualizaciones",
    );
    expect(updates?.terms).toContain("actualizaciones");
    const insights = findSettingsSidebarSearchEntry(
      sidebarSearchEntries.insights ?? [],
      "estadisticas de uso",
    );
    expect(insights?.terms).toContain("estadísticas de uso");
  });

  it("keeps the English labels, groups and stable tab ids of the sidebar intact", () => {
    for (const item of settingsSidebarItems) {
      expect(translate("en", `settings.navigation.tabs.${item.tab}`)).toBe(item.label);
      expect(translate("en", `settings.navigation.groups.${item.group}`)).toBe(item.group);
    }
  });
});

describe("settings language persistence and profile form", () => {
  afterEach(() => {
    prepareLanguageRestore()(undefined);
    vi.unstubAllGlobals();
  });

  it("persists the chosen language and re-renders the profile form in both languages", async () => {
    const saveAppearanceSettings = vi.fn(async () => undefined);
    vi.stubGlobal("window", { electronAPI: { saveAppearanceSettings } });

    await changeLanguage("es-ES");
    expect(getLanguage()).toBe("es-ES");
    expect(saveAppearanceSettings).toHaveBeenLastCalledWith({ language: "es-ES" });
    const spanish = renderToStaticMarkup(createElement(ProfileSettings));
    expect(spanish).toContain('class="settings-section profile-settings" lang="es-ES"');
    expect(spanish).toContain("Los perfiles mantienen los datos de CoWork aislados");
    expect(spanish).toContain("Crear perfil");
    expect(spanish).toContain("Nombre del nuevo perfil");
    expect(spanish).not.toContain("Create profile");

    await changeLanguage("en");
    expect(saveAppearanceSettings).toHaveBeenLastCalledWith({ language: "en" });
    const english = renderToStaticMarkup(createElement(ProfileSettings));
    expect(english).toContain('class="settings-section profile-settings" lang="en"');
    expect(english).toContain("Profiles keep CoWork data isolated");
    expect(english).toContain("Create profile");
  });
});

describe("voice settings form fixtures in both languages", () => {
  afterEach(() => {
    prepareLanguageRestore()(undefined);
  });

  it("localizes microphone choices, dictation rows and live session helpers", () => {
    expect(microphonePickerOptions([], undefined, "en")[0].label).toBe("System default");
    expect(microphonePickerOptions(["Mic"], "Missing", "es-ES")).toEqual([
      { value: "", label: "Predeterminado del sistema" },
      { value: "Mic", label: "Mic" },
      { value: "Missing", label: "Missing (no conectado)" },
    ]);

    const actions = { allowMicrophone: vi.fn(), openSettings: vi.fn() };
    const englishRows = buildDictationChecklist(DICTATION_STATUS, actions, "dictation", "en");
    const spanishRows = buildDictationChecklist(DICTATION_STATUS, actions, "dictation", "es-ES");
    expect(englishRows[0]).toMatchObject({
      label: "Speech-to-text provider",
      detail: "Set one up in Settings > Voice.",
    });
    expect(spanishRows[0]).toMatchObject({
      label: "Proveedor de voz a texto",
      detail: "Configura uno en Ajustes > Voz.",
    });
    expect(spanishRows[1]).toMatchObject({
      label: "Micrófono",
      detail: "macOS todavía no lo ha preguntado.",
      action: { label: "Permitir" },
    });

    const spanishReadiness = buildLiveReadinessRows(
      {
        ...READY_LIVE_READINESS,
        microphone: { ok: false },
        budget: { lifetimeSpentUsd: 20, lifetimeCapUsd: 20, blocked: true },
      },
      "Control+Shift+L",
      "es-ES",
    );
    expect(spanishReadiness.find((row) => row.id === "microphone")).toMatchObject({
      label: "Micrófono",
      detail: "Permite CoWork en Ajustes del sistema > Privacidad y seguridad > Micrófono.",
      action: { label: "Abrir Ajustes del sistema", target: "microphone" },
    });
    expect(spanishReadiness.at(-1)).toMatchObject({
      label: "Gastado hasta ahora: $20.00 de $20.00",
      detail: "Se ha alcanzado el límite total. Auméntalo abajo para iniciar sesiones nuevas.",
    });
    expect(liveStatusLine({ active: true, phase: "listening" }, "es-ES")).toBe(
      "Sesión en directo · escuchando",
    );
    expect(
      speakRepliesHint({ spokenReplies: false, realtime: { provider: "gemini" } }, "es-ES"),
    ).toContain("siempre responde en audio");
    expect(shortcutProblem({ state: "invalid", accelerator: "x" }, "es-ES")).toBe(
      "El atajo no funciona.",
    );
  });

  it("wires the voice form labels through the catalog and keeps technical values", () => {
    const voiceSource = read(
      fileURLToPath(new URL("../VoiceSettings.tsx", import.meta.url)),
      "utf8",
    );
    for (const key of [
      "settings.voice.voiceMode",
      "settings.voice.voiceModeDescription",
      "settings.voice.ttsProviderHeading",
      "settings.voice.sttProviderHeading",
      "settings.voice.voiceInputMode",
      "settings.voice.responseMode",
      "settings.voice.vocabulary",
      "settings.voice.testVoiceHeading",
    ]) {
      expect(voiceSource).toContain(`t("${key}")`);
    }
    expect(voiceSource).toContain('t("settings.voice.vocabularyDescription",');
    expect(voiceSource).toContain('t("settings.voice.pushToTalkHint",');
    expect(voiceSource).toContain("lang={language}");
    expect(translate("en", "settings.voice.voiceMode")).toBe("Voice Mode");
    expect(translate("es-ES", "settings.voice.voiceMode")).toBe("Modo de voz");
    expect(translate("es-ES", "settings.voice.pushToTalkHint", { key: "Ctrl+B" })).toBe(
      "Mantén pulsado Ctrl+B para hablar",
    );
    expect(
      translate("es-ES", "settings.voice.vocabularyDescription", { maxEntries: 200 }),
    ).toContain("hasta 200");
  });
});

describe("video settings form fixtures in both languages", () => {
  it("keeps the video form copy translated and marked for language changes", () => {
    const settingsSource = read(fileURLToPath(new URL("../Settings.tsx", import.meta.url)), "utf8");
    expect(translate("en", "settings.video.heading")).toBe("Video Provider");
    expect(translate("es-ES", "settings.video.heading")).toBe("Proveedor de vídeo");
    expect(translate("es-ES", "settings.video.defaultResolution")).toBe(
      "Resolución predeterminada",
    );
    expect(translate("en", "settings.common.defaultDurationSeconds")).toBe(
      "Default duration (seconds)",
    );
    expect(translate("es-ES", "settings.common.defaultDurationSeconds")).toBe(
      "Duración predeterminada (segundos)",
    );
    expect(translate("en", "settings.common.aspectLandscape")).toBe("16:9 (landscape)");
    expect(translate("es-ES", "settings.common.aspectLandscape")).toBe("16:9 (horizontal)");
    for (const key of [
      "settings.video.openaiHint",
      "settings.video.defaultResolution",
      "settings.video.geminiHint",
      "settings.video.vertexHint",
      "settings.video.klingHint",
      "settings.video.localHint",
      "settings.video.pythonInterpreter",
      "settings.video.modelFolder",
      "settings.video.samplingSteps",
    ]) {
      expect(settingsSource).toContain(`t("${key}")`);
    }
    expect(settingsSource).toMatch(
      /<div className="llm-provider-content">\s*\{activeVideoTab === "openai-compatible" && \(\s*<div className="settings-section" lang=\{language\}>/,
    );
  });
});

describe("MoA preset names and browser permission labels", () => {
  it("keeps the default mixture name independent of language and displays saved names literally", () => {
    const settingsSource = read(fileURLToPath(new URL("../Settings.tsx", import.meta.url)), "utf8");
    expect(DEFAULT_MOA_PRESET_NAME).toBe("New mixture");
    expect(settingsSource).toContain("name: DEFAULT_MOA_PRESET_NAME");
    expect(settingsSource).toContain("{preset.name || preset.id}");
    expect(settingsSource).toContain("value={selectedMoaPreset.name}");
    expect(settingsSource).toContain("name: preset.name?.trim() ? preset.name : id");
  });

  it.each([
    ["en", "Camera"],
    ["es-ES", "Cámara"],
  ] as const)("keeps unknown browser permissions literal in %s", (language, camera) => {
    expect(permissionLabel("camera", language)).toBe(camera);
    expect(permissionLabel("constructor", language)).toBe("constructor");
    expect(permissionLabel("toString", language)).toBe("toString");
    expect(permissionLabel("geo-tracking", language)).toBe("geo-tracking");
  });
});

describe("browser, usage insights and pulse copy in Spanish", () => {
  afterEach(() => {
    prepareLanguageRestore()(undefined);
    vi.unstubAllGlobals();
  });

  it("renders agent identity and usage breakdown regions in Spanish with lang", async () => {
    await changeLanguage("es-ES");
    const identity = renderToStaticMarkup(
      createElement(DeclaredAgentSettingsGroup, {
        value: { enabled: false, signatureAgent: "", compatibleUserAgentDomains: [] },
        onChange: vi.fn(),
      }),
    );
    expect(identity).toContain('lang="es-ES"');
    expect(identity).toContain("Identidad del agente");
    expect(identity).toContain("Identificar CoWork como agente");
    expect(identity).not.toContain("Agent identity");

    const usage = renderToStaticMarkup(
      createElement(UsageInsightsSessionsSection, { sessionUsage: SESSION_USAGE }),
    );
    expect(usage).toContain('lang="es-ES"');
    expect(usage).toContain("Dónde fue el uso");
    expect(usage).toContain("Tus sesiones");
    expect(usage).toContain("Trabajo en segundo plano");
    expect(usage).toContain("Tus sesiones · 10.5K tokens · 1 subagente");
    expect(usage).not.toContain("Where usage went");
  });

  it("localizes the Pulse consent prompt and usage book comparisons", () => {
    expect(translate("es-ES", "settings.pulse.prompt.decline")).toBe("No, gracias");
    expect(
      translate("es-ES", "settings.pulse.deletionPendingMessageWithCode", {
        errorCode: "403",
      }),
    ).toContain("(403)");
    expect(translate("en", "settings.pulse.deletionPendingMessage")).not.toContain("(");
    expect(
      translate("es-ES", "settings.usageInsights.formatting.aboutAsMany", {
        bookName: "Moby-Dick",
      }),
    ).toBe("Has usado aproximadamente tantos tokens como Moby-Dick.");
    expect(translate("es-ES", "settings.browser.accessKey")).toBe("Clave de acceso");
  });
});
