import { useSyncExternalStore } from "react";
import type { SkillDraftEdits } from "../../shared/skill-drafts";

/**
 * Skill drafts being edited on their cards, by draft id. Kept outside the row, which leaves the
 * page when it is scrolled away, so what the person typed is still there when it comes back.
 */
const edits = new Map<string, SkillDraftEdits>();
const listeners = new Set<() => void>();

/** Starts or changes an edit; null ends it. */
export function setSkillDraftEdit(draftId: string, edit: SkillDraftEdits | null): void {
  if (edit) edits.set(draftId, edit);
  else edits.delete(draftId);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The edit of this draft, or null when it isn't being edited. */
export function useSkillDraftEdit(draftId: string): SkillDraftEdits | null {
  const current = () => edits.get(draftId) ?? null;
  return useSyncExternalStore(subscribe, current, current);
}
