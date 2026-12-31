import { createHash } from "crypto";
import * as fs from "fs";
import * as path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Readable } from "stream";
import type { RemoteRunner } from "../../../gpu-machines/ssh";
import {
  fetchFiles,
  filesThere,
  listLocalFiles,
  localManifest,
  putFiles,
  remoteManifest,
  remoteSizes,
} from "../remote-files";
import { filesOnlyThere } from "../left-behind";
import { LocalMachine, machine } from "./local-machine";

const FOLDER = "cowork/film";
const sha = (content: string | Buffer) => createHash("sha256").update(content).digest("hex");
let box: LocalMachine;

beforeEach(() => {
  box = new LocalMachine();
});
afterEach(() => box.remove());

const there = (options: Partial<Parameters<typeof remoteManifest>[2]> = {}) =>
  remoteManifest(box.run, machine, { folder: FOLDER, ...options });
const put = async (paths: string[], run: RemoteRunner = box.run) =>
  putFiles(run, machine, { root: box.here, paths, folder: FOLDER, before: await there() });

describe("files left on a rental", () => {
  it("expires the review after a remote-only file is replaced with the same size and mtime", async () => {
    const name = "drafts/çay notları.md";
    const file = box.write(`home/${FOLDER}/${name}`, "version A", 90);
    const review = () =>
      filesOnlyThere(box.run, machine, {
        root: box.here,
        folder: FOLDER,
        counted: new Set(),
        signal: new AbortController().signal,
      });
    const first = await review();
    expect(first).toMatchObject({ files: 1, example: name });
    expect(await review()).toEqual(first);
    const before = fs.statSync(file);
    const updated = box.write("replacement", "version B");
    fs.utimesSync(updated, before.atime, before.mtime);
    fs.renameSync(updated, file);
    const latest = await review();
    expect(latest).toMatchObject({ files: 1, example: name });
    expect(latest!.version).not.toBe(first!.version);
  });

  it("rejects a damaged disk listing instead of marking the disk empty", async () => {
    const broken: RemoteRunner = async (_machine, _command, options) => {
      await options.onStdout?.(Readable.from([Buffer.from("broken record\0end\0")]));
      return { exitCode: 0, stdout: "", stderr: "", truncated: false };
    };
    await expect(remoteSizes(broken, machine, { folder: FOLDER })).rejects.toThrow("list");
  });
});

describe("remoteManifest", () => {
  it("lists sizes and sums, also for names a shell would trip over", async () => {
    const names = ["a b.txt", "-rf.txt", "gün ışığı.txt", "$(touch x)'\".txt", "deep/er/c.txt"];
    for (const name of names) box.write(`home/${FOLDER}/${name}`, name);
    const files = await there();
    expect([...files.keys()].sort()).toEqual([...names].sort());
    expect(files.get("a b.txt")).toEqual({ bytes: 7, sha256: sha("a b.txt") });
    expect(await there({ names: ["-rf.txt", "gone.txt"] })).toEqual(
      new Map([["-rf.txt", { bytes: 7, sha256: sha("-rf.txt") }]]),
    );
  });

  it("is empty for a folder that is not there, and fails when the machine does", async () => {
    expect(await there()).toEqual(new Map());
    const cut: RemoteRunner = async (_machine, _command, options) => {
      async function* text() {
        yield Buffer.from(`3 ${sha("x")} x\0`);
      }
      await options.onStdout?.(text() as never);
      return { exitCode: 0, stdout: "", stderr: "", truncated: false };
    };
    await expect(remoteManifest(cut, machine, { folder: FOLDER })).rejects.toThrow("list");
  });

  it("leaves out keys, tool folders, links, large, new and other kinds of files", async () => {
    box.write(`home/${FOLDER}/scene.PY`, "a", 60);
    box.write(`home/${FOLDER}/big.py`, "x".repeat(100), 60);
    box.write(`home/${FOLDER}/new.py`, "n");
    for (const name of [".env", "node_modules/a.py", ".git/b.py", "id_rsa", "c.txt"]) {
      box.write(`home/${FOLDER}/${name}`, "s", 60);
    }
    fs.symlinkSync("scene.PY", path.join(box.home, FOLDER, "link.py"));
    const files = await there({ extensions: ["py"], maxBytesPerFile: 50, minAgeSeconds: 30 });
    expect([...files.keys()]).toEqual(["scene.PY"]);
  });

  it("works below the home folder and below another base folder", async () => {
    box.write("home/x/a.txt", "home");
    box.write("disk/x/a.txt", "disk");
    const other = { ...machine, baseFolder: path.join(box.root, "disk") };
    const read = async (relativeTo?: "home") =>
      (await remoteManifest(box.run, other, { folder: "x", relativeTo })).get("a.txt")?.sha256;
    expect(await read()).toBe(sha("disk"));
    expect(await read("home")).toBe(sha("home"));
    await expect(remoteManifest(box.run, other, { folder: "../x" })).rejects.toThrow("path");
  });
});

