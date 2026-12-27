import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AndroidPhoneStatus } from "../../../shared/android-phone";
import type { ComputerViewState } from "../../../shared/computer-view";
import type {
  ApprovalRequest,
  ChronicleCaptureStatus,
  ChronicleSettings as ChronicleSettingsData,
  ChronicleTimelineFrame,
} from "../../../shared/types";
import { changeLanguage, prepareLanguageRestore } from "../../i18n";
import { AlwaysAllowedAppsList } from "../AlwaysAllowedAppsList";
import { AndroidPhoneSettings } from "../AndroidPhoneSettings";
import { ChronicleSettingsCard } from "../ChronicleSettings";
import { ComputerUseApprovalDialog } from "../ComputerUseApprovalDialog";
import { ComputerUseLiveCardView } from "../ComputerUseLiveCard";
import { ComputerUseSettings } from "../ComputerUseSettings";
import { CuaSpaceSettings } from "../CuaSpaceSettings";

const hooks = vi.hoisted(() => ({ values: [] as unknown[], index: 0 }));

// The test environment is Node, not a DOM. Keep hook state in a small harness so the real
// components can be server-rendered with their loaded and empty states, and so a direct
// CuaSpaceSettings render can verify that drafts survive an EN ↔ ES-ES language change.
vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  function useState<T>(initial: T | (() => T)) {
    const index = hooks.index++;
    if (index >= hooks.values.length) {
      hooks.values[index] = typeof initial === "function" ? (initial as () => T)() : initial;
    }
    return [
      hooks.values[index] as T,
      (next: T | ((value: T) => T)) => {
        hooks.values[index] =
          typeof next === "function" ? (next as (value: T) => T)(hooks.values[index] as T) : next;
      },
    ] as const;
  }
  return {
    ...actual,
    useState,
    useCallback: (callback: unknown) => callback,
    useMemo: (factory: () => unknown) => factory(),
    useEffect: vi.fn(),
  };
});

vi.mock("../../i18n/useLanguage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../i18n/useLanguage")>();
  const { getLanguage: readLanguage } = await import("../../i18n");
  return {
    ...actual,
    useLanguage: () => readLanguage(),
  };
});

function renderWithStates(element: ReactElement, values: unknown[] = []): string {
  hooks.values = [...values];
  hooks.index = 0;
  return renderToStaticMarkup(element);
}

type NodeProps = {
  id?: string;
  value?: unknown;
  onChange?: (event: { target: { value: string } }) => void;
  children?: ReactNode;
};

function elements(node: ReactNode): ReactElement<NodeProps>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<NodeProps>(node)) return [];
  return [node, ...elements(node.props.children)];
}

function changeInput(tree: ReactElement, id: string, value: string): void {
  const input = elements(tree).find((node) => node.type === "input" && node.props.id === id);
  input?.props.onChange?.({ target: { value } });
}

const allowedApps = [
  { name: "Passwords", bundleId: "com.apple.Passwords", addedAt: 1 },
  { name: "Dashlane", bundleId: "com.dashlane.dashlanephonefinal", addedAt: 2 },
];

const androidStatus: AndroidPhoneStatus = {
  settings: { enabled: true, deviceId: "android_phone_1" },
  devices: [{ id: "android_phone_1", state: "offline", model: "Pixel" }],
  runtimeInstalled: true,
  pythonPath: "Python 3.12",
  error: "ADB unavailable: spawn adb.exe ENOENT",
};

const chronicleSettings: ChronicleSettingsData = {
  enabled: true,
  mode: "hybrid",
  paused: false,
  captureIntervalSeconds: 10,
  retentionMinutes: 5,
  maxFrames: 60,
  captureScope: "frontmost_display",
  backgroundGenerationEnabled: true,
  respectWorkspaceMemory: true,
  consentAcceptedAt: 1,
  excludedApps: [
    { name: "Passwords", bundleId: "com.apple.Passwords" },
    { name: "Keychain Access", bundleId: "com.apple.keychainaccess" },
    { name: "KeePassXC", bundleId: "org.keepassxc.keepassxc" },
    { name: "Dashlane", bundleId: "com.dashlane.dashlanephonefinal" },
  ],
};

const chronicleStatus: ChronicleCaptureStatus = {
  supported: true,
  enabled: true,
  active: true,
  mode: "hybrid",
  paused: false,
  captureIntervalSeconds: 10,
  retentionMinutes: 5,
  maxFrames: 60,
  captureScope: "frontmost_display",
  frameCount: 1,
  bufferBytes: 2048,
  lastCaptureAt: null,
  lastGeneratedAt: null,
  consentRequired: false,
  accessibilityTrusted: true,
  ocrAvailable: true,
  screenCaptureStatus: "granted",
};

const timelineFrame: ChronicleTimelineFrame = {
  id: "frame-1",
  capturedAt: 1,
  appName: "Passwords",
  bundleId: "native_app",
  windowTitle: "Login",
  thumbnailDataUrl: "data:image",
};

function renderChronicle(frameCount: number): string {
  return renderWithStates(createElement(ChronicleSettingsCard), [
    chronicleSettings,
    { ...chronicleStatus, frameCount },
    false,
    null,
    null,
    null,
    [timelineFrame],
    null,
    null,
    false,
  ]);
}

