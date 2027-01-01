import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { LibraryArtifactFile } from "../../../../shared/file-hub";
import { FileHub } from "../../FileHub";
import { groupByPeriod, libraryFileTime, libraryPeriod } from "../library-dates";
import { neighborOf } from "../library-keys";
import {
  folderInProject,
  groupIntoRuns,
  isResult,
  namesProject,
  sharedFolder,
  splitRun,
} from "../library-runs";
import { LibraryThumb, formatLength, libraryFileKind, openingLines } from "../LibraryThumb";
import { canHaveThumbnail, fitInside } from "../library-thumbnails";

const at = (...parts: [number, number, number, number?, number?]) => new Date(...parts).getTime();
const now = at(2026, 11, 29, 9);

describe("when a Library file was made", () => {
  it("counts calendar days, not hours", () => {
    expect(libraryPeriod(at(2026, 11, 29, 0, 1), now)).toBe("Today");
    expect(libraryPeriod(at(2026, 11, 28, 23, 59), now)).toBe("Yesterday");
    expect(libraryPeriod(at(2026, 11, 27, 23, 59), now)).toBe("Previous 7 days");
    expect(libraryPeriod(at(2026, 11, 22, 0, 1), now)).toBe("Previous 7 days");
  });

  it("then goes by month, and names the year once it is another one", () => {
    const month = (date: number, options: Intl.DateTimeFormatOptions) =>
      new Date(date).toLocaleDateString(undefined, options);
    const early = at(2026, 11, 2);
    const older = at(2025, 11, 31);
    expect(libraryPeriod(early, now)).toBe(month(early, { month: "long" }));
    expect(libraryPeriod(older, now)).toBe(month(older, { month: "long", year: "numeric" }));
  });

  it("does not put a file from a clock that runs ahead under another day", () => {
    expect(libraryPeriod(at(2026, 11, 30, 1), now)).toBe("Today");
  });

  it("shows the time for the last two days and the date before that", () => {
    expect(libraryFileTime(at(2026, 11, 28, 14, 5), now)).toMatch(/05/);
    expect(libraryFileTime(at(2026, 11, 25, 14, 5), now)).toMatch(/25/);
  });

  it("keeps one heading for a period that continues on the next page", () => {
    const files = [
      { id: 1, modifiedAt: at(2026, 11, 29, 8) },
      { id: 2, modifiedAt: at(2026, 11, 28, 8) },
      { id: 3, modifiedAt: at(2026, 11, 28, 7) },
    ];
    expect(groupByPeriod(files, now).map((group) => group.files.map((file) => file.id))).toEqual([
      [1],
      [2, 3],
    ]);
  });
});

describe("what a Library file looks like", () => {
  it("goes by the name first, then by the type", () => {
    expect(libraryFileKind({ name: "Budget.XLSX" }).tone).toBe("sheet");
    expect(libraryFileKind({ name: "notes", mimeType: "text/plain" }).tone).toBe("plain");
    expect(libraryFileKind({ name: "clip", mimeType: "video/mp4" }).tone).toBe("picture");
    expect(libraryFileKind({ name: "photos.pdf", isDirectory: true }).tone).toBe("folder");
    expect(renderToStaticMarkup(<LibraryThumb file={{ name: "unknown.xyz" }} />)).toContain(
      'data-tone="plain"',
    );
  });

  it("asks only for files that can be opened and have something to show", () => {
    const file = (name: string, size = 1000, metadata?: Record<string, unknown>) => ({
      name,
      size,
      path: `/project/${name}`,
      source: "local" as const,
      modifiedAt: 1,
      metadata: metadata ?? { workspacePath: "/project" },
    });
    expect(canHaveThumbnail(file("film.mp4", 9_000_000_000))).toBe(true);
    expect(canHaveThumbnail(file("music.wav"))).toBe(true);
    expect(canHaveThumbnail(file("photo.png", 0))).toBe(false);
    expect(canHaveThumbnail(file("source.zip"))).toBe(false);
    expect(canHaveThumbnail(file("photo.png", 1000, {}))).toBe(false);
    expect(canHaveThumbnail({ ...file("photos"), isDirectory: true })).toBe(false);
  });

  it("makes a picture smaller, never larger, and keeps its proportions", () => {
    expect(fitInside(2800, 1400)).toEqual({ width: 560, height: 280 });
    expect(fitInside(700, 1400)).toEqual({ width: 280, height: 560 });
    expect(fitInside(64, 32)).toEqual({ width: 64, height: 32 });
  });

  it("draws sound, tables and the length of a video", () => {
    const draw = (name: string, thumbnail: Parameters<typeof LibraryThumb>[0]["thumbnail"]) =>
      renderToStaticMarkup(<LibraryThumb file={{ name }} thumbnail={thumbnail} />);
    const film = { type: "picture" as const, dataUrl: "data:image/jpeg;base64,AA==", seconds: 84 };
    expect(draw("film.mp4", film)).toContain(">1:24<");
    const sound = draw("a.wav", { type: "sound", levels: [0, 0.5, 1], seconds: 3 });
    expect(sound).toContain("height:50%");
    expect(draw("a.csv", { type: "table", rows: [["Price"], ["<b>"]] })).toContain("&lt;b&gt;");
    expect(formatLength(0.2)).toBe("0:01");
    expect(formatLength(3723)).toBe("1:02:03");
  });

  it("shows the words of a note without its marks", () => {
    const note = "---\nid: 4\n---\n# Plan\n\n- **Film** the [harbour](https://example.com)\n---\n";
    expect(openingLines(note, 5)).toEqual([
      { heading: true, text: "Plan" },
      { heading: false, text: "Film the harbour" },
    ]);
  });
});

