import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { LibraryArtifactFile } from "../../../shared/file-hub";
import { useLanguage } from "../../i18n/useLanguage";
import {
  LibraryArtifactControls,
  LibraryArtifactRow,
  isLibraryArtifactFile,
} from "../LibraryArtifactList";

vi.mock("../../i18n/useLanguage", () => ({ useLanguage: vi.fn(() => "en") }));

const file: LibraryArtifactFile = {
  id: "artifact:report",
  path: "/project/report.pdf",
  name: "report.pdf",
  source: "artifacts",
  mimeType: "application/pdf",
  size: 12,
  modifiedAt: 123,
  metadata: {
    artifactId: "report",
    workspaceId: "w",
    workspaceName: "Research",
    workspacePath: "/project",
    taskId: "t",
    taskTitle: "Draft findings",
  },
};

describe("desktop Library artifact actions", () => {
  it("keeps the original source task accessible when previewing another version or missing file", () => {
    const markup = renderToStaticMarkup(
      <LibraryArtifactControls
        file={file}
        onOpenSourceTask={vi.fn()}
        onUseArtifact={vi.fn()}
        showReuse={false}
      />,
    );
    expect(markup).toContain("Open source task");
    expect(markup).not.toContain("disabled");
    expect(markup).not.toContain("Use in new task");
  });
  it("names the destination when reusing an artifact across workspaces", () => {
    const markup = renderToStaticMarkup(
      <LibraryArtifactRow
        file={file}
        destinationName="Publishing"
        onPreview={vi.fn()}
        onOpenSourceTask={vi.fn()}
        onUseArtifact={vi.fn()}
      />,
    );
    expect(markup).toContain("Use report.pdf in a new task in Publishing");
    expect(markup).toContain("Preview report.pdf from Draft findings, Research");
    expect(markup).not.toContain('disabled=""');
  });

  it("shows workspace and task labels and disables actions without host callbacks", () => {
    const markup = renderToStaticMarkup(<LibraryArtifactRow file={file} onPreview={vi.fn()} />);
    expect(markup).toContain("Workspace · Research");
    expect(markup).toContain("Task · Draft findings");
    expect(markup).toContain("Use report.pdf in a new task in Research");
    expect(markup.match(/disabled=""/g)).toHaveLength(2);
  });

  it("keeps historical Recent entries and non-artifact files on the standard preview path", () => {
    expect(isLibraryArtifactFile(file)).toBe(true);
    expect(isLibraryArtifactFile({ ...file, source: "local" })).toBe(false);
    expect(
      isLibraryArtifactFile({ ...file, metadata: { taskId: "t", workspacePath: "/project" } }),
    ).toBe(false);
  });
});

describe("Spanish Library artifact actions", () => {
  it("translates row labels, actions and accessibility names", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    const markup = renderToStaticMarkup(
      <LibraryArtifactRow
        file={file}
        destinationName="Publicación"
        onPreview={vi.fn()}
        onOpenSourceTask={vi.fn()}
        onUseArtifact={vi.fn()}
      />,
    );
    expect(markup).toContain("Espacio de trabajo · Research");
    expect(markup).toContain("Tarea · Draft findings");
    expect(markup).toContain("Usar report.pdf en una nueva tarea en Publicación");
    expect(markup).toContain("Vista previa de report.pdf de Draft findings, Research");
    expect(markup).toContain("Abrir tarea de origen");
    vi.mocked(useLanguage).mockReturnValue("en");
  });

  it("keeps artifact and document names verbatim while translating the chrome", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    const markup = renderToStaticMarkup(
      <LibraryArtifactControls
        file={file}
        onOpenSourceTask={vi.fn()}
        onUseArtifact={vi.fn()}
        showReuse={false}
      />,
    );
    expect(markup).toContain("Abrir tarea de origen");
    expect(markup).toContain("report.pdf");
    expect(markup).not.toContain("Use in new task");
    vi.mocked(useLanguage).mockReturnValue("en");
  });
});