const computerStatus = {
  activeTaskId: null,
  platform: "win32",
  helperPath: "C:\\helper",
  sourcePath: "C:\\helper\\source",
  installed: true,
  accessibilityTrusted: true,
  screenCaptureStatus: "granted" as const,
  error: null,
};

function renderComputerUse(): string {
  return renderWithStates(createElement(ComputerUseSettings), [
    "win32",
    computerStatus,
    false,
    false,
    null,
    false,
    androidStatus,
    "",
    false,
    { enabled: false, url: "http://127.0.0.1:3211", tokenConfigured: true },
    "http://draft.example.test",
    "draft-token",
    false,
    "",
    undefined,
  ]);
}

const approval: ApprovalRequest = {
  id: "approval-1",
  taskId: "task-1",
  type: "computer_use",
  description: "screenshot()",
  details: {
    kind: "computer_use_app_grant",
    appName: "Passwords",
    bundleId: "com.apple.Passwords",
    requestedLevel: "full_control",
  },
  status: "pending",
  requestedAt: 1,
};

const liveState: ComputerViewState = {
  taskId: "task-1",
  status: "working",
  surface: "this_computer",
  frame: {
    dataUrl: "data:image",
    width: 960,
    height: 600,
    capturedAt: 1,
    surface: "this_computer",
    label: "Calculator",
  },
  updatedAt: 1,
};

function renderLive(state: ComputerViewState): string {
  return renderWithStates(
    createElement(ComputerUseLiveCardView, {
      state,
      behind: [],
      live: true,
      enlarged: false,
      collapsed: false,
      busy: false,
      error: null,
      agentName: "CoWork",
      onEnlarge: () => {},
      onCollapse: () => {},
      onTakeOver: () => {},
      onHandBack: () => {},
    }),
  );
}

afterEach(() => {
  prepareLanguageRestore()(undefined);
  hooks.values = [];
  hooks.index = 0;
  vi.unstubAllGlobals();
});

