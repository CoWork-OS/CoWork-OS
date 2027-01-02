import { describe, expect, it } from "vitest";
import type { Task } from "../../../shared/types";
import { sessionMentionCandidates, sessionMentionWhen } from "../session-mentions";
import { parseSessionHref } from "../session-links";
import { sessionMentionMarkdown } from "../../components/PromptComposerInput";

const ID = "0b8f6a52-6f0e-4c4f-9a59-1d2a3b4c5d6e";
const t = (id: string, title: string, updatedAt: number, extra: Partial<Task> = {}) =>
  ({
    id,
    title,
    updatedAt,
    createdAt: 1,
    status: "completed",
    workspaceId: "w",
    prompt: "",
    ...extra,
  }) as Task;

describe("session mentions", () => {
  const tasks = [
    t("a", "Fix the login bug", 30),
    t("b", "Weekly report", 50),
    t("c", "Sub-agent step", 60, { parentTaskId: "a" }),
    t("d", "Bot chat", 70, { agentConfig: { botConversation: true } as Task["agentConfig"] }),
    t("e", "Login page redesign", 20),
    t("f", "Launch packet", 75, {
      agentConfig: { workspaceProjectRun: { projectId: "p", runId: "f" } },
    }),
    t("current", "This one", 80),
  ];

  it("offers your top-level sessions, newest first, never this one", () => {
    expect(
      sessionMentionCandidates(tasks, { currentTaskId: "current", query: "" }).map((s) => s.id),
    ).toEqual(["b", "a", "e"]);
  });

  it("matches the typed text, title starts and word starts first", () => {
    expect(
      sessionMentionCandidates(tasks, { currentTaskId: "current", query: "log" }).map((s) => s.id),
    ).toEqual(["e", "a"]);
    expect(sessionMentionCandidates(tasks, { query: "zzz" })).toEqual([]);
  });

  it("writes a mention as a session link with a safe label", () => {
    expect(sessionMentionMarkdown("Fix [the] login (bug)", ID)).toBe(
      `[Fix the login bug](cowork://tasks/${ID})`,
    );
    expect(sessionMentionMarkdown("  ", ID)).toBe(`[Untitled session](cowork://tasks/${ID})`);
    // A title can't smuggle another session's address into the label.
    expect(sessionMentionMarkdown(`Notes cowork://tasks/${ID} https://evil.example/x`, ID)).toBe(
      `[Notes](cowork://tasks/${ID})`,
    );
  });

  it("reads only exact session links", () => {
    expect(parseSessionHref(`cowork://tasks/${ID}`)).toBe(ID);
    expect(parseSessionHref(`cowork://tasks/${ID}/x`)).toBeNull();
    expect(parseSessionHref("https://example.com")).toBeNull();
    expect(parseSessionHref("javascript:alert(1)")).toBeNull();
  });

  it("says when a session was last active", () => {
    const now = new Date(2026, 10, 30, 12).getTime();
    expect(sessionMentionWhen(now - 60_000, now)).toBe("Today");
    expect(sessionMentionWhen(now - 86_400_000, now)).toBe("Yesterday");
    expect(sessionMentionWhen(0, now)).toBe("");
    expect(sessionMentionWhen(new Date(2026, 1, 26, 12).getTime(), now)).not.toContain("2026");
    expect(sessionMentionWhen(new Date(2025, 1, 26, 12).getTime(), now)).toContain("2025");
  });
});
