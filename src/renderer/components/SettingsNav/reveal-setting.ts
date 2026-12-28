/** Where on a settings page a setting is. */
export interface SettingsAnchor {
  /** Its visible text. */
  text: string;
  /** A button on the page to press first, when the setting is behind one of the page's tabs. */
  innerTab?: string;
}

const HIT_CLASS = "settings-search-hit";
/** Panels load after the page opens, so the setting may appear late. */
const WAIT_MS = 5_000;
/** Content above the setting can still grow just after it appears. */
const SETTLE_MS = 500;
const HIT_MS = 2_000;

const normalize = (text: string | null): string =>
  (text ?? "").replace(/\s+/g, " ").trim().replace(/:$/, "").toLowerCase();

/** The element that shows exactly this text. Hidden text does not count. */
export function findSettingElement(root: HTMLElement, text: string): HTMLElement | null {
  const wanted = normalize(text);
  if (!wanted) return null;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (normalize(node.nodeValue) !== wanted) continue;
    const element = node.parentElement;
    if (!element || element.closest("option, style, script, [hidden]")) continue;
    return element;
  }
  return null;
}

/** Opens the page's own tab with this name. False while it isn't there yet. */
function openInnerTab(root: HTMLElement, name: string): boolean {
  const tab = Array.from(root.querySelectorAll("button")).find(
    (button) => normalize(button.textContent) === normalize(name),
  );
  tab?.click();
  return Boolean(tab);
}

/**
 * Scrolls to a setting found by its visible text, marks it briefly and focuses its control.
 * Returns a function that stops waiting for it.
 */
export function revealSetting(root: HTMLElement, { text, innerTab }: SettingsAnchor): () => void {
  const timers: number[] = [];
  let row: HTMLElement | null = null;
  let tabOpen = !innerTab;

  const focusedBefore = document.activeElement;
  /** A control is often disabled until its setting has loaded, so this is tried twice. */
  const focusControl = () => {
    if (document.activeElement !== focusedBefore) return;
    row
      ?.querySelector<HTMLElement>(
        "input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])",
      )
      ?.focus({ preventScroll: true });
  };

  const show = (): boolean => {
    if (row) return true;
    if (innerTab && !tabOpen) {
      tabOpen = openInnerTab(root, innerTab);
      // Its content is drawn after the click. A tab that was open already changes nothing the
      // observer could see, so look again anyway.
      if (tabOpen) timers.push(window.setTimeout(show, 0));
      return false;
    }
    const element = findSettingElement(root, text);
    if (!element) return false;
    observer.disconnect();
    element.closest("details")?.setAttribute("open", "");
    row =
      element.closest<HTMLElement>(
        ".memory-settings-row, .typography-row, .settings-form-group, .settings-inline-input, label",
      ) ?? element;
    row.scrollIntoView({ block: "center" });
    row.classList.add(HIT_CLASS);
    focusControl();
    timers.push(
      window.setTimeout(() => {
        row?.scrollIntoView({ block: "center" });
        focusControl();
      }, SETTLE_MS),
      window.setTimeout(() => row?.classList.remove(HIT_CLASS), HIT_MS),
    );
    return true;
  };

  const observer = new MutationObserver(show);
  observer.observe(root, { childList: true, subtree: true, characterData: true });
  if (!show()) {
    timers.push(window.setTimeout(() => observer.disconnect(), WAIT_MS));
  }
  return () => {
    observer.disconnect();
    timers.forEach((timer) => window.clearTimeout(timer));
    row?.classList.remove(HIT_CLASS);
  };
}
