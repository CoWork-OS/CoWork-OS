import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PERSONA_DEFINITIONS,
  TRAIT_DEFINITIONS,
  TRAIT_PRESETS,
  type PersonalityConfigV2,
} from "../../../shared/types";
import { TASTE_INTERESTS, TASTE_VIBES, type TasteProfile } from "../../../shared/taste";
import type { UseTasteProfile } from "../../hooks/useTasteProfile";
import { changeLanguage, prepareLanguageRestore } from "../../i18n";
import { createTranslator } from "../../i18n/catalog";
import { TasteEditor } from "../taste/TasteEditor";
import { PersonalityAdvancedTab } from "../personality/PersonalityAdvancedTab";
import { PersonalityIdentityTab } from "../personality/PersonalityIdentityTab";
import { PersonalityInstructionsTab } from "../personality/PersonalityInstructionsTab";
import { PersonalityMemoryTab } from "../personality/PersonalityMemoryTab";
import { PersonalityStyleTab } from "../personality/PersonalityStyleTab";
import { PersonalityTasteTab } from "../personality/PersonalityTasteTab";
import { PersonalityTraitsTab } from "../personality/PersonalityTraitsTab";
import {
  analogyDomainName,
  contextModeLabel,
  expertiseLevelLabel,
  personaDescription,
  personaName,
  ruleTypeLabel,
  styleOptionLabel,
  traitHighLabel,
  traitLabel,
  traitLowLabel,
  traitPresetDescription,
  traitPresetName,
} from "../personality/personality-copy";
import { tasteInterestLabel, tasteVibeLabel } from "../taste/taste-copy";

vi.mock("../../i18n/useLanguage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../i18n/useLanguage")>();
  const { getLanguage: readLanguage } = await import("../../i18n");
  return {
    ...actual,
    useLanguage: () => readLanguage(),
  };
});

const CONFIG: PersonalityConfigV2 = {
  version: 2,
  agentName: "CoWork",
  traits: [{ id: "warmth", label: "Warmth", intensity: 50, description: "How warm" }],
  rules: [{ id: "r1", type: "always", rule: "Use metric units", enabled: true }],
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
  expertise: [{ id: "e1", domain: "TypeScript", level: "proficient" }],
  examples: [],
  customInstructions: { aboutUser: "I like TypeScript", responseGuidance: "Be direct" },
  contextOverrides: [],
  quirks: { analogyDomain: "none" },
};

function makeTaste(overrides: Partial<UseTasteProfile> = {}): UseTasteProfile {
  const profile: TasteProfile = {
    version: 1,
    enabled: true,
    interests: ["interfaces"],
    vibes: ["minimal"],
    references: [],
    updatedAt: 0,
  };
  return {
    view: { profile, thumbnails: {} },
    available: true,
    loading: false,
    saving: false,
    describing: false,
    error: null,
    skipped: [],
    save: async () => null,
    addImages: async () => {},
    describe: async () => null,
    reload: async () => {},
    ...overrides,
  };
}

afterEach(() => {
  prepareLanguageRestore()(undefined);
});

