import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { TaskProposal } from "../../../../shared/task-proposals";
import { SuggestedTasksCard } from "../SuggestedTasksCard";

const proposal: TaskProposal = {
  id: "p-1",
  taskId: "t-1",
  workspaceId: "ws-1",
  title: "Draft the report",
  summary: "Write the weekly report from the notes.",
  brief: "Write the weekly report from the notes in the project folder.",
  suggestedWorktree: false,
  status: "pending",
  createdAt: 1,
  expiresAt: 2,
};

function render(onDoHere?: (proposalId: string) => void): string {
  return renderToStaticMarkup(
    createElement(SuggestedTasksCard, {
      proposals: [proposal],
      busy: {},
      errors: {},
      optionsContext: { workspace: null, models: [], accessProfiles: [] },
      onStart: () => undefined,
      onStartAll: () => undefined,
      onDoHere,
      onDismiss: () => undefined,
    }),
  );
}

describe("SuggestedTasksCard Do it here", () => {
  it("offers Do it here when the task takes follow-ups", () => {
    expect(render(() => undefined)).toContain("Do it here");
  });

  it("leaves Do it here out when the task takes no follow-ups", () => {
    const markup = render(undefined);
    expect(markup).not.toContain("Do it here");
    expect(markup).toContain("Start");
  });
});
