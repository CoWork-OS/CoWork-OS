import { describe, expect, it } from "vitest";

import {
  COMPOSER_DRAFT_MAX_TEXT_LENGTH,
  buildComposerDraftKey,
  createEmptyComposerDraft,
  normalizeComposerDraft,
} from "../composer-drafts";
import { MAX_CONNECTOR_ID_LENGTH, MAX_CONNECTORS_OFF } from "../connectors-off";

describe("composer draft bounds", () => {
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
