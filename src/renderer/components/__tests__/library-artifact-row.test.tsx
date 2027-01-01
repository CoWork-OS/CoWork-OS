import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { LibraryArtifactFile } from "../../../shared/file-hub";
import { TEMP_WORKSPACE_ID } from "../../../shared/types";
import {
  LibraryArtifactControls,
  LibraryArtifactRow,
  LibraryRunGroup,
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
  it("keeps the original session accessible when previewing another version or missing file", () => {
    const markup = renderToStaticMarkup(
      <LibraryArtifactControls
        file={file}
        onOpenSourceTask={vi.fn()}
        onUseArtifact={vi.fn()}
        showReuse={false}
      />,
    );
    expect(markup).toContain("Open session");
    expect(markup).not.toContain("disabled");
    expect(markup).not.toContain("new session");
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
  it("names where a new session with the file starts", () => {
    const controls = (destinationName?: string) =>
      renderToStaticMarkup(
        <LibraryArtifactControls
          file={file}
          destinationName={destinationName}
          onOpenSourceTask={vi.fn()}
          onUseArtifact={vi.fn()}
        />,
      );
    expect(controls("Publishing")).toContain("Use report.pdf in a new session in Publishing");
    // With no project open the file's own is used; an empty name means a session without one.
    expect(controls()).toContain("Use report.pdf in a new session in Research");
    expect(controls("")).toContain('"Use report.pdf in a new session"');
    expect(controls()).not.toContain('disabled=""');
  });

  it("shows the session and project, and offers a menu for the rest", () => {
    const markup = renderToStaticMarkup(
      <LibraryArtifactRow file={file} onPreview={vi.fn()} onOpenSourceTask={vi.fn()} />,
    );
    expect(markup).toContain('aria-label="Open session Draft findings"');
    expect(markup).toContain(">Research<");
    expect(markup).toContain('aria-label="More actions for report.pdf"');
    expect(markup).not.toContain('disabled=""');
    const guest = renderToStaticMarkup(<LibraryArtifactRow file={file} onPreview={vi.fn()} />);
    expect(guest.match(/disabled=""/g)).toHaveLength(1);
  });

  it("puts what a session made in one go under its name, with the folder said once", () => {
    const made = (name: string) => ({
      ...file,
      id: name,
      name,
      path: `/project/mix/v2/${name}`,
      metadata: { ...file.metadata, taskTitle: "@sound · Research" },
    });
    const files = ["review.mp4", "music.wav", "notes.md"].map(made);
    const markup = renderToStaticMarkup(
      <LibraryRunGroup run={{ id: "r", files }} onPreview={vi.fn()} onOpenSourceTask={vi.fn()} />,
    );
    expect(markup.match(/aria-label="Open session @sound · Research"/g)).toHaveLength(1);
    expect(markup.match(/>mix\/v2</g)).toHaveLength(1);
    // The session's name holds the project already.
    expect(markup).not.toContain(">Research<");
    expect(markup.match(/class="library-card /g)).toHaveLength(1);
    expect(markup.match(/class="library-line /g)).toHaveLength(2);
  });

  it("holds back a long list of results until it is asked for", () => {
    const files = Array.from({ length: 20 }, (_, index) => ({
      ...file,
      id: String(index),
      name: `frame-${index}.png`,
      path: `/project/frame-${index}.png`,
    }));
    const markup = renderToStaticMarkup(
      <LibraryRunGroup run={{ id: "r", files }} onPreview={vi.fn()} />,
    );
    expect(markup.match(/class="library-card /g)).toHaveLength(8);
    expect(markup).toContain("Show 12 more");
  });

  it("does not name the scratch folder of a session without a project", () => {
    const scratch = {
      ...file,
      metadata: {
        ...file.metadata,
        workspaceId: TEMP_WORKSPACE_ID,
        workspaceName: "Temporary Workspace",
      },
    };
    const markup = renderToStaticMarkup(<LibraryArtifactRow file={scratch} onPreview={vi.fn()} />);
    expect(markup).toContain("Preview report.pdf from Draft findings");
    expect(markup).not.toContain("Temporary Workspace");
  });

  it("keeps historical Recent entries and non-artifact files on the standard preview path", () => {
    expect(isLibraryArtifactFile(file)).toBe(true);
    expect(isLibraryArtifactFile({ ...file, source: "local" })).toBe(false);
    expect(
      isLibraryArtifactFile({ ...file, metadata: { taskId: "t", workspacePath: "/project" } }),
    ).toBe(false);
  });
});
