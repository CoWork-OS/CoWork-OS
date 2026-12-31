import { createContext, useCallback, useContext, useRef, useState, type RefObject } from "react";
import type { PullRequestSendResult, PullRequestTarget } from "../../../shared/pull-request-review";
import type { HostWords } from "../../../shared/code-host";
import { ipcErrorMessage } from "../../utils/ipc-error-message";

/** What the parts of one pull request's page share. */
export interface ReviewContextValue {
  target: PullRequestTarget;
  /** What things are called where the pull request is. */
  words: HostWords;
  /** The account that what is sent goes out as. */
  account: string;
  /** Reads the pull request again, after something was sent. */
  reload: () => Promise<void>;
  /** The comment box that was just opened takes the focus once. */
  focusNext: RefObject<string | null>;
}

export const ReviewContext = createContext<ReviewContextValue | null>(null);

export function useReview(): ReviewContextValue {
  const value = useContext(ReviewContext);
  if (!value) throw new Error("Outside a pull request");
  return value;
}

/** One request at a time, and what came of it. */
export function useSend() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const running = useRef(false);
  const send = async (
    request: () => Promise<PullRequestSendResult>,
  ): Promise<PullRequestSendResult | null> => {
    if (running.current) return null;
    running.current = true;
    setBusy(true);
    setMessage("");
    try {
      const result = await request();
      setMessage(result.ok ? (result.note ?? "") : result.message);
      return result;
    } catch (error) {
      setMessage(ipcErrorMessage(error));
      return null;
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  return { busy, message, send, clear: useCallback(() => setMessage(""), []) };
}

/** Runs a shortcut of a text box: Escape leaves it, Cmd or Ctrl with Enter finishes it. */
export function textBoxKeys(leave: () => void, finish: () => void) {
  return (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      leave();
    } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      finish();
    }
  };
}

/** Puts the focus on the comment button of a line, from anything that stands below it. */
export function focusLine(from: Element | null, side: string, line: number | undefined): void {
  from
    ?.closest(".br-lines")
    ?.querySelector<HTMLElement>(`.br-add-note[data-side="${side}"][data-line="${line}"]`)
    ?.focus();
}
