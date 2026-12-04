import { describe, expect, it, vi } from "vitest";
import { createEmptyTasteProfile, tasteSignature, type TasteProfile } from "../../../shared/taste";
import { buildTasteDescribeContent, describeTaste, sanitizeTasteSummary } from "../taste-describe";

const profile: TasteProfile = {
  ...createEmptyTasteProfile(1),
  interests: ["interfaces"],
  vibes: ["minimal"],
  references: [
    { id: "i", kind: "image", label: "app.png", fileName: "x.png", addedAt: 1, note: "calm" },
    { id: "u", kind: "url", label: "site", url: "https://example.com/", addedAt: 1 },
  ],
};

describe("describeTaste", () => {
  it("sends picks, notes and images, and returns the summary with its signature", async () => {
    const createMessage = vi.fn(async () => ({
      content: [{ type: "text", text: "Prefers calm layouts.\nOne accent color." }],
    }));
    const result = await describeTaste(profile, {
      provider: { createMessage } as never,
      model: "m",
      supportsImages: true,
      loadImages: () => [{ label: "app.png", data: "AAA", mimeType: "image/jpeg" }],
    });
    expect(result).toEqual({
      summary: "Prefers calm layouts. One accent color.",
      signature: tasteSignature(profile),
    });
    const request = (createMessage.mock.calls[0] as unknown[])[0] as {
      messages: Array<{ content: Array<{ type: string; text?: string }> }>;
    };
    const content = request.messages[0]!.content;
    expect(content[0]!.text).toContain("Makes: Apps & interfaces");
    expect(content[0]!.text).toContain('Image "app.png" — likes: calm');
    expect(content.some((part) => part.type === "image")).toBe(true);
  });

  it("does not load images for a model that can't see them", async () => {
    const loadImages = vi.fn(() => []);
    await describeTaste(profile, {
      provider: { createMessage: async () => ({ content: [] }) } as never,
      model: "m",
      supportsImages: false,
      loadImages,
    });
    expect(loadImages).not.toHaveBeenCalled();
    expect(buildTasteDescribeContent(profile, [])[0]).toMatchObject({
      text: expect.stringContaining("can't be shown to you"),
    });
  });

  it("skips an empty profile", async () => {
    const createMessage = vi.fn();
    const result = await describeTaste(createEmptyTasteProfile(1), {
      provider: { createMessage } as never,
      model: "m",
      supportsImages: true,
      loadImages: () => [],
    });
    expect(result).toBeNull();
    expect(createMessage).not.toHaveBeenCalled();
  });

  it("strips headings from the reply", () => {
    expect(sanitizeTasteSummary("# Taste\nPrefers dark UI.")).toBe("Prefers dark UI.");
  });
});
