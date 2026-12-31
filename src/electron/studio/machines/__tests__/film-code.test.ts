import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { STUDIO_LIMITS } from "../../../../shared/studio";
import { collectFilmCode } from "../film-code";

vi.mock("electron", () => ({ app: { getPath: () => "/tmp" } }));

let root: string;
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "film-code-")));
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const write = (name: string, content: string | Buffer = "x") => {
  fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
  fs.writeFileSync(path.join(root, name), content);
};
const collect = (more: Partial<Parameters<typeof collectFilmCode>[1]> = {}) =>
  collectFilmCode(root, { frameFolders: [], now: Date.now, ...more });

it("takes scripts, settings and notes, and nothing a program or a render made", async () => {
  const code = [
    "Makefile",
    "README.md",
    "requirements.txt",
    "secret_garden.py",
    "shaders/haze.osl",
    "src/scene.py",
    "src/shots.json",
  ];
  for (const name of code) write(name, "12");
  for (const name of [
    "scene.blend",
    "textures/wall.png",
    "src/.hidden.py",
    ".cowork/notes.md",
    "node_modules/a/index.js",
    "src/__pycache__/a.py",
    "cache/smoke.json",
    "my-python/pyvenv.cfg",
    "my-python/lib/site.py",
    "frames/s1/0001.exr",
    "frames/s1/stats/times.json",
  ]) {
    write(name);
  }
  await expect(collect({ frameFolders: ["./frames/s1", "."] })).resolves.toEqual({
    files: code,
    bytes: 14,
    leftOut: [],
  });
});

it("sends the programs that lie among frames, but nothing a render wrote there", async () => {
  const code = [
    "s1/draw.py",
    "s1/src/lamp.osl",
    "stills/s1.py",
    "stills/s1.txt",
    "tests/0009.json",
    "tests/draw.py",
    "tests/settings.json",
  ];
  for (const name of code) write(name);
  write("stills/s1.png");
  write("s1/notes.txt");
  for (let n = 1; n <= 5; n += 1) {
    for (const folder of ["s1", "tests"]) {
      write(`${folder}/000${n}.exr`);
      write(`${folder}/000${n}.json`);
    }
  }
  await expect(collect({ frameFolders: ["s1"] })).resolves.toEqual({
    files: code,
    bytes: code.length,
    leftOut: [],
  });
});

it("names folders that lie too deep to be looked into", async () => {
  const deep = Array.from({ length: 17 }, (_, n) => `f${n}`).join("/");
  write("a.py");
  write(`${deep}/b.py`);
  await expect(collect()).resolves.toMatchObject({ files: ["a.py"], leftOut: [deep] });
});

it("leaves out keys, links and large files, and names them", async () => {
  const code = ["a.py", "camera_keys.json", "key_light.py", "monkey.txt"];
  for (const name of code) write(name);
  const kept = [
    "api-keys.txt",
    "client_secret_12.json",
    "config/credentials.toml",
    "config/secrets.prod.yaml",
    "cookies.txt",
    "openai_key.txt",
    "secrets/render.json",
    "track.json",
    "work.py",
  ];
  for (const name of kept.slice(0, 7)) write(name);
  write("track.json", Buffer.alloc(STUDIO_LIMITS.codeFileBytes + 1));
  fs.symlinkSync("/etc/hosts", path.join(root, "work.py"));
  // Without a code file's name they are not looked at in the first place.
  for (const name of [".env", "server.pem", "id_rsa"]) write(name);
  await expect(collect()).resolves.toEqual({ files: code, bytes: 4, leftOut: kept });
});

it("sends no file that the agent's session may not read", async () => {
  write("a.py");
  write("private/b.py");
  const mayRead = (file: string) => !file.startsWith(path.join(root, "private"));
  expect((await collect({ mayRead })).files).toEqual(["a.py"]);
});

it("refuses more than its limits and says what to do", async () => {
  for (let n = 0; n <= STUDIO_LIMITS.codeFiles; n += 1) write(`${n}.txt`, "");
  await expect(collect()).rejects.toThrow(
    /more than 2,000 code and text files\. Turn off "Send the film's code"/,
  );
  fs.rmSync(root, { recursive: true });
  const large = Buffer.alloc(STUDIO_LIMITS.codeFileBytes);
  for (let n = 0; n < 26; n += 1) write(`${n}.csv`, large);
  await expect(collect()).rejects.toThrow("more than 50 MB");
  await expect(
    collect({ now: vi.fn(Date.now).mockReturnValueOnce(0).mockReturnValue(1e9) }),
  ).rejects.toThrow("too large to look through");
  // The time also counts while sizes are read, which is slow on a drive in the network.
  const clock = vi.fn(() => (clock.mock.calls.length > 3 ? 1e9 : 0));
  await expect(collect({ now: clock })).rejects.toThrow("too large to look through");
});
