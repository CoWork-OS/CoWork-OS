import { describe, expect, it, vi } from "vitest";
import { isGpuJobId } from "../../../shared/gpu-machines";
import {
  collapseRedraws,
  createJobId,
  listJobIds,
  parseJobStatus,
  parseMachineStatus,
  readJobStatus,
  runMachineCommand,
  startJob,
  workFolderFor,
} from "../remote";
import type { RemoteResult, RemoteRunner } from "../ssh";
import { LocalMachine } from "../../studio/machines/__tests__/local-machine";

const machine = { id: "m1", name: "Lambda A10", host: "203.0.113.5" };
const ok = (stdout = "", over: Partial<RemoteResult> = {}): RemoteResult => ({
  exitCode: 0,
  stdout,
  stderr: "",
  truncated: false,
  ...over,
});
const runner = (result: RemoteResult) => vi.fn<RemoteRunner>(async () => result);

describe("machine status", () => {
  it("reads GPUs, driver, OptiX and tools", () => {
    const status = parseMachineStatus(
      [
        "os=Ubuntu 22.04.5 LTS",
        "cpus=30",
        "memory=200000",
        "disk=1380",
        "driver=570.148.08",
        "gpu=0, NVIDIA A10, 23028, 4, 0",
        "gpu=1, NVIDIA A10, 23028, [N/A], 7",
        "optix=1",
        "tool=ffmpeg",
        "tool=nvcc",
      ].join("\n"),
    );
    expect(status).toMatchObject({ cpuCount: 30, diskFreeGb: 1380, optixRuntime: true });
    expect(status.gpus).toHaveLength(2);
    expect(status.gpus[1]).toMatchObject({ index: 1, memoryUsedMb: 0, utilizationPercent: 7 });
    expect(status.tools).toEqual(["ffmpeg", "nvcc"]);
  });

  it("survives a machine without a GPU and odd output", () => {
    expect(parseMachineStatus("os=Debian\ncpus=\nnoise\n").gpus).toEqual([]);
  });
});

describe("job ids and folders", () => {
  it("belong to the task and hold only safe characters", () => {
    const id = createJobId("4F2a-99c1-77", "Render: Shot 3 / $(id)");
    expect(id).toMatch(/^4f2a99c1-render-shot-3-id-[a-f0-9]{6}$/);
    expect(isGpuJobId(id)).toBe(true);
    for (const bad of ["../x", "a b", "", undefined, "x-$(id)-abcdef"]) {
      expect(isGpuJobId(bad)).toBe(false);
    }
    expect(workFolderFor("4f2a99c1-1111-2222")).toBe("cowork/4f2a99c1-111");
  });
});

describe("commands", () => {
  it("travel on standard input, never inside the script", async () => {
    const run = runner(ok("done"));
    await runMachineCommand(run, machine, {
      command: "echo 'a'; $(id)",
      workFolder: "cowork/t1",
      timeoutSeconds: 5_000,
      gpus: [0, 2],
    });
    const [, command, options] = run.mock.calls[0];
    expect(options.input).toBe("echo 'a'; $(id)");
    expect(command).not.toContain("$(id)");
    // Capped at ten minutes, with the chosen GPUs.
    expect(command).toMatch(/'cowork\/t1' '600s' '0,2'$/);
  });

  it("report a command that ran out of time, and refuse empty or huge ones", async () => {
    const input = { command: "sleep 9", workFolder: "cowork/t1", timeoutSeconds: 5 };
    const result = await runMachineCommand(runner(ok("", { exitCode: 124 })), machine, input);
    expect(result.timedOut).toBe(true);
    await expect(
      runMachineCommand(runner(ok()), machine, { ...input, command: " " }),
    ).rejects.toThrow("required");
    await expect(
      runMachineCommand(runner(ok()), machine, { ...input, command: "x".repeat(100_001) }),
    ).rejects.toThrow("too long");
  });
});

describe("a cancelled command", () => {
  it("is ended on the machine too, over a second connection", async () => {
    const abort = new AbortController();
    const run = vi.fn<RemoteRunner>(async () => {
      if (run.mock.calls.length > 1) return ok();
      abort.abort();
      throw new Error("Cancelled.");
    });
    const input = { command: "sleep 9", workFolder: "cowork/t1", timeoutSeconds: 5 };
    await expect(
      runMachineCommand(run, machine, { ...input, signal: abort.signal }),
    ).rejects.toThrow("Cancelled.");
    expect(run).toHaveBeenCalledTimes(2);
    const [, cancel, options] = run.mock.calls[1];
    const id = /'(t1-command-[a-f0-9]{6})'$/.exec(cancel)?.[1];
    expect(id).toBeTruthy();
    expect(run.mock.calls[0][1]).toContain(`'${id}' 'cowork/t1'`);
    expect(cancel).toContain("kill -TERM");
    expect(options.signal).toBeUndefined();
  });
});

