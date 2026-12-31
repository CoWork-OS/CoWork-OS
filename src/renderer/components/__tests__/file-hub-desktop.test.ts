import { describe, expect, it } from "vitest";
import { resolveViewerWorkspacePath, withoutRepeats } from "../FileHub";
import type { UnifiedFile } from "../../../shared/file-hub";

it("lists a created file once when a search also finds it in the project folder", () => {
  const file = (path: string, source: UnifiedFile["source"]): UnifiedFile => ({
    id: `${source}:${path}`,
    name: path.slice(1),
    path,
    source,
    mimeType: "image/png",
    size: 1,
    modifiedAt: 1,
  });
  const found = [
    file("/poster.png", "local"),
    file("/poster-notes.md", "local"),
    file("/poster.png", "artifacts"),
    file("/poster.png", "dropbox"),
  ];
  expect(withoutRepeats(found).map((entry) => entry.id)).toEqual([
    "artifacts:/poster.png",
    "local:/poster-notes.md",
    // The same path in a connected account is another file.
    "dropbox:/poster.png",
  ]);
});

describe("resolveViewerWorkspacePath", () => {
  it("uses the workspace root the main process listed the file under", () => {
    expect(
      resolveViewerWorkspacePath(
        {
          path: "/Users/example/project/docs/plan.md",
          metadata: { workspacePath: "/Users/example/project" },
        },
        ["/Users/example"],
      ),
    ).toBe("/Users/example/project");
  });

  it("falls back to the innermost known workspace that contains the file", () => {
    expect(
      resolveViewerWorkspacePath({ path: "/Users/example/project/docs/plan.md" }, [
        "/Users/example",
        "/Users/example/project/",
        "/Users/example/projects",
      ]),
    ).toBe("/Users/example/project/");
  });

  it("does not treat a sibling folder with a shared prefix as containing the file", () => {
    expect(
      resolveViewerWorkspacePath({ path: "/Users/example/project-two/a.txt" }, [
        "/Users/example/project",
      ]),
    ).toBe("/Users/example/project-two");
  });

  it("falls back to the file's own folder when no workspace contains it", () => {
    expect(resolveViewerWorkspacePath({ path: "/tmp/output/report.pdf" }, [])).toBe("/tmp/output");
    expect(resolveViewerWorkspacePath({ path: "C:\\work\\report.docx" }, [])).toBe("C:\\work");
    expect(resolveViewerWorkspacePath({ path: "C:\\report.docx" }, [])).toBe("C:\\");
    expect(resolveViewerWorkspacePath({ path: "report.pdf" }, [])).toBeUndefined();
  });
});
