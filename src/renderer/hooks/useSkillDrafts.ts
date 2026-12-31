import { useCallback, useEffect, useMemo, useState } from "react";
import type { SkillDraft, SkillDraftEdits, SkillDraftResult } from "../../shared/skill-drafts";
import type { TaskEvent } from "../../shared/types";
import { hasHostMethods } from "../host/browser-capabilities";
import { skillDraftRevision } from "../components/MainContent/turn-skill-drafts";
import { setSkillDraftEdit } from "../state/skill-draft-edit-store";
import { ipcErrorMessage } from "../utils/ipc-error-message";
import { announceMessageShortcutsChanged } from "../utils/message-slash-options";

export type SkillDraftAction = "save" | "decline";

export interface SkillDraftsState {
  /** The drafts of the task by id, as the main process has them. */
  drafts: ReadonlyMap<string, SkillDraft>;
  busy: Record<string, SkillDraftAction | undefined>;
  errors: Record<string, string | undefined>;
  save: (draft: SkillDraft, edits?: SkillDraftEdits) => Promise<void>;
  decline: (draft: SkillDraft) => Promise<void>;
}

const NO_DRAFTS: ReadonlyMap<string, SkillDraft> = new Map();

/**
 * The skill drafts of one task. Its `skill_draft_*` events only say that something changed; the
 * drafts themselves are read from the main process, which refuses a guest's window. That window
 * then has no cards.
 */
export function useSkillDrafts(taskId: string | undefined, events: TaskEvent[]): SkillDraftsState {
  const [loaded, setLoaded] = useState<{
    taskId: string;
    drafts: ReadonlyMap<string, SkillDraft>;
  } | null>(null);
  const [busy, setBusy] = useState<Record<string, SkillDraftAction | undefined>>({});
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const revision = useMemo(() => skillDraftRevision(events), [events]);

  useEffect(() => {
    if (!taskId || !revision) return;
    if (!hasHostMethods("listSkillDrafts", "saveSkillDraft", "declineSkillDraft")) return;
    if (typeof window.electronAPI?.listSkillDrafts !== "function") return;
    let current = true;
    void window.electronAPI
      .listSkillDrafts(taskId)
      .then((list) => {
        if (current) setLoaded({ taskId, drafts: new Map(list.map((d) => [d.id, d])) });
      })
      .catch(() => {
        // A guest's window, or a session on another device. What was shown stays.
      });
    return () => {
      current = false;
    };
  }, [taskId, revision]);

  const decide = useCallback(
    async (draft: SkillDraft, action: SkillDraftAction, ask: () => Promise<SkillDraftResult>) => {
      setBusy((prev) => ({ ...prev, [draft.id]: action }));
      setErrors((prev) => ({ ...prev, [draft.id]: undefined }));
      try {
        const result = await ask();
        const now = result.draft;
        if (now) {
          setLoaded((prev) =>
            prev?.taskId === now.taskId
              ? { ...prev, drafts: new Map(prev.drafts).set(now.id, now) }
              : prev,
          );
        }
        if (result.ok) setSkillDraftEdit(draft.id, null);
        else setErrors((prev) => ({ ...prev, [draft.id]: result.error }));
        if (result.ok && action === "save") announceMessageShortcutsChanged();
      } catch (error) {
        setErrors((prev) => ({ ...prev, [draft.id]: ipcErrorMessage(error) }));
      } finally {
        setBusy((prev) => ({ ...prev, [draft.id]: undefined }));
      }
    },
    [],
  );

  const save = useCallback(
    (draft: SkillDraft, edits?: SkillDraftEdits) =>
      decide(draft, "save", () =>
        window.electronAPI.saveSkillDraft({
          taskId: draft.taskId,
          draftId: draft.id,
          contentHash: draft.contentHash,
          ...(edits ? { edits } : {}),
        }),
      ),
    [decide],
  );

  const decline = useCallback(
    (draft: SkillDraft) =>
      decide(draft, "decline", () =>
        window.electronAPI.declineSkillDraft({ taskId: draft.taskId, draftId: draft.id }),
      ),
    [decide],
  );

  const drafts = loaded && loaded.taskId === taskId ? loaded.drafts : NO_DRAFTS;
  return useMemo(
    () => ({ drafts, busy, errors, save, decline }),
    [drafts, busy, errors, save, decline],
  );
}

/** The drafts with something to show: waiting for an answer, or saved. */
export function shownSkillDraftIds(drafts: ReadonlyMap<string, SkillDraft>): ReadonlySet<string> {
  return new Set([...drafts.values()].filter((d) => d.status !== "declined").map((d) => d.id));
}
