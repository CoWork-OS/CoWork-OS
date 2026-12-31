import { describe, expect, it } from "vitest";
import { isRemoteMachineActionStep } from "../remote-step-contract";

const acts = (description: string, tools: string[], outputs: string[] | undefined = []) =>
  isRemoteMachineActionStep({ description, outputs }, tools);

describe("isRemoteMachineActionStep", () => {
  it.each([
    ["Create kernel.cu in the shared root with deterministic animation", "gpu_run_command"],
    ["Create render.sh with separate preview and full-render modes", "gpu_run_command"],
    ["Compile kernel.cu into the executable, saving preview.png there", "gpu_run_command"],
    ["Check the driver, then compile kernel.cu", "gpu_run_command"],
    ["Inspect the scene and produce render.sh", "gpu_run_command"],
    ["Render frame 1 and check its brightness", "gpu_run_command"],
    ["Create kernel.cu; do not modify the other files", "gpu_run_command"],
    ["kernel.cu dosyasını ortak klasörde oluştur", "gpu_run_command"],
    ["Start the full render", "gpu_job_start"],
    ["Put the scene file on the machine", "gpu_upload"],
    ["End the old render", "gpu_job_stop"],
    ["Render all frames and wait for the job", "gpu_job_wait"],
    ["Start the full render", "studio_job_start"],
  ])("acts on the machine: %s (%s)", (description, tool) => {
    expect(acts(description, [tool])).toBe(true);
  });

  it.each([
    ["Inspect the shared root and the installed toolchain", "gpu_run_command"],
    ["Verify kernel.cu exists", "gpu_run_command"],
    ["Verify that preview.png was saved in the shared root", "gpu_run_command"],
    ["List the frames in the shared root", "gpu_run_command"],
    ["Check the encoder and build versions", "gpu_run_command"],
    ["Check the disk space without creating files", "gpu_run_command"],
    ["Locate the newest checkpoint", "gpu_run_command"],
    ["Read the render log", "gpu_job_status"],
    ["Wait for the render job", "gpu_job_wait"],
    ["See which machine is free", "gpu_machines"],
    ["Read the render log", "studio_job_status"],
    ["Tell the others that the render is done", "studio_send"],
  ])("only looks: %s (%s)", (description, tool) => {
    expect(acts(description, [tool])).toBe(false);
  });

  it("leaves steps with local files or without a GPU tool alone", () => {
    expect(acts("Create film.mp4", ["gpu_run_command"], ["film.mp4"])).toBe(false);
    expect(acts("Create kernel.cu", ["run_command"])).toBe(false);
    expect(acts("Create kernel.cu", [])).toBe(false);
  });

  it("treats a step that states no outputs as remote only when nothing points to a local file", () => {
    const step = (description: string, tools: string[]) =>
      isRemoteMachineActionStep({ description }, tools);
    expect(step("Create render.sh in the shared root", ["gpu_run_command"])).toBe(true);
    expect(step("Render shot 3", ["studio_claim", "studio_job_start"])).toBe(true);
    expect(step("Render film.mp4 and download it", ["gpu_run_command"])).toBe(false);
    expect(step("Render film.mp4", ["gpu_run_command", "gpu_download"])).toBe(false);
    expect(step("Create render.sh", ["gpu_run_command", "write_file"])).toBe(false);
  });
});
