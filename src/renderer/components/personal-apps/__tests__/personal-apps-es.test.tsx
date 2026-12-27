import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  InstalledPersonalApp,
  PersonalAppDefinition,
  PersonalAppsAPI,
} from "../../../../shared/personal-apps";
import { returnsTrackerDefinition } from "../../../../shared/personal-app-examples";
import { changeLanguage } from "../../../i18n";
import { translate } from "../../../i18n/catalog";
import { AppHistory, AppWorkspace, PersonalAppsPanel } from "../../PersonalAppsPanel";
import { AppAuthor, AppRecordForm } from "../PersonalAppForms";
import { PersonalAppCalendar, recordTitle } from "../PersonalAppLayouts";
import { PersonalAppCollectionContext, RelationInput } from "../PersonalAppRelations";
import { folderCandidateStatus } from "../PersonalAppFolderImport";

// Server rendering reads the getServerSnapshot branch of useSyncExternalStore, which always
// returns the default language. Point the hook at the live store snapshot so these tests
// exercise the same read path a mounted client re-render takes after a language change.
vi.mock("../../../i18n/useLanguage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../i18n/useLanguage")>();
  const { getLanguage } = await import("../../../i18n");
  return { ...actual, useLanguage: () => getLanguage() };
});

const noop = () => {};
const app: InstalledPersonalApp = {
  id: "tracker",
  workspaceId: "workspace",
  revision: 3,
  pinned: false,
  definition: returnsTrackerDefinition,
};
const recordApi = { saveRow: vi.fn(), extract: vi.fn() };
const workspace = { id: "ws", name: "Proyecto" };
const api = {} as unknown as PersonalAppsAPI;

afterEach(async () => {
  await changeLanguage("en");
});