describe("desktop integrated tools EN ↔ ES-ES", () => {
  it("localizes always-allowed apps, empty state and removal actions without translating IDs", async () => {
    await changeLanguage("en");
    const english = renderWithStates(createElement(AlwaysAllowedAppsList), [
      allowedApps,
      null,
      null,
    ]);
    expect(english).toContain('aria-label="Always allowed apps"');
    expect(english).toContain("Stop always allowing Passwords");
    expect(english).toContain("com.apple.Passwords");

    await changeLanguage("es-ES");
    const spanish = renderWithStates(createElement(AlwaysAllowedAppsList), [
      allowedApps,
      null,
      null,
    ]);
    expect(spanish).toContain('lang="es-ES"');
    expect(spanish).toContain("Aplicaciones siempre permitidas");
    expect(spanish).toContain("Dejar de permitir siempre Passwords");
    expect(spanish).toContain("Eliminar");
    expect(spanish).toContain("com.apple.Passwords");
    expect(spanish).toContain("com.dashlane.dashlanephonefinal");

    const empty = renderWithStates(createElement(AlwaysAllowedAppsList), [[], null, null]);
    expect(empty).toContain("Aún no hay aplicaciones.");
  });

  it("localizes Chronicle controls, timeline and singular/plural frames", async () => {
    await changeLanguage("en");
    const english = renderChronicle(1);
    expect(english).toContain("Preview status");
    expect(english).toContain("1 frame");
    expect(english).toContain("Recent timeline");
    expect(english).toContain("Screen with Passwords in front");

    await changeLanguage("es-ES");
    const singular = renderChronicle(1);
    expect(singular).toContain('lang="es-ES"');
    expect(singular).toContain("Estado de la vista previa");
    expect(singular).toContain("Intervalo de captura");
    expect(singular).toContain("Ventana de retención");
    expect(singular).toContain("Límite de fotogramas");
    expect(singular).toContain("Ámbito de captura");
    expect(singular).toContain("Nunca capturar estas aplicaciones");
    expect(singular).toContain("Línea temporal reciente");
    expect(singular).toContain("1 fotograma");
    expect(singular).not.toContain("frame(s)");
    expect(singular).toContain("Pantalla con Passwords en primer plano");
    expect(singular).toContain("No capturar Passwords");
    for (const bundleId of [
      "com.apple.Passwords",
      "com.apple.keychainaccess",
      "org.keepassxc.keepassxc",
      "com.dashlane.dashlanephonefinal",
    ]) {
      expect(singular).toContain(bundleId);
    }
    expect(renderChronicle(3)).toContain("3 fotogramas");
  });

  it("localizes Android phone settings and preserves ADB errors", async () => {
    await changeLanguage("en");
    const english = renderWithStates(createElement(AndroidPhoneSettings), [
      androidStatus,
      "",
      false,
    ]);
    expect(english).toContain("Selected device");
    expect(english).toContain("Install / repair runtime");
    expect(english).toContain("ADB unavailable: spawn adb.exe ENOENT");

    await changeLanguage("es-ES");
    const spanish = renderWithStates(createElement(AndroidPhoneSettings), [
      androidStatus,
      "",
      false,
    ]);
    expect(spanish).toContain("Control del teléfono Android");
    expect(spanish).toContain("Dispositivo seleccionado");
    expect(spanish).toContain("Elige un dispositivo Android");
    expect(spanish).toContain("Instalar / reparar entorno");
    expect(spanish).toContain("Actualizar dispositivos");
    expect(spanish).toContain("Detener la actividad del teléfono");
    expect(spanish).toContain("uv y Python 3.12");
    expect(spanish).toContain("android_phone_1");
    expect(spanish).toContain("ADB unavailable: spawn adb.exe ENOENT");
  });

  it("localizes computer use and Cua Space without changing URLs, tokens or paths", async () => {
    await changeLanguage("en");
    const english = renderComputerUse();
    expect(english).toContain("Computer use");
    expect(english).toContain("Space URL");
    expect(english).toContain("Space token");
    expect(english).toContain("Windows computer use supports");
    expect(english).toContain("Active session");
    expect(english).toContain("None");
    expect(english).toContain("End session");
    expect(english).toContain("Test connection");
    expect(english).toContain("Helper source bundle:");

    await changeLanguage("es-ES");
    const spanish = renderComputerUse();
    expect(spanish).toContain("Uso del ordenador");
    expect(spanish).toContain("URL del Space");
    expect(spanish).toContain("Token del Space");
    expect(spanish).toContain("El uso del ordenador en Windows");
    expect(spanish).toContain("Sesión activa");
    expect(spanish).toContain("Ninguna");
    expect(spanish).toContain("Finalizar sesión");
    expect(spanish).toContain("Paquete de origen del auxiliar:");
    expect(spanish).toContain("http://draft.example.test");
    expect(spanish).toContain("draft-token");
    expect(spanish).toContain("C:\\helper\\source");
    expect(spanish).toContain("http");
    expect(spanish).toContain("https");
  });

  it("localizes computer-use approval labels and keeps technical values literal", async () => {
    await changeLanguage("en");
    const english = renderWithStates(
      createElement(ComputerUseApprovalDialog, {
        approval,
        onAllowSession: () => {},
        onDeny: () => {},
      }),
      [true],
    );
    expect(english).toContain("Let CoWork use Passwords?");
    expect(english).toContain("Full control");
    expect(english).toContain("Allow for this session");

    await changeLanguage("es-ES");
    const spanish = renderWithStates(
      createElement(ComputerUseApprovalDialog, {
        approval,
        onAllowSession: () => {},
        onDeny: () => {},
      }),
      [true],
    );
    expect(spanish).toContain("¿Permitir que CoWork use Passwords?");
    expect(spanish).toContain("Control total");
    expect(spanish).toContain("Acceso solicitado");
    expect(spanish).toContain("Permitir durante esta sesión");
    expect(spanish).toContain("com.apple.Passwords");
    expect(spanish).toContain("screenshot()");
  });

  it("localizes the live card in both languages with the English defaults intact", async () => {
    await changeLanguage("en");
    expect(renderLive(liveState)).toContain('aria-label="Take over"');
    const englishHeld = renderLive({ ...liveState, status: "held" });
    expect(englishHeld).toContain("You have control");
    expect(englishHeld).toContain("Hand back");

    await changeLanguage("es-ES");
    const spanishHeld = renderLive({ ...liveState, status: "held" });
    expect(spanishHeld).toContain('lang="es-ES"');
    expect(spanishHeld).toContain("Tienes el control");
    expect(spanishHeld).toContain("Devolver el control");
    const spanishRequest = renderLive({
      ...liveState,
      takeoverRequest: { reason: "Enter the one-time code.", at: 1 },
    });
    expect(spanishRequest).toContain("CoWork necesita tu intervención");
    expect(spanishRequest).toContain('aria-label="Tomar el control"');
    expect(spanishRequest).toContain("Enter the one-time code.");
    expect(spanishRequest).toContain("Ampliar");
  });

  it("preserves Cua Space URL and token drafts across hot language switches", async () => {
    hooks.values = [];
    hooks.index = 0;
    let tree = CuaSpaceSettings({})!;
    changeInput(tree, "cua-space-url", "https://draft.example.test");
    changeInput(tree, "cua-space-token", "draft-token");

    await changeLanguage("es-ES");
    hooks.index = 0;
    tree = CuaSpaceSettings({})!;
    const spanish = renderToStaticMarkup(tree);
    expect(spanish).toContain('lang="es-ES"');
    expect(spanish).toContain("URL del Space");
    expect(spanish).toContain("Token del Space");
    expect(spanish).toContain('value="https://draft.example.test"');
    expect(spanish).toContain('value="draft-token"');

    await changeLanguage("en");
    hooks.index = 0;
    tree = CuaSpaceSettings({})!;
    const english = renderToStaticMarkup(tree);
    expect(english).toContain("Space URL");
    expect(english).toContain("Space token");
    expect(english).toContain('value="https://draft.example.test"');
    expect(english).toContain('value="draft-token"');
  });
});