describe("ID-based mappings keep fallbacks for unknown IDs", () => {
  const en = createTranslator("en");
  const es = createTranslator("es-ES");

  it("maps every trait definition, preset, persona, analogy domain and option in both languages", () => {
    for (const def of TRAIT_DEFINITIONS) {
      expect(traitLabel(en, def.id, "__fallback__")).toBe(def.label);
      expect(traitLowLabel(en, def.id, "__fallback__")).toBe(def.lowLabel);
      expect(traitHighLabel(en, def.id, "__fallback__")).toBe(def.highLabel);
      expect(traitLabel(es, def.id, "__fallback__")).not.toBe("__fallback__");
      expect(traitLowLabel(es, def.id, "__fallback__")).not.toBe("__fallback__");
      expect(traitHighLabel(es, def.id, "__fallback__")).not.toBe("__fallback__");
    }
    expect(traitLabel(es, "warmth", "Warmth")).toBe("Calidez");
    expect(traitLabel(es, "unknown-trait", "Literal trait")).toBe("Literal trait");
    expect(traitLowLabel(es, "unknown-trait", "Literal low")).toBe("Literal low");
    expect(traitHighLabel(es, "unknown-trait", "Literal high")).toBe("Literal high");

    for (const [id, preset] of Object.entries(TRAIT_PRESETS)) {
      expect(traitPresetName(en, id, "__fallback__")).toBe(preset.name);
      expect(traitPresetDescription(en, id, "__fallback__")).toBe(preset.description);
      expect(traitPresetName(es, id, "__fallback__")).not.toBe("__fallback__");
      expect(traitPresetDescription(es, id, "__fallback__")).not.toBe("__fallback__");
    }
    expect(traitPresetName(es, "professional", "Professional")).toBe("Profesional");
    expect(traitPresetName(es, "unknown-preset", "Literal preset")).toBe("Literal preset");

    for (const persona of PERSONA_DEFINITIONS) {
      expect(personaName(en, persona.id, "__fallback__")).toBe(persona.name);
      expect(personaDescription(en, persona.id, "__fallback__")).toBe(persona.description);
      expect(personaName(es, persona.id, "__fallback__")).not.toBe("__fallback__");
      expect(personaDescription(es, persona.id, "__fallback__")).not.toBe("__fallback__");
    }
    expect(personaName(es, "companion", "Companion")).toBe("Acompañante");
    expect(personaName(es, "unknown-persona", "Literal persona")).toBe("Literal persona");
    expect(personaDescription(es, "unknown-persona", "Literal description")).toBe(
      "Literal description",
    );

    expect(analogyDomainName(es, "cooking", "Cooking")).toBe("Cocina");
    expect(analogyDomainName(es, "unknown-domain", "Literal domain")).toBe("Literal domain");
    expect(ruleTypeLabel(es, "always", "ALWAYS")).toBe("SIEMPRE");
    expect(ruleTypeLabel(es, "unknown-rule", "LITERAL")).toBe("LITERAL");
    expect(expertiseLevelLabel(es, "proficient", "Proficient")).toBe("Competente");
    expect(expertiseLevelLabel(es, "unknown-level", "Literal level")).toBe("Literal level");
    expect(contextModeLabel(es, "all", "all")).toBe("Todo");
    expect(contextModeLabel(es, "unknown-mode", "literal")).toBe("literal");
    expect(styleOptionLabel(es, "emojiUsage", "none", "None")).toBe("Ninguno");
    expect(styleOptionLabel(es, "unknown-group", "none", "None")).toBe("None");
    expect(styleOptionLabel(es, "emojiUsage", "unknown-option", "Literal")).toBe("Literal");
  });

  it("maps every taste interest and vibe in both languages with unknown-ID fallback", () => {
    for (const option of TASTE_INTERESTS) {
      expect(tasteInterestLabel(en, option.id, "__fallback__")).toBe(option.label);
      expect(tasteInterestLabel(es, option.id, "__fallback__")).not.toBe("__fallback__");
    }
    for (const option of TASTE_VIBES) {
      expect(tasteVibeLabel(en, option.id, "__fallback__")).toBe(option.label);
      expect(tasteVibeLabel(es, option.id, "__fallback__")).not.toBe("__fallback__");
    }
    expect(tasteInterestLabel(es, "interfaces", "Apps & interfaces")).toBe("Apps e interfaces");
    expect(tasteInterestLabel(es, "unknown-interest", "Literal interest")).toBe("Literal interest");
    expect(tasteVibeLabel(es, "minimal", "Minimal")).toBe("Minimalista");
    expect(tasteVibeLabel(es, "unknown-vibe", "Literal vibe")).toBe("Literal vibe");
  });
});

describe("PersonalityMemoryTab route", () => {
  it("points to Ajustes > Memoria > Lo que CoWork sabe in Spanish and keeps English", async () => {
    await changeLanguage("es-ES");
    const es = renderToStaticMarkup(
      createElement(PersonalityMemoryTab, { onOpenMemoryHub: () => {} }),
    );
    expect(es).toContain('lang="es-ES"');
    expect(es).toContain("<strong>Ajustes &gt; Memoria &gt; Lo que CoWork sabe</strong>");
    expect(es).toContain("Abrir Lo que CoWork sabe");
    expect(es).not.toContain("Settings &gt; Memory");

    const esFallback = renderToStaticMarkup(createElement(PersonalityMemoryTab, {}));
    expect(esFallback).toContain("Abre Ajustes &gt; Memoria para gestionar estos datos.");

    await changeLanguage("en");
    const en = renderToStaticMarkup(
      createElement(PersonalityMemoryTab, { onOpenMemoryHub: () => {} }),
    );
    expect(en).toContain("<strong>Settings &gt; Memory &gt; What CoWork knows</strong>");
    expect(en).toContain("Open What CoWork knows");
  });
});

