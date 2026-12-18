import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  gameBriefExistsFailClosed,
  nextHandoffDate,
  readGameBriefFile,
  rootGameDocPresent,
} from "../game-brief-file";

const dirs: string[] = [];

function tempWorkspace(): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "game-brief-")));
  dirs.push(dir);
  return dir;
}

function writeBrief(ws: string, text: string): void {
  fs.mkdirSync(path.join(ws, ".cowork"), { recursive: true });
  fs.writeFileSync(path.join(ws, ".cowork", "GAME.md"), text);
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("readGameBriefFile", () => {
  it("reports a missing brief as absent", () => {
    const ws = tempWorkspace();
    expect(readGameBriefFile(ws)).toEqual({ kind: "absent" });
    fs.mkdirSync(path.join(ws, ".cowork"));
    expect(readGameBriefFile(ws)).toEqual({ kind: "absent" });
  });

  it("reads a regular brief", () => {
    const ws = tempWorkspace();
    writeBrief(ws, "# Game brief\n- Engine: Godot\n");
    const result = readGameBriefFile(ws);
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    expect(result.raw).toBe("# Game brief\n- Engine: Godot\n");
    expect(result.sizeBytes).toBe(Buffer.byteLength(result.raw));
    expect(result.mtimeMs).toBeGreaterThan(0);
  });

  it("refuses a brief over the cap without reading it", () => {
    const ws = tempWorkspace();
    writeBrief(ws, "x".repeat(70 * 1024));
    const readFile = vi.spyOn(fs, "readFileSync");
    const readSync = vi.spyOn(fs, "readSync");
    const openSync = vi.spyOn(fs, "openSync");
    expect(readGameBriefFile(ws)).toEqual({ kind: "too_large", sizeBytes: 70 * 1024 });
    expect(readFile).not.toHaveBeenCalled();
    expect(readSync).not.toHaveBeenCalled();
    expect(openSync).not.toHaveBeenCalled();
  });

  it("refuses a linked brief file", () => {
    const ws = tempWorkspace();
    const outside = tempWorkspace();
    fs.writeFileSync(path.join(outside, "GAME.md"), "- Engine: secret");
    fs.mkdirSync(path.join(ws, ".cowork"));
    fs.symlinkSync(path.join(outside, "GAME.md"), path.join(ws, ".cowork", "GAME.md"));
    expect(readGameBriefFile(ws)).toEqual({ kind: "symlink" });
  });

  it("refuses a linked .cowork folder", () => {
    const ws = tempWorkspace();
    const outside = tempWorkspace();
    fs.writeFileSync(path.join(outside, "GAME.md"), "- Engine: secret");
    fs.symlinkSync(outside, path.join(ws, ".cowork"));
    expect(readGameBriefFile(ws)).toEqual({ kind: "symlink" });
  });

  it("asks the guard first and reads nothing when it says no", () => {
    const ws = tempWorkspace();
    writeBrief(ws, "- Engine: Godot");
    const guard = vi.fn(() => false);
    const openSync = vi.spyOn(fs, "openSync");
    expect(readGameBriefFile(ws, guard)).toEqual({ kind: "denied" });
    expect(guard).toHaveBeenCalledWith(path.join(ws, ".cowork", "GAME.md"));
    expect(openSync).not.toHaveBeenCalled();
    expect(readGameBriefFile(ws, () => true).kind).toBe("ok");
    expect(
      readGameBriefFile(ws, () => {
        throw new Error("guard failed");
      }),
    ).toEqual({ kind: "denied" });
  });

  it("reports a directory in place of the brief as an error", () => {
    const ws = tempWorkspace();
    fs.mkdirSync(path.join(ws, ".cowork", "GAME.md"), { recursive: true });
    expect(readGameBriefFile(ws)).toEqual({ kind: "error" });
  });
});

describe("gameBriefExistsFailClosed", () => {
  it("is false only when the brief is plainly missing", () => {
    const ws = tempWorkspace();
    expect(gameBriefExistsFailClosed(ws)).toBe(false);
    expect(gameBriefExistsFailClosed(path.join(ws, "missing-workspace"))).toBe(false);
    writeBrief(ws, "- Engine: Godot");
    expect(gameBriefExistsFailClosed(ws)).toBe(true);
  });

  it("fails closed for a linked .cowork folder", () => {
    const ws = tempWorkspace();
    const outside = tempWorkspace();
    fs.symlinkSync(outside, path.join(ws, ".cowork"));
    expect(gameBriefExistsFailClosed(ws)).toBe(true);
  });
});

describe("rootGameDocPresent", () => {
  it("sees a regular root GAME.md and ignores links", () => {
    const ws = tempWorkspace();
    expect(rootGameDocPresent(ws)).toBe(false);
    fs.writeFileSync(path.join(ws, "GAME.md"), "guide");
    expect(rootGameDocPresent(ws)).toBe(true);
    expect(rootGameDocPresent(ws, () => false)).toBe(false);

    const linked = tempWorkspace();
    fs.symlinkSync(path.join(ws, "GAME.md"), path.join(linked, "GAME.md"));
    expect(rootGameDocPresent(linked)).toBe(false);
  });

  it("never opens the file", () => {
    const ws = tempWorkspace();
    fs.writeFileSync(path.join(ws, "GAME.md"), "guide");
    const openSync = vi.spyOn(fs, "openSync");
    const readFile = vi.spyOn(fs, "readFileSync");
    expect(rootGameDocPresent(ws)).toBe(true);
    expect(openSync).not.toHaveBeenCalled();
    expect(readFile).not.toHaveBeenCalled();
  });
});

describe("nextHandoffDate", () => {
  it("returns the local date of NEXT.md without opening it", () => {
    const ws = tempWorkspace();
    expect(nextHandoffDate(ws)).toBeNull();
    const file = path.join(ws, "NEXT.md");
    fs.writeFileSync(file, "next steps");
    const when = new Date(2026, 11, 3, 23, 30);
    fs.utimesSync(file, when, when);
    const openSync = vi.spyOn(fs, "openSync");
    const readFile = vi.spyOn(fs, "readFileSync");
    expect(nextHandoffDate(ws)).toBe("2026-12-03");
    expect(nextHandoffDate(ws, () => false)).toBeNull();
    expect(openSync).not.toHaveBeenCalled();
    expect(readFile).not.toHaveBeenCalled();
  });

  it("ignores a linked NEXT.md", () => {
    const ws = tempWorkspace();
    const outside = tempWorkspace();
    fs.writeFileSync(path.join(outside, "NEXT.md"), "x");
    fs.symlinkSync(path.join(outside, "NEXT.md"), path.join(ws, "NEXT.md"));
    expect(nextHandoffDate(ws)).toBeNull();
  });
});
