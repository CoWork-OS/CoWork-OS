import { useShortcutKeys } from "../CommandMenu/keyboard-shortcuts";

/** The same action as the command menu, shown where the user is scanning sessions. */
export function NextAttentionButton({
  onNext,
  compact,
}: {
  onNext: () => void;
  compact?: boolean;
}) {
  const mac = window.electronAPI?.getPlatform?.() === "darwin";
  const { keys, ariaKeys } = useShortcutKeys("next-attention", mac);
  return (
    <button
      type="button"
      className="next-attention-button"
      aria-label="Next session that needs you"
      aria-keyshortcuts={ariaKeys}
      title={`Next session that needs you (${keys})`}
      onClick={onNext}
    >
      {!compact && "Next decision"}
      <kbd>{keys}</kbd>
    </button>
  );
}
