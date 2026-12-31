import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("better-sqlite3", () => ({ default: vi.fn() }));
vi.mock("electron", () => ({
  app: { getPath: vi.fn().mockReturnValue("/tmp/test-cowork") },
  BrowserWindow: { getAllWindows: vi.fn().mockReturnValue([]) },
}));

import { LLMProviderFactory } from "../../agent/llm/provider-factory";
import { MessageRouter } from "../router";

function createRouter() {
  const statement = {
    run: vi.fn().mockReturnValue({ changes: 1 }),
    get: vi.fn(),
    all: vi.fn().mockReturnValue([]),
  };
  const db = {
    prepare: vi.fn().mockReturnValue(statement),
    transaction: vi.fn((run: Any) => run),
  } as Any;
  const router = new MessageRouter(db, {}, undefined) as Any;
  router.getChannelForAdapter = vi.fn().mockResolvedValue({ id: "channel-1" });
  router.userRepo.findById = vi.fn().mockResolvedValue(undefined);
  router.startIsolatedOneShotTask = vi.fn();
  const now = Date.now();
  router.messageRepo.findByChatId = vi.fn((_channel: string, _chat: string, limit: number) =>
    Array.from({ length: limit }, (_, index) => ({
      id: `m-${index}`,
      channelId: "channel-1",
      chatId: "chat-1",
      userId: "user-1",
      direction: "incoming",
      content: `message ${index}`,
      timestamp: now - (index + 1) * 1_000,
    })),
  );
  return router;
}

const adapter = { type: "telegram", sendMessage: vi.fn() };
const message = { chatId: "chat-1", userId: "user-1", messageId: "incoming-1", text: "" };

describe("chat summaries", () => {
  afterEach(() => vi.clearAllMocks());

  it.each([
    ["handleDigestCommand", "7", 7],
    ["handleFollowupsCommand", "12", 12],
  ])("%s takes a number of messages", async (command, count, expected) => {
    const router = createRouter();
    await router[command](adapter, message, "session-1", [count]);

    expect(adapter.sendMessage).not.toHaveBeenCalled();
    const { prompt } = router.startIsolatedOneShotTask.mock.calls[0][3];
    expect(prompt).toContain(`Last ${expected} messages`);
    // The model gets lines, not one line with "\\n" in it.
    expect(prompt).not.toContain("\\n");
    expect(prompt.split("\n").length).toBeGreaterThan(expected);
  });
});

describe("WhatsApp group mode names", () => {
  it.each([
    ["mentions and commands", "mentionsOrCommands"],
    ["mentions-or-commands", "mentionsOrCommands"],
    ["Mentions_Only", "mentionsOnly"],
    ["commands only", "commandsOnly"],
    ["all messages", "all"],
    ["something else", undefined],
  ])("%s", (typed, mode) => {
    expect(createRouter().resolveWhatsAppGroupMode(typed)).toBe(mode);
  });
});

describe("/models and /model", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it.each(["anthropic", "bedrock", "openai", "gemini", "openrouter", "deepseek"])(
    "show what %s reports, never a list of their own",
    async (provider) => {
      vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue({
        providerType: provider,
      } as Any);
      vi.spyOn(LLMProviderFactory, "getConfigStatus").mockReturnValue({
        currentProvider: provider,
        currentModel: "reported-model",
        models: [{ key: "reported-model", displayName: "Reported Model" }],
        providers: [{ type: provider, name: provider, configured: true }],
      } as Any);
      const router = createRouter();
      await router.handleModelsCommand(adapter, message);
      await router.handleModelCommand(adapter, message, []);

      for (const [{ text }] of adapter.sendMessage.mock.calls) {
        expect(text).toContain("1. Reported Model");
        expect(text).not.toMatch(/^2\. /m);
      }
      expect(adapter.sendMessage).toHaveBeenCalledTimes(2);
    },
  );
});
