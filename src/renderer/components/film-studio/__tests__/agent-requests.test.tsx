/** What the crew asks the person, on the project page. Clicks are checked in the real app. */
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { InputRequest, Task } from "../../../../shared/types";
import { preloadPromptCards } from "../../MainContent/InputRequestCard";
import { AgentRequests, requestsOfCrew } from "../AgentRequests";
import { filmSnapshot, STUDIO_NOW } from "./fixtures";

const noop = () => undefined;
const seats = filmSnapshot().seats;
const permission = (id: string, taskId: string, requestedAt = STUDIO_NOW): InputRequest => ({
  id,
  taskId,
  status: "pending",
  requestedAt,
  questions: [
    {
      id: "approval_decision",
      header: "Permission",
      question: "Claude Code wants to run a command.",
      options: [
        { label: "Deny once", description: "" },
        { label: "Allow once", description: "" },
      ],
      preview: { label: "Command", text: "node render.mjs" },
    },
  ],
});
const question = (id: string, taskId: string, requestedAt = STUDIO_NOW): InputRequest => ({
  ...permission(id, taskId, requestedAt),
  questions: [
    {
      id: "sky",
      header: "Sky",
      question: "Which sky should the town have?",
      options: [
        { label: "Noon", description: "" },
        { label: "Dusk", description: "" },
      ],
    },
  ],
});
const draw = (pending: InputRequest[], tasks: Task[] = []) =>
  renderToStaticMarkup(
    <AgentRequests
      requests={{ pending, tasks, respond: async () => undefined }}
      seats={seats}
      onOpen={noop}
      onOpenIntegrations={noop}
    />,
  );
const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

beforeAll(async () => {
  await preloadPromptCards();
});
beforeEach(() => {
  vi.useFakeTimers({ now: STUDIO_NOW, toFake: ["Date"] });
  return () => vi.useRealTimers();
});

describe("requestsOfCrew", () => {
  const ids = (pending: InputRequest[], tasks: Task[] = []) =>
    requestsOfCrew({ pending, tasks }, seats).map(({ seat, request }) => [seat.handle, request.id]);

  it("takes the crew's own requests, the oldest first, and no other session's", () => {
    expect(
      ids([
        permission("new", "task-light", 30),
        permission("elsewhere", "task-of-nobody", 5),
        question("old", "task-opus", 10),
      ]),
    ).toEqual([
      ["opus", "old"],
      ["light", "new"],
    ]);
  });

  it("names the agent whose helper asks", () => {
    const tasks = [{ id: "helper", parentTaskId: "task-opus" }] as Task[];
    expect(ids([permission("p", "helper")], tasks)).toEqual([["opus", "p"]]);
    expect(ids([permission("p", "helper")])).toEqual([]);
  });

  it("leaves out answered ones", () => {
    expect(ids([{ ...permission("p", "task-opus"), status: "submitted" }])).toEqual([]);
  });
});

describe("AgentRequests", () => {
  it("shows who asks, what for and the buttons that answer it", () => {
    const html = draw([permission("p", "task-opus")]);
    const text = words(html);
    expect(text).toContain("@opus asks for your permission");
    expect(text).toContain("node render.mjs");
    expect(html).toMatch(/<button[^>]*>Deny once<\/button>/);
    expect(html).toMatch(/<button[^>]*>Allow once<\/button>/);
    expect(text).toContain("Open session");
    expect(text).not.toContain("1 of");
  });

  it("says when an unanswered permission counts as a no", () => {
    const asked = permission("p", "task-opus", STUDIO_NOW - 4 * 60_000);
    asked.questions[0].lapsesAfterMs = 15 * 60_000;
    expect(words(draw([asked]))).toContain("Counts as a no in 11 min.");
    asked.requestedAt = STUDIO_NOW - 14.5 * 60_000;
    expect(words(draw([asked]))).toContain("Counts as a no within a minute.");
    expect(words(draw([permission("p", "task-opus")]))).not.toContain("Counts as a no");
  });

  it("shows one of several at a time", () => {
    const text = words(draw([permission("p", "task-light", 20), question("q", "task-opus", 10)]));
    expect(text).toContain("@opus asks you");
    expect(text).toContain("Which sky should the town have?");
    expect(text).toContain("1 of 2");
    expect(text).not.toContain("node render.mjs");
  });

  it("is not there when nobody asks", () => {
    expect(draw([])).toBe("");
    expect(draw([permission("p", "task-of-nobody")])).toBe("");
  });
});
