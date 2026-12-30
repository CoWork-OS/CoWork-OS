import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  returnsTrackerDefinition,
  lendingDeskDefinition,
} from "../../../shared/personal-app-examples";
import { type PersonalAppDefinition } from "../../../shared/personal-apps";
import { authorPersonalApp, extractPersonalAppRecord } from "../authoring";

const model = vi.hoisted(() => ({
  createMessage: vi.fn(),
  createProvider: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  selection: { providerType: "ollama", modelKey: "test-local", modelId: "model-under-test" },
}));
vi.mock("../../agent/llm/provider-factory", () => ({
  LLMProviderFactory: {
    loadSettings: () => ({ ollama: { baseUrl: "http://localhost:11434" } }),
    resolveTaskModelSelection: () => model.selection,
    createProvider: model.createProvider,
  },
}));
vi.mock("../../agent/llm/usage-telemetry", () => ({
  recordLlmCallSuccess: model.success,
  recordLlmCallError: model.error,
}));

function reply(value: unknown) {
  model.createMessage.mockResolvedValueOnce({
    content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value) }],
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  model.createProvider.mockReturnValue({ createMessage: model.createMessage });
});

describe("Personal Apps authoring", () => {
  it.each([
    ["Make a returns tracker", returnsTrackerDefinition],
    ["Build a lending desk", lendingDeskDefinition],
  ])("returns the validated definition from the configured model for %s", async (prompt, def) => {
    reply(def);
    expect(await authorPersonalApp({ prompt, workspaceId: "workspace-A" })).toEqual(def);
    expect(model.createProvider).toHaveBeenCalledWith({
      type: "ollama",
      model: "model-under-test",
    });
    const call = model.createMessage.mock.calls[0][0];
    expect(call.model).toBe("model-under-test");
    expect(call.maxTokens).toBe(8192);
    expect(call.tools).toBeUndefined();
    expect(JSON.parse(call.messages[0].content)).toEqual({ prompt });
    expect(model.success).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId: "workspace-A", sourceKind: "personal_app_authoring" }),
      undefined,
    );
  });

  it.each([
    ["gemma4:e4b", 8192, 300_000],
    ["cloud/openai/gpt-4.1", 4096, 120_000],
  ])("gives Trace Engine's %s %d output tokens and %d ms", async (modelId, tokens, ms) => {
    const before = model.selection;
    model.selection = { providerType: "trace-engine", modelKey: modelId, modelId };
    const timeout = vi.spyOn(AbortSignal, "timeout");
    try {
      reply(returnsTrackerDefinition);
      await authorPersonalApp({ prompt: "Make a returns tracker" });
      expect(model.createMessage.mock.calls[0][0].maxTokens).toBe(tokens);
      expect(timeout).toHaveBeenCalledWith(ms);
    } finally {
      model.selection = before;
      timeout.mockRestore();
    }
  });

  it("keeps every record reachable when the model proposes only a filtered view", async () => {
    const filtered = { ...returnsTrackerDefinition.views[2], id: "all_records" };
    reply({ ...returnsTrackerDefinition, views: [filtered] });
    const result = await authorPersonalApp({ prompt: "Track purchases with unknown deadlines." });
    expect(result.views).toEqual([
      {
        id: "all_records_2",
        name: "All records",
        fields: returnsTrackerDefinition.fields.map((f) => f.id),
      },
      filtered,
    ]);
    expect(model.createMessage).toHaveBeenCalledOnce();
  });

  it("accepts one complete fenced answer surrounded by prose, rejecting competing candidates", async () => {
    const fenced = ["```json", JSON.stringify(lendingDeskDefinition), "```"].join("\n");
    reply([fenced, fenced].join("\n"));
    reply(["Here is the complete app.", fenced, "Ready for review."].join("\n"));
    expect(await authorPersonalApp({ prompt: "Build a lending desk" })).toEqual(
      lendingDeskDefinition,
    );
    expect(model.createMessage).toHaveBeenCalledTimes(2);
  });

  it("repairs an incompatible revision using only the schema and the requested change", async () => {
    const currentDefinition = returnsTrackerDefinition;
    const updated: PersonalAppDefinition = {
      ...currentDefinition,
      fields: [
        ...currentDefinition.fields,
        { id: "refund", label: "Refund", type: "currency", currency: "EUR" },
      ],
    };
    reply({
      ...currentDefinition,
      fields: currentDefinition.fields.map((field) =>
        field.id === "merchant" ? { ...field, type: "currency", currency: "EUR" } : field,
      ),
    });
    reply(updated);
    const input = {
      prompt: "Track the refund amount",
      currentDefinition,
      rows: [{ merchant: "private purchase" }],
    };
    expect(await authorPersonalApp(input)).toEqual(updated);
    const calls = model.createMessage.mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[0][0].signal).toBe(calls[1][0].signal);
    expect(JSON.parse(calls[0][0].messages[0].content)).toEqual({
      prompt: input.prompt,
      currentDefinition,
    });
    expect(JSON.stringify(calls)).not.toContain("private purchase");
    expect(calls[1][0].messages.at(-1).content).toContain("Change the currency for Merchant");
  });

  it("rejects malformed or undeclared capabilities after only one repair", async () => {
    reply("not JSON");
    reply({
      ...returnsTrackerDefinition,
      actions: [{ id: "mail", label: "Send", type: "send_email", template: "send" }],
    });
    await expect(authorPersonalApp({ prompt: "Make a tracker" })).rejects.toThrow(
      "invalid draft after a repair",
    );
    expect(model.createMessage).toHaveBeenCalledTimes(2);
  });

  it("surfaces an unsupported request without manufacturing an app", async () => {
    reply({
      unsupportedRequest: "This app can prepare a draft. Sending needs a connected action.",
    });
    await expect(authorPersonalApp({ prompt: "Send me an email automatically" })).rejects.toThrow(
      "Sending needs a connected action",
    );
    expect(model.createMessage).toHaveBeenCalledOnce();
  });

  it("fails before contacting the provider on oversized input and does not retry transport errors", async () => {
    await expect(authorPersonalApp({ prompt: "x".repeat(8001) })).rejects.toThrow("8");
    expect(model.createProvider).not.toHaveBeenCalled();
    model.createMessage.mockRejectedValueOnce(new Error("provider included private source text"));
    await expect(authorPersonalApp({ prompt: "Make a tracker" })).rejects.toThrow(
      "Check the provider",
    );
    expect(model.createMessage).toHaveBeenCalledOnce();
    expect(model.error.mock.calls[0][1].message).not.toContain("private source text");
  });
});

