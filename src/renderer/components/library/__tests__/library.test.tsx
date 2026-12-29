import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FileHub } from "../../FileHub";
import { groupByPeriod, libraryFileTime, libraryPeriod } from "../library-dates";
import { LibraryFileTile, libraryFileKind } from "../LibraryFileTile";
import { canHaveThumbnail, coverCrop } from "../library-thumbnails";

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
    expect(renderToStaticMarkup(<LibraryFileTile file={{ name: "unknown.xyz" }} />)).toContain(
      'data-tone="plain"',
    );
  });

  it("previews pictures the app can draw, up to a size worth reading for a small tile", () => {
    expect(canHaveThumbnail({ name: "photo.JPG", size: 4_000_000 })).toBe(true);
    expect(canHaveThumbnail({ name: "photo.png", size: 60_000_000 })).toBe(false);
    expect(canHaveThumbnail({ name: "photo.png", size: 0 })).toBe(false);
    expect(canHaveThumbnail({ name: "layers.psd", size: 1000 })).toBe(false);
    expect(canHaveThumbnail({ name: "report.pdf", size: 1000 })).toBe(false);
  });

  it("crops the middle of a picture to the tile", () => {
    expect(coverCrop(1600, 600)).toEqual({ x: 400, y: 0, width: 800, height: 600 });
    expect(coverCrop(400, 1300)).toEqual({ x: 0, y: 500, width: 400, height: 300 });
  });
});

it("opens the Library on what sessions made, not on the project folder", () => {
  const markup = renderToStaticMarkup(<FileHub />);
  const pressed = markup.match(/<button[^>]*aria-pressed="true"[^>]*>([^<]*)/g);
  expect(pressed).toHaveLength(1);
  expect(pressed?.[0]).toMatch(/Created$/);
  expect(markup).toContain('placeholder="Search created files"');
});
