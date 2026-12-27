import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PersonalityConfigV2 } from "../../../shared/types";
import { changeLanguage, prepareLanguageRestore } from "../../i18n";
import { PersonalitySettings } from "../PersonalitySettings";

const hooks = vi.hoisted(() => ({
  values: [] as unknown[],
  cursor: 0,
  setState: () => {},
}));

// Server rendering has no mounted state and no effects. Override the hook calls made by
// PersonalitySettings itself (in order) so the component renders a loaded, active subtab;
// child components fall through to their initial state.
vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useState: (initial: unknown) => {
      if (hooks.cursor < hooks.values.length) {
        return [hooks.values[hooks.cursor++], hooks.setState];
      }
      const value = typeof initial === "function" ? (initial as () => unknown)() : initial;
      return [value, hooks.setState];
    },
    useEffect: () => {},
    useRef: (current: unknown) => ({ current }),
    useMemo: (factory: () => unknown) => factory(),
    useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) => getSnapshot(),
  };
});

const CONFIG: PersonalityConfigV2 = {
  version: 2,
  agentName: "CoWork",
  traits: [{ id: "warmth", label: "Warmth", intensity: 50, description: "How warm" }],
  rules: [],
  style: {
    emojiUsage: "minimal",
    responseLength: "balanced",
    codeCommentStyle: "moderate",
    explanationDepth: "balanced",
    formality: "balanced",
    structurePreference: "bullets",
    proactivity: "balanced",
    errorHandling: "direct",
  },
  expertise: [],
  examples: [],
  customInstructions: {
    aboutUser: "I like TypeScript",
    responseGuidance: "Be direct",
  },
  contextOverrides: [],
  quirks: { analogyDomain: "none" },
};

function renderSettings(activeTab: string): string {
  hooks.values = [
    CONFIG,
    [],
    {},
    { tasksCompleted: 3, projectsCount: 1, daysTogether: 2, nextMilestone: 5 },
    false,
    false,
    activeTab,
    null,
  ];
  hooks.cursor = 0;
  return renderToStaticMarkup(PersonalitySettings({}) as ReactElement);
}

afterEach(() => {
  prepareLanguageRestore()(undefined);
});

describe("PersonalitySettings across en ↔ es-ES", () => {
  it("keeps the active subtab and typed text when the language changes hot", async () => {
    await changeLanguage("en");
    const en = renderSettings("instructions");
    expect(en).toContain('class="personality-settings" lang="en"');
    expect(en).toContain("Instructions");
    expect(en).toContain("I like TypeScript");
    expect(en).toContain('class="personality-nav-btn active">Instructions</button>');
    expect(en).not.toContain('class="personality-nav-btn active">Identity</button>');

    await changeLanguage("es-ES");
    const es = renderSettings("instructions");
    expect(es).toContain('class="personality-settings" lang="es-ES"');
    expect(es).toContain("Instrucciones");
    expect(es).toContain("I like TypeScript");
    expect(es).toContain('class="personality-nav-btn active">Instrucciones</button>');
    expect(es).not.toContain('class="personality-nav-btn active">Identidad</button>');
    expect(es).not.toContain(">Instructions<");

    await changeLanguage("en");
    expect(renderSettings("instructions")).toBe(en);
  });

  it("translates the tab bar and the Chat Commands examples while keeping names", async () => {
    await changeLanguage("es-ES");
    const es = renderSettings("identity");
    expect(es).toContain("Comandos de chat");
    expect(es).toContain("<code>sé más amable</code>");
    expect(es).toContain("Cambiar la personalidad");
    expect(es).toContain("<code>llámate Jarvis</code>");
    expect(es).toContain("<code>me llamo Alex</code>");
    expect(es).toContain("<code>sé como un pirata</code>");
    expect(es).toContain("Aplicar una persona");
    expect(es).toContain("Identidad");
    expect(es).toContain("Gusto");

    await changeLanguage("en");
    const en = renderSettings("identity");
    expect(en).toContain("Chat Commands");
    expect(en).toContain("<code>call yourself Jarvis</code>");
    expect(en).toContain("<code>my name is Alex</code>");
  });
});
