import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { withoutOwnScratchDeletes } from "../scratch-deletes";

describe("deleting the session's own temporary files", () => {
  let root: string;
  let outside: string;
  const asks = (command: string, isTemp = true, input: unknown = {}) =>
    /\brm\b/.test(withoutOwnScratchDeletes(command, { path: root, isTemp }, input));

  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "scratch-")));
    outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "outside-")));
    fs.mkdirSync(path.join(root, "film/render/prev"), { recursive: true });
    fs.writeFileSync(path.join(root, "film/render/a.png"), "x");
    fs.symlinkSync(outside, path.join(root, "film/linked"));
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
    "python3 - <<'EOF'\nit's = 1 << 3\nEOF\nrm -rf film",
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
    "rm -rf Documents",
    "rm -rf projects/render",
    "cd / && rm -rf film",
    "cd && rm -rf film",
    "cd - && rm -rf film",
    "cd film/.. && rm -rf film",
    "ln -s /etc film/x; rm -rf film/x/y",
    "sudo rm -rf film",
    "xargs rm -rf film",
    "\\rm -rf film",
    "alias ls=x; rm -rf film",
    "sh <<EOF\nrm -rf film\nEOF",
    "bash <<'EOF'\nrm -rf film\nEOF",
  ])("is still asked about: %s", (command) => expect(asks(command)).toBe(true));

  it("reads each deletion of a command", () => {
    expect(asks("rm -rf film/render; rm -rf /etc")).toBe(true);
  });

  it("asks in a folder the person chose, and for a command started elsewhere", () => {
    expect(asks("rm -rf film", false)).toBe(true);
    expect(asks("rm -rf film", true, { cwd: outside })).toBe(true);
    expect(asks("rm -rf film", true, { cwd: root })).toBe(false);
  });
});
