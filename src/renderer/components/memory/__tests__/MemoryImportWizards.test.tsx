import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { changeLanguage, prepareLanguageRestore } from "../../../i18n";
import { ChatGPTImportWizard } from "../../ChatGPTImportWizard";
import { PromptMemoryImportWizard } from "../../PromptMemoryImportWizard";

// Server rendering reads the getServerSnapshot branch of useSyncExternalStore, which always
// returns the default language. Point the hook at the live store snapshot instead.
vi.mock("../../../i18n/useLanguage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../i18n/useLanguage")>();
  const { getLanguage: readLanguage } = await import("../../../i18n");
  return {
    ...actual,
    useLanguage: () => readLanguage(),
  };
});

const visible = (html: string) => html.replace(/<!-- -->/g, "");

afterEach(() => {
  prepareLanguageRestore()(undefined);
  vi.unstubAllGlobals();
});

describe("Lote 26A: memory import wizards in English and Spanish", () => {
  it("renders the ChatGPT import tutorial in English with its rich-text elements", async () => {
    await changeLanguage("en");
    const html = visible(
      renderToStaticMarkup(<ChatGPTImportWizard workspaceId="ws-1" onClose={vi.fn()} />),
    );
    for (const text of [
      "Import ChatGPT History",
      "How to export your ChatGPT data",
      "Open ChatGPT Settings",
      "Go to ",
      "chatgpt.com",
      "and click your profile icon in the top-right corner, then select ",
      "<strong>Settings</strong>",
      "Request your data export",
      "Navigate to <strong>Data Controls</strong> and click <strong>Export data</strong>. Click <strong>Confirm export</strong>.",
      "Download the ZIP",
      "Select conversations.json",
      "Inside the unzipped folder, find the file called ",
      "<code",
      "conversations.json",
      "How CoWork uses the export",
      "I have my export ready",
      "Cancel",
    ]) {
      expect(html).toContain(text);
    }
    expect(html).not.toContain("{site}");
    expect(html).not.toContain("{settings}");
    expect(html).not.toContain("{dataControls}");
    expect(html).not.toContain("{file}");
  });

  it("renders the ChatGPT import tutorial in Spanish and keeps brand and file names", async () => {
    await changeLanguage("es-ES");
    const html = visible(
      renderToStaticMarkup(<ChatGPTImportWizard workspaceId="ws-1" onClose={vi.fn()} />),
    );
    for (const text of [
      "Importar historial de ChatGPT",
      "Cómo exportar tus datos de ChatGPT",
      "Abre la configuración de ChatGPT",
      "Ve a ",
      "chatgpt.com",
      "haz clic en el icono de tu perfil en la esquina superior derecha y selecciona ",
      "<strong>Configuración</strong>",
      "Solicita la exportación de tus datos",
      "Ve a <strong>Controles de datos</strong> y haz clic en <strong>Exportar datos</strong>. Haz clic en <strong>Confirmar exportación</strong>.",
      "Descarga el ZIP",
      "OpenAI te enviará un enlace de descarga por correo.",
      "Selecciona conversations.json",
      "Dentro de la carpeta descomprimida, busca el archivo llamado ",
      "conversations.json",
      "Cómo usa CoWork la exportación",
      "Ya tengo mi exportación lista",
      "Cancelar",
    ]) {
      expect(html).toContain(text);
    }
    expect(html).not.toContain("How to export your ChatGPT data");
    expect(html).not.toContain("{site}");
    expect(html).not.toContain("{settings}");
    expect(html).not.toContain("{dataControls}");
    expect(html).not.toContain("{file}");
  });

  it("renders the prompt memory import wizard in English", async () => {
    await changeLanguage("en");
    const html = renderToStaticMarkup(
      <PromptMemoryImportWizard workspaceId="ws-1" onClose={vi.fn()} />,
    );
    for (const text of [
      "Import memory to CoWork",
      'aria-label="Close import popup"',
      "Copy this prompt into a chat with your other AI provider",
      'aria-label="Memory export prompt"',
      "Show all",
      "Copy",
      "Paste results below to add to CoWork&#x27;s memory",
      "Paste your memory details here",
      "Exported from",
      "Keep private (used only in this workspace)",
      "Cancel",
      "Add to memory",
    ]) {
      expect(html).toContain(text);
    }
    for (const provider of [
      "ChatGPT",
      "Claude",
      "Gemini",
      "Meta AI",
      "Perplexity",
      "Copilot",
      "Grok",
    ]) {
      expect(html).toContain(`value="${provider}"`);
      expect(html).toContain(`>${provider}</option>`);
    }
    expect(html).toContain('<option value="Other">Other</option>');
  });

  it("renders the prompt memory import wizard in Spanish and keeps brands and the Other value", async () => {
    await changeLanguage("es-ES");
    const html = renderToStaticMarkup(
      <PromptMemoryImportWizard workspaceId="ws-1" onClose={vi.fn()} />,
    );
    for (const text of [
      "Importar memoria a CoWork",
      'aria-label="Cerrar ventana de importación"',
      "Copia este prompt en un chat con tu otro proveedor de IA",
      'aria-label="Prompt de exportación de memoria"',
      "Mostrar todo",
      "Copiar",
      "Pega los resultados abajo para añadirlos a la memoria de CoWork",
      "Pega aquí los detalles de tu memoria",
      "Exportado desde",
      "Mantener en privado (solo se usa en este espacio de trabajo)",
      "Cancelar",
      "Añadir a la memoria",
    ]) {
      expect(html).toContain(text);
    }
    for (const provider of [
      "ChatGPT",
      "Claude",
      "Gemini",
      "Meta AI",
      "Perplexity",
      "Copilot",
      "Grok",
    ]) {
      expect(html).toContain(`value="${provider}"`);
      expect(html).toContain(`>${provider}</option>`);
    }
    expect(html).toContain('<option value="Other">Otro</option>');
    expect(html).not.toContain("Import memory to CoWork");
    expect(html).not.toContain("Add to memory");
  });
});
