import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GpuMachine } from "../../../../shared/gpu-machines";
import type { TaskEvent } from "../../../../shared/types";
import { collectGeneratedImageStacks } from "../../../../renderer/components/MainContent/artifact-logic";
import { createTarStream } from "../../../gpu-machines/tar";
import { buildNormalizedToolResult } from "../../executor-tool-execution-utils";
import { GpuMachineTools } from "../gpu-machine-tools";

vi.mock("electron", () => ({ app: { getPath: () => "/tmp" } }));

const machine: GpuMachine = { id: "m1", name: "Box", host: "203.0.113.5" };
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

let folder: string;
beforeEach(() => {
  folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gpu-preview-")));
});
afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

function setup(taskId = "root", files: Record<string, { size: number }> = {}) {
  const logEvent = vi.fn();
  const run = vi.fn(async (_machine: unknown, command: string, options: Any) => {
    const name = Object.keys(files).find((file) => command.includes(file)) ?? "0040.png";
    const size = files[name]?.size ?? PNG.length;
    await options.onStdout(
      createTarStream([
        {
          path: path.basename(name),
          size,
          executable: false,
          read: async function* () {
            yield size === PNG.length ? PNG : Buffer.alloc(size);
          },
        },
      ]),
    );
    return { exitCode: 0, stdout: "", stderr: "", truncated: false };
  });
  const workspace = {
    id: "ws",
    path: folder,
    permissions: { read: true, write: true, network: true },
  };
  const tools = new GpuMachineTools(
    workspace as Any,
    {
      logEvent,
      registerArtifact: vi.fn(),
      getTaskById: async (id: string) => ({
        id,
        workspaceId: "ws",
        parentTaskId: id === "child" ? "root" : undefined,
      }),
      getWorkspaceById: () => workspace,
    } as Any,
    taskId,
    {
      run: run as Any,
      listMachines: () => [machine],
      resolveAddress: async ({ host }) => ({ host }),
      sleep: async () => undefined,
    },
  );
  const shown = () =>
    logEvent.mock.calls
      .filter(([, type]) => type === "gpu_preview_shown" || type === "file_created")
      .map(([id, type, payload]) => ({
        task: id as string,
        type: type as string,
        // What the chat draws for the event.
        visual: collectGeneratedImageStacks([{ id: "e", type, payload } as unknown as TaskEvent])[0]
          ?.images[0],
      }));
  return { tools, run, shown };
}

const forModel = (result: unknown) =>
  buildNormalizedToolResult({
    toolName: "gpu_preview",
    toolUseId: "use",
    result,
    rawResult: JSON.stringify(result),
    sanitizeToolResult: (_name: string, text: string) => text,
  } as Any).toolResult;

describe("a preview from a GPU machine", () => {
  it("shows frames in the chat and lets the model see them", async () => {
    const { tools, shown } = setup();
    const result = await tools.execute("gpu_preview", { paths: ["frames/0040.png"] });

    const [{ visual, type }] = shown();
    // As a file_created it would count as a file the task delivered.
    expect(type).toBe("gpu_preview_shown");
    expect(visual).toMatchObject({ kind: "image" });
    expect(visual!.path).toMatch(/^\.cowork\/tmp\/gpu-previews\/0040-\d{6}\.png$/);
    expect(fs.existsSync(path.join(folder, visual!.path))).toBe(true);

    // The stored result has no picture in it.
    expect(JSON.stringify(result).length).toBeLessThan(600);
    const { content, companion_user_content: seen } = forModel(result);
    expect(content).not.toContain("preview_id");
    expect(seen?.map((block) => block.type)).toEqual(["text", "image"]);
  });

  it("keeps frames of the same name from two folders apart", async () => {
    const { tools } = setup();
    const result = await tools.execute("gpu_preview", { paths: ["a/0040.png", "b/0040.png"] });
    const files = result.shown_to_user as string[];
    expect(files.map((file) => file.replace(/\d{6}/, "time"))).toEqual([
      ".cowork/tmp/gpu-previews/0040-time-1.png",
      ".cowork/tmp/gpu-previews/0040-time-2.png",
    ]);
    expect(files.every((file) => fs.existsSync(path.join(folder, file)))).toBe(true);
  });

  it("shows a clip, which the model cannot see", async () => {
    const { tools, shown } = setup("root", { "so-far.mp4": { size: 2_000 } });
    const result = await tools.execute("gpu_preview", { paths: ["preview/so-far.mp4"] });
    expect(shown()[0].visual).toMatchObject({ kind: "video" });
    expect(forModel(result).companion_user_content).toBeUndefined();
    expect(result.message).toContain("You see 0 of 1");
  });

  it("also reaches the chat of the task a sub-agent works for", async () => {
    const { tools, shown } = setup("child");
    await tools.execute("gpu_preview", { paths: ["frames/0040.png"] });
    expect(shown().map(({ task }) => task)).toEqual(["child", "root"]);
  });

  it("refuses what cannot be shown, before or while it copies", async () => {
    const { tools, run, shown } = setup("root", { "big.mp4": { size: 61 * 1024 * 1024 } });
    for (const paths of [[], ["frames/0040.exr"], ["a.png", "a.png"], Array(7).fill("a.png")]) {
      await expect(tools.execute("gpu_preview", { paths })).rejects.toThrow();
    }
    expect(run).not.toHaveBeenCalled();
    await expect(tools.execute("gpu_preview", { paths: ["big.mp4"] })).rejects.toThrow("60 MB");
    expect(shown()).toEqual([]);
  });

  it("draws a downloaded film in the chat as well", async () => {
    const { tools, shown } = setup("root", { "film.mp4": { size: 2_000 } });
    await tools.execute("gpu_download", { path: "film.mp4" });
    expect(shown()[0].visual).toMatchObject({ path: "film.mp4", kind: "video" });
  });
});
