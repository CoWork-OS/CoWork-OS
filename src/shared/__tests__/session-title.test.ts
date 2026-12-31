import { describe, expect, it } from "vitest";
import { SESSION_TITLE_MAX_LENGTH, sessionTitle, titleFromRequest } from "../session-title";

const request =
  "Compare the three venues on price, capacity and travel time and recommend one for the workshop";

describe("titleFromRequest", () => {
  it("keeps a request that fits, on one line", () => {
    expect(titleFromRequest("  Plan the\n\nspring workshop ")).toBe("Plan the spring workshop");
  });

  it("ends a long request on a whole word", () => {
    const title = titleFromRequest(request);
    expect(title).toBe("Compare the three venues on price, capacity and travel time and…");
    expect(title.length).toBeLessThanOrEqual(SESSION_TITLE_MAX_LENGTH);
  });

  it("keeps the last word that fits exactly, and drops the mark before the cut", () => {
    expect(titleFromRequest("one two three, four", 14)).toBe("one two three…");
    expect(titleFromRequest("one two three four", 14)).toBe("one two three…");
  });

  it("cuts a word without spaces, never inside a character", () => {
    expect(titleFromRequest("x".repeat(100))).toBe(`${"x".repeat(71)}…`);
    expect(titleFromRequest("🙂".repeat(50), 20)).toBe(`${"🙂".repeat(9)}…`);
  });

  it("shows the words of a link instead of its address", () => {
    expect(
      titleFromRequest(`Review [the report](https://example.org/${"a".repeat(90)}) before Friday`),
    ).toBe("Review the report before Friday");
  });
});

describe("sessionTitle", () => {
  const cut = `${request.slice(0, 50)}...`;

  it("makes a title that was cut inside a word again from the request", () => {
    for (const source of ["sidebarPromptPreview", "userPrompt", "rawPrompt", "prompt"] as const) {
      expect(sessionTitle({ title: cut, [source]: request })).toBe(titleFromRequest(request));
    }
  });

  it("shows the whole request when it fits", () => {
    const short = "Summarize the survey answers and list the five main themes";
    expect(sessionTitle({ title: `${short.slice(0, 50)}...`, prompt: short })).toBe(short);
  });

  it("finds the request when the cut fell in a line break, a link or attached files", () => {
    const lines = "Clean up the shared folder:\n- remove duplicates\n- rename the scans by date";
    expect(sessionTitle({ title: `${lines.slice(0, 50)}...`, prompt: lines })).toBe(
      "Clean up the shared folder: - remove duplicates - rename the scans by…",
    );
    const link = "Read [the annual report](https://example.org/reports/2026/annual) and list risks";
    expect(sessionTitle({ title: `${link.slice(0, 50)}...`, prompt: link })).toBe(
      "Read the annual report and list risks",
    );
    for (const length of [50, 55, 60, 64]) {
      expect(sessionTitle({ title: `${link.slice(0, length)}...`, prompt: link })).toBe(
        "Read the annual report and list risks",
      );
    }
    const files = `${request.slice(0, 60)}\n\nAttached files:\n- venues.csv`;
    expect(sessionTitle({ title: cut, prompt: files })).toBe(request.slice(0, 60).trim());
  });

  it("leaves a name alone that the request does not start with, or that is short", () => {
    const named = "Venues for the workshop, prices still open, ask Dana...";
    expect(sessionTitle({ title: named, prompt: request })).toBe(named);
    expect(sessionTitle({ title: "Compare...", prompt: request })).toBe("Compare...");
    expect(sessionTitle({ title: " Spring workshop ", prompt: request })).toBe("Spring workshop");
    expect(sessionTitle({ title: null })).toBe("");
  });

  it("keeps a title it made itself", () => {
    const title = titleFromRequest(request);
    expect(sessionTitle({ title, prompt: request })).toBe(title);
  });

  it("stays quick for a request that holds a very long run of spaces or dots", () => {
    const start = "Compare the three venues on price, capacity and travel time and recommend one";
    const title = `${start.slice(0, 50)}...`;
    const startedAt = performance.now();
    for (const filler of [" ", "."]) {
      const prompt = `${start} ${filler.repeat(60_000)}b`;
      expect(sessionTitle({ title, prompt })).toBe(
        "Compare the three venues on price, capacity and travel time and…",
      );
      expect(sessionTitle({ title: `${filler.repeat(60_000)}b...`, prompt })).toContain("b...");
    }
    // The unbounded pattern needed seconds for each of these.
    expect(performance.now() - startedAt).toBeLessThan(1000);
  });
});
