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

  describe("next to a download", () => {
    const run = (commandId: string, command: string, during: () => void) => {
      files.command({ commandId, command, type: "start" });
      during();
      files.command({ commandId, command, type: "end" });
    };
    const download = 'get(){ curl -sL -o "$2" "$1"; }\nget https://example.com/a real.webm & wait';

    it("does not show what was only downloaded", async () => {
      run("1", `${download}; ffprobe -v error real.webm`, () => write("ref/real.webm"));
      await files.finish("I compared both and found four differences.");
      expect(events).toEqual([]);
    });

    it("shows a download that the answer names", async () => {
      run("1", download, () => write("real.webm"));
      await files.finish("I saved it as real.webm.");
      expect(events).toEqual([["file_created", { path: "real.webm", type: "video" }]]);
    });

    it.each([
      ["a command beside the download", download, "npm run render"],
      [
        "a command that only asks this computer",
        "curl -s http://localhost:3000/ok; npm run x",
        "true",
      ],
    ])("shows the unnamed result of %s", async (_name, first, second) => {
      files.command({ commandId: "1", command: first, type: "start" });
      run("2", second, () => write("film.mp4"));
      files.command({ commandId: "1", command: first, type: "end" });
      await files.finish("The film is ready.");
      expect(events).toEqual([["file_created", { path: "film.mp4", type: "video" }]]);
    });

    it.each([
      ["another command", "true", "ffmpeg -i real.webm film.mp4"],
      ["the same command", `${download}; ffmpeg -y -i real.webm film.mp4`, "true"],
      ["a script in it", `${download}\npython3 - <<'E'\nsave('film.mp4')\nE`, "true"],
    ])("shows what %s made of it", async (_name, first, second) => {
      run("1", download, () => write("real.webm", 1));
      files.command({ commandId: "2", command: first, type: "start" });
      run("3", second, () => write("film.mp4"));
      files.command({ commandId: "2", command: first, type: "end" });
      await files.finish("Done!");
      expect(events).toEqual([["file_created", { path: "film.mp4", type: "video" }]]);
    });
  });

  it("plays an earlier video again when a later answer points at it", async () => {
    write("old/film.mp4", 90_000);
    write("out/film.mp4", 60_000);
    write("other.mp4", 60_000);
    write("notes.txt", 60_000);
    const player = (file: string) => [
      "assistant_message",
      {
        message: `::video{path="${file}" title="film.mp4"}`,
        internal: true,
        generatedBy: "media_preview",
      },
    ];
    // It is not a file that this turn made.
    expect(await files.finish("It's finished: `cp /tmp/x/film.mp4 ~/Movies`")).toEqual([]);
    expect(events).toEqual([player("out/film.mp4")]);
    events.length = 0;
    await files.finish("The first cut is old/film.mp4");
    expect(events).toEqual([player("old/film.mp4")]);
    events.length = 0;
    await files.finish("Nothing is running. See notes.txt");
    expect(events).toEqual([]);
    write("new.mp4");
    await files.finish("new.mp4 replaces film.mp4");
    expect(events).toEqual([["file_created", { path: "new.mp4", type: "video" }]]);
  });

  it("shows a few pictures, but not the frames of something or one it only looked at", async () => {
    write("chart.png");
    write("check.png");
    expect(files.lookedAt(path.join(root, "check.png"))).toEqual({ picturePath: "check.png" });
    await files.finish("Done!");
    expect(events).toEqual([["file_created", { path: "chart.png", type: "image" }]]);
    events.length = 0;
    for (let index = 0; index < 30; index += 1) write(`frames/${index}.png`);
    await files.finish("Done!");
    expect(events).toEqual([]);
  });

  it("keeps each version of a picture it looked at, also when the file changes or goes", () => {
    const png = (content: string) => ({
      mediaType: "image/png",
      data: Buffer.from(content).toString("base64"),
    });
    const look = (content: string) => {
      write("out/still.png");
      return files.lookedAt("out/still.png", png(content))!;
    };
    const first = look("dark");
    const second = look("bright");
    fs.rmSync(path.join(root, "out/still.png"));
    expect(first).toEqual({
      picturePath: expect.stringMatching(/^\.cowork\/tmp\/seen-pictures\/still-[0-9a-f]{12}\.png$/),
      pictureSource: "out/still.png",
    });
    expect(fs.readFileSync(path.join(root, first.picturePath), "utf8")).toBe("dark");
    expect(fs.readFileSync(path.join(root, second.picturePath), "utf8")).toBe("bright");
    // The same picture again is the same copy.
    expect(look("dark")).toEqual(first);
  });

  it("does not follow a link out of the workspace when it keeps a picture", () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "cc-outside-"));
    try {
      fs.mkdirSync(path.join(root, ".cowork"));
      fs.symlinkSync(outside, path.join(root, ".cowork/tmp"));
      write("still.png");
      const picture = { mediaType: "image/png", data: "eA==" };
      expect(files.lookedAt("still.png", picture)).toEqual({ picturePath: "still.png" });
      expect(fs.readdirSync(path.join(outside, "seen-pictures"))).toEqual([]);
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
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
