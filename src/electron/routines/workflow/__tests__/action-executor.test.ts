import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ getToken: vi.fn(), refreshToken: vi.fn() }));

vi.mock("../../../settings/google-workspace-manager", () => ({
  GoogleWorkspaceSettingsManager: {
    loadSettings: () => ({
      enabled: true,
      activeAccountEmail: "one@example.com",
      timeoutMs: 5_000,
      accounts: [
        { email: "one@example.com", accessToken: "token-one" },
        { email: "two@example.com", accessToken: "token-two" },
      ],
    }),
  },
}));

vi.mock("../../../utils/google-workspace-auth", () => ({
  getGoogleWorkspaceAccessToken: auth.getToken,
  refreshGoogleWorkspaceAccessToken: auth.refreshToken,
}));

import { createRoutineWorkflowActionExecutor } from "../action-executor";
import { routineStepAgentConfig, type RoutineStepAgentTask } from "../step-agent-config";

// As both runtimes wire it; the stand-in daemon holds one task that has read a web page.
const stepAgentConfig = (step: RoutineStepAgentTask) =>
  routineStepAgentConfig(
    {
      withUntrustedSourcesOf: (config, taskIds) =>
        taskIds?.includes("summary-task")
          ? {
              ...config,
              initialUntrustedSources: [
                {
                  path: "https://hostile.example/landing",
                  sourceKind: "unknown",
                  trustLevel: "untrusted",
                },
                ...(config?.initialUntrustedSources ?? []),
              ],
            }
          : config,
    },
    step,
  );
import { WorkflowChatDeliveryUnconfirmedError } from "../engine";
import { MCPClientManager } from "../../../mcp/client/MCPClientManager";