describe("how created files are put together", () => {
  const minute = 60_000;
  const made = (name: string, minutesAgo: number, taskId = "sound", folder = "sound/v2") =>
    ({
      id: `${taskId}-${name}-${minutesAgo}`,
      name,
      path: `/project/${folder}/${name}`,
      source: "artifacts",
      mimeType: "",
      size: 1,
      modifiedAt: now - minutesAgo * minute,
      metadata: {
        artifactId: name,
        taskId,
        taskTitle: taskId,
        workspaceId: "w",
        workspaceName: "Film",
        workspacePath: "/project",
      },
    }) satisfies LibraryArtifactFile;
  const names = (files: readonly { name: string }[]) => files.map(({ name }) => name);

  it("keeps the rounds of a session apart, and sessions that worked side by side", () => {
    const runs = groupIntoRuns([
      made("review.mp4", 1),
      made("notes.md", 2, "other"),
      made("music.wav", 3),
      made("review.mov", 200),
    ]);
    expect(runs.map((run) => names(run.files))).toEqual([
      ["review.mp4", "music.wav"],
      ["notes.md"],
      ["review.mov"],
    ]);
  });

  it("puts sounds and notes beside a video, but not when they are all there is", () => {
    const { results, others } = splitRun([
      made("music.wav", 1),
      made("review.mp4", 2),
      made("README.md", 3),
    ]);
    expect(names(results)).toEqual(["review.mp4"]);
    expect(names(others)).toEqual(["music.wav", "README.md"]);
    expect(names(splitRun([made("a.wav", 1), made("b.md", 2)]).results)).toEqual(["a.wav"]);
    expect(splitRun([made("b.md", 2)]).others).toEqual([]);
    expect(isResult({ name: "main.py" })).toBe(false);
    expect(isResult({ name: "film.mp4", isDirectory: true })).toBe(false);
  });

  it("names the folder that files with the same name differ by", () => {
    expect(folderInProject(made("music.wav", 1))).toBe("sound/v2");
    expect(folderInProject({ ...made("a", 1), path: "/project/a" })).toBe("");
    expect(folderInProject({ ...made("a", 1), path: "/projects/x/a" })).toBe("");
    expect(sharedFolder(["sound/v2", "sound/v2/stems", "sound/v2"])).toBe("sound/v2");
    expect(sharedFolder(["sound/v2", "sound/v21"])).toBe("sound");
    expect(sharedFolder(["sound", ""])).toBe("");
  });

  it("says the project once", () => {
    expect(namesProject("@astra-sound · The-Next-Algorithm", "The-Next-Algorithm")).toBe(true);
    expect(namesProject("Mix the film", "The-Next-Algorithm")).toBe(false);
  });
});

describe("arrow keys between cards", () => {
  const box = (column: number, row: number) => ({
    left: column * 110,
    right: column * 110 + 100,
    top: row * 110,
    bottom: row * 110 + 100,
  });
  const boxes = [box(0, 0), box(1, 0), box(2, 0), box(0, 1), box(1, 1)];

  it("goes along a row and straight up and down", () => {
    expect(neighborOf(boxes, 0, "ArrowRight")).toBe(1);
    expect(neighborOf(boxes, 1, "ArrowDown")).toBe(4);
    expect(neighborOf(boxes, 2, "ArrowDown")).toBe(4);
    expect(neighborOf(boxes, 4, "ArrowUp")).toBe(1);
  });

  it("stops at the ends", () => {
    expect(neighborOf(boxes, 0, "ArrowUp")).toBe(-1);
    expect(neighborOf(boxes, 0, "ArrowLeft")).toBe(-1);
    expect(neighborOf(boxes, 4, "ArrowRight")).toBe(-1);
  });
});

it("opens the Library on what sessions made, not on the project folder", () => {
  const markup = renderToStaticMarkup(<FileHub />);
  const pressed = markup.match(/<button[^>]*aria-pressed="true"[^>]*>([^<]*)/g);
  expect(pressed).toHaveLength(1);
  expect(pressed?.[0]).toMatch(/Created$/);
  expect(markup).toContain('aria-label="Search created files"');
});
