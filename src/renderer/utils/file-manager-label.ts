/** "Show in Finder", in the words of the system CoWork runs on. */
export function showInFileManagerLabel(): string {
  const platform = typeof window === "undefined" ? "" : window.electronAPI?.getPlatform?.();
  if (platform === "win32") return "Show in File Explorer";
  // Every Linux desktop has its own file manager.
  if (platform === "linux") return "Show in folder";
  return "Show in Finder";
}
