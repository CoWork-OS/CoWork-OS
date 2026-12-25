import { spawn } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { Readable } from "stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { RemoteRunner } from "../ssh";
import { createTarStream, readTar, type TarSource } from "../tar";
import { assertRemotePath, downloadFromMachine, uploadToMachine } from "../transfer";

const machine = { id: "m1", name: "Box", host: "box" };
let root: string;
let workspace: { path: string; permissions: Any };
let home: string;

/** Runs the remote command line on this computer, with a folder of its own as the home folder. */
const localRun: RemoteRunner = (_machine, command, options) =>
  new Promise((resolve, reject) => {
    const child = spawn("sh", ["-c", command], { env: { PATH: process.env.PATH, HOME: home } });
    let stdout = "";
    let stderr = "";
    let failure: unknown;
    child.stderr.on("data", (chunk) => (stderr += chunk));
    const consumed = options.onStdout
      ? options.onStdout(child.stdout).catch((error: unknown) => {
          failure = error;
          child.stdout.resume();
        })
      : Promise.resolve(void child.stdout.on("data", (chunk) => (stdout += chunk)));
    child.stdin.on("error", () => undefined);
    if (options.input instanceof Readable) {
      options.input.on("error", (error) => {
        failure = error;
        child.kill();
      });
      options.input.pipe(child.stdin);
    } else child.stdin.end(options.input ?? "");
    child.on("close", (code) =>
      consumed.then(() =>
        failure
          ? reject(failure)
          : resolve({ exitCode: code ?? 1, stdout, stderr, truncated: false }),
      ),
    );
  });

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gpu-transfer-")));
  home = path.join(root, "home");
  const workspacePath = path.join(root, "ws");
  fs.mkdirSync(home);
  fs.mkdirSync(workspacePath);
  workspace = { path: workspacePath, permissions: { read: true, write: true, delete: false } };
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const write = (file: string, content: string | Buffer) => {
  const target = path.join(root, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
};
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8");
const upload = (localPath: string, remoteFolder = ".") =>
  uploadToMachine(localRun, machine, {
    workspace,
    localPath,
    workFolder: "cowork/t1",
    remoteFolder,
  });
const download = (remotePath: string, localFolder = ".", overwrite = false) =>
  downloadFromMachine(localRun, machine, {
    workspace,
    remotePath,
    workFolder: "cowork/t1",
    localFolder,
    overwrite,
  });

describe("paths on the machine", () => {
  it("stay inside the task's folder", () => {
    expect(assertRemotePath(undefined, "to")).toBe(".");
    expect(assertRemotePath("./out/video.mp4", "path")).toBe("out/video.mp4");
    for (const bad of ["/etc/passwd", "../x", "a/../../b", "~/x", "-x", "a//b", "a\nb"]) {
      expect(() => assertRemotePath(bad, "path"), bad).toThrow("inside the task's folder");
    }
  });
});

describe("upload", () => {
  it("sends a folder's contents, with long and non-English names", async () => {
    const long = `src/${"deep/".repeat(25)}frame ü 名.txt`;
    write(`ws/scene/${long}`, "long");
    write("ws/scene/main.cpp", "int main(){}");
    write("ws/scene/empty.txt", "");
    const result = await upload("scene", "code");
    expect(result).toMatchObject({ files: 3, skippedCount: 0 });
    expect(read(`home/cowork/t1/code/${long}`)).toBe("long");
    expect(read("home/cowork/t1/code/main.cpp")).toBe("int main(){}");
    expect(read("home/cowork/t1/code/empty.txt")).toBe("");
  });

  it("leaves out keys, sign-ins, git data and links", async () => {
    write("outside.txt", "secret");
    write("ws/scene/a.txt", "a");
    for (const name of [".env", ".env.local", "server.pem", "id_ed25519", ".git/config"]) {
      write(`ws/scene/${name}`, "x");
    }
    fs.symlinkSync(path.join(root, "outside.txt"), path.join(root, "ws/scene/link.txt"));
    const result = await upload("scene");
    expect(result.files).toBe(1);
    expect(result.skipped.sort()).toEqual(
      [".env", ".env.local", ".git", "id_ed25519", "link.txt", "server.pem"].sort(),
    );
    expect(fs.readdirSync(path.join(home, "cowork/t1"))).toEqual(["a.txt"]);
    await expect(upload("scene/.env")).rejects.toThrow("keys or sign-ins");
  });

  it("does not send a key folder, or a file in one, that is named directly", async () => {
    write("ws/.aws/credentials", "secret");
    write("ws/scene/.ssh/config", "x");
    for (const chosen of [".aws", ".aws/credentials", "scene/.ssh"]) {
      await expect(upload(chosen), chosen).rejects.toThrow("keys or sign-ins");
    }
    expect(fs.existsSync(path.join(home, "cowork"))).toBe(false);
  });

  it("refuses a path outside the workspace", async () => {
    write("outside.txt", "secret");
    await expect(upload("../outside.txt")).rejects.toThrow();
    expect(fs.existsSync(path.join(home, "cowork"))).toBe(false);
  });
});

describe("download", () => {
  it("brings back one file or a whole folder", async () => {
    const video = Buffer.alloc(200_000, 7);
    write("home/cowork/t1/out/video.mp4", video);
    write("home/cowork/t1/out/logs/run.txt", "ok");
    expect(await download("out/video.mp4", "results")).toMatchObject({
      files: ["results/video.mp4"],
      bytes: 200_000,
    });
    expect(fs.readFileSync(path.join(root, "ws/results/video.mp4")).equals(video)).toBe(true);
    const folder = await download("out", "all");
    expect(folder.files.sort()).toEqual(["all/logs/run.txt", "all/video.mp4"]);
  });

  it("says which links it left out", async () => {
    write("home/cache/weights.bin", "w");
    write("home/cowork/t1/model/config.json", "{}");
    fs.symlinkSync("../../../cache/weights.bin", path.join(home, "cowork/t1/model/weights.bin"));
    const result = await download("model", "model");
    expect(result.files).toEqual(["model/config.json"]);
    expect(result.warning).toContain("1 linked file was not copied (./weights.bin)");
  });

  it("replaces workspace files only when asked, and leaves no half files", async () => {
    write("home/cowork/t1/a.txt", "new");
    write("ws/a.txt", "old");
    await expect(download("a.txt")).rejects.toThrow("already exists");
    expect(read("ws/a.txt")).toBe("old");
    await download("a.txt", ".", true);
    expect(read("ws/a.txt")).toBe("new");
    expect(fs.readdirSync(workspace.path)).toEqual(["a.txt"]);
  });

  it("does not write outside the workspace or into its protected folders", async () => {
    write("home/cowork/t1/hooks/pre-commit", "x");
    await expect(download("hooks", "../elsewhere")).rejects.toThrow();
    await expect(download("hooks", ".git/hooks")).rejects.toThrow();
    expect(fs.existsSync(path.join(root, "elsewhere"))).toBe(false);
    expect(fs.existsSync(path.join(workspace.path, ".git"))).toBe(false);
  });

  it("refuses unsafe names in what the machine sends", async () => {
    const evil: RemoteRunner = async (_machine, _command, options) => {
      const source: TarSource = {
        path: "../../evil.txt",
        size: 1,
        executable: false,
        read: async function* () {
          yield Buffer.from("x");
        },
      };
      await options.onStdout!(createTarStream([source]));
      return { exitCode: 0, stdout: "", stderr: "", truncated: false };
    };
    await expect(
      downloadFromMachine(evil, machine, {
        workspace,
        remotePath: "out",
        workFolder: "cowork/t1",
        localFolder: ".",
        overwrite: true,
      }),
    ).rejects.toThrow("unsafe name");
    expect(fs.existsSync(path.join(root, "evil.txt"))).toBe(false);
  });

  it("says when there is nothing there", async () => {
    await expect(download("out")).rejects.toThrow("Nothing has been written");
    write("home/cowork/t1/a.txt", "a");
    await expect(download("missing.mp4")).rejects.toThrow("no file or folder named missing.mp4");
  });
});

describe("tar", () => {
  it("refuses a damaged or cut off archive", async () => {
    const drain = async (data: Buffer) => {
      for await (const entry of readTar(Readable.from([data]))) {
        for await (const chunk of entry.content) void chunk;
      }
    };
    const chunks: Buffer[] = [];
    const source: TarSource = {
      path: "a.txt",
      size: 5,
      executable: true,
      read: async function* () {
        yield Buffer.from("hello");
      },
    };
    for await (const chunk of createTarStream([source])) chunks.push(chunk as Buffer);
    const archive = Buffer.concat(chunks);
    await expect(drain(archive)).resolves.toBeUndefined();
    await expect(drain(archive.subarray(0, 514))).rejects.toThrow("ended early");
    const damaged = Buffer.from(archive);
    damaged[0] ^= 1;
    await expect(drain(damaged)).rejects.toThrow("damaged");
  });
});
