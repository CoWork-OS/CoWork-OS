import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GpuMachineSshError, runRemote } from "../ssh";
import { uploadToMachine } from "../transfer";

const machine = { id: "m1", name: "Box", host: "203.0.113.5" };
const SILENT = "ssh: connect to host 203.0.113.5 port 22: Operation timed out";
let root: string;
const savedPath = process.env.PATH;

/** An `ssh` that fails with these lines first, then runs `body`. Each call is noted in "calls". */
function fakeSsh(failures: string[], body: string): void {
  failures.forEach((line, index) => fs.writeFileSync(path.join(root, `fail-${index + 1}`), line));
  fs.writeFileSync(
    path.join(root, "ssh"),
    `#!/bin/sh
echo "$*" | grep -o "ConnectTimeout=[0-9]*" >>"${root}/calls"
n=$(wc -l <"${root}/calls" | tr -d " ")
if [ -f "${root}/fail-$n" ]; then cat "${root}/fail-$n" >&2; exit 255; fi
${body}
`,
    { mode: 0o755 },
  );
}
const calls = () => fs.readFileSync(path.join(root, "calls"), "utf8").trim().split("\n");

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gpu-ssh-")));
  process.env.PATH = `${root}${path.delimiter}${savedPath}`;
});
afterEach(() => {
  process.env.PATH = savedPath;
  fs.rmSync(root, { recursive: true, force: true });
});

describe.skipIf(process.platform === "win32")("a machine that does not answer every time", () => {
  it("is asked again, and the command runs once with its whole input", async () => {
    fakeSsh(
      [
        SILENT,
        "Connection timed out during banner exchange\nConnection to 203.0.113.5 port 22 timed out",
      ],
      `cat | tee -a "${root}/ran"`,
    );
    const result = await runRemote(machine, "cat", { input: "hello", timeoutMs: 10_000 });
    expect(result).toMatchObject({ exitCode: 0, stdout: "hello" });
    expect(calls()).toEqual(["ConnectTimeout=5", "ConnectTimeout=5", "ConnectTimeout=8"]);
    expect(fs.readFileSync(path.join(root, "ran"), "utf8")).toBe("hello");
  });

  it("is given up after four attempts, with words that leave no doubt that nothing ran", async () => {
    fakeSsh([SILENT, SILENT, SILENT, SILENT], "exit 0");
    const error = await runRemote(machine, "true", { timeoutMs: 10_000 }).catch((reason) => reason);
    expect(error).toBeInstanceOf(GpuMachineSshError);
    expect(error.message).toContain("Could not reach Box: it did not answer, so nothing was run");
    expect(error.message).not.toMatch(/timed out|timeout/i);
    expect(calls()).toHaveLength(4);
  });

  it.each([
    ["refuses the connection", "ssh: connect to host 203.0.113.5 port 22: Connection refused"],
    ["was lost on the way", "Read from remote host 203.0.113.5: Operation timed out"],
    [
      "ran a command that could not reach another computer",
      "ssh: connect to host 198.51.100.7 port 22: Operation timed out",
    ],
  ])("is not asked again when it %s", async (_label, line) => {
    fakeSsh([line], "exit 0");
    await expect(runRemote(machine, "true", { timeoutMs: 10_000 })).rejects.toThrow("Box");
    expect(calls()).toHaveLength(1);
  });

  it("hands its output only to a reader of the attempt that connected", async () => {
    fakeSsh([SILENT], "printf abc; printf def");
    const seen: string[] = [];
    await runRemote(machine, "true", {
      timeoutMs: 10_000,
      onStdout: async (stdout) => {
        let text = "";
        for await (const chunk of stdout) text += String(chunk);
        seen.push(text);
      },
    });
    expect(seen).toEqual(["abcdef"]);
  });

  it("gives a reader an end when the command prints nothing", async () => {
    fakeSsh([], "exit 3");
    let read: string | undefined;
    const { exitCode } = await runRemote(machine, "true", {
      timeoutMs: 10_000,
      onStdout: async (stdout) => {
        read = "";
        for await (const chunk of stdout) read += String(chunk);
      },
    });
    expect({ exitCode, read }).toEqual({ exitCode: 3, read: "" });
  });

  it("gets an upload from its start again", async () => {
    const workspace = path.join(root, "ws");
    fs.mkdirSync(path.join(workspace, "scene"), { recursive: true });
    fs.writeFileSync(path.join(workspace, "scene", "a.py"), "a");
    fs.writeFileSync(path.join(workspace, "scene", "big.bin"), Buffer.alloc(700_000, 7));
    fakeSsh([SILENT, SILENT], `cat >"${root}/archive.tar"`);
    const sent = await uploadToMachine(runRemote, machine, {
      workspace: {
        path: workspace,
        permissions: { read: true, write: true, delete: false },
      } as never,
      localPath: "scene",
      workFolder: "cowork/t1",
      remoteFolder: "scene",
    });
    expect(sent).toMatchObject({ files: 2, bytes: 700_001 });
    expect([...sent.names].sort()).toEqual(["a.py", "big.bin"]);
    expect(calls()).toHaveLength(3);
    expect(fs.statSync(path.join(root, "archive.tar")).size).toBeGreaterThan(700_001);
  });
});
