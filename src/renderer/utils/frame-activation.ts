/**
 * Whether the user is interacting with the page right now. A click inside a child frame
 * gives the app window transient activation (a few seconds), which page code cannot fake;
 * focus alone is not enough, because the frame keeps it long after the click.
 */
export function userJustClickedInside(frame: HTMLIFrameElement | null): boolean {
  if (typeof document === "undefined" || !frame || document.activeElement !== frame) return false;
  const activation = (navigator as Navigator & { userActivation?: { isActive: boolean } })
    .userActivation;
  return activation ? activation.isActive : false;
}