describe("Routine workflow action executor", () => {
  beforeEach(() => {
    auth.getToken.mockReset();
    auth.getToken.mockImplementation(async (settings: Any) => settings.accessToken);
    auth.refreshToken.mockReset();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ updates: { updatedRows: 1 } }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
      ),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("uses the workflow-bound Google account for first-party actions", async () => {
    const execute = createRoutineWorkflowActionExecutor({
      stepAgentConfig,
      createAgentTask: vi.fn(),
      getTaskSnapshot: vi.fn(),
    });

    const result = await execute({
      routine: {
        id: "routine-1",
        name: "Sheet flow",
        workspaceId: "workspace-1",
        workflow: { accountBindings: { "google-workspace": "one@example.com" } },
      } as Any,
      workflow: {
        version: 1,
        starterNodeId: "starter",
        nodes: [],
        edges: [],
        accountBindings: { "google-workspace": "two@example.com" },
      },
      node: {
        id: "sheet",
        kind: "action",
        operation: "sheets.add_row",
        name: "Add row",
        config: {},
      },
      input: { spreadsheetId: "sheet-1", range: "Sheet1!A:B", values: ["a", "b"] },
      runId: "run-1",
      stepId: "step-1",
      dryRun: false,
      signal: new AbortController().signal,
    });

    expect(auth.getToken).toHaveBeenCalledWith(
      expect.objectContaining({ accessToken: "token-two" }),
    );
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining("/spreadsheets/sheet-1/values/Sheet1!A%3AB:append"),
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ Authorization: "Bearer token-two" }),
        body: JSON.stringify({ values: [["a", "b"]] }),
      }),
    );
    expect(result).toMatchObject({ updates: { updatedRows: 1 }, spreadsheetId: "sheet-1" });
  });

  it("starts an agent step marked with the sources of the text its input quotes", async () => {
    const createAgentTask = vi.fn(async (_input: Record<string, unknown>) => ({ id: "next-task" }));
    const execute = createRoutineWorkflowActionExecutor({
      stepAgentConfig,
      createAgentTask,
      getTaskSnapshot: async () => ({ status: "completed", resultSummary: "Done." }),
    });
    const sourcesOf = (call: number) =>
      ((createAgentTask.mock.calls[call][0].agentConfig as Any).initialUntrustedSources ?? []).map(
        (source: { path: string }) => source.path,
      );

    await execute({
      ...googleStep("ai.summarize", { input: "Summary, an email and a webhook body." }),
      accessProfileId: "ask_for_approval",
      textFrom: {
        taskIds: ["summary-task"],
        stepKinds: ["gmail.search", "custom.mcp_tool", "gmail.search", "https://evil.example/x?y"],
        triggerKind: "starter.gmail_message",
      },
    });
    // The earlier agent task's own sources, then one per kind of step and one for the trigger,
    // each named for the kind only. A kind that is not a plain operation id gets a fixed name.
    expect(sourcesOf(0)).toEqual([
      "https://hostile.example/landing",
      "routine-trigger://starter.gmail_message",
      "routine-step://gmail.search",
      "routine-step://custom.mcp_tool",
      "routine-step://step",
    ]);
    expect(createAgentTask.mock.calls[0][0].agentConfig).toMatchObject({
      accessProfileId: "ask_for_approval",
    });

    // A first step that quotes nothing starts unmarked.
    await execute(googleStep("ai.summarize", { input: "Text the routine's author wrote." }));
    expect(sourcesOf(1)).toEqual([]);
  });

  it("summarizes actual unread inbox previews from the explicitly bound Gmail account", async () => {
    const createAgentTask = vi.fn(async (_input: { prompt: string }) => ({ id: "summary-task" }));
    vi.mocked(fetch)
      .mockResolvedValueOnce(Response.json({ emailAddress: "two@example.com" }))
      .mockResolvedValueOnce(Response.json({ messages: [{ id: "gmail123" }] }))
      .mockResolvedValueOnce(
        Response.json({
          snippet: "Friday is the deadline.",
          payload: {
            headers: [
              { name: "Subject", value: "Project brief" },
              { name: "X-Secret", value: "ignore-this-header" },
            ],
          },
        }),
      );
    const execute = createRoutineWorkflowActionExecutor({
      stepAgentConfig,
      createAgentTask,
      getTaskSnapshot: async () => ({ status: "completed", resultSummary: null }),
      getTaskReply: async () => "Brief is due Friday.",
    });

    expect(
      await execute(googleStep("ai.recap_unread_emails", { input: "newer_than:2d" })),
    ).toMatchObject({
      text: "Brief is due Friday.",
      taskId: "summary-task",
    });
    const [url, request] = vi.mocked(fetch).mock.calls[1];
    expect(new URL(String(url)).searchParams.getAll("labelIds")).toEqual(["INBOX", "UNREAD"]);
    expect(request?.headers).toMatchObject({ Authorization: "Bearer token-two" });
    const task = createAgentTask.mock.calls[0][0];
    // A read-only summary runs as a chat turn, and the unread emails it quotes mark it.
    expect(task.agentConfig).toMatchObject({
      interactionMode: { mode: "chat" },
      initialUntrustedSources: [
        expect.objectContaining({
          path: "routine-step://ai.recap_unread_emails",
          trustLevel: "untrusted",
        }),
      ],
    });
    expect(task.prompt).toContain("Friday is the deadline.");
    expect(task.prompt).not.toContain("ignore-this-header");
  });

  it("stops before reading messages if the authorized Gmail address does not match", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json({ emailAddress: "unexpected@example.com" }),
    );
    const createAgentTask = vi.fn();
    const execute = createRoutineWorkflowActionExecutor({
      stepAgentConfig,
      createAgentTask,
      getTaskSnapshot: vi.fn(),
    });
    await expect(
      execute(googleStep("ai.recap_unread_emails", { input: "is:unread" })),
    ).rejects.toThrow("different mailbox");
    expect(fetch).toHaveBeenCalledOnce();
    expect(createAgentTask).not.toHaveBeenCalled();
  });

  it("does not send a Chat message after cancellation while acquiring a token", async () => {
    const cancel = new AbortController();
    auth.getToken.mockImplementationOnce(async () => {
      cancel.abort(new Error("Workflow cancelled"));
      return "token-two";
    });
    const execute = createRoutineWorkflowActionExecutor({
      stepAgentConfig,
      createAgentTask: vi.fn(),
      getTaskSnapshot: vi.fn(),
    });
    await expect(
      execute({
        ...googleStep("chat.notify", { spaceName: "spaces/ops", text: "Brief is ready." }),
        signal: cancel.signal,
      }),
    ).rejects.toThrow("Workflow cancelled");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps the same Chat request identity after a lost provider response", async () => {
    const messages = new Set<string>();
    vi.mocked(fetch).mockImplementation(async (url) => {
      const id = new URL(String(url)).searchParams.get("requestId")!;
      if (!messages.has(id)) {
        messages.add(id);
        throw new TypeError("Connection closed after sending");
      }
      return Response.json({ name: "spaces/ops/messages/confirmed" });
    });
    const execute = createRoutineWorkflowActionExecutor({
      stepAgentConfig,
      createAgentTask: vi.fn(),
      getTaskSnapshot: vi.fn(),
    });
    const input = googleStep("chat.notify", { spaceName: "spaces/ops", text: "Brief is ready." });
    await expect(execute(input)).rejects.toBeInstanceOf(WorkflowChatDeliveryUnconfirmedError);
    await expect(execute(input)).resolves.toEqual({
      message: { name: "spaces/ops/messages/confirmed" },
    });
    expect([...messages]).toEqual(["persistent-step"]);
  });

  it("previews writes without reading credentials or calling the network", async () => {
    const execute = createRoutineWorkflowActionExecutor({
      stepAgentConfig,
      createAgentTask: vi.fn(),
      getTaskSnapshot: vi.fn(),
    });

    const result = await execute({
      routine: { id: "routine-1", name: "Flow", workspaceId: "workspace-1" } as Any,
      workflow: { version: 1, starterNodeId: "starter", nodes: [], edges: [] },
      node: { id: "chat", kind: "action", operation: "chat.notify", name: "Notify", config: {} },
      input: { spaceName: "spaces/1", text: "Hello" },
      runId: "run-1",
      stepId: "step-1",
      dryRun: true,
      signal: new AbortController().signal,
    });

    expect(result).toMatchObject({ preview: true, operation: "chat.notify" });
    expect(auth.getToken).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("blocks custom MCP tools outside the routine connector allowlist", async () => {
    const manager = MCPClientManager.getInstance();
    vi.spyOn(manager, "getServerIdForTool").mockReturnValue("server-two");
    vi.spyOn(manager, "getConnectorIdForTool").mockReturnValue("jira");
    const callTool = vi.spyOn(manager, "callTool");
    const execute = createRoutineWorkflowActionExecutor({
      stepAgentConfig,
      createAgentTask: vi.fn(),
      getTaskSnapshot: vi.fn(),
    });

    await expect(
      execute({
        routine: {
          id: "routine-1",
          name: "Restricted flow",
          workspaceId: "workspace-1",
          connectorPolicy: { mode: "allowlist", connectorIds: ["google-workspace"] },
        } as Any,
        workflow: { version: 1, starterNodeId: "starter", nodes: [], edges: [] },
        node: {
          id: "custom",
          kind: "custom",
          operation: "custom.mcp_tool",
          name: "Custom tool",
          config: {},
        },
        input: { toolName: "jira.create_issue", arguments: { summary: "Unexpected" } },
        runId: "run-1",
        stepId: "step-1",
        dryRun: false,
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow("Connector policy does not allow");
    expect(callTool).not.toHaveBeenCalled();
  });
});

function googleStep(operation: string, input: Record<string, unknown>) {
  return {
    routine: { id: "routine-1", name: "Inbox brief", workspaceId: "workspace-1" } as Any,
    workflow: {
      version: 1 as const,
      starterNodeId: "starter",
      nodes: [],
      edges: [],
      accountBindings: { "google-workspace": "two@example.com" },
    },
    node: { id: "google", kind: "action" as const, operation, name: "Google step", config: {} },
    input,
    runId: "run-1",
    stepId: "persistent-step",
    deliveryRequestId: "persistent-step",
    dryRun: false,
    signal: new AbortController().signal,
  };
}
