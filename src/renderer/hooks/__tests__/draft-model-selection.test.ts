import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  createEmptyComposerDraft,
  normalizeComposerDraft,
  type ComposerDraft,
} from "../../../shared/composer-drafts";
import {
  draftModelConfig,
  draftModelProblem,
  needsDraftConnection,
  type DraftModel,
  type DraftProgram,
} from "../../../shared/draft-model";
import { taskModelOptionsFor } from "../../../shared/task-model-options";
import { ComposerDraftStore } from "../../state/composer-draft-store";
import { readTaskConnectorSelection } from "../../components/MainContent/task-connector-submission";
import { useThreadModelSelection } from "../useThreadModelSelection";

const owner = { scope: "local", workspaceId: "workspace-a" } as const;
const model: DraftModel = { providerType: "openai", modelKey: "test-b", reasoningEffort: "high" };
const program: DraftProgram = {
  kind: "agent",
  agentId: "00000000-0000-4000-8000-000000000001",
  choices: { model: "agent-model" },
};

function readPicker(
  props: Partial<Pick<Parameters<typeof useThreadModelSelection>[0], "draft" | "task">>,
) {
  let picker: ReturnType<typeof useThreadModelSelection> | undefined;
  function Picker() {
    picker = useThreadModelSelection({
      task: undefined,
      globalProvider: "openai",
      globalModel: "test-a",
      globalModels: [],
      globalReasoningEffort: "low",
      ...props,
    });
    return null;
  }
  renderToStaticMarkup(createElement(Picker));
  return picker;
}