describe("localManifest", () => {
  it("gives the same answer as the machine for the same files", async () => {
    for (const side of ["here", `home/${FOLDER}`]) {
      box.write(`${side}/src/ışık.py`, "light");
      box.write(`${side}/.env`, "secret");
      box.write(`${side}/venv/lib.py`, "lib");
    }
    const files = await localManifest(box.here);
    expect([...files.keys()]).toEqual(["src/ışık.py"]);
    expect(files).toEqual(await there());
  });

  it("does not read through a link that leads out of the folder", async () => {
    box.write("elsewhere/key.txt", "secret");
    fs.symlinkSync(path.join(box.root, "elsewhere"), path.join(box.here, "out"));
    expect(await localManifest(box.here, { names: ["out/key.txt"] })).toEqual(new Map());
    await expect(listLocalFiles(box.here, ["out/key.txt"])).rejects.toThrow("leads out");
    await expect(listLocalFiles(box.here, ["../elsewhere"])).rejects.toThrow("inside");
  });
});

describe("fetchFiles", () => {
  const frames = (count: number, bytes = 40_000) => {
    for (let i = 1; i <= count; i++) {
      box.write(`home/${FOLDER}/s 1/${String(i).padStart(4, "0")}.exr`, Buffer.alloc(bytes, i));
    }
  };
  const wanted = async () =>
    [...(await there({ folder: `${FOLDER}/s 1` }))].map(([name, facts]) => ({
      path: name,
      ...facts,
    }));
  const target = () => path.join(box.here, "frames");
  const fetch = (files: Awaited<ReturnType<typeof wanted>>, signal?: AbortSignal) =>
    fetchFiles(box.run, machine, {
      folder: `${FOLDER}/s 1`,
      files,
      targetRoot: target(),
      signal,
    });

  it("copies the files and leaves nothing half written behind", async () => {
    frames(5);
    const files = await wanted();
    const { written, failed } = await fetch(files);
    expect(written.sort()).toEqual(files.map((file) => file.path).sort());
    expect(failed).toEqual([]);
    expect(fs.readdirSync(target()).sort()).toEqual(written);
    expect(fs.readFileSync(path.join(target(), "0003.exr"))).toEqual(Buffer.alloc(40_000, 3));
  });

  it("goes on after a broken connection with the files that are missing", async () => {
    frames(6);
    const files = await wanted();
    box.breakAfter = [100_000];
    const { written, failed } = await fetch(files);
    expect(written).toHaveLength(6);
    expect(failed).toEqual([]);
    expect(fs.readdirSync(target())).toHaveLength(6);
  });

  it("reports the rest as failed when the connection stays broken, and throws without any", async () => {
    frames(4);
    const files = await wanted();
    box.breakAfter = [100_000, 10, 10];
    const { written, failed } = await fetch(files);
    expect(written.length).toBeGreaterThan(0);
    expect(written.length + failed.length).toBe(4);
    expect(failed.length).toBeGreaterThan(0);
    box.offline = true;
    fs.rmSync(target(), { recursive: true });
    await expect(fetch(files)).rejects.toThrow("Could not reach");
  });

  it("never replaces a file, and takes none whose contents are not the ones expected", async () => {
    frames(3);
    const files = await wanted();
    box.write("here/frames/0001.exr", "mine");
    box.write(`home/${FOLDER}/s 1/0002.exr`, Buffer.alloc(40_000, 99));
    const { written, failed } = await fetch(files);
    expect(written).toEqual(["0003.exr"]);
    expect(failed.sort()).toEqual(["0001.exr", "0002.exr"]);
    expect(box.read("here/frames/0001.exr")).toBe("mine");
    expect(fs.readdirSync(target()).sort()).toEqual(["0001.exr", "0003.exr"]);
  });

  it("does not write through a linked folder", async () => {
    box.write(`home/${FOLDER}/s 1/sub/a.exr`, "x");
    fs.mkdirSync(target());
    fs.mkdirSync(path.join(box.root, "elsewhere"));
    fs.symlinkSync(path.join(box.root, "elsewhere"), path.join(target(), "sub"));
    await expect(fetch(await wanted())).rejects.toThrow("outside");
    expect(fs.readdirSync(path.join(box.root, "elsewhere"))).toEqual([]);
  });

  it("stops when it is cancelled", async () => {
    frames(3);
    const files = await wanted();
    const stop = new AbortController();
    stop.abort();
    await expect(fetch(files, stop.signal)).rejects.toThrow("Cancelled");
  });
});

