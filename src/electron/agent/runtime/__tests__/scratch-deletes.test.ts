import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PermissionEngine } from "../PermissionEngine";
import { guardOwnScratchDeletes, withoutOwnScratchDeletes } from "../scratch-deletes";

describe("deleting the session's own temporary files", () => {
  let root: string;
  let outside: string;
  const asks = (command: string, isTemp = true) =>
    /\brm\b/.test(withoutOwnScratchDeletes(command, { path: root, isTemp }));

  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "scratch-")));
    outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "outside-")));
    fs.mkdirSync(path.join(root, "film/render/prev"), { recursive: true });
    fs.writeFileSync(path.join(root, "film/render/a.png"), "x");
    fs.symlinkSync(outside, path.join(root, "film/linked"));
    fs.mkdirSync(path.join(root, ".cowork/uploads"), { recursive: true });
    fs.writeFileSync(path.join(root, ".cowork/uploads/photo.jpg"), "x");
    // A file from before the session, as `mv` leaves it. Linux keeps its creation time as it is.
    fs.mkdirSync(path.join(root, "film/pics"));
    fs.writeFileSync(path.join(root, "film/pics/old.jpg"), "x");
    fs.utimesSync(path.join(root, "film/pics/old.jpg"), 1, 1);
  });
  afterEach(() => {
    for (const folder of [root, outside]) fs.rmSync(folder, { recursive: true, force: true });
  });

  it.each([
    "rm -rf render/prev",
    "./rebuild.sh; F=(98 130); rm -rf render/prev\nblender -b scene.blend",
    "cd film && rm -rf render/prev && mkdir -p render/prev",
    'for c in "1 2" "3 4"; do rm -rf render/t; echo $c; done',
    "rm -f render/*.png 'film/render/a.png' 2>/dev/null",
    "python3 - <<'EOF'\nit's = 1 << 3\nEOF\nrm -rf film/render",
    "B=/Applications/Blender.app/Contents/MacOS/Blender; time N=2 ./vol/vol a; $B -b a.blend; rm -rf film/render",
    "cd film/render; rm -f prev/*.png; python3 a.py; cd ../..; awk 1 a.csv; z docs",
    // The link itself goes, not what it leads to.
    "rm -rf film/linked",
  ])("is not asked about: %s", (command) => expect(asks(command)).toBe(false));

  it.each([
    "rm -rf /tmp/x",
    "rm -rf ~/film",
    "rm -rf ../film",
    "rm -rf film/../../x",
    "rm -rf $D/film",
    "rm -rf film$(pwd)",
    "rm -rf {film,/etc}",
    "rm -rf *",
    "rm -rf .cowork",
    "rm -rf film/.git",
    "rm -rf film /etc",
    "rm -rf film/linked/docs",
    "rm -rf film/linked/",
    "rm -rf film/pics",
    "rm -rf film",
    "rm -f film/pics/*",
    "rm -rf uploads/photo.jpg",
    "cd film/linked && rm -rf docs",
    "cd / && rm -rf film",
    "cd && rm -rf film",
    "cd - && rm -rf film",
    "cd film/.. && rm -rf film",
    "ln -s /etc film/x; rm -rf film/x/y",
    "sudo rm -rf film",
    "xargs rm -rf film",
    "\\rm -rf film",
    "alias ls=x; rm -rf film/render",
    "chdir /; rm -rf film/render",
    "$GO / && rm -rf film/render",
    "B=/bin/x; B=cd; $B / && rm -rf film/render",
    "B=/bin/x; read B; for B in cd; do $B /; rm -rf film/render; done",
    "B=/bin/x; for B in cd; do $B /; rm -rf film/render; done",
    "cd film / && rm -rf render",
    "z docs; rm -rf film/render",
    "rm -rf film/render; cd /; rm -rf film/render",
    "for i in 1 2; do rm -rf film/render; cd ..; done",
    "rm -rf film/render & cd /",
    "f() { rm -rf film/render; }; cd /; f",
    "CDPATH=/ ; cd film && rm -rf render",
    "mv ~/Pictures film/new; rm -rf film/new",
    "# <<'X'\ncd /\nX\nrm -rf film/render",
    "echo \"<<'X'\"\ncd /\nX\nrm -rf film/render",
    "cat <<'EOF'\nEOF \ncat <<'X'\nEOF\ncd /\nX\nrm -rf film/render",
    "sh <<EOF\nrm -rf film\nEOF",
    "bash <<'EOF'\nrm -rf film\nEOF",
  ])("is still asked about: %s", (command) => expect(asks(command)).toBe(true));

  it("reads each deletion of a command", () => {
    expect(asks("rm -rf film/render; rm -rf /etc")).toBe(true);
  });

  it("asks in a folder the person chose", () => {
    expect(asks("rm -rf film/render", false)).toBe(true);
  });

  it("only runs inside the session's folder", () => {
    const command = guardOwnScratchDeletes("rm -rf film/render", { path: root, isTemp: true })!;
    fs.mkdirSync(path.join(outside, "film/render"), { recursive: true });
    const run = (cwd: string) => spawnSync("/bin/sh", ["-c", command], { cwd, encoding: "utf8" });

    expect(run(outside)).toMatchObject({ status: 1, stderr: expect.stringContaining("Not run") });
    expect(fs.existsSync(path.join(outside, "film/render"))).toBe(true);
    expect(run(root).status).toBe(0);
    expect(fs.existsSync(path.join(root, "film/render"))).toBe(false);
  });

  it("is asked about by the permission rules unless the command is checked that way", () => {
    const decide = (startsInOwnFolder?: boolean) =>
      PermissionEngine.explicitConsentKinds({
        workspace: { path: root, isTemp: true, permissions: {} } as never,
        toolName: "run_command",
        approvalType: "run_command",
        command: "rm -rf film/render",
        mode: "default",
        rules: [],
        startsInOwnFolder,
      });
    expect(decide()).toContain("dangerous_shell");
    expect(decide(true)).not.toContain("dangerous_shell");
  });

  it("leaves other commands as they are", () => {
    expect(guardOwnScratchDeletes("rm -rf /etc", { path: root, isTemp: true })).toBeNull();
    expect(guardOwnScratchDeletes("ls film", { path: root, isTemp: true })).toBeNull();
  });
});
