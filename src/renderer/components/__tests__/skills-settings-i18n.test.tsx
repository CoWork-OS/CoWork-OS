import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { changeLanguage } from "../../i18n";
import { SkillsSettings } from "../SkillsSettings";

// Drives the component's useState calls in declaration order: skills, external directories,
// directory input, loading, editing skill, creating flag, and error.
const stateQueue = vi.hoisted(() => ({ values: [] as unknown[], index: 0 }));

vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof import("react")>();
  return {
    ...react,
    useState: (initial: unknown) => {
      const value = stateQueue.values[stateQueue.index] ?? initial;
      stateQueue.index += 1;
      return [value, vi.fn()];
    },
    useEffect: vi.fn(),
    useMemo: (factory: () => unknown) => factory(),
    useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
  };
});

const SKILLS = [
  {
    id: "bundled-one",
    name: "Bundled One",
    description: "Bundled description",
    icon: "⚡",
    prompt: "prompt",
    source: "bundled",
    category: "Research",
    enabled: true,
  },
  {
    id: "managed-one",
    name: "Managed One",
    description: "Managed description",
    icon: "⚡",
    prompt: "prompt",
    source: "managed",
    type: "guideline",
    category: "",
    enabled: true,
  },
];

function renderSkills(values: unknown[]) {
  stateQueue.values = values;
  stateQueue.index = 0;
  return renderToStaticMarkup(createElement(SkillsSettings, { onSkillSelect: () => {} }));
}

afterEach(async () => {
  await changeLanguage("en");
});

describe("SkillsSettings localization", () => {
  it("renders headers, badges, categories, and external directories in English", async () => {
    await changeLanguage("en");
    const markup = renderSkills([SKILLS, ["/shared/skills"], "", false, null, false, null]);

    expect(markup).toContain('lang="en"');
    expect(markup).toContain("Custom Skills");
    expect(markup).toContain("Open Folder");
    expect(markup).toContain("Reload");
    expect(markup).toContain("New Skill");
    expect(markup).toContain("Add Directory");
    expect(markup).toContain("External Skill Directories");
    expect(markup).toContain(
      "External directories are loaded read-only. Managed installs still go to the main CoWork skills folder and take precedence over these shared paths.",
    );
    expect(markup).toContain(">Bundled<");
    expect(markup).toContain(">Managed<");
    expect(markup).toContain(">Behavior<");
    expect(markup).toContain("Research");
    expect(markup).toContain("Uncategorized");
    expect(markup).toContain("Edit");
    expect(markup).toContain("Delete");
    expect(markup).toContain("Use");
  });

  it("renders the same surface in Spanish with Skills terminology and translated badges", async () => {
    await changeLanguage("es-ES");
    const markup = renderSkills([SKILLS, ["/shared/skills"], "", false, null, false, null]);

    expect(markup).toContain('lang="es-ES"');
    expect(markup).toContain("Skills personalizadas");
    expect(markup).toContain("Abrir carpeta");
    expect(markup).toContain("Recargar");
    expect(markup).toContain("Nueva skill");
    expect(markup).toContain("Añadir directorio");
    expect(markup).toContain("Directorios de skills externos");
    expect(markup).toContain(
      "Los directorios externos se cargan en modo de solo lectura. Las instalaciones gestionadas siguen yendo a la carpeta principal de skills de CoWork y tienen prioridad sobre estas rutas compartidas.",
    );
    expect(markup).toContain(">Incluida<");
    expect(markup).toContain(">Gestionada<");
    expect(markup).toContain(">Comportamiento<");
    expect(markup).toContain("Research");
    expect(markup).toContain("Sin categoría");
    expect(markup).toContain("Usar");
    expect(markup).toContain("Editar");
    expect(markup).toContain("Eliminar");
    expect(markup).toContain("Quitar");
    expect(markup).not.toContain("habilidad");
  });

  it("renders the create/edit skill modal in Spanish", async () => {
    await changeLanguage("es-ES");
    const markup = renderSkills([
      [],
      [],
      "",
      false,
      {
        id: "",
        name: "",
        description: "",
        icon: "⚡",
        prompt: "",
        category: "",
        enabled: true,
        parameters: [],
      },
      true,
      null,
    ]);

    expect(markup).toContain('lang="es-ES"');
    expect(markup).toContain("Crear nueva skill");
    expect(markup).toContain("Nombre *");
    expect(markup).toContain("Categoría");
    expect(markup).toContain("Descripción *");
    expect(markup).toContain("Plantilla de prompt *");
    expect(markup).toContain(
      "Introduce la plantilla del prompt. Usa {{parameterName}} para los marcadores.",
    );
    expect(markup).toContain("Parámetros");
    expect(markup).toContain("+ Añadir parámetro");
    expect(markup).toContain("Crear skill");
    expect(markup).toContain("Cancelar");
    expect(markup).not.toContain("habilidad");
  });
});
