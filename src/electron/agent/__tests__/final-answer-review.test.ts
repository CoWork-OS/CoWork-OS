import { describe, expect, it } from "vitest";

import { buildFinalAnswerReviewPrompt, parseFinalAnswerReview } from "../final-answer-review";

describe("the verdict of the final answer review", () => {
  it("takes a plain MET as work that meets the request", () => {
    expect(parseFinalAnswerReview("MET")).toEqual({ met: true });
  });

  it("reads the shortfall from the verdict line", () => {
    expect(parseFinalAnswerReview("NOT_MET — the password is a made-up value")).toEqual({
      met: false,
      shortfall: "the password is a made-up value",
    });
  });

  it("reads the shortfall from the line below the verdict", () => {
    expect(
      parseFinalAnswerReview("**NOT_MET**\n- The image was never read, so the value is a guess."),
    ).toEqual({ met: false, shortfall: "The image was never read, so the value is a guess." });
  });

  it("treats a verdict it cannot read as met", () => {
    expect(parseFinalAnswerReview("I think this is mostly fine")).toEqual({ met: true });
    expect(parseFinalAnswerReview("")).toEqual({ met: true });
  });

  it("treats NOT_MET with nothing to report as met", () => {
    expect(parseFinalAnswerReview("NOT_MET")).toEqual({ met: true });
    expect(parseFinalAnswerReview("NOT_MET\nno")).toEqual({ met: true });
  });

  it("keeps the shortfall to one short line", () => {
    const review = parseFinalAnswerReview(`NOT_MET\n${"x".repeat(1000)}`);
    expect(review.met).toBe(false);
    expect(review.met === false && review.shortfall.length).toBeLessThanOrEqual(300);
  });
});

describe("the material the review is given", () => {
  it("carries the request, the answer, the failed tools and the files", () => {
    const prompt = buildFinalAnswerReviewPrompt({
      request: "Read /app/code.png and write the printed value to /app/output.txt",
      answer: "Final value begins with `bee26a`. No remaining limitations.",
      toolFailures: ["analyze_image: The current model cannot analyze images directly"],
      files: ["output.txt"],
    });

    expect(prompt).toContain("/app/code.png");
    expect(prompt).toContain("bee26a");
    expect(prompt).toContain("analyze_image: The current model cannot analyze images directly");
    expect(prompt).toContain("- output.txt");
  });

  it("says plainly when the run produced no file", () => {
    const prompt = buildFinalAnswerReviewPrompt({ request: "Answer this", answer: "Done" });
    expect(prompt).toContain("FILES THE RUN CREATED OR CHANGED: none");
    expect(prompt).not.toContain("TOOLS THAT FAILED");
  });

  it("keeps a long answer and a long list of failures bounded", () => {
    const prompt = buildFinalAnswerReviewPrompt({
      request: "r".repeat(20000),
      answer: "a".repeat(20000),
      toolFailures: Array.from({ length: 50 }, (_, index) => `tool_${index}: failed`),
      files: Array.from({ length: 50 }, (_, index) => `file_${index}.txt`),
    });

    expect(prompt.length).toBeLessThan(14000);
    expect(prompt).toContain("tool_0: failed");
    expect(prompt).not.toContain("tool_40: failed");
  });
});