describe("TasteEditor in settings and onboarding variants", () => {
  it("renders the settings variant in English and Spanish", async () => {
    await changeLanguage("en");
    const en = renderToStaticMarkup(
      createElement(TasteEditor, { taste: makeTaste(), variant: "settings" }),
    );
    expect(en).toContain('class="taste-editor taste-editor-settings" lang="en"');
    expect(en).toContain("What do you make?");
    expect(en).toContain("Apps &amp; interfaces");
    expect(en).toContain("Looks you like");
    expect(en).toContain("Minimal");
    expect(en).toContain("References");
    expect(en).toContain("0 of 3 saved");
    expect(en).toContain("Save at least 3 screenshots");
    expect(en).toContain("Add images");
    expect(en).toContain("Paste a link");
    expect(en).toContain("Your taste in a few words");
    expect(en).toContain("Describe it");
    expect(en).toContain("Use my taste in design work");

    await changeLanguage("es-ES");
    const es = renderToStaticMarkup(
      createElement(TasteEditor, { taste: makeTaste(), variant: "settings" }),
    );
    expect(es).toContain('class="taste-editor taste-editor-settings" lang="es-ES"');
    expect(es).toContain("¿Qué creas?");
    expect(es).toContain("Apps e interfaces");
    expect(es).toContain("Estilos que te gustan");
    expect(es).toContain("Minimalista");
    expect(es).toContain("Referencias");
    expect(es).toContain("0 de 3 guardadas");
    expect(es).toContain("Guarda al menos 3 capturas");
    expect(es).toContain("Añadir imágenes");
    expect(es).toContain("Pega un enlace");
    expect(es).toContain("Tu gusto en pocas palabras");
    expect(es).toContain("Descríbelo");
    expect(es).toContain("Usar mi gusto en el trabajo de diseño");
    expect(es).not.toContain("What do you make?");
  });

  it("renders the onboarding variant without the settings-only summary and toggle", async () => {
    await changeLanguage("en");
    const en = renderToStaticMarkup(
      createElement(TasteEditor, { taste: makeTaste(), variant: "onboarding" }),
    );
    expect(en).toContain('class="taste-editor taste-editor-onboarding" lang="en"');
    expect(en).toContain("What do you make?");
    expect(en).toContain("References");
    expect(en).not.toContain("Your taste in a few words");
    expect(en).not.toContain("Use my taste in design work");

    await changeLanguage("es-ES");
    const es = renderToStaticMarkup(
      createElement(TasteEditor, { taste: makeTaste(), variant: "onboarding" }),
    );
    expect(es).toContain('class="taste-editor taste-editor-onboarding" lang="es-ES"');
    expect(es).toContain("¿Qué creas?");
    expect(es).toContain("Estilos que te gustan");
    expect(es).not.toContain("Tu gusto en pocas palabras");
    expect(es).not.toContain("Usar mi gusto en el trabajo de diseño");
  });

  it("localizes reference count, stale hint, notes and saving/describing states", async () => {
    const profile: TasteProfile = {
      version: 1,
      enabled: true,
      interests: [],
      vibes: [],
      references: [
        { id: "r1", kind: "url", label: "example.com", url: "https://example.com", addedAt: 1 },
        { id: "r2", kind: "url", label: "other.com", url: "https://other.com", addedAt: 2 },
        { id: "r3", kind: "url", label: "third.com", url: "https://third.com", addedAt: 3 },
      ],
      summary: "Clean and warm",
      summarySignature: "stale",
      updatedAt: 0,
    };
    await changeLanguage("es-ES");
    const es = renderToStaticMarkup(
      createElement(TasteEditor, {
        taste: makeTaste({
          view: { profile, thumbnails: {} },
          describing: true,
          error: "No se pudo guardar",
        }),
        variant: "settings",
      }),
    );
    expect(es).toContain("3 guardadas");
    expect(es).toContain("Tus referencias han cambiado desde que se escribió esto.");
    expect(es).toContain('aria-label="Quitar example.com"');
    expect(es).toContain('placeholder="¿Qué te gusta de esto?"');
    expect(es).toContain('aria-label="Qué te gusta de example.com"');
    expect(es).toContain("Describiendo…");
    expect(es).toContain("No se pudo guardar");

    await changeLanguage("en");
    const en = renderToStaticMarkup(
      createElement(TasteEditor, {
        taste: makeTaste({
          view: { profile, thumbnails: {} },
          describing: true,
        }),
        variant: "settings",
      }),
    );
    expect(en).toContain("3 saved");
    expect(en).toContain("Your references changed since this was written.");
    expect(en).toContain("Describing…");
    expect(en).toContain('aria-label="Remove example.com"');
  });
});

