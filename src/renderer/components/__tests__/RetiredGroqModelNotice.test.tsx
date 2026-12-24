import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { GROQ_DEFAULT_MODEL } from "../../../shared/groq-models";
import { RetiredGroqModelNotice } from "../RetiredGroqModelNotice";

function render(...models: Array<string | undefined>): string {
  return renderToStaticMarkup(
    React.createElement(RetiredGroqModelNotice, { models, onReplace: () => {} }),
  );
}

describe("RetiredGroqModelNotice", () => {
  it("explains the shutdown and offers the replacement", () => {
    const markup = render("llama-3.3-70b-versatile");
    expect(markup).toContain("free and developer accounts on 2026-08-16");
    expect(markup).toContain("only with a Groq enterprise contract");
    expect(markup).toContain("Use openai/gpt-oss-120b</button>");
    expect(render("moonshotai/kimi-k2-instruct-0905")).not.toContain("enterprise");
  });

  it("stays while only a routing model is retired", () => {
    const markup = render(GROQ_DEFAULT_MODEL, undefined, "llama-3.1-8b-instant");
    expect(markup).toContain("Groq shut llama-3.1-8b-instant down");
  });

  it("asks the form to replace the models", () => {
    const onReplace = vi.fn();
    const notice = RetiredGroqModelNotice({ models: ["llama-3.1-8b-instant"], onReplace });
    const [, button] = React.Children.toArray(notice?.props.children) as React.ReactElement<{
      onClick: () => void;
    }>[];
    button.props.onClick();
    expect(onReplace).toHaveBeenCalledTimes(1);
  });

  it("shows nothing for a current model", () => {
    expect(render(GROQ_DEFAULT_MODEL)).toBe("");
  });
});
