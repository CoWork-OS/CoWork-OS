import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { QuestionAnswersCard } from "../QuestionAnswersCard";

describe("QuestionAnswersCard", () => {
  it("lists each question with its answer under it and names a skipped one", () => {
    const html = renderToStaticMarkup(
      createElement(QuestionAnswersCard, {
        answers: [
          { question: "How far should it go?", answer: "Wide (Recommended)" },
          { question: "How much should I test?", answer: "" },
        ],
      }),
    );
    expect(html).toContain("How far should it go?</dt><dd");
    expect(html).toContain(">Wide (Recommended)</dd>");
    expect(html).toContain('data-skipped="true">Skipped</dd>');
  });
});
