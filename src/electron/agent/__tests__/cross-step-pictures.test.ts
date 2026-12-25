import { describe, expect, it } from "vitest";
import {
  attachCrossStepPictures,
  isPictureRefusal,
  keepCrossStepPictures,
  MAX_CROSS_STEP_PICTURES,
  withholdPicturesFromOtherProviders,
} from "../cross-step-pictures";
import type { LLMImageContent } from "../llm/types";

const picture = (name: string, data = "AAAA"): LLMImageContent => ({
  type: "image",
  data,
  mimeType: "image/png",
  openedWith: `gpu_preview of ${name} on Box`,
});
const route = { providerType: "anthropic" as const, availableTokens: 200_000 };
const kept = (...pictures: LLMImageContent[]) => keepCrossStepPictures([], pictures, "anthropic");
const names = (content: unknown) =>
  (content as LLMImageContent[])
    .filter((block) => block.type === "image")
    .map((block) => block.openedWith?.split(" ")[2]);

describe("pictures kept for later steps", () => {
  it("keeps the last few and names each one where they are attached", () => {
    let pictures: LLMImageContent[] = [];
    for (let index = 0; index < 6; index++) {
      pictures = keepCrossStepPictures(pictures, [picture(`${index}.png`)], "anthropic");
    }
    const content = attachCrossStepPictures("Judge it", pictures, route);

    expect(pictures).toHaveLength(MAX_CROSS_STEP_PICTURES);
    expect(names(content)).toEqual(["2.png", "3.png", "4.png", "5.png"]);
    expect((content as Any)[0].text).toMatch(/^Judge it\n\nPICTURES OPENED[^]*2\.png[^]*5\.png/);
  });

  it("does not keep a capture of a live screen", () => {
    const { openedWith: _none, ...capture } = picture("screen");
    expect(kept(capture)).toEqual([]);
  });

  it("follows pictures the message already has", () => {
    const attachment = { ...picture("brief.png"), openedWith: undefined };
    const content = attachCrossStepPictures(
      [{ type: "text", text: "Judge it" }, attachment],
      kept(picture("a.png")),
      route,
    );
    expect(names(content)).toEqual([undefined, "a.png"]);
  });

  it("attaches the newest that fit a small context and names the rest", () => {
    const pictures = kept(picture("old.png"), picture("new.png"));
    const some = attachCrossStepPictures("Judge it", pictures, { ...route, availableTokens: 15e3 });
    expect(names(some)).toEqual(["new.png"]);
    expect((some as Any)[0].text).toMatch(/Not attached here[^]*old\.png/);

    const none = attachCrossStepPictures("Judge it", pictures, { ...route, availableTokens: 4e3 });
    expect(none).toMatch(/^Judge it[^]*Not attached here[^]*old\.png[^]*new\.png/);
  });

  it("limits the total size", () => {
    const large = "A".repeat(6 * 1024 * 1024);
    const content = attachCrossStepPictures(
      "Judge it",
      kept(picture("a.png", large), picture("b.png", large)),
      route,
    );
    expect(names(content)).toEqual(["b.png"]);
  });

  it("leaves the message of a model without image input as it was", () => {
    const pictures = keepCrossStepPictures([], [picture("a.png")], "deepseek");
    expect(
      attachCrossStepPictures("Judge it", pictures, { ...route, providerType: "deepseek" }),
    ).toBe("Judge it");
  });

  it("never sends a picture to another provider than the one it was opened with", () => {
    const pictures = kept(picture("a.png", "SECRET"));
    const switched = attachCrossStepPictures("Judge it", pictures, {
      ...route,
      providerType: "openai",
    });
    expect(switched).toMatch(/Not attached here[^]*a\.png/);

    // A failover in the middle of a step: the message is built, the provider is not the same.
    const messages = [{ role: "user" as const, content: [...pictures, picture("own.png")] }];
    expect(withholdPicturesFromOtherProviders(messages, "anthropic")).toEqual(messages);
    const sent = JSON.stringify(withholdPicturesFromOtherProviders(messages, "openai"));
    expect(sent).not.toContain("SECRET");
    expect(sent).toContain("own.png");
  });

  it("sends no kept picture to a model that refused one", () => {
    const pictures = kept(picture("a.png", "SECRET"));
    expect(attachCrossStepPictures("Judge it", pictures, { ...route, refusesPictures: true })).toBe(
      "Judge it",
    );
    const messages = [{ role: "user" as const, content: [...pictures] }];
    const sent = JSON.stringify(withholdPicturesFromOtherProviders(messages, "anthropic", true));
    expect(sent).not.toContain("SECRET");
    expect(sent).toContain("cannot see pictures");
  });

  it("recognizes a refusal of pictures", () => {
    const refusal = new Error(
      "OpenRouter API error: 404 No endpoints found that support image input for model qwen/x",
    );
    expect(isPictureRefusal(refusal)).toBe(true);
    expect(isPictureRefusal(new Error("404 model not found"))).toBe(false);
    expect(isPictureRefusal(undefined)).toBe(false);
  });
});
