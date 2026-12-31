import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { TaskStatusStripViewModel } from "../../../shared/types";
import { TaskStatusPlanStepDescription, TaskStatusStrip } from "../TaskStatusStrip";

function model(overrides: Partial<TaskStatusStripViewModel> = {}): TaskStatusStripViewModel {
  return {
    visible: true,
    state: "working",
    tone: "active",
    primaryLabel: "Step 2 / 5",
    phaseLabel: "Reviewing findings",
    compactMetricSlots: [
      {
        id: "sources_collected",
        label: "18 sources",
        metricIds: ["sources"],
        responsivePriority: 100,
        status: "active",
      },
    ],
    planSteps: [],
    activeStepOrdinal: 2,
    totalPlanSteps: 5,
    outputs: null,
    updatedAt: 1,
    ...overrides,
  };
}

describe("TaskStatusStrip", () => {
  it("speaks only to a screen reader when the window says the same elsewhere", () => {
    const strip = (props: object, overrides: Partial<TaskStatusStripViewModel> = {}) =>
      renderToStaticMarkup(
        createElement(TaskStatusStrip, {
          model: model(overrides),
          activityGroups: [],
          outcomeMetrics: [],
          ...props,
        }),
      );
    for (const html of [
      strip({ approvalCardOpen: true }),
      strip({}, { state: "completed", primaryLabel: "Completed", saidByConversation: true }),
    ]) {
      expect(html).toMatch(/^<span class="sr-only" aria-live="polite"/);
      expect(html).not.toContain("task-status-strip-row");
    }
    // Something to press stays in view.
    expect(
      strip({ approvalCardOpen: true, actions: createElement("button", null, "Stop") }),
    ).toContain("task-status-strip-row");
  });

  it("keeps room for what goes on now beside the counts, and only then", () => {
    const slot = (id: string, label: string) => ({
      ...model().compactMetricSlots[0],
      id,
      label,
    });
    const compactMetricSlots = [slot("a", "2 artifacts"), slot("b", "2 files")];
    const strip = (overrides: Partial<TaskStatusStripViewModel>) =>
      renderToStaticMarkup(
        createElement(TaskStatusStrip, {
          model: model({ compactMetricSlots, ...overrides }),
          activityGroups: [],
          outcomeMetrics: [],
        }),
      );
    const working = strip({ phaseLabel: "Running a command" });
    expect(working).toContain("Running a command");
    expect(working).toContain("2 artifacts");
    expect(working).not.toContain("2 files");
    expect(strip({ phaseLabel: undefined })).toContain("2 files");
    expect(strip({ state: "completed" })).toContain("2 files");
  });

  it("leaves what happens now to the conversation while the reader is at its end", () => {
    const strip = (liveLineInView: boolean, overrides: Partial<TaskStatusStripViewModel> = {}) =>
      renderToStaticMarkup(
        createElement(TaskStatusStrip, {
          model: model({
            phaseLabel: "Running a command",
            nowLabel: "Running a command",
            ...overrides,
          }),
          activityGroups: [],
          outcomeMetrics: [],
          liveLineInView,
        }),
      );
    expect(strip(true)).toContain("Step 2 / 5");
    expect(strip(true)).not.toContain("Running a command");
    // Scrolled up, the activity comes first, so that a narrow window drops the count.
    const away = strip(false);
    expect(away).toContain("Running a command");
    expect(away.indexOf("Running a command")).toBeLessThan(away.indexOf("18 sources"));
    // Why a run stopped is not in the conversation's last line.
    const paused = { state: "paused", phaseLabel: "Budget reached", nowLabel: undefined } as const;
    expect(strip(true, paused)).toContain("Budget reached");
  });

  it("shows the failure reason without opening the activity drawer", () => {
    const markup = renderToStaticMarkup(
      createElement(TaskStatusStrip, {
        model: model({
          state: "failed",
          primaryLabel: "Failed",
          failureLabel: "ChatGPT usage limit reached",
        }),
        activityGroups: [],
        outcomeMetrics: [],
      }),
    );
    // The card shows the whole message, so there are no details to open.
    expect(markup).not.toContain("aria-expanded");
    expect(markup).toContain('role="alert"');
    expect(markup).toContain("ChatGPT usage limit reached");
    const recovered = renderToStaticMarkup(
      createElement(TaskStatusStrip, {
        model: model({ state: "working", failureLabel: "Old failure" }),
        activityGroups: [],
        outcomeMetrics: [],
      }),
    );
    expect(recovered).not.toContain("Old failure");
  });

  it("tells a failure once, as a card in plain words, with one way into the details", () => {
    const markup = renderToStaticMarkup(
      createElement(TaskStatusStrip, {
        model: model({
          state: "failed",
          tone: "danger",
          primaryLabel: "Failed",
          phaseLabel: "Check the target before retrying.",
          failureLabel: "Task failed: mutation-required contract unmet - Generate the image.",
        }),
        activityGroups: [],
        outcomeMetrics: [],
        actions: createElement("button", { type: "button" }, "Changes"),
      }),
    );
    expect(markup).toContain("task-notice-card");
    expect(markup.match(/role="alert"/g)).toHaveLength(1);
    expect(markup.match(/aria-expanded=/g)).toHaveLength(1);
    expect(markup).toContain("Not finished: Generate the image.");
    expect(markup).not.toContain("contract unmet");
    expect(markup).toContain("Changes");
    expect(markup).not.toContain('class="task-status-strip"');
  });

  it("becomes a card for a notice about any other state, keeping its controls", () => {
    const markup = renderToStaticMarkup(
      createElement(TaskStatusStrip, {
        model: model({
          state: "paused",
          tone: "warning",
          primaryLabel: "Paused",
          verificationLabel: "Verification passed",
        }),
        activityGroups: [],
        outcomeMetrics: [],
        actions: createElement("button", { type: "button" }, "Changes"),
        notice: { tone: "warning", message: "Decision needed to continue." },
      }),
    );
    expect(markup).toContain("task-notice-card");
    expect(markup).toContain("Decision needed to continue.");
    expect(markup).toContain("Changes");
    expect(markup).not.toContain("Paused");
    expect(markup.match(/aria-expanded=/g)).toHaveLength(1);
  });

  it("says only that it needs the person while a question or approval is open", () => {
    const render = (overrides: Partial<TaskStatusStripViewModel>, asking = false) =>
      renderToStaticMarkup(
        createElement(TaskStatusStrip, {
          model: model(overrides),
          activityGroups: [],
          outcomeMetrics: [],
          asking,
        }),
      );
    const question = render({ state: "waiting_for_input", primaryLabel: "Needs your input" });
    expect(question).toContain('<span class="needs-input-status-label">Needs your input</span>');
    expect(question).not.toContain("Reviewing findings");
    expect(question).not.toContain("18 sources");
    expect(
      render({ state: "waiting_for_approval", primaryLabel: "Needs approval" }, true),
    ).toContain('<span class="needs-input-status-label">Needs approval</span>');
    // A teammate's question can be open while this run still works.
    expect(render({}, true)).toContain("Needs your input");
    expect(render({})).toContain("Step 2 / 5");
  });

  it("renders an accessible compact control without a prose-derived metric", () => {
    const markup = renderToStaticMarkup(
      createElement(TaskStatusStrip, {
        model: model({ verificationLabel: "Verification in progress" }),
        activityGroups: [],
        outcomeMetrics: [],
      }),
    );

    expect(markup).toContain('aria-expanded="false"');
    expect(markup).toContain('aria-controls="task-status-drawer"');
    expect(markup).toContain("Step 2 / 5");
    expect(markup).toContain("18 sources");
    expect(markup).toContain("Reviewing findings");
    expect(markup).not.toContain("500 files");
  });

  it("offers no details when there is nothing more to show", () => {
    const render = (props: object) =>
      renderToStaticMarkup(
        createElement(TaskStatusStrip, {
          model: model(),
          activityGroups: [],
          outcomeMetrics: [],
          ...props,
        }),
      );
    expect(render({})).toContain("Step 2 / 5");
    expect(render({})).not.toContain("<button");
    expect(render({ notice: { tone: "warning", message: "Partly done" } })).not.toContain(
      "<button",
    );
  });

  it("omits itself when the projection is not meaningful", () => {
    const markup = renderToStaticMarkup(
      createElement(TaskStatusStrip, {
        model: model({ visible: false, state: "idle", primaryLabel: "Working" }),
        activityGroups: [],
        outcomeMetrics: [],
      }),
    );
    expect(markup).toBe("");
  });

  it("renders plan-step Markdown without exposing the source markers", () => {
    const markup = renderToStaticMarkup(
      createElement(TaskStatusPlanStepDescription, {
        description: "**Broad discovery** — Run `web_search` first.",
      }),
    );

    expect(markup).toContain("<strong>Broad discovery</strong>");
    expect(markup).toContain("<code>web_search</code>");
    expect(markup).not.toContain("**Broad discovery**");
    expect(markup).not.toContain("`web_search`");
  });
});
