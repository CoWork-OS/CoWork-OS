import { useCallback, useEffect, useRef, type KeyboardEvent } from "react";
import type { Task, TaskEvent } from "../../shared/types";
import { earlierPrompts, promptStep, stepPrompt, type PromptRecall } from "../utils/prompt-history";

interface Options<Extra> {
  events: readonly TaskEvent[];
  task?: Task | null;
  workspaceId?: string;
  /** The first messages of other sessions belong here too: not in a bot's or a remote session. */
  includeOthers: boolean;
  value: string;
  /** What goes with the draft, such as its mentions. */
  extra: Extra;
  cursor(): number;
  show(text: string, extra: Extra | null): void;
}

/** Steps through earlier prompts in the message box. */
export function usePromptHistory<Extra>(options: Options<Extra>) {
  const latest = useRef(options);
  useEffect(() => {
    latest.current = options;
  });
  const recall = useRef<(PromptRecall & { shown: string; scope: string; extra: Extra }) | null>(
    null,
  );
  const loading = useRef(false);

  /** Whether the message box shows an earlier prompt that the person has not changed. */
  const isShown = useCallback((value: string) => {
    const { task, workspaceId } = latest.current;
    return (
      recall.current?.shown === value &&
      recall.current.scope === (task?.id ?? `new:${workspaceId ?? ""}`)
    );
  }, []);

  /** True when it used the key. */
  const step = useCallback(
    (event: KeyboardEvent): boolean => {
      const { value, task, workspaceId, cursor, includeOthers } = latest.current;
      const scope = task?.id ?? `new:${workspaceId ?? ""}`;
      // Any edit, and any other session, makes what is in the box the person's own again.
      const active = isShown(value) ? recall.current : null;
      const way = promptStep(event.nativeEvent, {
        recalling: Boolean(active),
        empty: !value,
        atEnd: active !== null && cursor() >= value.length,
      });
      if (!way) return false;
      event.preventDefault();

      const go = (tasks: readonly Task[]) => {
        const now = latest.current;
        const next = stepPrompt(active, way === "older", value, () =>
          earlierPrompts({
            events: now.events,
            tasks,
            task: now.task,
            workspaceId: now.workspaceId,
          }),
        );
        if (!next) return;
        const extra = active?.extra ?? now.extra;
        recall.current = next.recall && { ...next.recall, shown: next.text, scope, extra };
        now.show(next.text, next.recall ? null : extra);
      };
      if (active || !includeOthers || typeof window.electronAPI?.listTasks !== "function") {
        go([]);
        return true;
      }
      if (loading.current) return true;
      loading.current = true;
      void window.electronAPI
        .listTasks({ limit: 150 })
        .catch(() => [])
        .then((tasks: unknown) => {
          const now = latest.current;
          // The person typed on or went elsewhere meanwhile.
          const same =
            now.value === value && (now.task?.id ?? `new:${now.workspaceId ?? ""}`) === scope;
          if (same) go(Array.isArray(tasks) ? (tasks as Task[]) : []);
        })
        .finally(() => {
          loading.current = false;
        });
      return true;
    },
    [isShown],
  );

  return { step, isShown };
}
