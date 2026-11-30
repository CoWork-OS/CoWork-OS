import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { RecordingFiles } from "../recording-files";

const ID = "0b8f6a52-6f0e-4c4f-9a59-1d2a3b4c5d6e";
const OTHER = "9c1e2d3f-4a5b-4c6d-8e7f-0a1b2c3d4e5f";
const bytes = (n: number) => new Uint8Array(n).fill(7);

let root: string;
let files: RecordingFiles;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "recording-files-"));
  files = new RecordingFiles(root);
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe("RecordingFiles", () => {
  it("keeps parts on disk for the owner only, in order", () => {
    files.create(ID, { startedAt: 1000, callAudio: "on", partMs: 60_000 });
    files.writePart(ID, 1, bytes(10));
    files.writePart(ID, 0, bytes(20));
    const parts = files.parts(ID);
    expect(parts.map((part) => part.index)).toEqual([0, 1]);
    const mode = fs.statSync(parts[0].audioPath!).mode & 0o777;
    expect(mode).toBe(0o600);
    expect(fs.statSync(path.join(root, ID)).mode & 0o777).toBe(0o700);
  });

  it("prefers a finished part over the snapshot taken while recording it", () => {
    files.create(ID, { startedAt: 1, callAudio: "off", partMs: 1 });
    files.writePartial(ID, 0, bytes(5));
    expect(files.parts(ID)).toEqual([
      { index: 0, audioPath: path.join(root, ID, "part-0000.partial.webm"), partial: true },
    ]);
    files.writePart(ID, 0, bytes(9));
    expect(files.parts(ID)).toEqual([
      { index: 0, audioPath: path.join(root, ID, "part-0000.webm"), partial: false },
    ]);
    expect(fs.existsSync(path.join(root, ID, "part-0000.partial.webm"))).toBe(false);
  });

  it("drops a part's audio once it is written down", () => {
    files.create(ID, { startedAt: 1, callAudio: "off", partMs: 1 });
    files.writePart(ID, 0, bytes(5));
    files.writeText(ID, 0, "Hello");
    expect(files.parts(ID)).toEqual([{ index: 0, text: "Hello" }]);
    expect(fs.existsSync(path.join(root, ID, "part-0000.webm"))).toBe(false);
  });

  it("finds recordings left by an earlier run, and removes old empty ones", () => {
    files.create(ID, { startedAt: 5, callAudio: "lost", partMs: 300_000 });
    files.writePartial(ID, 0, bytes(5));
    files.create(OTHER, { startedAt: 6, callAudio: "off", partMs: 300_000 });
    fs.mkdirSync(path.join(root, "not-a-recording"));
    const leftovers = files.leftovers(null);
    expect(leftovers.map((leftover) => leftover.sessionId)).toEqual([ID]);
    expect(leftovers[0].meta).toEqual({ startedAt: 5, callAudio: "lost", partMs: 300_000 });
    // An empty folder may be a recording just starting: kept until it has been quiet a while.
    expect(fs.existsSync(path.join(root, OTHER))).toBe(true);
    const old = new Date(Date.now() - 2 * 60 * 60_000);
    fs.utimesSync(path.join(root, OTHER), old, old);
    files.leftovers(null);
    expect(fs.existsSync(path.join(root, OTHER))).toBe(false);
    expect(files.leftovers(ID)).toEqual([]);
  });

  it("reads audio only from its own folder, and refuses bad ids", () => {
    files.create(ID, { startedAt: 1, callAudio: "off", partMs: 1 });
    const audio = files.writePart(ID, 0, bytes(3));
    expect(files.readAudio(audio)?.length).toBe(3);
    const outside = path.join(os.tmpdir(), `outside-${process.pid}.webm`);
    fs.writeFileSync(outside, "x");
    expect(files.readAudio(outside)).toBeNull();
    expect(files.readAudio(path.join(root, ID, "..", "..", path.basename(outside)))).toBeNull();
    fs.rmSync(outside, { force: true });
    expect(() => files.writePart("../escape", 0, bytes(1))).toThrow();
    files.remove("../escape");
    expect(fs.existsSync(root)).toBe(true);
  });
});
