import { afterEach, describe, expect, it, vi } from "vitest";
import type { GpuMachine } from "../../../shared/gpu-machines";
import { evaluateToolAvailability } from "../../agent/tool-policy-engine";
import { setTaskRentals, type TaskRentals } from "../../studio/rentals/task-rentals";
import { asksToRentGpu, namesGpuMachine, requestsGpuMachine } from "../request";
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

describe("asking to rent a GPU machine", () => {
  afterEach(() => setTaskRentals(null));

  it.each([
    "Rent a Lambda GPU for this render",
    "rent an H100 and train it there",
    "Spin up a cloud machine for the render",
    "Bu render için bir GPU kirala",
  ])("is seen in: %s", (text) => {
    expect(asksToRentGpu(text)).toBe(true);
    expect(requestsGpuMachine(text)).toBe(true);
  });

  it.each([
    "Write a tenancy letter about the rent",
    "Hire a designer for the render",
    "Render the film on my GPU machine",
    "My current apartment has an RTX poster",
  ])("is not seen in: %s", (text) => expect(asksToRentGpu(text)).toBe(false));

  it("offers the tools to who asks, and for GPU work only with a cloud account", () => {
    const decide = (taskText: string) =>
      evaluateToolAvailability("gpu_rent", {
        taskText,
        taskDomain: "general",
        taskIntent: "execution",
        executionMode: "execute",
      }).decision;
    expect(decide("Rent a Lambda GPU for this render")).toBe("allow");
    expect(decide("Render this on a GPU with CUDA")).toBe("defer");
    setTaskRentals({ hasKey: () => true } as TaskRentals);
    expect(decide("Render this on a GPU with CUDA")).toBe("allow");
    expect(decide("Write a letter")).toBe("defer");
  });
});
