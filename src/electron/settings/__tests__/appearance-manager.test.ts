import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppearanceSettings } from "../../../shared/types";

const mocks = vi.hoisted(() => {
  let storedSettings: Partial<AppearanceSettings> | undefined;
  let userDataDir = "";

  return {
    get storedSettings() {
      return storedSettings;
    },
    set storedSettings(value: Partial<AppearanceSettings> | undefined) {
      storedSettings = value;
    },
    repositorySave: vi.fn().mockImplementation((_key: string, settings: unknown) => {
      storedSettings = settings as Partial<AppearanceSettings>;
    }),
    repositoryLoad: vi.fn().mockImplementation(() => storedSettings),
    repositoryExists: vi.fn().mockImplementation(() => storedSettings !== undefined),
    get userDataDir() {
      return userDataDir;
    },
    set userDataDir(value: string) {
      userDataDir = value;
    },
  };
});

vi.mock("../../utils/user-data-dir", () => ({
  getUserDataDir: () => mocks.userDataDir,
}));

vi.mock("../../database/SecureSettingsRepository", () => ({
  SecureSettingsRepository: {
    isInitialized: vi.fn().mockReturnValue(true),
    getInstance: vi.fn().mockReturnValue({
      save: mocks.repositorySave,
      load: mocks.repositoryLoad,
      exists: mocks.repositoryExists,
    }),
  },
}));

import { AppearanceManager } from "../appearance-manager";

