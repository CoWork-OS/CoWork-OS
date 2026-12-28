import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ClaudeCodeState } from "../../../../shared/claude-code-runtime";
import type { FoundProject } from "../../../../shared/onboarding";
import { describeUsage, initialChoice } from "../find-projects-state";
import { FindProjects } from "../FindProjects";
import { claudeCodeSetupHint } from "../MoreAgents";

const NOW = Date.now();
const DAY = 24 * 60 * 60 * 1000;
const project = (name: string, ageInDays: number): FoundProject => ({
  path: `/work/${name}`,
  name,
  lastUsedAt: NOW - ageInDays * DAY,
  agents: ["claude"],
});
const search = (more: object = {}) =>
  ({
    found: null,
    chosen: new Set(),
    setChosen: vi.fn(),
    busy: null,
    error: "",
    find: vi.fn(),
    add: vi.fn(),
    ...more,
  }) as Parameters<typeof FindProjects>[0]["search"];
const view = (state = search()) =>
  renderToStaticMarkup(
    createElement(FindProjects, {
      search: state,
      sources: "Claude Code and Codex",
      disabled: false,
    }),
  );

describe("projects on the first screen", () => {
  it("says what it will read before the button is pressed", () => {
    const markup = view();
    expect(markup).toContain("your Claude Code and Codex history");
    expect(markup).toContain("never reads their sign-ins");
    expect(markup).toContain("Find my projects</button>");
  });

  it("lists what was found with the recent ones ticked", () => {
    const projects = [project("new", 1), project("old", 60)];
    const chosen = initialChoice(projects, NOW);
    expect([...chosen]).toEqual(["/work/new"]);
    const found = { projects, alreadyAdded: 0, incomplete: true, usage: [] };
    const markup = view(search({ found, chosen }));
    expect(markup).toContain("1 of 2 chosen, added when you start.");
    expect(markup).toContain("some folders may be missing");
    expect(markup.match(/checked=""/g)).toHaveLength(1);
  });

  it("ticks no more than ten", () => {
    const many = Array.from({ length: 30 }, (_, index) => project(`p${index}`, 1));
    expect(initialChoice(many, NOW).size).toBe(10);
  });

  it("says how old a limit is", () => {
    expect(
      describeUsage(
        {
          agent: "codex",
          sessionsLastWeek: 1,
          limits: [
            { windowMinutes: 300, percent: 12.4, recordedAt: NOW - 2 * 60 * 60 * 1000 },
            { windowMinutes: 10080, percent: 40, recordedAt: NOW - 2 * 60 * 60 * 1000 },
          ],
        },
        NOW,
      ),
    ).toBe(
      "Codex: 1 session in the last 7 days, 5-hour limit 12% used (2 hours ago), weekly limit 40% used (2 hours ago)",
    );
  });
});

describe("a Claude Code that can't be used yet", () => {
  const status = { installed: true, supported: true, signedIn: true };
  const hint = (more: object) =>
    claudeCodeSetupHint({ status: { ...status, ...more } } as unknown as ClaudeCodeState);
  it("says the one thing to do next", () => {
    expect(hint({})).toBeNull();
    expect(hint({ installed: false })).toContain("Install");
    expect(hint({ supported: false, signedIn: false })).toContain("Update");
    expect(hint({ signedIn: false })).toContain("Sign in");
    expect(claudeCodeSetupHint(null)).toBeNull();
  });
});
