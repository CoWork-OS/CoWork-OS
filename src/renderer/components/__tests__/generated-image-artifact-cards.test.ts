import { describe, expect, it } from "vitest";
import type { TaskEvent } from "../../../shared/types";
import {
  collectGeneratedImageStacks,
  estimateGeneratedImageStackHeight,
  findShownAnchorEventId,
  getGeneratedImagePathForTaskEvent,
  getGeneratedVisualForTaskEvent,
  getVisibleGeneratedImageCards,
  type GeneratedImageCard,
} from "../MainContent/artifact-logic";

function collectImagePaths(events: TaskEvent[]): string[] {
  return collectGeneratedImageStacks(events).flatMap((stack) =>
    stack.images.map((image) => image.path),
  );
}

function makeEvent(
  id: string,
  timestamp: number,
  type: TaskEvent["type"],
  payload: Record<string, unknown> = {},
): TaskEvent {
  return { id, taskId: "task-1", timestamp, type, payload } as TaskEvent;
}

describe("generated image artifact cards", () => {
  it("surfaces built-in generate_image output as an image card anchored at creation", () => {
    const call = makeEvent("call", 100, "tool_call", { tool: "generate_image" });
    const created = makeEvent("created", 200, "file_created", {
      path: "sunset.png",
      type: "image",
      mimeType: "image/png",
    });
    const assistant = makeEvent("assistant", 300, "assistant_message", {
      message: "Here is your image: sunset.png",
    });

    expect(getGeneratedImagePathForTaskEvent(created)).toBe("sunset.png");
    expect(collectGeneratedImageStacks([call, created, assistant])).toEqual([
      {
        anchorEventIndex: 1,
        images: [{ path: "sunset.png", eventId: "created", eventIndex: 1, kind: "image" }],
      },
    ]);
  });

  it("keeps every picture the agent looked at where it first showed", () => {
    const look = (id: string, picturePath: string, pictureSource?: string) =>
      makeEvent(id, 100, "tool_result", { tool: "read_file", picturePath, pictureSource });
    const say = (id: string, message: string) =>
      makeEvent(id, 100, "assistant_message", { message });
    const stacks = collectGeneratedImageStacks([
      look("a", "tmp/still-1.png", "still.png"),
      say("s1", "Too dark."),
      look("b", "tmp/still-2.png", "still.png"),
      look("b-again", "tmp/still-1.png", "still.png"),
      say("s2", "Good now.\n\n![Still](still.png)"),
    ]);
    expect(stacks.map((stack) => stack.images.map((image) => image.path))).toEqual([
      ["tmp/still-1.png"],
      ["tmp/still-2.png"],
    ]);
    expect(stacks[0].images[0]).toMatchObject({ seen: true, sourcePath: "still.png" });
  });

  it("places a picture after the last shown event when its own is not in the compact view", () => {
    const stream = ["hidden-first", "call", "result", "after"].map((id) =>
      makeEvent(id, 100, "tool_call"),
    );
    const anchor = (index: number, ...shown: string[]) =>
      findShownAnchorEventId(stream, index, (id) => shown.includes(id));
    expect(anchor(2, "call", "result")).toBe("result");
    expect(anchor(2, "call", "after")).toBe("call");
    expect(anchor(0, "call")).toBe("call");
  });

  it("keeps more than 48 images, and images of one name from different folders", () => {
    const images = Array.from({ length: 60 }, (_, index) =>
      makeEvent(`img-${index}`, index, "file_created", {
        path: `shot-${index}/still.png`,
        type: "image",
      }),
    );
    expect(collectImagePaths(images)).toHaveLength(60);
    const again = makeEvent("again", 99, "file_created", {
      path: "/work/shot-0/still.png",
      type: "image",
    });
    expect(collectImagePaths([...images, again])).toHaveLength(60);
  });

  it("surfaces MCP-saved images, including legacy screenshot-typed MCP events", () => {
    const mcpImage = makeEvent("mcp-image", 100, "file_created", {
      path: "qwen-generate-image-1.png",
      type: "image",
      source: "mcp",
      mimeType: "image/png",
    });
    const legacyMcp = makeEvent("legacy", 200, "file_created", {
      path: "mcp-screenshot-123.png",
      type: "screenshot",
      source: "mcp",
      mimeType: "image/png",
    });

    expect(collectImagePaths([mcpImage, legacyMcp])).toEqual([
      "qwen-generate-image-1.png",
      "mcp-screenshot-123.png",
    ]);
  });

  it("does not surface browser screenshots or plain copied images", () => {
    const browserShot = makeEvent("browser", 100, "file_created", {
      path: "screenshot-1.png",
      type: "screenshot",
    });
    const plainImage = makeEvent("plain", 150, "file_created", { path: "copied.png" });
    const mcpVideo = makeEvent("video", 200, "file_created", {
      path: "clip.mp4",
      type: "video",
      source: "mcp",
    });

    expect(getGeneratedImagePathForTaskEvent(browserShot)).toBeNull();
    expect(getGeneratedImagePathForTaskEvent(plainImage)).toBeNull();
    expect(getGeneratedImagePathForTaskEvent(mcpVideo)).toBeNull();
    expect(getGeneratedVisualForTaskEvent(browserShot)).toBeNull();
    expect(getGeneratedVisualForTaskEvent(plainImage)).toBeNull();
    expect(collectGeneratedImageStacks([browserShot, plainImage])).toEqual([]);
  });

  it("surfaces generated videos as video cards, but not plain copied videos", () => {
    const generated = makeEvent("gen", 100, "file_created", {
      path: "clips/teaser.mp4",
      type: "video",
      mimeType: "video/mp4",
    });
    const mcpVideo = makeEvent("mcp", 150, "file_created", {
      path: "clip.webm",
      type: "video",
      source: "mcp",
    });
    const copied = makeEvent("copied", 200, "file_created", { path: "raw.mp4" });

    expect(getGeneratedVisualForTaskEvent(generated)).toEqual({
      path: "clips/teaser.mp4",
      kind: "video",
    });
    expect(getGeneratedVisualForTaskEvent(copied)).toBeNull();
    expect(collectGeneratedImageStacks([generated, mcpVideo, copied])).toEqual([
      {
        anchorEventIndex: 0,
        images: [
          { path: "clips/teaser.mp4", eventId: "gen", eventIndex: 0, kind: "video" },
          { path: "clip.webm", eventId: "mcp", eventIndex: 1, kind: "video" },
        ],
      },
    ]);
  });

  it("skips a video the answer already plays inline with a video directive", () => {
    const video = makeEvent("video", 100, "file_created", { path: "out/promo.mp4", type: "video" });
    const image = makeEvent("image", 120, "file_created", { path: "cover.png", type: "image" });
    const assistant = makeEvent("assistant", 200, "assistant_message", {
      message: 'Here it is:\n\n::video{path="out/promo.mp4" title="Promo"}',
    });

    expect(collectImagePaths([video, image, assistant])).toEqual(["cover.png"]);
  });

  it("puts outputs with no assistant text between them in one stack anchored at the first", () => {
    const first = makeEvent("a", 100, "file_created", { path: "hero-v1.png", type: "image" });
    const call = makeEvent("call", 110, "tool_call", { tool: "generate_image" });
    const second = makeEvent("b", 120, "file_created", { path: "hero-v2.png", type: "image" });
    const video = makeEvent("c", 130, "file_created", { path: "hero.mp4", type: "video" });
    const note = makeEvent("note", 140, "assistant_message", { message: "Now the icons." });
    const icon = makeEvent("d", 150, "file_created", { path: "icon.png", type: "image" });
    const followUp = makeEvent("user", 160, "user_message", { message: "One more" });
    const last = makeEvent("e", 170, "file_created", { path: "banner.png", type: "image" });

    const stacks = collectGeneratedImageStacks([
      first,
      call,
      second,
      video,
      note,
      icon,
      followUp,
      last,
    ]);
    expect(stacks.map((stack) => stack.anchorEventIndex)).toEqual([0, 5, 7]);
    expect(stacks.map((stack) => stack.images.map((image) => image.path))).toEqual([
      ["hero-v1.png", "hero-v2.png", "hero.mp4"],
      ["icon.png"],
      ["banner.png"],
    ]);
  });

  it("keeps one stack across an assistant turn that has nothing to read", () => {
    const first = makeEvent("a", 100, "file_created", { path: "one.png", type: "image" });
    const internal = makeEvent("internal", 110, "assistant_message", {
      message: "Checking the next prompt.",
      internal: true,
    });
    const empty = makeEvent("empty", 120, "assistant_message", { message: "  " });
    const second = makeEvent("b", 130, "file_created", { path: "two.png", type: "image" });
    const stacks = collectGeneratedImageStacks([first, internal, empty, second]);
    expect(stacks).toHaveLength(1);
    expect(stacks[0].images.map((image) => image.path)).toEqual(["one.png", "two.png"]);
  });

  it("skips an image card when an assistant answer already embeds the image inline", () => {
    const created = makeEvent("created", 100, "file_created", {
      path: "images/my sunset.png",
      type: "image",
    });
    const other = makeEvent("other", 150, "file_created", { path: "other.png", type: "image" });
    const assistant = makeEvent("assistant", 200, "assistant_message", {
      message: "Done!\n\n![Sunset](images/my%20sunset.png)",
    });

    expect(collectImagePaths([created, other, assistant])).toEqual(["other.png"]);

    const spaced = makeEvent("assistant", 200, "assistant_message", {
      message: "Done!\n\n![Sunset](images/my sunset.png)",
    });
    expect(collectImagePaths([created, other, spaced])).toEqual(["other.png"]);
  });

  it("skips an image card when an assistant answer links the image (the link shows a thumbnail)", () => {
    const created = makeEvent("created", 100, "file_created", { path: "cat.png", type: "image" });
    const vector = makeEvent("vector", 120, "file_created", { path: "logo.svg", type: "image" });
    const assistant = makeEvent("assistant", 200, "assistant_message", {
      message: "Saved [cat.png](cat.png) and [logo](logo.svg).",
    });

    expect(collectImagePaths([created, vector, assistant])).toEqual(["logo.svg"]);
  });

  it("keeps all images, or the latest up to a limit, never document cards, and folds a long strip", () => {
    const images = Array.from({ length: 10 }, (_, index) =>
      makeEvent(`img-${index}`, 100 + index, "file_created", {
        path: `img-${index}.png`,
        type: "image",
      }),
    );
    const doc = makeEvent("doc", 500, "file_created", { path: "report.docx" });

    const paths = collectImagePaths([...images, doc]);
    expect(paths).toHaveLength(10);
    expect(paths).not.toContain("report.docx");
    const limited = collectGeneratedImageStacks([...images, doc], 8).flatMap((stack) =>
      stack.images.map((image) => image.path),
    );
    expect(limited).toHaveLength(8);
    expect(limited[0]).toBe("img-2.png");

    const cards: GeneratedImageCard[] = paths.map((path, eventIndex) => ({ path, eventIndex }));
    expect(getVisibleGeneratedImageCards(cards, false)).toEqual({
      visibleImages: cards.slice(-7),
      hiddenCount: 3,
    });
    expect(getVisibleGeneratedImageCards(cards, true).hiddenCount).toBe(0);
    // Expanding the strip never shrinks the row; with 20 outputs it wraps onto more lines.
    expect(estimateGeneratedImageStackHeight(cards, true)).toBeGreaterThanOrEqual(
      estimateGeneratedImageStackHeight(cards, false),
    );
    const many = [...cards, ...cards].map((card, eventIndex) => ({ ...card, eventIndex }));
    expect(estimateGeneratedImageStackHeight(many, true)).toBeGreaterThan(
      estimateGeneratedImageStackHeight(many, false),
    );
  });
});
