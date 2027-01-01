import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { buildComposerDraftKey, type ComposerDraftKeyInput } from "../../shared/composer-drafts";
import { composerDraftStore, hasComposerDraftMessage } from "../state/composer-draft-store";

/** The message set aside from a message box. Without an owner there is nothing to keep it for. */
export function useKeptDraft(owner: ComposerDraftKeyInput | undefined) {
  const key = useMemo(
    () => (owner ? buildComposerDraftKey({ ...owner, surface: "kept" }) : ""),
    [owner],
  );
  const draft = useSyncExternalStore(
    useCallback((listener) => composerDraftStore.subscribe(key, listener), [key]),
    useCallback(() => composerDraftStore.get(key), [key]),
    () => null,
  );
  // A guest has no saved drafts, so nothing is offered until the slot could be read.
  const [readableKey, setReadableKey] = useState("");

  useEffect(() => {
    if (!owner) return;
    let current = true;
    const read = () => {
      void composerDraftStore
        .loadKept(owner)
        .then(() => current && setReadableKey(key))
        .catch(() => undefined);
    };
    read();
    // The same message box can be open in another window.
    window.addEventListener("focus", read);
    return () => {
      current = false;
      window.removeEventListener("focus", read);
    };
  }, [key, owner]);

  const swap = useCallback(
    async (options: { onApply: () => void; boxIsEmpty: boolean }) =>
      owner ? composerDraftStore.swapKept(owner, options) : null,
    [owner],
  );
  const discard = useCallback(
    async () => (owner ? composerDraftStore.discardKept(owner) : undefined),
    [owner],
  );

  return {
    draft: draft && hasComposerDraftMessage(draft) ? draft : null,
    available: Boolean(key) && readableKey === key,
    swap,
    discard,
  };
}
