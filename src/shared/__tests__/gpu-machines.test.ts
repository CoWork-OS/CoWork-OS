import { describe, expect, it } from "vitest";
import {
  describeGpuMachineError,
  estimateGpuCostUsd,
  GPU_CHANGE_TOOLS,
  gpuMachineAddress,
  isGpuToolName,
  normalizeGpuMachine,
} from "../gpu-machines";
import { toolBoundaryClass, isToolBoundaryAllowedForContainedRun } from "../tool-boundaries";

const base = { name: "Lambda A10", host: "203.0.113.5" };

describe("GPU machine input", () => {
  it("accepts addresses, host names and SSH config aliases", () => {
    for (const host of [
      "203.0.113.5",
      "gpu.example.com",
      "my-gpu",
      "2001:db8::1",
      "[2001:db8::1]",
    ]) {
      expect(describeGpuMachineError({ ...base, host }), host).toBeNull();
    }
    expect(
      describeGpuMachineError({
        ...base,
        user: "ubuntu",
        port: 2222,
        identityFile: "~/.ssh/lambda.pem",
        hourlyUsd: 1.29,
      }),
    ).toBeNull();
  });

  it("takes a full path or one below the home folder as the place for its files", () => {
    for (const baseFolder of ["/workspace", "~/projects/render", "/lambda/nfs/My disk/", ""]) {
      expect(describeGpuMachineError({ ...base, baseFolder }), baseFolder).toBeNull();
    }
    for (const baseFolder of [
      "work",
      "/",
      "~",
      "~root/x",
      "/a/../b",
      "/a/$HOME",
      "/a;b",
      "/a//b",
    ]) {
      expect(describeGpuMachineError({ ...base, baseFolder }), baseFolder).not.toBeNull();
    }
    expect(normalizeGpuMachine({ id: "m1", ...base, baseFolder: "/workspace/" })?.baseFolder).toBe(
      "/workspace",
    );
  });

  it("refuses anything ssh could read as an option, a pattern or a command", () => {
    for (const host of [
      "-oProxyCommand=x",
      "a b",
      "a;b",
      "*",
      "a\nb",
      "$(id)",
      "ubuntu@host",
      "",
    ]) {
      expect(describeGpuMachineError({ ...base, host }), host).not.toBeNull();
    }
    for (const user of ["-l", "a b", "a@b", "$USER"]) {
      expect(describeGpuMachineError({ ...base, user }), user).not.toBeNull();
    }
    for (const identityFile of [
      "key.pem",
      "../key",
      "/keys/%h",
      "/keys/$X",
      "/a\nb",
      "~/.ssh/a.pub",
    ]) {
      expect(describeGpuMachineError({ ...base, identityFile }), identityFile).not.toBeNull();
    }
    expect(describeGpuMachineError({ ...base, port: 0 })).not.toBeNull();
    expect(describeGpuMachineError({ ...base, hourlyUsd: -1 })).not.toBeNull();
  });

  it("drops stored values that could not have been saved, and damaged host keys", () => {
    expect(normalizeGpuMachine({ id: "m1", ...base, host: "-x" })).toBeNull();
    expect(normalizeGpuMachine({ ...base })).toBeNull();
    expect(
      normalizeGpuMachine({ id: "m1", ...base, hostKey: "ssh-ed25519 nope", extra: 1 }),
    ).toEqual({ id: "m1", ...base });
  });

  it("shows an address and a cost people recognise", () => {
    expect(gpuMachineAddress({ host: "h", user: "ubuntu", port: 2222 })).toBe("ubuntu@h:2222");
    expect(gpuMachineAddress({ host: "h", port: 22 })).toBe("h");
    expect(estimateGpuCostUsd({ hourlyUsd: 1.29 }, 7200)).toBe(2.58);
    expect(estimateGpuCostUsd({}, 7200)).toBeUndefined();
  });
});

describe("GPU tool names", () => {
  it("are a boundary of their own that contained bots cannot use", () => {
    expect(isGpuToolName("gpu_run_command")).toBe(true);
    expect(isGpuToolName("run_command")).toBe(false);
    expect(toolBoundaryClass("gpu_job_start")).toBe("remote_machine");
    expect(isToolBoundaryAllowedForContainedRun("remote_machine", {})).toBe(false);
  });

  it("separate looking from changing", () => {
    expect(GPU_CHANGE_TOOLS).not.toContain("gpu_machines");
    expect(GPU_CHANGE_TOOLS).not.toContain("gpu_job_status");
    expect(GPU_CHANGE_TOOLS).toContain("gpu_run_command");
  });
});
