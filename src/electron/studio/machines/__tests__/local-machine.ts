/**
 * A "machine" that is a temporary folder on this computer: the real scripts run in a real shell
 * with that folder as the home folder. No network and no ssh.
 */
import { spawn, spawnSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { Readable, Transform } from "stream";
import type { GpuMachine } from "../../../../shared/gpu-machines";
import { GpuMachineSshError, type RemoteRunner } from "../../../gpu-machines/ssh";

export const machine: GpuMachine = { id: "m1", name: "Box", host: "box" };

const has = (tool: string) => spawnSync("sh", ["-c", `command -v ${tool}`]).status === 0;
/** Jobs need `timeout`, which not every Mac has. */
export const canRunJobs = has("timeout");

export class LocalMachine {
  readonly root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "studio-machine-")));
  readonly home = path.join(this.root, "home");
  readonly here = path.join(this.root, "here");
  private readonly bin = path.join(this.root, "bin");
  /** How often a command was run there. */
  calls = 0;
  /** Set to make every call fail as ssh does. */
  offline = false;
  /** Breaks the next connections after this many bytes of output. */
  breakAfter: number[] = [];

  constructor() {
    for (const folder of [this.home, this.here, this.bin]) fs.mkdirSync(folder);
    if (!has("setsid")) this.tool("setsid", 'exec "$@"');
  }

  /** Installs a small program that the scripts find on this machine. */
  tool(name: string, body: string): void {
    fs.writeFileSync(path.join(this.bin, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
  }

  write(file: string, content: string | Buffer, ageSeconds = 0): string {
    const target = path.join(this.root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
    const at = Date.now() / 1000 - ageSeconds;
    if (ageSeconds > 0) fs.utimesSync(target, at, at);
    return target;
  }

  read(file: string): string {
    return fs.readFileSync(path.join(this.root, file), "utf8");
  }

  exists(file: string): boolean {
    return fs.existsSync(path.join(this.root, file));
  }

  remove(): void {
    fs.rmSync(this.root, { recursive: true, force: true, maxRetries: 5 });
  }

  readonly run: RemoteRunner = (target, command, options) => {
    this.calls += 1;
    if (this.offline) {
      return Promise.reject(new GpuMachineSshError(`Could not reach ${target.name}.`));
    }
    const limit = this.breakAfter.shift();
    return new Promise((resolve, reject) => {
      const child = spawn("sh", ["-c", command], {
        env: { PATH: `${this.bin}:${process.env.PATH}`, HOME: this.home },
      });
      let stdout = "";
      let stderr = "";
      let failure: unknown;
      const fail = (error: unknown) => {
        failure ??= error;
        child.kill("SIGTERM");
      };
      const abort = () => fail(new GpuMachineSshError("Cancelled."));
      if (options.signal?.aborted) abort();
      options.signal?.addEventListener("abort", abort, { once: true });
      child.stderr.on("data", (chunk) => (stderr += chunk));
      let source: Readable = child.stdout;
      if (limit !== undefined) {
        let passed = 0;
        source = child.stdout.pipe(
          new Transform({
            transform(chunk: Buffer, _encoding, done) {
              const rest = chunk.subarray(0, Math.max(0, limit - passed));
              passed += chunk.length;
              if (passed > limit) fail(new GpuMachineSshError("The connection broke."));
              done(null, rest);
            },
          }),
        );
      }
      const consumed = options.onStdout
        ? options.onStdout(source).catch((error: unknown) => {
            fail(error);
            source.resume();
          })
        : Promise.resolve(void source.on("data", (chunk) => (stdout += chunk)));
      child.stdin.on("error", () => undefined);
      if (options.input instanceof Readable) {
        options.input.on("error", fail);
        options.input.pipe(child.stdin);
      } else child.stdin.end(options.input ?? "");
      child.on("close", (code) => {
        void consumed.then(() => {
          options.signal?.removeEventListener("abort", abort);
          if (failure) reject(failure);
          else resolve({ exitCode: code ?? 1, stdout, stderr, truncated: false });
        });
      });
    });
  };
}
