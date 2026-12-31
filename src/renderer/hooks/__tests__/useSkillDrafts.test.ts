import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SkillDraft } from "../../../shared/skill-drafts";
import type { TaskEvent } from "../../../shared/types";

/** Runs one hook without a DOM: state in slots, effects when their values change. */
const runner = vi.hoisted(() => ({
  slots: [] as unknown[],
  index: 0,
  changed: false,
  effects: [] as Array<() => void>,
}));
vi.mock("react", () => {
  const slot = <T>(create: () => T): [number, T] => {
    const at = runner.index++;
    if (!(at in runner.slots)) runner.slots[at] = create();
    return [at, runner.slots[at] as T];
  };
  const memo = <T>(create: () => T, deps: unknown[]): T => {
    const [at, known] = slot(() => ({ deps, value: create() }));
    if (deps.every((dep, n) => Object.is(dep, known.deps[n]))) return known.value;
    const value = create();
    runner.slots[at] = { deps, value };
    return value;
  };
  return {
    useState: <T>(initial: T) => {
      const [at, value] = slot(() => initial);
      const set = (next: T | ((current: T) => T)) => {
        const current = runner.slots[at] as T;
        runner.slots[at] = typeof next === "function" ? (next as (c: T) => T)(current) : next;
        runner.changed = true;
      };
      return [value, set];
    },
    useMemo: memo,
    useCallback: <T>(callback: T, deps: unknown[]) => memo(() => callback, deps),
    useEffect: (effect: () => void, deps: unknown[]) => {
      memo(() => {
        runner.effects.push(effect);
        return deps;
      }, deps);
    },
    useSyncExternalStore: <T>(_subscribe: unknown, current: () => T) => current(),
  };
});

import { setSkillDraftEdit, useSkillDraftEdit } from "../../state/skill-draft-edit-store";
import { shownSkillDraftIds, useSkillDrafts } from "../useSkillDrafts";

const TASK = "task-1";
const draft: SkillDraft = {
  id: "sp_1",
  taskId: TASK,
  name: "Weekly report",
  whenToUse: "Weekly",
  instructions: "Do it",
  reason: { kind: "agent" },
  readUntrusted: false,
  status: "pending",
  contentHash: "a".repeat(64),
  createdAt: 1,
};
const offered = [
  {
    id: "e1",
    taskId: TASK,
    type: "skill_draft_created",
    payload: { draftId: draft.id },
    timestamp: 1,
  },
] as unknown as TaskEvent[];
const edits = { name: "Mine", whenToUse: "Fridays", instructions: "Do it well" };

const api = { listSkillDrafts: vi.fn(), saveSkillDraft: vi.fn(), declineSkillDraft: vi.fn() };

function render(events = offered) {
  runner.index = 0;
  runner.changed = false;
  const state = useSkillDrafts(TASK, events);
  for (const effect of runner.effects.splice(0)) effect();
  return state;
}
async function settled(events = offered) {
  render(events);
  await new Promise((resolve) => setImmediate(resolve));
  return render(events);
}
const editNow = () => {
  runner.index = 1_000;
  return useSkillDraftEdit(draft.id);
};

beforeEach(() => {
  runner.slots = [];
  runner.effects = [];
  vi.stubGlobal("window", { electronAPI: api, dispatchEvent: vi.fn() });
  api.listSkillDrafts.mockReset().mockResolvedValue([draft]);
  api.saveSkillDraft
    .mockReset()
    .mockResolvedValue({ ok: true, draft: { ...draft, status: "saved" } });
  api.declineSkillDraft
    .mockReset()
    .mockResolvedValue({ ok: true, draft: { ...draft, status: "declined" } });
});
afterEach(() => {
  setSkillDraftEdit(draft.id, null);
  vi.unstubAllGlobals();
});

describe("useSkillDrafts", () => {
  it("asks only when the task has a draft, and again when one changes", async () => {
    expect((await settled([])).drafts.size).toBe(0);
    expect(api.listSkillDrafts).not.toHaveBeenCalled();
    expect((await settled()).drafts.get(draft.id)).toEqual(draft);
    const decided = { ...offered[0], id: "e2", type: "skill_draft_updated" } as TaskEvent;
    await settled([...offered, decided]);
    expect(api.listSkillDrafts).toHaveBeenCalledTimes(2);
  });

  it("shows nothing in a window that may not read the drafts", async () => {
    api.listSkillDrafts.mockRejectedValue(new Error("not available to a guest"));
    const state = await settled();
    expect(state.drafts.size).toBe(0);
    expect(shownSkillDraftIds(state.drafts).size).toBe(0);
  });

  it("saves exactly the draft that was shown, with the edits", async () => {
    const state = await settled();
    setSkillDraftEdit(draft.id, edits);
    await state.save(draft, edits);
    expect(api.saveSkillDraft).toHaveBeenCalledExactlyOnceWith({
      taskId: TASK,
      draftId: draft.id,
      contentHash: draft.contentHash,
      edits,
    });
    expect(render().drafts.get(draft.id)?.status).toBe("saved");
    expect(editNow()).toBeNull();
  });

  it("takes a declined draft off the page", async () => {
    await (await settled()).decline(draft);
    expect(shownSkillDraftIds(render().drafts).size).toBe(0);
  });

  it("shows a refusal, takes the newer draft and keeps what was typed", async () => {
    const newer = { ...draft, instructions: "Changed", contentHash: "b".repeat(64) };
    const error = "The draft changed. Review it again.";
    api.saveSkillDraft.mockResolvedValue({ ok: false, error, draft: newer });
    const state = await settled();
    setSkillDraftEdit(draft.id, edits);
    await state.save(draft, edits);
    const after = render();
    expect(after.errors[draft.id]).toBe(error);
    expect(after.busy[draft.id]).toBeUndefined();
    expect(after.drafts.get(draft.id)).toEqual(newer);
    expect(editNow()).toEqual(edits);
  });

  it("reports a failed call in plain words", async () => {
    api.declineSkillDraft.mockRejectedValue(
      new Error("Error invoking remote method 'skillDraft:decline': Error: Rate limit exceeded."),
    );
    await (await settled()).decline(draft);
    const after = render();
    expect(after.errors[draft.id]).toBe("Rate limit exceeded.");
    expect(after.drafts.get(draft.id)?.status).toBe("pending");
  });
});