describe("Gmail draft declarations", () => {
  const local = returnsTrackerDefinition;
  const connected = {
    ...local,
    actions: [
      ...local.actions,
      {
        id: "gmail_return",
        label: "Draft in Gmail",
        type: "gmail_draft" as const,
        subjectTemplate: "Return {{item}}",
        template: "Please help me return {{item}}.",
      },
    ],
  };

  it.each([
    "Put this return request in a Gmail draft and never send it.",
    "Crie um rascunho no Gmail.",
    "Gmail’de bir taslak oluştur.",
    "在Gmail中创建草稿",
  ])("allows a requested draft for %s", async (prompt) => {
    reply(connected);
    expect(await authorPersonalApp({ prompt })).toEqual(connected);
    expect(model.createMessage.mock.calls[0][0].system).toContain("subjectTemplate");
  });

  it("repairs a local-only proposal when the user explicitly requested a Gmail draft", async () => {
    reply(local);
    reply(connected);
    expect(await authorPersonalApp({ prompt: "Create a draft in Gmail for each return." })).toEqual(
      connected,
    );
    expect(model.createMessage).toHaveBeenCalledTimes(2);
  });

  it.each([
    "Draft a return request",
    "Only create a local draft; no Gmail",
    "Do not create a Gmail draft",
    "Gmail is my provider. Make a tracker.",
    "Track Gmail subscriptions",
    "Summarize my existing Gmail drafts",
    "Track Gmail contacts and write a local draft of each reminder",
  ])("rejects a model-added connected capability for %s", async (prompt) => {
    reply(connected);
    reply(local);
    expect(await authorPersonalApp({ prompt })).toEqual(local);
    expect(model.createMessage).toHaveBeenCalledTimes(2);
  });

  it("allows an existing Gmail action on a revision and rejects widening its mapped data", async () => {
    const changed = {
      ...connected,
      actions: connected.actions.map((action) =>
        action.type === "gmail_draft"
          ? { ...action, template: action.template + " {{merchant}}" }
          : action,
      ),
    };
    reply(changed);
    reply(connected);
    expect(
      await authorPersonalApp({ prompt: "Rename the app", currentDefinition: connected }),
    ).toEqual(connected);
    expect(model.createMessage).toHaveBeenCalledTimes(2);
  });

  it.each([
    "Change the app name",
    "Remove the refund field",
    "Do not remove the Gmail draft action",
  ])("preserves existing Gmail actions when the user asks to %s", async (prompt) => {
    reply(local);
    reply(connected);
    expect(await authorPersonalApp({ prompt, currentDefinition: connected })).toEqual(connected);
    expect(model.createMessage).toHaveBeenCalledTimes(2);
  });
  it("can remove a connected action on explicit request", async () => {
    reply(connected);
    reply(local);
    expect(
      await authorPersonalApp({
        prompt: "Remove the Gmail draft action.",
        currentDefinition: connected,
      }),
    ).toEqual(local);
    expect(model.createMessage).toHaveBeenCalledTimes(2);
  });
});

describe("Personal app record extraction", () => {
  const definition: PersonalAppDefinition = {
    ...returnsTrackerDefinition,
    fields: [
      ...returnsTrackerDefinition.fields,
      { id: "amount", label: "Paid", type: "currency", currency: "EUR" },
    ],
  };
  const text = "Laundry receipt\nMerchant: Green Shop\nPurchased: 2026-11-25\nPaid: €19.95";
  it("returns supported typed fields with literal evidence, leaving unknown fields and defaults absent", async () => {
    const draft = {
      values: { merchant: "Green Shop", purchased: "2026-11-25", amount: 19.95 },
      evidence: {
        merchant: "Merchant: Green Shop",
        purchased: "Purchased: 2026-11-25",
        amount: "Paid: €19.95",
      },
    };
    reply(draft);
    expect(await extractPersonalAppRecord({ definition, text })).toEqual(draft);
    const call = model.createMessage.mock.calls[0][0];
    expect(JSON.parse(call.messages[0].content).sourceText).toBe(text);
    expect(call.tools).toBeUndefined();
    expect(call.messages[0].content).not.toContain("Draft return request");
  });

  it.each([
    { values: { deadline: "2026-12-25" }, evidence: { deadline: "Return by 2026-12-25" } },
    { values: { amount: "19.95" }, evidence: { amount: "Paid: €19.95" } },
    { values: { amount: 19.95 }, evidence: {} },
    { values: { hidden: "x" }, evidence: { hidden: "Green Shop" } },
    { values: { amount: "" }, evidence: { amount: "Paid: €19.95" } },
  ])("returns no invented or malformed fields after repair", async (bad) => {
    reply(bad);
    reply({ values: {}, evidence: {} });
    expect(await extractPersonalAppRecord({ text, definition })).toEqual({
      values: {},
      evidence: {},
    });
    expect(model.createMessage).toHaveBeenCalledTimes(2);
  });
});
