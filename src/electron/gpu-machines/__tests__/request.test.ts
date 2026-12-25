import { afterEach, describe, expect, it, vi } from "vitest";
import type { GpuMachine } from "../../../shared/gpu-machines";
import { evaluateToolAvailability } from "../../agent/tool-policy-engine";
import { namesGpuMachine, requestsGpuMachine } from "../request";
import { GpuMachineSettingsManager } from "../settings";

const withMachines = (...names: string[]) =>
  vi
    .spyOn(GpuMachineSettingsManager, "list")
    .mockReturnValue(names.map((name) => ({ name }) as GpuMachine));

afterEach(() => vi.restoreAllMocks());

describe("work on a GPU machine", () => {
  it.each([
    "Render a frame on my GPU machine",
    "render it on both of the GPUs",
    "render an image over SSH",
    "GPU makinemde bir kare render et",
    "Bu kareyi GPU'da render et",
    "render the scene with OptiX",
    "Start it with gpu_job_start",
  ])("is seen in: %s", (text) => expect(requestsGpuMachine(text)).toBe(true));

  it.each([
    "Draw a picture of a GPU",
    "Render a cat in watercolor",
    "Make a poster about graphics cards",
  ])("is not seen in: %s", (text) => expect(requestsGpuMachine(text)).toBe(false));

  it("knows the names from Settings, as whole words", () => {
    withMachines("Lambda H100", "bilge", "x");
    expect(namesGpuMachine("render it on Bilge")).toBe(true);
    expect(namesGpuMachine("bilge'de render et")).toBe(true);
    expect(namesGpuMachine("use the lambda h100 for this")).toBe(true);
    expect(namesGpuMachine("bilgeler toplantısı için x afişi")).toBe(false);
  });

  it("offers the tools when only the machine's name is given", () => {
    withMachines("bilge");
    const decide = (taskText: string) =>
      evaluateToolAvailability("gpu_run_command", {
        taskText,
        taskDomain: "general",
        taskIntent: "execution",
        executionMode: "execute",
      }).decision;
    expect(decide("Check the disk on bilge")).toBe("allow");
    expect(decide("Check the disk")).toBe("defer");
  });
});