describe.runIf(process.platform === "darwin")("filesThere", () => {
  const split = (name: string) => name.normalize("NFD");
  const find = (names: string[]) =>
    filesThere(box.run, machine, { folder: FOLDER, names: names.map((n) => n.normalize("NFC")) });

  it("finds files under the spelling they have there, and puts new ones beside them", async () => {
    box.write(`home/${FOLDER}/${split("bölüm")}/${split("çığ")}.md`, "avalanche");
    box.write(`home/${FOLDER}/${split("bölüm")}/plain.md`, "plain");
    const { there, namesThere } = await find(["bölüm/çığ.md", "bölüm/plain.md", "bölüm/yeni.md"]);
    expect([...namesThere.values()]).toEqual(
      ["bölüm/çığ.md", "bölüm/plain.md", "bölüm/yeni.md"].map(split),
    );
    expect(there.get(split("bölüm/çığ.md"))?.sha256).toBe(sha("avalanche"));
    expect(there.get(split("bölüm/plain.md"))?.sha256).toBe(sha("plain"));
    expect(there.size).toBe(2);
  });

  it("asks for the spellings only when a name can have two", async () => {
    box.write(`home/${FOLDER}/src/scene.py`, "scene");
    const before = box.calls;
    const { there, namesThere } = await find(["src/scene.py", "src/new.py"]);
    expect(box.calls - before).toBe(1);
    expect([...there.keys()]).toEqual(["src/scene.py"]);
    expect(namesThere.get("src/new.py")).toBe("src/new.py");
  });

  it("works for a folder that is not there yet", async () => {
    const { there, namesThere } = await find(["bölüm/çığ.md"]);
    expect(there.size).toBe(0);
    expect([...namesThere.values()]).toEqual(["bölüm/çığ.md".normalize("NFC")]);
  });
});

describe("putFiles", () => {
  it.each(["changed", "appeared"])("keeps a file that %s during the upload", async (what) => {
    box.write("here/src/scene.py", "mine");
    const target = `home/${FOLDER}/src/scene.py`;
    if (what === "changed") box.write(target, "before");
    const edit: RemoteRunner = (machine, command, options) => {
      box.write(target, "edited");
      return box.run(machine, command, options);
    };
    await expect(put(["src/scene.py"], edit)).rejects.toThrow("scene.py changed");
    expect(box.read(target)).toBe("edited");
  });

  it("sends files and folders to the same places and says what it left out", async () => {
    box.write("here/src/a b.py", "new");
    box.write("here/src/şehir/ev.py", "house");
    box.write("here/src/.env", "secret");
    box.write("here/run.sh", "echo");
    fs.chmodSync(path.join(box.here, "run.sh"), 0o755);
    fs.symlinkSync("run.sh", path.join(box.here, "src", "link.sh"));
    box.write(`home/${FOLDER}/src/a b.py`, "old");
    box.write(`home/${FOLDER}/src/theirs.py`, "keep");
    const result = await put(["src", "run.sh"]);
    expect(result).toEqual({
      files: 3,
      bytes: 12,
      skipped: ["src/.env", "src/link.sh"],
    });
    expect(box.read(`home/${FOLDER}/src/a b.py`)).toBe("new");
    expect(box.read(`home/${FOLDER}/src/şehir/ev.py`)).toBe("house");
    expect(box.read(`home/${FOLDER}/src/theirs.py`)).toBe("keep");
    expect(fs.statSync(path.join(box.home, FOLDER, "run.sh")).mode & 0o100).not.toBe(0);
    expect(fs.readdirSync(path.join(box.home, FOLDER)).sort()).toEqual(["run.sh", "src"]);
  });

  it("replaces the file that goes by another name there, if it is the one compared", async () => {
    box.write("here/not.md", "new");
    box.write(`home/${FOLDER}/note.md`, "old");
    const input = { root: box.here, paths: ["not.md"], folder: FOLDER };
    const namesThere = new Map([["not.md", "note.md"]]);
    const before = await there();
    await putFiles(box.run, machine, { ...input, before, namesThere });
    expect(box.read(`home/${FOLDER}/note.md`)).toBe("new");
    expect(fs.readdirSync(path.join(box.home, FOLDER))).toEqual(["note.md"]);
    box.write(`home/${FOLDER}/note.md`, "edited there");
    const again = putFiles(box.run, machine, { ...input, before, namesThere });
    await expect(again).rejects.toThrow("note.md changed");
  });

  it("changes nothing on the machine when the files arrive incomplete", async () => {
    box.write("here/a.py", "new a");
    box.write("here/b.py", "x".repeat(50_000));
    box.write(`home/${FOLDER}/a.py`, "old a");
    const cut: RemoteRunner = (target, command, options) => {
      async function* short() {
        let left = 20_000;
        for await (const chunk of options.input as AsyncIterable<Buffer>) {
          yield chunk.subarray(0, left);
          left -= chunk.length;
          if (left <= 0) return;
        }
      }
      return box.run(target, command, {
        ...options,
        input: Readable.from(short(), { objectMode: false }),
      });
    };
    await expect(put(["a.py", "b.py"], cut)).rejects.toThrow("could not be sent");
    expect(box.read(`home/${FOLDER}/a.py`)).toBe("old a");
    expect(fs.readdirSync(path.join(box.home, FOLDER))).toEqual(["a.py"]);
  });

  it("does not put a file where the machine has a folder", async () => {
    box.write("here/out", "file");
    box.write(`home/${FOLDER}/out/0001.exr`, "frame");
    await expect(put(["out"])).rejects.toThrow("is a folder");
    expect(box.read(`home/${FOLDER}/out/0001.exr`)).toBe("frame");
  });
});