describe("personality tabs across en ↔ es-ES", () => {
  it("renders the identity tab with localized stats and milestone progress", async () => {
    const stats = { tasksCompleted: 3, projectsCount: 1, daysTogether: 2, nextMilestone: 5 };
    await changeLanguage("en");
    const en = renderToStaticMarkup(
      createElement(PersonalityIdentityTab, {
        config: CONFIG,
        relationshipStats: stats,
        onUpdate: () => {},
        onSave: async () => {},
        saving: false,
      }),
    );
    expect(en).toContain("Our Journey Together");
    expect(en).toContain("Tasks Completed");
    expect(en).toContain("Project");
    expect(en).toContain("Days Together");
    expect(en).toContain("3 / 5 to next milestone");

    await changeLanguage("es-ES");
    const es = renderToStaticMarkup(
      createElement(PersonalityIdentityTab, {
        config: CONFIG,
        relationshipStats: stats,
        onUpdate: () => {},
        onSave: async () => {},
        saving: true,
      }),
    );
    expect(es).toContain("Identidad");
    expect(es).toContain("Nombre del asistente");
    expect(es).toContain("Tu nombre");
    expect(es).toContain("Guardando...");
    expect(es).toContain("Nuestro camino juntos");
    expect(es).toContain("Tareas completadas");
    expect(es).toContain("Proyecto");
    expect(es).toContain("Días juntos");
    expect(es).toContain("3 / 5 para el siguiente hito");
  });

  it("renders the traits tab with localized presets, traits and overlay copy", async () => {
    await changeLanguage("es-ES");
    const es = renderToStaticMarkup(
      createElement(PersonalityTraitsTab, {
        config: CONFIG,
        presets: TRAIT_PRESETS,
        onUpdate: () => {},
        onSave: async () => {},
        saving: false,
      }),
    );
    expect(es).toContain("Inicio rápido");
    expect(es).toContain("Mezclador de rasgos");
    expect(es).toContain("Profesional");
    expect(es).toContain("Calidez: 50 — Equilibrado");
    expect(es).toContain("Capa de persona (opcional)");

    await changeLanguage("en");
    const en = renderToStaticMarkup(
      createElement(PersonalityTraitsTab, {
        config: CONFIG,
        presets: TRAIT_PRESETS,
        onUpdate: () => {},
        onSave: async () => {},
        saving: false,
      }),
    );
    expect(en).toContain("Quick Start");
    expect(en).toContain("Trait Mixer");
    expect(en).toContain("Professional");
    expect(en).toContain("Warmth: 50 — Balanced");
  });

  it("renders the instructions tab with localized rules and expertise levels", async () => {
    await changeLanguage("es-ES");
    const es = renderToStaticMarkup(
      createElement(PersonalityInstructionsTab, {
        config: CONFIG,
        onUpdate: () => {},
        onSave: async () => {},
        saving: false,
      }),
    );
    expect(es).toContain("Instrucciones");
    expect(es).toContain("Sobre el usuario");
    expect(es).toContain("Guía de respuestas");
    expect(es).toContain("Guardar instrucciones");
    expect(es).toContain("Reglas de comportamiento");
    expect(es).toContain("SIEMPRE");
    expect(es).toContain("Quitar");
    expect(es).toContain("Áreas de experiencia");
    expect(es).toContain("TypeScript (Competente)");
    expect(es).toContain(">Competente</option>");
    expect(es).toContain(">Experto</option>");

    await changeLanguage("en");
    const en = renderToStaticMarkup(
      createElement(PersonalityInstructionsTab, {
        config: CONFIG,
        onUpdate: () => {},
        onSave: async () => {},
        saving: false,
      }),
    );
    expect(en).toContain("Behavioral Rules");
    expect(en).toContain("ALWAYS");
    expect(en).toContain("TypeScript (Proficient)");
    expect(en).toContain("Save Instructions");
  });

  it("renders the style tab with localized selectors, options and personas", async () => {
    await changeLanguage("es-ES");
    const es = renderToStaticMarkup(
      createElement(PersonalityStyleTab, {
        config: CONFIG,
        personas: PERSONA_DEFINITIONS,
        onUpdate: () => {},
        onSave: async () => {},
        saving: false,
      }),
    );
    expect(es).toContain("Uso de emojis");
    expect(es).toContain("Longitud de respuesta");
    expect(es).toContain("Comentarios de código");
    expect(es).toContain("Profundidad de explicación");
    expect(es).toContain("Gestión de errores");
    expect(es).toContain(">Ninguno</button>");
    expect(es).toContain(">Expresivo</button>");
    expect(es).toContain(">Breve</button>");
    expect(es).toContain(">Extenso</button>");
    expect(es).toContain(">Didáctico</button>");
    expect(es).toContain(">Viñetas</button>");
    expect(es).toContain(">Encabezados</button>");
    expect(es).toContain(">Reactivo</button>");
    expect(es).toContain(">Amable</button>");
    expect(es).toContain("Particularidades");
    expect(es).toContain("Frase característica");
    expect(es).toContain("Dominio de analogías");
    expect(es).toContain(">Cocina</button>");
    expect(es).toContain("Capa de persona");
    expect(es).toContain("Acompañante");

    await changeLanguage("en");
    const en = renderToStaticMarkup(
      createElement(PersonalityStyleTab, {
        config: CONFIG,
        personas: PERSONA_DEFINITIONS,
        onUpdate: () => {},
        onSave: async () => {},
        saving: false,
      }),
    );
    expect(en).toContain("Emoji Usage");
    expect(en).toContain(">Minimal</button>");
    expect(en).toContain("Quirks");
    expect(en).toContain("Persona Overlay");
    expect(en).toContain("Companion");
  });

  it("renders the advanced tab with localized copy while keeping SOUL.md and JSON literal", async () => {
    await changeLanguage("es-ES");
    const es = renderToStaticMarkup(
      createElement(PersonalityAdvancedTab, {
        config: CONFIG,
        onUpdate: () => {},
        onSave: async () => {},
        saving: false,
      }),
    );
    expect(es).toContain("Avanzado");
    expect(es).toContain("Documento SOUL");
    expect(es).toContain("Vista previa de la personalidad");
    expect(es).toContain("Importar / Exportar");
    expect(es).toContain("Exportar JSON");
    expect(es).toContain("Exportar SOUL.md");
    expect(es).toContain("Importar");
    expect(es).toContain("SOUL.md");
    expect(es).toContain("JSON");
    expect(es).toContain('<option value="all" selected="">Todo</option>');
    expect(es).toContain('<option value="coding">Programación</option>');

    await changeLanguage("en");
    const en = renderToStaticMarkup(
      createElement(PersonalityAdvancedTab, {
        config: CONFIG,
        onUpdate: () => {},
        onSave: async () => {},
        saving: false,
      }),
    );
    expect(en).toContain("SOUL Document");
    expect(en).toContain("Personality Preview");
    expect(en).toContain("Export JSON");
    expect(en).toContain("Export SOUL.md");
    expect(en).toContain('<option value="all" selected="">all</option>');
  });

  it("renders the taste tab unavailable notice in both languages", async () => {
    await changeLanguage("es-ES");
    const es = renderToStaticMarkup(createElement(PersonalityTasteTab));
    expect(es).toContain("Gusto");
    expect(es).toContain("El gusto solo está disponible en la aplicación de escritorio.");

    await changeLanguage("en");
    const en = renderToStaticMarkup(createElement(PersonalityTasteTab));
    expect(en).toContain("Taste is only available in the desktop app.");
  });
});
