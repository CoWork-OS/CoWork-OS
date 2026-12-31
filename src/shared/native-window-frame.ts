/**
 * Linux windows keep the frame the desktop draws: each desktop environment puts the window
 * buttons where its user expects them, and tiling ones show none. macOS and Windows use
 * CoWork's own title bar. Kept pure so the main process and preload agree.
 */
export function shouldUseNativeWindowFrame(platform: string): boolean {
  return platform === "linux";
}