describe("jobs", () => {
  it("say why one could not be started", async () => {
    await expect(
      startJob(runner(ok("", { exitCode: 1, stderr: "No space left on device" })), machine, {
        jobId: "t-render-abcdef",
        command: "make",
        workFolder: "cowork/t1",
        limitSeconds: 60,
      }),
    ).rejects.toThrow("No space left on device");
  });

  it.each([
    ["state=running\nelapsed=60\nlimit=3600\nsize=4\nlog:\nhalf", "running"],
    ["state=ended\nexit=0\nelapsed=60\nlimit=3600\nsize=4\nlog:\ndone", "finished"],
    ["state=ended\nexit=2\nelapsed=60\nlimit=3600\nsize=0\nlog:\n", "failed"],
    ["state=ended\nexit=124\nelapsed=3601\nlimit=3600\nsize=0\nlog:\n", "timed_out"],
    // The program itself returned 124 early: a failure, not our limit.
    ["state=ended\nexit=124\nelapsed=9\nlimit=3600\nsize=0\nlog:\n", "failed"],
    ["state=ended\nexit=143\nstopped=1\nelapsed=9\nlimit=3600\nsize=0\nlog:\n", "stopped"],
    ["state=lost\nelapsed=9\nlimit=3600\nsize=0\nlog:\n", "lost"],
    ["state=missing\n", "missing"],
  ])("read the state in %j", (output, state) => {
    expect(parseJobStatus("t-render-abcdef", output).state).toBe(state);
  });

  it("does not take a state from the log", () => {
    const status = parseJobStatus(
      "t-render-abcdef",
      "state=running\nelapsed=1\nlimit=9\nsize=20\nlog:\nstate=ended\nexit=0\n",
    );
    expect(status.state).toBe("running");
    expect(status.exitCode).toBeUndefined();
  });

  it.skipIf(process.platform === "win32").each([1, 2])(
    "reads the result when a job exits during poll %i",
    async (look) => {
      const box = new LocalMachine();
      try {
        const job = "home/.cowork/jobs/t-render-abcdef";
        for (const [file, text] of Object.entries({ pid: process.pid, started: 1, limit: 60 })) {
          box.write(`${job}/${file}`, `${text}\n`);
        }
        box.write(`${job}/output.log`, "done\n");
        box.write("home/looks", "0");
        // Use the same fake boot on macOS and Linux. The result appears during a PID read.
        box.tool(
          "cat",
          `case "$1" in
  /proc/sys/kernel/random/boot_id|*/boot) echo same-boot; exit 0;;
  */pid)
  looks=$(($(/bin/cat "$HOME/looks") + 1)); echo "$looks" >"$HOME/looks"
  if [ "$looks" -ge ${look} ]; then
    echo 5 >"\${1%/*}/ended"; echo 0 >"\${1%/*}/exit"; echo 99999999; exit
  fi;;
esac
exec /bin/cat "$@"`,
        );
        const read = () => readJobStatus(box.run, machine, "t-render-abcdef");
        if (look === 2) expect((await read()).state).toBe("running");
        expect(await read()).toMatchObject({ state: "finished", exitCode: 0, elapsedSeconds: 4 });
      } finally {
        box.remove();
      }
    },
  );

  it("treats an answer without a state as an error, not as a lost job", async () => {
    await expect(readJobStatus(runner(ok("")), machine, "t-render-abcdef")).rejects.toThrow(
      "did not report",
    );
  });

  it("keep the last state of a progress bar", () => {
    expect(collapseRedraws("10%\r50%\r100%\r\nnext\n")).toBe("100%\nnext\n");
  });

  it("list only ids this app could have made", async () => {
    const ids = await listJobIds(
      runner(ok("t1-render-abcdef\nt1-$(id)\n\nt1-other-123456\n")),
      machine,
      "t1",
    );
    expect(ids).toEqual(["t1-render-abcdef", "t1-other-123456"]);
  });
});
