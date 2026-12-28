/** The same action as the command menu, shown where the user is scanning sessions. */
export function NextAttentionButton({
  onNext,
  compact,
}: {
  onNext: () => void;
  compact?: boolean;
}) {
  const mac = window.electronAPI?.getPlatform?.() === "darwin";
  const shortcut = mac ? "⌘⇧U" : "Ctrl+Shift+U";
  return (
    <button
      type="button"
      className="next-attention-button"
      aria-label="Next session that needs you"
      aria-keyshortcuts={mac ? "Meta+Shift+U" : "Control+Shift+U"}
      title={`Next session that needs you (${shortcut})`}
      onClick={onNext}
    >
      {!compact && "Next decision"}
      <kbd>{shortcut}</kbd>
    </button>
  );
}
