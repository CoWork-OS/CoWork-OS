import { describe, expect, it, vi } from "vitest";
import { AGENT_DISPATCH_STEP_DESCRIPTION } from "../../../shared/generated-plan-steps";
import { TaskExecutor } from "../executor";
import { requestsSubAgents } from "../executor-sub-agent-tools";

const SUB_AGENT_TOOLS = [
  "spawn_agent",
  "orchestrate_agents",
  "wait_for_agent",
  "get_agent_status",
  "get_orchestration_status",
];
const PERMITTED = ["read_file", "list_directory", "write_file", ...SUB_AGENT_TOOLS].map((name) => ({
  name,
}));
const ONE_AGENT = "Please spawn one sub-agent to list the files in this folder.";
const TWO_AGENTS = "Start two sub-agents: one renders, the other checks the frames.";
const ONE_AGENT_TURKISH = "Bu klasördeki dosyaları listelemek için bir alt ajan başlat.";
// As saved in the plans of tasks paused before the wording changed.
const EARLIER_DISPATCH_STEP =
  "Use orchestrate_agents to dispatch the explicitly requested independent scopes to actual child agents and collect their results. Assign public official-source research to web_researcher. Do not replace agents with serial passes; preserve the original task scope and memory exclusions.";

function executorFor(options: {
  request: string;
  step?: string;
  kind?: string;
  task?: Record<string, unknown>;
}) {
  const executor = Object.create(TaskExecutor.prototype) as Any;
  executor.task = {
    id: "task-1",
    title: options.request,
    prompt: options.request,
    promptProvenance: "user_typed",
    agentConfig: { executionMode: "execute", taskDomain: "general" },
    ...options.task,
  };
  executor.captureUserAuthoredTaskText();
  executor.plan = {
    description: "Plan",
    steps: [
      {
        id: "step-1",
        description: options.step ?? AGENT_DISPATCH_STEP_DESCRIPTION,
        kind: options.kind ?? "primary",
        status: "in_progress",
      },
    ],
  };
  executor.currentStepId = "step-1";
  executor.toolUsageCounts = new Map();
  executor.toolRegistry = { getTools: () => PERMITTED };
  executor.daemon = {};
  executor.emitEvent = vi.fn();
  executor.getToolPolicyContext = () => ({ executionMode: "execute", taskDomain: "general" });
  executor.hasExplicitBotTeamDelegationRequest = () => false;
  return executor;
}

/** What the model is offered: the two filters that read a step's wording, in their real order. */
function offered(executor: Any, permitted: Any[] = PERMITTED): string[] {
  return executor
    .applyAdaptiveToolAvailabilityFilter(executor.applyStepScopedToolPolicy(permitted))
    .map((tool: Any) => tool.name);
}

const subAgentTools = (names: string[]) => names.filter((name) => SUB_AGENT_TOOLS.includes(name));

