/**
 * One answer of the Studio that is read when something opens: a log, offers, what ending a
 * machine would lose. For data that is shown all the time use the live reads of
 * state/film-studio-store.ts.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { StudioMethodName, StudioMethods } from "../../../shared/studio";
import { studioRequest, type StudioActions, type StudioRead } from "../../state/film-studio-store";

export interface StudioAnswer<T> extends StudioRead<T> {
  /** A request is on its way, also while an older answer is shown. */
  reading: boolean;
}

export type Answered<T> = { data: T } | { error: string };

/**
 * Asks the same question again and again, but never twice at once. Every answer counts, also
 * when a newer one is wanted already: a picture that takes longer than the time between two
 * frames would otherwise never be shown.
 */
export class RepeatedQuestion<T> {
  private running: Promise<void> | null = null;
  private again = false;
  private closed = false;

  constructor(
    private readonly ask: () => Promise<T>,
    /** `more`: the next request starts right away. */
    private readonly tell: (answer: Answered<T>, more: boolean) => void,
  ) {}

  /** Asks now, or once more after the request that is on its way. */
  read(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = this.run().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  /** Nobody waits for the answer any more. */
  close(): void {
    this.closed = true;
  }

  private async run(): Promise<void> {
    do {
      this.again = false;
      const answer = await this.ask().then(
        (data): Answered<T> => ({ data }),
        (error: unknown): Answered<T> => ({
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      if (this.closed) return;
      this.tell(answer, this.again);
    } while (this.again);
  }
}

interface State<T> {
  key: string | null;
  data: T | null;
  error: string | null;
  reading: boolean;
}

/**
 * Asks once for `input` (null asks for nothing) and again when `version` changes. The old answer
 * stays while a newer one is read; an answer to another input is never shown.
 */
export function useStudioAnswer<K extends StudioMethodName>(
  method: K,
  input: StudioMethods[K]["input"] | null,
  version: string | number = 0,
): StudioAnswer<StudioMethods[K]["output"]> {
  type Output = StudioMethods[K]["output"];
  const key = input === null ? null : JSON.stringify(input);
  const [state, setState] = useState<State<Output>>({
    key,
    data: null,
    error: null,
    reading: key !== null,
  });
  const question = useRef<RepeatedQuestion<Output> | null>(null);
  const latest = useRef(version);
  latest.current = version;
  const asked = useRef(version);

  const refresh = useCallback(async () => {
    if (!question.current) return;
    setState((current) => ({ ...current, reading: true }));
    await question.current.read();
  }, []);

  useEffect(() => {
    if (key === null) return;
    const mine = new RepeatedQuestion<Output>(
      () => studioRequest(method, JSON.parse(key) as StudioMethods[K]["input"]),
      (answer, reading) =>
        setState((current) => ({
          key,
          data: "data" in answer ? answer.data : current.key === key ? current.data : null,
          error: "error" in answer ? answer.error : null,
          reading,
        })),
    );
    question.current = mine;
    asked.current = latest.current;
    setState((current) =>
      current.key === key
        ? { ...current, reading: true }
        : { key, data: null, error: null, reading: true },
    );
    void mine.read();
    return () => {
      mine.close();
      question.current = null;
    };
  }, [key, method]);

  useEffect(() => {
    if (asked.current === version) return;
    asked.current = version;
    void refresh();
  }, [refresh, version]);

  const own = state.key === key;
  const data = own ? state.data : null;
  const error = own ? state.error : null;
  const reading = own ? state.reading : key !== null;
  return { data, error, reading, loading: reading && data === null && error === null, refresh };
}

/** A request may still finish after this form closed or was replaced by the next step. */
export function useDialogActive() {
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  return active;
}

/** A dialog starts without the error of the time it was open before. */
export function useFreshStart(actions: StudioActions, key: string): void {
  // `actions` changes with every error, and the effect must not clear the one that just came.
  const latest = useRef(actions);
  latest.current = actions;
  useEffect(() => latest.current.clearError(key), [key]);
}

/**
 * For a form that was refused: call the answer, and the focus goes to the first field that is
 * wrong. That also scrolls it into view, where its message stands.
 */
export function useFocusProblem(): () => void {
  const [refused, setRefused] = useState(0);
  useEffect(() => {
    if (refused === 0) return;
    // Only one dialog of the Studio is open at a time.
    document
      .querySelector<HTMLElement>(".fs-dialog :is([aria-invalid='true'], [data-invalid])")
      ?.focus();
  }, [refused]);
  return useCallback(() => setRefused((count) => count + 1), []);
}
