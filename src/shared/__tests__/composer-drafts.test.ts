import { describe, expect, it } from "vitest";

import {
  COMPOSER_DRAFT_MAX_TEXT_LENGTH,
  buildComposerDraftKey,
  createEmptyComposerDraft,
  normalizeComposerDraft,
  selectedAgentMentions,
} from "../composer-drafts";
import { MAX_CONNECTOR_ID_LENGTH, MAX_CONNECTORS_OFF } from "../connectors-off";

describe("composer draft bounds", () => {
  it("persists two local program choices on both composers, without granting access or accepting a command", () => {
    const program = { kind: "claude-code", model: "sonnet" } as const;
    const alternativeProgram = {
      kind: "agent" as const,
      agentId: "00000000-0000-4000-8000-000000000001",
      choices: { model: "test" },
    };
    const checkout = { mode: "compare" as const, check: "npm test", alternativeProgram };
    for (const surface of ["main", "build"] as const) {
      const base = createEmptyComposerDraft({ scope: "local", workspaceId: "workspace", surface });
      const stored = JSON.parse(
        JSON.stringify({
          ...base,
          program,
          checkout: {
            ...checkout,
            alternativeProgram: { ...alternativeProgram, command: "unexpected" },
          },
          accessProfileId: "full_access",
        }),
      );
      const restored = normalizeComposerDraft(stored);
      expect(restored?.program).toEqual(program);
      expect(restored?.checkout).toEqual(checkout);
      expect(restored).not.toHaveProperty("accessProfileId");
      expect(
        normalizeComposerDraft({
          ...stored,
          checkout: { ...checkout, alternative: { providerType: "openai", modelKey: "test" } },
        }),
      ).toBeNull();
      expect(
        normalizeComposerDraft({
          ...stored,
          checkout: { ...checkout, alternativeProgram: { kind: "agent", agentId: "not saved" } },
        }),
      ).toBeNull();
    }
  });
  it("keeps a picked agent with a message set aside from the new-task box, and no launch choices", () => {
    const owner = { scope: "local" as const, workspaceId: "workspace", surface: "kept" as const };
    const mention = { id: "agent-1", label: "QA", source: "agent", iconKey: "agent" } as const;
    const draft = (taskId: string | null) =>
      normalizeComposerDraft({
        ...createEmptyComposerDraft({ ...owner, taskId }),
        text: "@QA check this",
        mentions: [{ spanId: "a", start: 0, end: 3, mention }],
        connectorsOff: ["mail"],
      });
    expect(draft(null)?.mentions).toHaveLength(1);
    expect(draft(null)).not.toHaveProperty("connectorsOff");
    expect(draft("task-1")?.mentions).toHaveLength(0);
  });
  it("restores selected roles only for the local new task and only over exact, visible labels", () => {
    const owner = { scope: "local" as const, workspaceId: "workspace" };
    const base = createEmptyComposerDraft(owner);
    const agent = { id: "agent-1", label: "QA", source: "agent", iconKey: "agent" } as const;
    const everyone = {
      id: "everyone",
      label: "everybody",
      source: "everyone",
      iconKey: "agent",
    } as const;
    const integration = {
      id: "mail",
      label: "Mail",
      source: "builtin",
      iconKey: "mail",
      providerKey: "mail",
      tools: ["mail"],
      promptHint: "Read a message.",
    } as const;
    const text = "@QA @everybody @QA @Mail";
    const mentions = [
      { spanId: "first", start: 0, end: 3, mention: agent },
      { spanId: "second", start: 4, end: 14, mention: everyone },
      { spanId: "third", start: 15, end: 18, mention: agent },
      { spanId: "fourth", start: 19, end: 24, mention: { ...integration, tools: ["mail"] } },
    ];
    const draft = normalizeComposerDraft(JSON.parse(JSON.stringify({ ...base, text, mentions })));
    expect(draft?.mentions).toEqual(mentions);
    expect(selectedAgentMentions(text, draft!.mentions)).toEqual([agent, everyone]);
    expect(selectedAgentMentions(text, [])).toEqual([]);
    expect(selectedAgentMentions("plain text", mentions)).toEqual([]);
    expect(
      selectedAgentMentions(text, [mentions[0], { ...mentions[0], spanId: "duplicate" }]),
    ).toEqual([]);
    expect(normalizeComposerDraft({ ...draft, text: "@IT" })?.mentions).toEqual([]);
    for (const other of [
      { ...owner, surface: "side-chat" as const },
      { ...owner, scope: "remote" as const, remoteDeviceId: "phone" },
      { ...owner, taskId: "existing" },
    ]) {
      expect(
        normalizeComposerDraft({ ...createEmptyComposerDraft(other), text, mentions })?.mentions,
      ).toEqual([mentions[3]]);
    }
  });

  it("persists normalized connector choices only for a local new-task composer", () => {
    const owner = { scope: "local" as const, workspaceId: "workspace" };
    const base = createEmptyComposerDraft(owner);
    expect(normalizeComposerDraft(base)).not.toHaveProperty("connectorsOff");
    const connectorsOff = [" calendar ", "calendar", "mail"];
    expect(normalizeComposerDraft({ ...base, connectorsOff })?.connectorsOff).toEqual([
      "calendar",
      "mail",
    ]);
    for (const other of [
      { ...owner, surface: "side-chat" as const },
      { ...owner, scope: "remote" as const, remoteDeviceId: "phone" },
      { ...owner, taskId: "existing" },
    ]) {
      expect(
        normalizeComposerDraft({ ...createEmptyComposerDraft(other), connectorsOff }),
      ).not.toHaveProperty("connectorsOff");
    }
    for (const invalid of [
      "mail",
      [42],
      [" "],
      ["x".repeat(MAX_CONNECTOR_ID_LENGTH + 1)],
      Array(MAX_CONNECTORS_OFF + 1).fill("mail"),
    ]) {
      expect(normalizeComposerDraft({ ...base, connectorsOff: invalid })).toBeNull();
    }
  });

  it("preserves valid work modes and discards invalid mode data", () => {
    const base = createEmptyComposerDraft({ scope: "local", workspaceId: "workspace" });
    for (const interactionMode of [
      { mode: "chat" },
      { mode: "smart" },
      { mode: "smart", executionOverride: "plan" },
    ]) {
      expect(normalizeComposerDraft({ ...base, interactionMode })?.interactionMode).toEqual(
        interactionMode,
      );
    }
    expect(
      normalizeComposerDraft({
        ...base,
        interactionMode: { mode: "smart", executionOverride: "unknown" },
      })?.interactionMode,
    ).toBeUndefined();
  });

  it("rejects oversized text and malformed attachment metadata", () => {
    const base = createEmptyComposerDraft({ scope: "local", workspaceId: "workspace" });
    expect(
      normalizeComposerDraft({ ...base, text: "x".repeat(COMPOSER_DRAFT_MAX_TEXT_LENGTH + 1) }),
    ).toBeNull();
    expect(
      normalizeComposerDraft({
        ...base,
        attachments: [
          {
            refId: "not-a-ref",
            name: "bad.bin",
            size: 1.5,
            sha256: "not-a-hash",
          },
        ],
      }),
    ).not.toBeNull();
    expect(
      normalizeComposerDraft({
        ...base,
        attachments: [
          {
            refId: "11111111-1111-4111-8111-111111111111",
            name: "bad.bin",
            size: 1.5,
            sha256: "not-a-hash",
          },
        ],
      })?.attachments,
    ).toEqual([]);
    expect(
      normalizeComposerDraft({
        ...base,
        attachments: [
          {
            refId: "11111111-1111-4111-8111-111111111111",
            name: "bad-status.bin",
            size: 1,
            sha256: "a".repeat(64),
            status: "corrupt",
          },
        ],
      })?.attachments,
    ).toEqual([]);
  });

  it("rejects mention spans outside the text and oversized serialized payloads", () => {
    const base = createEmptyComposerDraft({ scope: "local", workspaceId: "workspace" });
    const mention = {
      id: "mcp:example",
      label: "Example",
      source: "mcp" as const,
      providerKey: "example",
      iconKey: "example",
      tools: ["x".repeat(256)],
      promptHint: "hint",
    };
    expect(
      normalizeComposerDraft({
        ...base,
        text: "x",
        mentions: [{ spanId: "span", start: 0, end: 2, mention }],
      })?.mentions,
    ).toEqual([]);

    const oversizedMentions = Array.from({ length: 64 }, (_, index) => ({
      spanId: `span-${index}`,
      start: 0,
      end: 1,
      mention: { ...mention, tools: Array.from({ length: 128 }, () => "x".repeat(256)) },
    }));
    expect(normalizeComposerDraft({ ...base, text: "x", mentions: oversizedMentions })).toBeNull();
    expect(
      normalizeComposerDraft({
        ...base,
        attachments: Array.from({ length: 5 }, (_, index) => ({
          refId: `${index + 1}`.padStart(32, "1"),
          name: `attachment-${index}.bin`,
          size: 25 * 1024 * 1024,
          sha256: String.fromCharCode(97 + index).repeat(64),
        })),
      }),
    ).toBeNull();
  });

  it("does not collide when an owner segment contains a key delimiter", () => {
    expect(
      buildComposerDraftKey({
        scope: "local",
        workspaceId: "workspace:a",
        taskId: "task",
        surface: "main",
      }),
    ).not.toBe(
      buildComposerDraftKey({
        scope: "local",
        workspaceId: "workspace",
        taskId: "a:task",
        surface: "main",
      }),
    );
  });
});