describe("sub-agent tools the person asked for", () => {
  it.each([
    ONE_AGENT,
    // The wording filter knows only the singular "sub-agent", so these need the request itself.
    "Spawn three sub-agents to compare the options.",
    "Have separate agents investigate each option.",
    TWO_AGENTS,
    ONE_AGENT_TURKISH,
    "Bu işi iki alt ajana böl.",
  ])("stay available in the dispatch step for: %s", (request) => {
    expect(subAgentTools(offered(executorFor({ request })))).toEqual(SUB_AGENT_TOOLS);
  });

  it.each([
    { step: "Review what came back.", kind: "primary" },
    { step: "Write the comparison to options.md.", kind: "primary" },
    { step: "Verify the final answer.", kind: "verification" },
    // Narrowed to file discovery tools before the general allowlist is built.
    { step: "List the files in this folder.", kind: "primary" },
  ])("stay available in later steps: $step", ({ step, kind }) => {
    const executor = executorFor({
      request: "Spawn two sub-agents to compare the options.",
      step,
      kind,
    });
    expect(subAgentTools(offered(executor))).toEqual(SUB_AGENT_TOOLS);
  });

  it("stay available in later steps of a Turkish request", () => {
    const executor = executorFor({ request: ONE_AGENT_TURKISH, step: "Write the list to a file." });
    expect(subAgentTools(offered(executor))).toEqual(SUB_AGENT_TOOLS);
  });

  it("survive the cap that trims connected tools", () => {
    const connected = Array.from({ length: 120 }, (_, index) => ({
      name: `mcp_crm_tool_${index}`,
    }));
    const names = offered(executorFor({ request: ONE_AGENT }), [...connected, ...PERMITTED]);
    expect(names.length).toBeLessThan(connected.length);
    expect(subAgentTools(names)).toEqual(SUB_AGENT_TOOLS);
  });

  it.each([
    ["the dispatch step", AGENT_DISPATCH_STEP_DESCRIPTION],
    ["a dispatch step saved by an earlier version", EARLIER_DISPATCH_STEP],
  ])("stay in %s when a paused plan resumes on a short reply", (_which, step) => {
    const executor = executorFor({ request: ONE_AGENT, step });
    executor.lastUserMessage = "Yes, go ahead.";
    executor.lastUserTypedText = "Yes, go ahead.";
    expect(subAgentTools(offered(executor))).toEqual(SUB_AGENT_TOOLS);
  });

  // The dispatch step leaves work that can't start yet to the step that makes it possible.
  it("stay in the steps after the dispatch step when a paused plan resumes on a short reply", () => {
    const executor = executorFor({ request: ONE_AGENT });
    executor.plan.steps[0].status = "completed";
    executor.plan.steps.push({
      id: "step-2",
      description: "Review the finished list.",
      kind: "primary",
      status: "in_progress",
    });
    executor.currentStepId = "step-2";
    executor.lastUserMessage = "Yes, go ahead.";
    executor.lastUserTypedText = "Yes, go ahead.";
    expect(subAgentTools(offered(executor))).toEqual(SUB_AGENT_TOOLS);
  });

  it("are not kept for a follow-up once the plan with the dispatch step is done", () => {
    const executor = executorFor({ request: ONE_AGENT });
    executor.lastUserTypedText = "Thanks. Rename the list.";
    expect(executor.keepsSubAgentTools()).toBe(true);
    executor.currentStepId = null;
    expect(executor.keepsSubAgentTools()).toBe(false);
  });

  it("never come back once an earlier filter removed them", () => {
    const withoutSpawn = PERMITTED.filter((tool) => tool.name !== "spawn_agent");
    expect(offered(executorFor({ request: ONE_AGENT }), withoutSpawn)).not.toContain("spawn_agent");
  });

  it.each([
    ["nobody asked", { request: "List the files in this folder.", step: "Look at the folder." }],
    [
      "only the planner's step names them",
      { request: "Compare the options.", step: "Use spawn_agent to compare the options." },
    ],
    ["the person ruled them out", { request: "Do not spawn sub-agents.", step: "Compare them." }],
    [
      "the person ruled them out in Turkish",
      { request: "Dosyaları listele. Alt ajan kullanma.", step: "List the files." },
    ],
    [
      "a Turkish request is about the feature",
      { request: "Alt ajan panelindeki hatayı düzelt.", step: "Fix the panel." },
    ],
    ["the task is itself a sub-agent", { request: ONE_AGENT, task: { parentTaskId: "parent" } }],
    [
      "the task is a bot conversation",
      {
        request: ONE_AGENT,
        step: "Do the task.",
        task: { agentConfig: { botConversation: true, taskDomain: "general" } },
      },
    ],
  ])("stay hidden when %s", (_reason, options) => {
    expect(subAgentTools(offered(executorFor(options)))).toEqual([]);
  });
});

describe("the dispatch step", () => {
  it("does not owe a file, so it can finish when no agent can start yet", () => {
    const executor = executorFor({ request: ONE_AGENT });
    executor.workspace = { path: "/tmp/workspace", permissions: {} };
    const contract = executor.resolveStepExecutionContract(executor.plan.steps[0]);
    expect(contract).toMatchObject({ requiresMutation: false, requiresArtifactEvidence: false });
    expect([...contract.requiredTools]).toEqual([]);
  });

  it("asks for real work, and leaves work that has to wait to the step it waits for", () => {
    expect(AGENT_DISPATCH_STEP_DESCRIPTION).toContain("never start an agent that only confirms");
    expect(AGENT_DISPATCH_STEP_DESCRIPTION).toContain("belongs to that step");
  });

  it("has the same rule in the guidance the planner and every step get", () => {
    const executor = executorFor({ request: ONE_AGENT_TURKISH });
    expect(executor.getRoleContextPrompt()).toContain(
      "Start each agent in the step where what it works on already exists",
    );
  });
});

describe("requestsSubAgents", () => {
  it.each([
    ["a task asked in English", {}, ONE_AGENT, true],
    ["a task asked in everyday English", {}, TWO_AGENTS, true],
    ["a task asked in Turkish", {}, ONE_AGENT_TURKISH, true],
    ["a sub-agent", { parentTaskId: "parent" }, ONE_AGENT_TURKISH, false],
    // A request makes a bot message its team or report that it can't delegate.
    ["a bot asked in English", { agentConfig: { botConversation: true } }, ONE_AGENT, true],
    // Wording that did not limit a bot before must not start to.
    [
      "a bot asked in everyday English",
      { agentConfig: { botConversation: true } },
      TWO_AGENTS,
      false,
    ],
    [
      "a bot asked in Turkish",
      { agentConfig: { botConversation: true } },
      ONE_AGENT_TURKISH,
      false,
    ],
  ])("%s", (_who, task, request, expected) => {
    expect(requestsSubAgents(task, request)).toBe(expected);
  });
});
