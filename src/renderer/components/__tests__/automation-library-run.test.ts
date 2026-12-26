import { expect, it } from "vitest";
import { buildAutomationLibrary, type AutomationSources } from "../automation-library";

it("offers manual runs only when the routine service can start the routine", () => {
  const sources: AutomationSources = {
    profileScope: "test",
    cronJobs: [],
    eventTriggers: [],
    hookMappings: [],
    hookRevision: "",
    routines: [false, true].map((enabled) => ({
      id: String(enabled),
      name: "Account review",
      enabled,
      workspaceId: "test",
      instructions: "Review",
      prompt: "Review",
      executionTarget: { kind: "workspace" },
      contextBindings: {},
      triggers: [{ type: "manual", id: "manual", enabled: true }],
      outputs: [],
      approvalPolicy: { mode: "inherit" },
      connectorPolicy: { mode: "prefer", connectorIds: [] },
      connectors: [],
      createdAt: 1,
      updatedAt: 1,
    })),
  };
  const items = buildAutomationLibrary(sources);
  expect(items.find((item) => !item.enabled)?.actions.run).toMatchObject({
    supported: false,
    reason: expect.stringMatching(/triggers on/i),
  });
  expect(items.find((item) => item.enabled)?.actions.run.supported).toBe(true);
});