describe("model ownership before the first turn", () => {
  it("routes an unconfigured offline prompt to setup while preserving installed programs and explicit choices", () => {
    const disconnected = [{ type: "openai" as const, name: "OpenAI", configured: false }];
    expect(needsDraftConnection(disconnected, undefined)).toBe(true);
    expect(needsDraftConnection(disconnected, undefined, true)).toBe(false);
    expect(needsDraftConnection(disconnected, model)).toBe(false);
    expect(
      needsDraftConnection(
        [...disconnected, { type: "ollama", name: "Local", configured: true }],
        undefined,
      ),
    ).toBe(false);
    expect(needsDraftConnection(undefined, undefined)).toBe(false);
  });
  it("notes a removed provider or model before send without treating a pending catalog as final", () => {
    const active = [{ type: "openai" as const, name: "OpenAI", configured: true }];
    expect(draftModelProblem(model, [])).toBeUndefined();
    expect(draftModelProblem(model, active, [])).toBeUndefined();
    expect(draftModelProblem(model, [{ ...active[0], configured: false }])).toContain(
      "Reconnect OpenAI",
    );
    expect(
      draftModelProblem(model, active, [{ key: "test-a", displayName: "A", description: "" }]),
    ).toContain("no longer available");
  });
  it("uses the draft's model and effort and keeps the selected conversation independent", () => {
    const config = draftModelConfig(model);
    expect(config).toEqual({
      providerType: "openai",
      modelKey: "test-b",
      modelPinned: true,
      modelOptions: { reasoningEffort: "high" },
    });
    expect(taskModelOptionsFor(config, model)).toEqual({ reasoningEffort: "high" });
    expect(readPicker({ draft: model })).toMatchObject({ ...model, source: "draft" });
    const previous = {
      id: "prior",
      agentConfig: draftModelConfig({ ...model, modelKey: "prior", reasoningEffort: "medium" }),
    };
    expect(readPicker({ task: previous, draft: model })).toMatchObject({
      source: "thread",
      modelKey: "prior",
      reasoningEffort: "medium",
    });
    expect(readPicker({ task: { id: "new", agentConfig: config } })).toMatchObject({
      ...model,
      source: "thread",
    });
    expect(readPicker({})).toMatchObject({
      source: "global",
      modelKey: "test-a",
      reasoningEffort: "low",
    });
    expect(draftModelConfig(undefined)).toEqual({});
  });

  it("round-trips an explicit provider, including a non-default provider, with the draft only", () => {
    const input = {
      ...createEmptyComposerDraft(owner),
      model: { ...model, providerType: "azure" as const, modelKey: "  test-c  " },
      program,
    };
    expect(readPicker({ draft: input.model })).toMatchObject({
      providerType: "azure",
      reasoningEffort: "high",
    });
    expect(normalizeComposerDraft(input)).toMatchObject({
      model: { ...input.model, modelKey: "test-c" },
      program,
    });
    for (const other of [
      { taskId: "prior" },
      { surface: "side-chat" },
      { remoteDeviceId: "elsewhere" },
    ]) {
      const restored = normalizeComposerDraft({ ...input, ...other });
      expect(restored?.model).toBeUndefined();
      expect(restored?.program).toBeUndefined();
    }
    expect(
      normalizeComposerDraft({ ...input, model: { ...model, providerType: "unknown" } }),
    ).toBeNull();
    expect(normalizeComposerDraft({ ...input, model: { ...model, modelKey: "" } })).toBeNull();
    expect(
      normalizeComposerDraft({ ...input, program: { kind: "claude-code", effort: "unknown" } }),
    ).toBeNull();
    expect(normalizeComposerDraft({ ...input, program: { ...program, agentId: "" } })).toBeNull();
    expect(
      normalizeComposerDraft({
        ...input,
        program: { kind: "claude-code", model: "opus", effort: "high", ignored: true },
      })?.program,
    ).toEqual({ kind: "claude-code", model: "opus", effort: "high" });
  });

  it("moves model-only choices on folder change, and restores them after restart", async () => {
    const saved = new Map<string, ComposerDraft>();
    const transport = {
      get: async ({ draftKey }: { draftKey: string }) => saved.get(draftKey) ?? null,
      upsert: async (draft: ComposerDraft) => {
        saved.set(draft.draftKey, draft);
        return { accepted: true, draft };
      },
      clear: async ({ draftKey }: { draftKey: string }) => ({
        cleared: saved.delete(draftKey),
        releasedAttachments: 0,
      }),
    };
    const store = new ComposerDraftStore({ transport });
    store.update(owner, { model, program });
    const next = { ...owner, workspaceId: "workspace-b" };
    expect(await store.carry(owner, next)).toBe(true);
    expect(await store.load(owner)).toBeNull();
    const restored = await new ComposerDraftStore({ transport }).load(next);
    expect(restored).toMatchObject({ model, program });
  });

  it("retains a failed save and an edit made while a different choice is being submitted", async () => {
    const upsert = vi.fn().mockRejectedValueOnce(new Error("offline"));
    const store = new ComposerDraftStore({ transport: { upsert } });
    const draft = store.update(owner, { model, text: "Launch this" });
    await store.flush(draft.draftKey);
    expect(store.get(draft.draftKey)).toMatchObject({ model, text: draft.text });
    store.update(owner, { program });
    await store.clearAfterAcceptedDraft(draft, draft.revision);
    expect(store.get(draft.draftKey)).toMatchObject({ text: "", model, program });
  });

  it.each(["main", "build"] as const)(
    "keeps a %s prompt on its reviewed route when another window saved first",
    async (surface) => {
      const target = { ...owner, surface };
      const checkout = { mode: "worktree" as const, branch: "review" };
      let saved: ComposerDraft = {
        ...createEmptyComposerDraft(target),
        revision: 1,
        text: "Shared starter",
        model,
        checkout,
      };
      const transport = {
        get: async () => saved,
        upsert: vi.fn(async (draft: ComposerDraft) => {
          const accepted = draft.revision > saved.revision;
          if (accepted) saved = draft;
          return { accepted, draft: saved };
        }),
      };
      const first = new ComposerDraftStore({ transport });
      const second = new ComposerDraftStore({ transport });
      await Promise.all([first.load(target), second.load(target)]);
      const other = { ...model, modelKey: "test-c" };
      first.update(target, { text: "First window", model: other, checkout: { mode: "local" } });
      second.update(target, { text: "Second window" });
      await first.flush(saved.draftKey);
      await second.flush(saved.draftKey);
      await second.flush(saved.draftKey);
      expect(await first.readForSubmission(target)).toMatchObject({
        text: "First window",
        model: other,
        checkout: { mode: "local" },
      });
      expect(saved).toMatchObject({ text: "Second window", model, checkout, revision: 3 });
      expect(await new ComposerDraftStore({ transport }).load(target)).toMatchObject({
        text: "Second window",
        model,
        checkout,
      });
    },
  );

  it("does not silently submit a different program restored after the send click", async () => {
    const currentDraft = { ...createEmptyComposerDraft(owner), model, text: "Launch this" };
    await expect(
      readTaskConnectorSelection({
        workspaceId: owner.workspaceId,
        currentDraft,
        readDraft: async () => ({ ...currentDraft, program }),
        supported: true,
        isCurrentOwner: () => true,
        message: { text: currentDraft.text, attachmentRefIds: [] },
      }),
    ).rejects.toThrow("Review it");
  });
});
