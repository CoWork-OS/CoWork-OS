import { sessionBranchName } from "../../shared/message-rerun";
import { taskAgentLabel } from "../../shared/task-agent-label";
import type { Task } from "../../shared/types";

/** Labels are presentation only. Selection and opening a source always use exact IDs. */
export function sessionSourceLabels(
  sources: readonly { id: string; title: string; task?: Task }[],
  duplicatesOnly = false,
) {
  const labels = new Map<string, string>();
  const firstByTitle = new Map<string, string>();
  const duplicateTitles = new Set<string>();
  const firstByIdentity = new Map<string, string>();
  for (const { id, title, task } of sources) {
    const name = title.trim();
    const previous = firstByTitle.get(name);
    if (previous && previous !== id) duplicateTitles.add(name);
    firstByTitle.set(name, id);
    const label = task
      ? [sessionBranchName(task), taskAgentLabel(task)].filter(Boolean).join(" · ")
      : "";
    const key = JSON.stringify([name, label]);
    const prior = firstByIdentity.get(key);
    if (prior && prior !== id) {
      for (const identity of [prior, id])
        labels.set(identity, ["#" + identity.slice(0, 8), label].filter(Boolean).join(" · "));
    } else {
      firstByIdentity.set(key, id);
      if (label) labels.set(id, label);
    }
  }
  if (duplicatesOnly) {
    for (const { id, title } of sources) if (!duplicateTitles.has(title.trim())) labels.delete(id);
  }
  return labels;
}