describe("AppearanceManager settings", () => {
  let originalCwd: string;
  let originalNodeEnv: string | undefined;
  let tempDir: string;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.storedSettings = undefined;
    AppearanceManager.clearCache();
    (AppearanceManager as unknown as { migrationCompleted: boolean }).migrationCompleted = false;

    originalCwd = process.cwd();
    originalNodeEnv = process.env.NODE_ENV;
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-appearance-"));
    mocks.userDataDir = tempDir;
    process.chdir(tempDir);
    process.env.NODE_ENV = "development";
  });

  afterEach(() => {
    process.chdir(originalCwd);
    if (originalNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = originalNodeEnv;
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
    AppearanceManager.clearCache();
  });

  it("repairs a stale dev log sidecar when loading stored settings", () => {
    const sidecarPath = path.join(tempDir, ".cowork", "dev-log-settings.json");
    fs.mkdirSync(path.dirname(sidecarPath), { recursive: true });
    fs.writeFileSync(
      sidecarPath,
      JSON.stringify({ captureEnabled: false, updatedAt: "stale" }),
      "utf-8",
    );
    mocks.storedSettings = {
      themeMode: "system",
      visualTheme: "warm",
      accentColor: "cyan",
      devRunLoggingEnabled: true,
    };

    const settings = AppearanceManager.loadSettings();

    expect(settings.devRunLoggingEnabled).toBe(true);
    expect(JSON.parse(fs.readFileSync(sidecarPath, "utf-8"))).toMatchObject({
      captureEnabled: true,
    });
  });

  it("keeps the dev log sidecar in sync when returning cached settings", () => {
    const sidecarPath = path.join(tempDir, ".cowork", "dev-log-settings.json");
    mocks.storedSettings = {
      themeMode: "system",
      visualTheme: "warm",
      accentColor: "cyan",
      devRunLoggingEnabled: true,
    };

    AppearanceManager.loadSettings();
    fs.writeFileSync(
      sidecarPath,
      JSON.stringify({ captureEnabled: false, updatedAt: "stale" }),
      "utf-8",
    );
    AppearanceManager.loadSettings();

    expect(JSON.parse(fs.readFileSync(sidecarPath, "utf-8"))).toMatchObject({
      captureEnabled: true,
    });
  });

  it("recovers completed onboarding state from the legacy appearance file", () => {
    fs.writeFileSync(
      path.join(tempDir, "appearance-settings.json"),
      JSON.stringify({
        themeMode: "light",
        accentColor: "orange",
        disclaimerAccepted: true,
        onboardingCompleted: true,
        onboardingCompletedAt: "2026-02-01T22:32:08.325Z",
      }),
      "utf-8",
    );
    mocks.storedSettings = {
      themeMode: "system",
      visualTheme: "warm",
      accentColor: "cyan",
      disclaimerAccepted: false,
      onboardingCompleted: false,
    };

    AppearanceManager.initialize();
    const settings = AppearanceManager.loadSettings();

    expect(settings).toMatchObject({
      themeMode: "system",
      accentColor: "cyan",
      disclaimerAccepted: true,
      onboardingCompleted: true,
      onboardingCompletedAt: "2026-02-01T22:32:08.325Z",
    });
    expect(mocks.repositorySave).toHaveBeenCalledWith(
      "appearance",
      expect.objectContaining({
        disclaimerAccepted: true,
        onboardingCompleted: true,
        onboardingCompletedAt: "2026-02-01T22:32:08.325Z",
      }),
    );
  });

  it("preserves typography across unrelated saves and ignores invalid font choices", () => {
    const typography = {
      interfaceFont: "georgia",
      interfaceSize: 18,
      monospaceFont: "courier",
      monospaceSize: 15,
      wordWrap: false,
    } as const;
    AppearanceManager.saveSettings({ typography });
    AppearanceManager.saveSettings({ themeMode: "light" });
    AppearanceManager.clearCache();
    expect(AppearanceManager.loadSettings().typography).toEqual(typography);
    AppearanceManager.saveSettings({
      typography: { ...typography, interfaceFont: "unknown" as never, monospaceSize: 999 },
    });
    AppearanceManager.clearCache();
    expect(AppearanceManager.loadSettings().typography).toEqual(typography);
  });

  it("keeps color themes across unrelated saves and drops what is not a plain color", () => {
    const night = {
      id: "own-night",
      name: "Night",
      mode: "dark",
      colors: {
        background: "#101010",
        sidebar: "#0a0a0a",
        raised: "#202020",
        text: "#eeeeee",
        accent: "#88aaff",
      },
    } as const;
    const colorThemes = { own: [night], light: "paper", dark: "own-night" };
    AppearanceManager.saveSettings({ colorThemes });
    AppearanceManager.saveSettings({ themeMode: "light" });
    AppearanceManager.clearCache();
    expect(AppearanceManager.loadSettings().colorThemes).toEqual(colorThemes);
    const unsafe = { ...night, colors: { ...night.colors, text: "url(https://example.com)" } };
    AppearanceManager.saveSettings({ colorThemes: { ...colorThemes, own: [unsafe] } });
    expect(AppearanceManager.loadSettings().colorThemes).toEqual({
      own: [],
      light: "paper",
      dark: null,
    });
  });

  it("enables wrapping for older typography preferences and ignores malformed values", () => {
    mocks.storedSettings = {
      themeMode: "system",
      visualTheme: "warm",
      accentColor: "cyan",
      typography: { interfaceSize: 18 },
    };
    expect(AppearanceManager.loadSettings().typography).toMatchObject({
      interfaceSize: 18,
      wordWrap: true,
    });
    AppearanceManager.saveSettings({ typography: { wordWrap: "false" } as never });
    expect(AppearanceManager.loadSettings().typography?.wordWrap).toBe(true);
  });

  it("persists power density across a cache reset", () => {
    AppearanceManager.saveSettings({ uiDensity: "power" });
    AppearanceManager.clearCache();

    expect(AppearanceManager.loadSettings().uiDensity).toBe("power");
  });

  it("persists the minimal command output style across a cache reset", () => {
    AppearanceManager.saveSettings({ commandOutputStyle: "minimal" });
    AppearanceManager.clearCache();

    expect(AppearanceManager.loadSettings().commandOutputStyle).toBe("minimal");
  });

  it("starts new installs in Calm and moves the removed Terminal style there", () => {
    expect(AppearanceManager.loadSettings().visualTheme).toBe("calm");

    AppearanceManager.clearCache();
    mocks.storedSettings = { themeMode: "dark", visualTheme: "terminal", accentColor: "purple" };
    expect(AppearanceManager.loadSettings()).toMatchObject({
      themeMode: "dark",
      visualTheme: "calm",
      accentColor: "purple",
    });
    // Another window from before the update can't bring it back.
    AppearanceManager.saveSettings({ visualTheme: "terminal" as never });
    expect(AppearanceManager.loadSettings().visualTheme).toBe("calm");
  });

  it("keeps Modern for people who have it", () => {
    mocks.storedSettings = { themeMode: "system", visualTheme: "warm", accentColor: "cyan" };
    expect(AppearanceManager.loadSettings().visualTheme).toBe("warm");
  });

  it("keeps turn-output auto-open off by default and persists an opt-in", () => {
    mocks.storedSettings = { themeMode: "system", visualTheme: "warm", accentColor: "cyan" };
    expect(AppearanceManager.loadSettings().autoOpenTurnOutput).toBe(false);

    AppearanceManager.saveSettings({ autoOpenTurnOutput: true });
    AppearanceManager.clearCache();
    expect(AppearanceManager.loadSettings().autoOpenTurnOutput).toBe(true);

    AppearanceManager.saveSettings({ autoOpenTurnOutput: "yes" as never });
    AppearanceManager.clearCache();
    expect(AppearanceManager.loadSettings().autoOpenTurnOutput).toBe(true);
  });

  it("steers by default while the agent works and persists the queue choice", () => {
    mocks.storedSettings = { themeMode: "system", visualTheme: "warm", accentColor: "cyan" };
    expect(AppearanceManager.loadSettings().runningSendMode).toBe("steer");

    AppearanceManager.saveSettings({ runningSendMode: "queue" });
    AppearanceManager.clearCache();
    expect(AppearanceManager.loadSettings().runningSendMode).toBe("queue");

    AppearanceManager.saveSettings({ runningSendMode: "later" as never });
    AppearanceManager.clearCache();
    expect(AppearanceManager.loadSettings().runningSendMode).toBe("queue");
  });

  it("docks the task panel by default and persists the floating choice", () => {
    mocks.storedSettings = { themeMode: "system", visualTheme: "warm", accentColor: "cyan" };
    expect(AppearanceManager.loadSettings().rightPanelMode).toBe("docked");

    AppearanceManager.saveSettings({ rightPanelMode: "floating" });
    AppearanceManager.clearCache();
    expect(AppearanceManager.loadSettings().rightPanelMode).toBe("floating");

    AppearanceManager.saveSettings({ rightPanelMode: "sideways" as never });
    AppearanceManager.clearCache();
    expect(AppearanceManager.loadSettings().rightPanelMode).toBe("floating");
  });

  it("repairs an invalid stored task panel mode to docked", () => {
    mocks.storedSettings = {
      themeMode: "system",
      visualTheme: "warm",
      accentColor: "cyan",
      rightPanelMode: "pinned" as never,
    };
    expect(AppearanceManager.loadSettings().rightPanelMode).toBe("docked");
  });

  it("falls back to the terminal command output style when the stored value is invalid", () => {
    mocks.storedSettings = {
      themeMode: "system",
      visualTheme: "warm",
      accentColor: "cyan",
      commandOutputStyle: "fancy" as never,
    };

    expect(AppearanceManager.loadSettings().commandOutputStyle).toBe("terminal");
  });
});
