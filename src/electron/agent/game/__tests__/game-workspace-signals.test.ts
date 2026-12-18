import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { GAME_PROBE_PACKAGE_JSON_MAX_BYTES, probeGameWorkspace } from "../game-workspace-signals";

const dirs: string[] = [];

function tempWorkspace(): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "game-probe-")));
  dirs.push(dir);
  return dir;
}

function write(ws: string, rel: string, text = ""): void {
  const abs = path.join(ws, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text);
}

function packageJson(deps: Record<string, string>, devDeps: Record<string, string> = {}): string {
  return JSON.stringify({ name: "x", dependencies: deps, devDependencies: devDeps });
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("probeGameWorkspace", () => {
  it("finds a Godot project at the root", () => {
    const ws = tempWorkspace();
    write(ws, "project.godot", "[application]\n");
    const probe = probeGameWorkspace(ws);
    expect(probe.marker).toBe("native");
    expect(probe.engine).toBe("Godot");
    expect(probe.engineEvidence).toBe("project.godot at the workspace root");
  });

  it("finds an Unreal project from a .uproject file", () => {
    const ws = tempWorkspace();
    write(ws, "X.uproject", "{}");
    const probe = probeGameWorkspace(ws);
    expect(probe).toMatchObject({ marker: "native", engine: "Unreal" });
    expect(probe.engineEvidence).toBe("X.uproject at the workspace root");
  });

  it("finds a Unity project from ProjectSettings/ProjectVersion.txt plus Assets", () => {
    const ws = tempWorkspace();
    write(ws, "ProjectSettings/ProjectVersion.txt", "m_EditorVersion: 6000.0.1f1\n");
    fs.mkdirSync(path.join(ws, "Assets"));
    expect(probeGameWorkspace(ws)).toMatchObject({ marker: "native", engine: "Unity" });
  });

  it("needs Assets as well as ProjectSettings for Unity", () => {
    const ws = tempWorkspace();
    write(ws, "ProjectSettings/ProjectVersion.txt", "m_EditorVersion: 6000.0.1f1\n");
    expect(probeGameWorkspace(ws).marker).toBe("none");
  });

  it("treats phaser as a web game", () => {
    const ws = tempWorkspace();
    write(ws, "package.json", packageJson({ phaser: "^3.80.0" }));
    expect(probeGameWorkspace(ws)).toMatchObject({
      marker: "web",
      engine: "Phaser",
      engineEvidence: "phaser in package.json",
    });
  });

  it("reads devDependencies too", () => {
    const ws = tempWorkspace();
    write(ws, "package.json", packageJson({}, { "@babylonjs/core": "^7.0.0" }));
    expect(probeGameWorkspace(ws)).toMatchObject({ marker: "web", engine: "Babylon.js" });
  });

  it("treats three alone as weak", () => {
    const ws = tempWorkspace();
    write(ws, "package.json", packageJson({ three: "^0.170.0", react: "^19.0.0" }));
    const probe = probeGameWorkspace(ws);
    expect(probe.marker).toBe("weak");
    expect(probe.engine).toBeUndefined();
  });

  it("does not look into subfolders", () => {
    const ws = tempWorkspace();
    write(ws, "games/demo/project.godot", "[application]\n");
    expect(probeGameWorkspace(ws).marker).toBe("none");
  });

  it("does not read a linked package.json", () => {
    const ws = tempWorkspace();
    const outside = tempWorkspace();
    write(outside, "package.json", packageJson({ phaser: "^3.80.0" }));
    fs.symlinkSync(path.join(outside, "package.json"), path.join(ws, "package.json"));
    expect(probeGameWorkspace(ws).marker).toBe("none");
  });

  it("ignores a package.json over the size cap", () => {
    const ws = tempWorkspace();
    const padding = "x".repeat(GAME_PROBE_PACKAGE_JSON_MAX_BYTES);
    write(
      ws,
      "package.json",
      JSON.stringify({ description: padding, dependencies: { phaser: "^3.80.0" } }),
    );
    expect(probeGameWorkspace(ws).marker).toBe("none");
  });

  it("gives the empty probe when the read guard denies the workspace", () => {
    const ws = tempWorkspace();
    write(ws, "project.godot", "[application]\n");
    write(ws, ".cowork/GAME.md", "# Game brief\n");
    write(ws, "GAME.md", "guide\n");
    const probe = probeGameWorkspace(ws, () => false);
    expect(probe).toEqual({
      marker: "none",
      briefPresent: false,
      rootGuidePresent: false,
      hasRootHtml: false,
      rootEntryCount: 0,
    });
  });

  it("reports the brief as present, failing closed for a linked .cowork", () => {
    const ws = tempWorkspace();
    const outside = tempWorkspace();
    write(outside, "GAME.md", "# Game brief\n");
    fs.symlinkSync(outside, path.join(ws, ".cowork"));
    expect(probeGameWorkspace(ws).briefPresent).toBe(true);
  });

  it("reports a regular brief, a root guide, root HTML and the entry count", () => {
    const ws = tempWorkspace();
    write(ws, ".cowork/GAME.md", "# Game brief\n");
    write(ws, "GAME.md", "guide\n");
    write(ws, "index.html", "<!doctype html>");
    const probe = probeGameWorkspace(ws);
    expect(probe).toMatchObject({
      marker: "none",
      briefPresent: true,
      rootGuidePresent: true,
      hasRootHtml: true,
      rootEntryCount: 3,
    });
  });

  it("gives the empty probe for a missing workspace", () => {
    expect(probeGameWorkspace(undefined).marker).toBe("none");
    expect(probeGameWorkspace(path.join(os.tmpdir(), "no-such-game-ws-xyz")).rootEntryCount).toBe(
      0,
    );
  });
});
