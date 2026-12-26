import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TurnFiles } from "../turn-files";

describe("the files a turn made", () => {
  let root: string;
  let events: Array<[string, Record<string, unknown>]>;
  let files: TurnFiles;
  const write = (name: string, age = 0) => {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "x");
    const time = (Date.now() - age) / 1000;
    fs.utimesSync(file, time, time);
  };

  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cc-files-")));
    events = [];
    files = new TurnFiles(root, (type, payload) => events.push([type, payload]));
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it("plays the video that the answer names, and leaves its pieces out", async () => {
    write("out/p1.mp4");
    write("out/p2.mp4");
    write("out/film.mp4");
    write("out/frame.png");
    const made = await files.finish("The film is ready: `open out/film.mp4`");
    expect(events).toEqual([["file_created", { path: "out/film.mp4", type: "video" }]]);
    expect(made).toEqual([path.join(root, "out/film.mp4")]);
  });

  it("does not take one name for the end of another", async () => {
    write("film.mp4");
    write("old-film.mp4");
    await files.finish("See old-film.mp4. Also film.mp4.bak and my-film.mp4");
    expect(events.map(([, { path: file }]) => file)).toEqual(["old-film.mp4"]);
  });

  it("shows the newest video when the answer names none", async () => {
    write("p1.mp4");
    write("final.mp4", -5_000);
    await files.finish("Done!");
    expect(events).toEqual([["file_created", { path: "final.mp4", type: "video" }]]);
  });

  it("shows a few pictures, but not the frames of something or one it only looked at", async () => {
    write("chart.png");
    write("check.png");
    expect(files.lookedAt(path.join(root, "check.png"))).toBe("check.png");
    await files.finish("Done!");
    expect(events).toEqual([["file_created", { path: "chart.png", type: "image" }]]);
    events.length = 0;
    for (let index = 0; index < 30; index += 1) write(`frames/${index}.png`);
    await files.finish("Done!");
    expect(events).toEqual([]);
  });

  it("lists other named results, and nothing old, hidden or outside", async () => {
    write("report.pdf");
    write("old.pdf", 60 * 60_000);
    write(".cache/report.pdf");
    write("node_modules/x/report.pdf");
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "cc-outside-"));
    fs.writeFileSync(path.join(outside, "linked.mp4"), "x");
    fs.symlinkSync(outside, path.join(root, "link"));
    fs.symlinkSync(path.join(outside, "linked.mp4"), path.join(root, "linked.mp4"));
    await files.finish("Wrote report.pdf, old.pdf and linked.mp4");
    fs.rmSync(outside, { recursive: true, force: true });
    expect(events).toEqual([["file_created", { path: "report.pdf" }]]);
  });

  it("counts what it wrote itself once, and only inside the workspace", async () => {
    write("a.md");
    files.changed(path.join(root, "a.md"), true);
    files.changed(path.join(root, "b.md"), false);
    files.changed("/etc/x", true);
    await files.finish("Wrote a.md");
    expect(events).toEqual([
      ["file_created", { path: "a.md" }],
      ["file_modified", { path: "b.md" }],
    ]);
    expect(files.lookedAt("/etc/x.png")).toBeUndefined();
    expect(files.lookedAt("notes.txt")).toBeUndefined();
  });
});
