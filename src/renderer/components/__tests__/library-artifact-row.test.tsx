import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { LibraryArtifactFile } from "../../../shared/file-hub";
import {
  LibraryArtifactControls,
  LibraryArtifactRow,
  isLibraryArtifactFile,
} from "../LibraryArtifactList";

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
  it("includes the branch and agent in the visible and accessible source identity", () => {
    const identity = "review/filter · Claude Code";
    const markup = renderToStaticMarkup(
      <LibraryArtifactRow
        file={file}
        onPreview={vi.fn()}
        sourceLabels={new Map([["t", identity]])}
      />,
    );
    expect(markup).toContain("Preview report.pdf from Draft findings, Research, " + identity);
    expect(markup).toContain(">" + identity + "<");
    expect(markup).toContain('data-library-row="artifact:report"');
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