describe("personal apps in Spanish", () => {
  it("renders an empty workspace library in Spanish with lang on the region", async () => {
    await changeLanguage("es-ES");
    const markup = renderToStaticMarkup(
      <AppWorkspace workspace={workspace} api={api} initialApps={[]} />,
    );
    expect(markup).toContain('lang="es-ES"');
    expect(markup).toContain('aria-label="Navegación de aplicaciones personales"');
    expect(markup).toContain("Aplicaciones personales");
    expect(markup).toContain("Mis aplicaciones");
    expect(markup).toContain("Importar plantilla");
    expect(markup).toContain("Crear aplicación");
    expect(markup).toContain("Aún no hay aplicaciones instaladas");
    expect(markup).toContain(
      "Crea una aplicación a partir de una descripción o instala una plantilla.",
    );
    expect(markup).toContain("Empieza con una plantilla");
    // Starter template names and descriptions are data, not interface copy.
    expect(markup).toContain("Returns tracker");
    expect(markup).not.toContain("No apps installed yet");
  });

  it("switches back to the English empty state when the language changes", async () => {
    await changeLanguage("es-ES");
    expect(
      renderToStaticMarkup(<AppWorkspace workspace={workspace} api={api} initialApps={[]} />),
    ).toContain("Aún no hay aplicaciones instaladas");
    await changeLanguage("en");
    const english = renderToStaticMarkup(
      <AppWorkspace workspace={workspace} api={api} initialApps={[]} />,
    );
    expect(english).toContain("No apps installed yet");
    expect(english).toContain('lang="en"');
  });

  it("asks for a workspace in Spanish when none is selected", async () => {
    await changeLanguage("es-ES");
    const markup = renderToStaticMarkup(
      <PersonalAppsPanel workspace={null} onPickWorkspace={noop} />,
    );
    expect(markup).toContain("Selecciona un espacio de trabajo");
    expect(markup).toContain(
      "Las aplicaciones personales y sus registros pertenecen a un espacio de trabajo.",
    );
    expect(markup).toContain("Elegir espacio de trabajo");
    expect(markup).toContain('lang="es-ES"');
  });

  it("renders the new app and new record forms in Spanish and keeps user data", async () => {
    await changeLanguage("es-ES");
    const author = renderToStaticMarkup(
      <AppAuthor
        workspaceId="workspace"
        api={{ generate: vi.fn(), importDefinition: vi.fn() } as unknown as PersonalAppsAPI}
        onInstalled={noop}
        onCancel={noop}
      />,
    );
    expect(author).toContain('lang="es-ES"');
    expect(author).toContain("Crear una aplicación");
    expect(author).toContain("¿Qué te gustaría crear?");
    expect(author).toContain(
      "Crea un registro para los libros que presto. Muestra los préstamos vencidos y redacta un recordatorio.",
    );
    expect(author).toContain("Generar vista previa");
    expect(author).toContain("Cancelar");

    const template = renderToStaticMarkup(
      <AppAuthor
        workspaceId="workspace"
        api={{ importDefinition: vi.fn() } as unknown as PersonalAppsAPI}
        template={returnsTrackerDefinition}
        onInstalled={noop}
        onCancel={noop}
      />,
    );
    expect(template).toContain("Instalar plantilla");
    expect(template).toContain(
      "Instala una aplicación nueva con registros vacíos en este espacio de trabajo.",
    );
    expect(template).toContain("Nombre de la aplicación");
    expect(template).toContain("Instalar aplicación");
    expect(template).toContain("Campos");
    expect(template).toContain("Vistas");
    expect(template).toContain("Acciones de borrador");
    // Imported template copy and field labels remain verbatim data.
    expect(template).toContain("Returns tracker");
    expect(template).toContain("Return by");
    expect(template).toContain("Draft return request");

    const recordForm = renderToStaticMarkup(
      <AppRecordForm app={app} api={recordApi} onSaved={noop} onCancel={noop} />,
    );
    expect(recordForm).toContain("Nuevo registro");
    expect(recordForm).toContain("Rellenar desde un archivo o texto pegado");
    expect(recordForm).toContain("Archivo de origen");
    expect(recordForm).toContain("Texto de origen");
    expect(recordForm).toContain("Extraer con el modelo configurado");
    expect(recordForm).toContain("Guardar registro");
    expect(recordForm).toContain("Cancelar");
    expect(recordForm).toContain("Selecciona…");
    expect(recordForm).toContain("Return by");
  });

  it("interpolates app name and revision when editing an app", async () => {
    await changeLanguage("es-ES");
    const editing = renderToStaticMarkup(
      <AppAuthor workspaceId="workspace" api={api} app={app} onInstalled={noop} onCancel={noop} />,
    );
    expect(editing).toContain("Cambia tu aplicación");
    expect(editing).toContain("Returns tracker · Versión 3");
    expect(editing).toContain("¿Qué te gustaría cambiar?");
    expect(editing).toContain("Generar vista previa");
  });

  it("renders the linked record selector in Spanish", async () => {
    await changeLanguage("es-ES");
    const fields = returnsTrackerDefinition.fields;
    const definition: PersonalAppDefinition = {
      ...returnsTrackerDefinition,
      fields: [
        ...fields,
        { id: "client", label: "Client", type: "relation", targetCollectionId: "clients" },
      ],
    };
    const markup = renderToStaticMarkup(
      <PersonalAppCollectionContext.Provider value={{ findOptions: vi.fn() }}>
        <RelationInput
          field={definition.fields[definition.fields.length - 1]}
          value="r-1"
          onChange={noop}
        />
      </PersonalAppCollectionContext.Provider>,
    );
    expect(markup).toContain('lang="es-ES"');
    expect(markup).toContain('aria-label="Buscar registros de Client"');
    expect(markup).toContain('placeholder="Buscar registros vinculados"');
    expect(markup).toContain("Sin registro vinculado");
    expect(markup).toContain("Registro vinculado actual");
    expect(markup).toContain("Client");

    const required = renderToStaticMarkup(
      <PersonalAppCollectionContext.Provider value={{ findOptions: vi.fn() }}>
        <RelationInput
          field={{ ...definition.fields[definition.fields.length - 1], required: true }}
          value={undefined}
          onChange={noop}
        />
      </PersonalAppCollectionContext.Provider>,
    );
    expect(required).toContain("Elige un registro…");
    expect(recordTitle({ id: "r", revision: 1, values: {} }, fields)).toBe("Registro sin título");
  });

  it("renders the calendar and undated view in Spanish", async () => {
    await changeLanguage("es-ES");
    const calendar = renderToStaticMarkup(
      <PersonalAppCalendar
        rows={[]}
        fieldId="deadline"
        fields={returnsTrackerDefinition.fields}
        month="2026-03"
        undated={false}
        onMonth={noop}
        onUndated={noop}
        onOpen={noop}
        onAdd={noop}
        loading={false}
      />,
    );
    expect(calendar).toContain('lang="es-ES"');
    expect(calendar).toContain('aria-label="Calendario de registros"');
    expect(calendar).toContain('aria-label="Mes anterior"');
    expect(calendar).toContain('aria-label="Mes siguiente"');
    expect(calendar).toContain(">Hoy<");
    expect(calendar).toContain(">Sin fecha<");
    expect(calendar).toContain("Añadir registro el ");

    const undated = renderToStaticMarkup(
      <PersonalAppCalendar
        rows={[]}
        fieldId="deadline"
        fields={returnsTrackerDefinition.fields}
        month="2026-03"
        undated
        onMonth={noop}
        onUndated={noop}
        onOpen={noop}
        onAdd={noop}
        loading={false}
      />,
    );
    expect(undated).toContain("Registros sin fecha");
    expect(undated).toContain("No hay registros sin fecha.");
  });

  it("renders the version history selector in Spanish", async () => {
    await changeLanguage("es-ES");
    const versions: InstalledPersonalApp[] = [
      app,
      { ...app, revision: 2, definition: { ...app.definition, name: "Older returns" } },
    ];
    const markup = renderToStaticMarkup(
      <AppHistory
        app={app}
        api={api}
        initialVersions={versions}
        onRestored={noop}
        onClose={noop}
      />,
    );
    expect(markup).toContain('lang="es-ES"');
    expect(markup).toContain("Historial de versiones");
    expect(markup).toContain("Cerrar");
    expect(markup).toContain('aria-label="Versión"');
    expect(markup).toContain("Versión 3 · Actual");
    expect(markup).toContain("Versión 2");
    expect(markup).toContain("Vista previa de la definición de la aplicación");
    expect(markup).toContain("Campos");
    expect(markup).toContain("Vistas");
    expect(markup).toContain("Acciones de borrador");
    expect(markup).not.toContain("Version history");
  });

  it("translates folder import statuses at render time", async () => {
    const base = {
      file: { id: "one", name: "receipt.txt", size: 5 },
      source: "Desk lamp",
      state: "save_failed" as const,
      message: "",
      selected: false,
      skipped: false,
      reviewed: false,
      extracted: {},
      entered: {},
      evidence: {},
    };
    expect(folderCandidateStatus(base)).toBe("Save failed");
    await changeLanguage("es-ES");
    expect(folderCandidateStatus(base)).toBe("Error al guardar");
  });

  it("has separate Spanish singular and plural variants with named params", () => {
    expect(translate("es-ES", "personalApps.records.unitOne")).toBe("registro");
    expect(translate("es-ES", "personalApps.records.unitMany")).toBe("registros");
    expect(translate("es-ES", "personalApps.records.pageOf", { page: 1, total: 2 })).toBe(
      "Página 1 de 2",
    );
    expect(translate("es-ES", "personalApps.migration.blockedOne", { formattedCount: "1" })).toBe(
      "1 registro necesita un valor obligatorio válido. Actualiza los registros o propón un valor predeterminado y revisa de nuevo.",
    );
    expect(translate("es-ES", "personalApps.migration.blockedMany", { formattedCount: "2" })).toBe(
      "2 registros necesitan un valor obligatorio válido. Actualiza los registros o propón un valor predeterminado y revisa de nuevo.",
    );
    expect(translate("es-ES", "personalApps.folderImport.savedOne")).toBe("1 registro guardado.");
    expect(translate("es-ES", "personalApps.folderImport.savedMany", { count: 2 })).toBe(
      "2 registros guardados.",
    );
  });
});
