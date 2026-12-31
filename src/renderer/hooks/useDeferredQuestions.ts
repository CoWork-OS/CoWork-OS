import { useCallback, useEffect, useMemo, useState } from "react";
import type { AttentionItem } from "../../shared/attention";

const STORAGE_KEY = "cowork.work.deferred-questions.v1";
export const DEFER_MINUTES = 20;
const DURATION = DEFER_MINUTES * 60_000;
const EMPTY: ReadonlyMap<string, number> = new Map();

/** Only this particular question can be put aside. A second request always wins. */
export function deferrableQuestions(items: readonly AttentionItem[], now: number) {
  const questions = new Map<string, string>();
  const blocked = new Set<string>();
  for (const item of items) {
    if (!item.taskId || (item.kind !== "approval" && item.kind !== "question")) continue;
    if (
      item.kind === "approval" ||
      item.approvalDecision ||
      item.risk === "high" ||
      (item.dueAt !== undefined && item.dueAt <= now + DURATION) ||
      questions.has(item.taskId)
    ) {
      blocked.add(item.taskId);
    } else {
      questions.set(item.taskId, item.id);
    }
  }
  for (const taskId of blocked) questions.delete(taskId);
  return questions;
}

function readDeferred() {
  const active = new Map<string, number>();
  try {
    const now = Date.now();
    const saved: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "[]");
    if (Array.isArray(saved)) {
      for (const pair of saved) {
        if (!Array.isArray(pair)) continue;
        const [id, until] = pair;
        if (
          typeof id === "string" &&
          Number.isFinite(until) &&
          until > now &&
          until <= now + DURATION
        ) {
          active.set(id, until);
        }
      }
    }
  } catch {
    // Local storage can be disabled. Keep the current window usable.
  }
  return active;
}

export function activeDeferrals(
  questions: ReadonlyMap<string, string>,
  saved: ReadonlyMap<string, number>,
  now: number,
) {
  const deferred = new Map<string, number>();
  for (const [taskId, questionId] of questions) {
    const until = saved.get(questionId);
    if (until && until > now) deferred.set(taskId, until);
  }
  return deferred;
}

/** A local sorting preference. Approvals, reminders and the underlying session are untouched. */
export function useDeferredQuestions(items: readonly AttentionItem[]) {
  const [saved, setSaved] = useState(readDeferred);
  const questions = useMemo(() => deferrableQuestions(items, Date.now()), [items]);
  const deferred = useMemo(
    () => (saved.size ? activeDeferrals(questions, saved, Date.now()) : EMPTY),
    [questions, saved],
  );

  useEffect(() => {
    const refresh = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY || event.key === null) setSaved(readDeferred());
    };
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, []);

  useEffect(() => {
    if (!saved.size) return;
    const wake = () => {
      const now = Date.now();
      setSaved((previous) => new Map([...previous].filter(([, until]) => until > now)));
    };
    const timer = window.setTimeout(wake, Math.max(0, Math.min(...saved.values()) - Date.now()));
    window.addEventListener("focus", wake);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", wake);
    };
  }, [saved]);

  const setDeferred = useCallback(
    (taskId: string, questionId: string, defer: boolean) => {
      const now = Date.now();
      if (deferrableQuestions(items, now).get(taskId) !== questionId) return;
      const next = new Map(saved);
      if (defer) next.set(questionId, now + DURATION);
      else next.delete(questionId);
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify([...next]));
      } catch {
        // The local timer still works without persistence.
      }
      setSaved(next);
    },
    [items, saved],
  );
  return { questions, deferred, setDeferred };
}

export type WorkQuestionPreferences = ReturnType<typeof useDeferredQuestions>;
