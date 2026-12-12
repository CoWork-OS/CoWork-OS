import { getRecentBuildState } from "../calm/BuildPanel";
import { isPulseFirstSuccess } from "../PulseConsentPrompt";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { stoppedRunCases } from "../../../shared/__tests__/run-outcome-cases";
import type { AgentTeamRun, Task, TaskEvent } from "../../../shared/types";
import { CollaborativeSummaryPanel } from "../CollaborativeSummaryPanel";
import { getTaskBadge } from "../DevicesPanel";
import { RightPanel } from "../RightPanel";
import { CliAgentFrame } from "../CliAgentFrame";

describe("run result panels", () => {
  it.each(stoppedRunCases)(
    "retains $label in device, execution and CLI-agent panels",
    ({ snapshot, label, kind }) => {
      const row = {
        ...snapshot,
        id: "task",
        title: "Test",
        prompt: "Test",
        createdAt: 100,
        updatedAt: 150,
        workspaceId: "workspace",
      } as Task;
      const event = {
        id: "finish",
        taskId: "task",
        type: "task_completed",
        timestamp: 150,
        schemaVersion: 2,
        payload: { ...snapshot, resultSummary: "Saved draft" },
      } as TaskEvent;
      expect(getRecentBuildState(row).tone === "done").toBe(kind === "verified");
      expect(isPulseFirstSuccess(row)).toBe(kind === "verified");
      expect(isPulseFirstSuccess({ ...row, evalCaseId: "fixture" })).toBe(false);
      expect(isPulseFirstSuccess({ ...row, parentTaskId: "parent" })).toBe(false);
      const badge = getTaskBadge(row);
      expect(badge.label).toBe(label);
      expect(badge.className === "done").toBe(kind === "verified");
      const panel = renderToStaticMarkup(<RightPanel task={row} events={[]} workspace={null} />);
      expect(panel).toContain(label);
      expect(panel.includes("cli-status-badge completed")).toBe(kind === "verified");
      const cli = renderToStaticMarkup(
        <CliAgentFrame
          task={row}
          events={snapshot.status === "completed" ? [event] : []}
          agentType="codex-cli"
          defaultExpanded
        />,
      );
      expect(cli).toContain(label);
      expect(cli.includes("cli-status-completed")).toBe(kind === "verified");
      expect(cli.includes("cli-event-success")).toBe(kind === "verified");
      const team = renderToStaticMarkup(
        <CollaborativeSummaryPanel
          collaborativeRun={{ id: "team", phase: "synthesize" } as AgentTeamRun}
          agentGlyphs={new Map()}
          childTasks={[row, { ...row, id: "synth", title: "Synthesis", resultSummary: "Draft" }]}
        />,
      );
      expect(team).toContain(`Synthesis · ${label}`);
      expect(team.includes("1 agent needs review")).toBe(kind !== "verified");
      expect(team).not.toContain("Finalizing");
      expect(team).not.toContain("Synthesizing");
    },
  );

  it("keeps a previous answer and private analysis out of the newest synthesis", () => {
    const team = renderToStaticMarkup(
      <CollaborativeSummaryPanel
        collaborativeRun={{ id: "team" } as AgentTeamRun}
        agentGlyphs={new Map()}
        childTasks={[
          {
            id: "synth",
            title: "Synthesis",
            status: "completed",
            terminalStatus: "partial_success",
            runId: "new",
          } as Task,
        ]}
        childEvents={
          [
            {
              taskId: "synth",
              type: "assistant_message",
              payload: { runId: "old", message: "Old answer" },
            },
            {
              taskId: "synth",
              type: "assistant_message",
              payload: { runId: "new", internal: true, message: "Private analysis" },
            },
          ] as TaskEvent[]
        }
      />,
    );
    expect(team).toContain("Synthesis · Partly done");
    expect(team).not.toContain("Old answer");
    expect(team).not.toContain("Private analysis");
  });
});
