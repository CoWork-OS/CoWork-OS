import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  CONNECTED_AGENT_PROGRAMS,
  type ConnectedAgentKind,
} from "../../../shared/connected-agents";
import { LLM_PROVIDER_TYPES } from "../../../shared/types";
import { AgentIcon } from "../AgentIcon";
import { LLMProviderIcon } from "../llm-provider-icons";
import { ModelDropdown } from "../MainContent/ModelDropdown";

const icon = (provider: string) =>
  renderToStaticMarkup(createElement(LLMProviderIcon, { provider }));
const isNeutral = (markup: string) => markup.includes("lucide");

describe("LLM provider icons", () => {
  it("shows a logo for every provider that has one, and never a broken image", () => {
    const neutral = LLM_PROVIDER_TYPES.filter((provider) => isNeutral(icon(provider)));
    expect(neutral).toEqual([
      "openai-compatible",
      "moa",
      "hopscotch",
      "anthropic-compatible",
      "rapid-mlx",
      "this-computer",
    ]);
    for (const provider of LLM_PROVIDER_TYPES) {
      const markup = icon(provider);
      expect(markup, provider).toMatch(/<svg|<img[^>]* src="[^"]+"/);
      expect(markup, provider).toContain('aria-hidden="true"');
    }
  });

  it("shows a logo of its own for every agent CoWork knows, and a neutral icon for others", () => {
    const agent = (program: ConnectedAgentKind) =>
      renderToStaticMarkup(createElement(AgentIcon, { program }));
    const logos = CONNECTED_AGENT_PROGRAMS.map(agent);
    for (const [index, markup] of logos.entries()) {
      expect(isNeutral(markup), CONNECTED_AGENT_PROGRAMS[index]).toBe(false);
      expect(markup).toMatch(/<svg|<img[^>]* src="data:image/);
    }
    // Codex's adapter is the same product, so only these two share a logo.
    expect(agent("codex-acp")).toBe(agent("codex"));
    expect(new Set(logos).size).toBe(logos.length - 1);
    expect(isNeutral(agent("registry"))).toBe(true);
  });

  it("does not give an unknown provider another company's logo", () => {
    expect(isNeutral(icon("my-endpoint"))).toBe(true);
    expect(isNeutral(icon("constructor"))).toBe(true);
  });

  it("tells Claude Code and the Anthropic API apart in the model button", () => {
    const button = (chosen: boolean) =>
      renderToStaticMarkup(
        createElement(ModelDropdown, {
          models: [],
          selectedModel: "opus",
          selectedProvider: "anthropic",
          variant: "label",
          onModelChange: () => {},
          claudeCode: {
            chosen,
            problem: null,
            onChoose: () => {},
            options: {},
            onOptionsChange: () => {},
          },
        }),
      );
    expect(button(false)).toContain(icon("anthropic").match(/ d="([^"]+)"/)![1]);
    expect(button(false)).toContain("currently anthropic, opus");
    expect(button(true)).toContain(icon("claude-code").match(/src="([^"]+)"/)![1]);
    expect(button(true)).toContain("currently Claude Code");
  });

  it("shows Claude Code by its logo alone, without its name or the other model's", () => {
    const text = renderToStaticMarkup(
      createElement(ModelDropdown, {
        models: [],
        selectedModel: "opus",
        selectedProvider: "anthropic",
        onModelChange: () => {},
        claudeCode: {
          chosen: true,
          problem: null,
          onChoose: () => {},
          options: {},
          onOptionsChange: () => {},
        },
      }),
    ).replace(/<[^>]*>/g, "");
    expect(text).toBe("");
  });
});
