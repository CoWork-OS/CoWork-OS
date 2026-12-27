/**
 * Right-click menu for pages in the in-app browser.
 *
 * Electron shows no context menu by default, so this builds the native menu a
 * browser has: navigation, links, images, selection and editing (with
 * spellcheck). Actions that open a URL go through the workbench service, which
 * checks the owning session's access policy; external links only open http(s).
 * Actions that need the renderer (search, ask CoWork, annotate, screenshot) are
 * sent to it as context actions.
 */

import type { MenuItemConstructorOptions } from "electron";
import { translate } from "../i18n/catalog";
import { DEFAULT_LANGUAGE, type SupportedLanguage } from "../i18n/language";
import type { BrowserTabOwner } from "./browser-session-manager";

export type BrowserContextAction =
  | { kind: "search"; text: string }
  | { kind: "ask"; text: string; url: string }
  | { kind: "annotate"; x: number; y: number }
  | { kind: "screenshot" };

export type BrowserContextMenuParams = {
  x: number;
  y: number;
  linkURL?: string;
  linkText?: string;
  srcURL?: string;
  mediaType?: string;
  hasImageContents?: boolean;
  selectionText?: string;
  isEditable?: boolean;
  editFlags?: {
    canUndo?: boolean;
    canRedo?: boolean;
    canCut?: boolean;
    canCopy?: boolean;
    canPaste?: boolean;
    canSelectAll?: boolean;
  };
  misspelledWord?: string;
  dictionarySuggestions?: string[];
  pageURL?: string;
};

export type BrowserContextMenuDeps = {
  owner: BrowserTabOwner;
  contents: {
    canGoBack?: () => boolean;
    canGoForward?: () => boolean;
    goBack?: () => void;
    goForward?: () => void;
    reload?: () => void;
    copyImageAt?: (x: number, y: number) => void;
    inspectElement?: (x: number, y: number) => void;
    replaceMisspelling?: (word: string) => void;
    undo?: () => void;
    redo?: () => void;
    cut?: () => void;
    copy?: () => void;
    paste?: () => void;
    selectAll?: () => void;
    session?: { addWordToSpellCheckerDictionary?: (word: string) => boolean };
    navigationHistory?: {
      canGoBack?: () => boolean;
      canGoForward?: () => boolean;
      goBack?: () => void;
      goForward?: () => void;
    };
  };
  writeText: (text: string) => void;
  openTab: (url: string, background: boolean) => void;
  openExternal: (url: string) => void;
  sendAction: (action: BrowserContextAction) => void;
  /** Download an image into the task workspace's downloads folder. */
  saveToWorkspace?: (url: string) => void;
  searchLabel?: string;
  /** Desktop UI language for the menu's own labels; defaults to English. */
  language?: SupportedLanguage;
  /** Settings > Browser developer mode: adds Inspect Element. */
  developerMode?: boolean;
};

function isWebUrl(value: string | undefined): value is string {
  return typeof value === "string" && /^https?:\/\//i.test(value);
}

function truncate(text: string, max: number): string {
  const single = text.replace(/\s+/g, " ").trim();
  return single.length > max ? `${single.slice(0, max - 1)}…` : single;
}

function canNavigate(deps: BrowserContextMenuDeps, direction: "back" | "forward"): boolean {
  const history = deps.contents.navigationHistory;
  if (direction === "back") {
    return Boolean(history?.canGoBack?.() ?? deps.contents.canGoBack?.());
  }
  return Boolean(history?.canGoForward?.() ?? deps.contents.canGoForward?.());
}

function navigate(deps: BrowserContextMenuDeps, direction: "back" | "forward"): void {
  const history = deps.contents.navigationHistory;
  if (direction === "back") {
    if (history?.goBack) history.goBack();
    else deps.contents.goBack?.();
  } else if (history?.goForward) {
    history.goForward();
  } else {
    deps.contents.goForward?.();
  }
}

/** Build the menu for one right-click. Pure apart from the callbacks in `deps`. */
export function buildBrowserContextMenuTemplate(
  params: BrowserContextMenuParams,
  deps: BrowserContextMenuDeps,
): MenuItemConstructorOptions[] {
  const language = deps.language ?? DEFAULT_LANGUAGE;
  const sections: MenuItemConstructorOptions[][] = [];
  const selection = (params.selectionText || "").trim();
  const flags = params.editFlags || {};

  if (params.isEditable && params.misspelledWord) {
    const suggestions = (params.dictionarySuggestions || []).slice(0, 5);
    sections.push([
      ...(suggestions.length > 0
        ? suggestions.map((suggestion): MenuItemConstructorOptions => ({
            label: suggestion,
            click: () => deps.contents.replaceMisspelling?.(suggestion),
          }))
        : [
            {
              label: translate(language, "browser.context.noSpellingSuggestions"),
              enabled: false,
            },
          ]),
      {
        label: translate(language, "browser.context.addToDictionary"),
        click: () =>
          deps.contents.session?.addWordToSpellCheckerDictionary?.(params.misspelledWord || ""),
      },
    ]);
  }

  if (isWebUrl(params.linkURL)) {
    const link = params.linkURL;
    sections.push([
      {
        label: translate(language, "browser.context.openLinkInNewTab"),
        click: () => deps.openTab(link, false),
      },
      {
        label: translate(language, "browser.context.openLinkInBackgroundTab"),
        click: () => deps.openTab(link, true),
      },
      {
        label: translate(language, "browser.context.openLinkInBrowser"),
        click: () => deps.openExternal(link),
      },
      {
        label: translate(language, "browser.context.copyLinkAddress"),
        click: () => deps.writeText(link),
      },
    ]);
  }

  if (params.mediaType === "image" && params.hasImageContents) {
    const image: MenuItemConstructorOptions[] = [
      {
        label: translate(language, "browser.context.copyImage"),
        click: () => deps.contents.copyImageAt?.(params.x, params.y),
      },
    ];
    if (isWebUrl(params.srcURL)) {
      const src = params.srcURL;
      image.push(
        {
          label: translate(language, "browser.context.copyImageAddress"),
          click: () => deps.writeText(src),
        },
        {
          label: translate(language, "browser.context.openImageInNewTab"),
          click: () => deps.openTab(src, false),
        },
      );
    }
    const saveTo = deps.saveToWorkspace;
    if (saveTo && (isWebUrl(params.srcURL) || /^data:image\//i.test(params.srcURL || ""))) {
      const src = params.srcURL as string;
      image.push({
        label: translate(language, "browser.context.saveImageToWorkspace"),
        click: () => saveTo(src),
      });
    }
    sections.push(image);
  }

  if (params.isEditable) {
    sections.push([
      {
        label: translate(language, "browser.context.undo"),
        enabled: flags.canUndo !== false,
        click: () => deps.contents.undo?.(),
      },
      {
        label: translate(language, "browser.context.redo"),
        enabled: flags.canRedo !== false,
        click: () => deps.contents.redo?.(),
      },
      { type: "separator" },
      {
        label: translate(language, "browser.context.cut"),
        enabled: flags.canCut !== false,
        click: () => deps.contents.cut?.(),
      },
      {
        label: translate(language, "browser.context.copy"),
        enabled: flags.canCopy !== false,
        click: () => deps.contents.copy?.(),
      },
      {
        label: translate(language, "browser.context.paste"),
        enabled: flags.canPaste !== false,
        click: () => deps.contents.paste?.(),
      },
      {
        label: translate(language, "browser.context.selectAll"),
        enabled: flags.canSelectAll !== false,
        click: () => deps.contents.selectAll?.(),
      },
    ]);
  } else if (selection) {
    sections.push([
      {
        label: translate(language, "browser.context.copy"),
        click: () => deps.contents.copy?.(),
      },
    ]);
  }

  if (selection) {
    const short = truncate(selection, 32);
    sections.push([
      {
        label: translate(language, "browser.context.searchFor", {
          engine: deps.searchLabel || translate(language, "browser.context.theWeb"),
          text: short,
        }),
        click: () => deps.sendAction({ kind: "search", text: selection.slice(0, 2000) }),
      },
      {
        label: translate(language, "browser.context.askCowork"),
        click: () =>
          deps.sendAction({
            kind: "ask",
            text: selection.slice(0, 4000),
            url: params.pageURL || "",
          }),
      },
    ]);
  }

  if (!params.isEditable && !selection && !params.linkURL) {
    sections.push([
      {
        label: translate(language, "browser.context.back"),
        enabled: canNavigate(deps, "back"),
        click: () => navigate(deps, "back"),
      },
      {
        label: translate(language, "browser.context.forward"),
        enabled: canNavigate(deps, "forward"),
        click: () => navigate(deps, "forward"),
      },
      {
        label: translate(language, "browser.context.reload"),
        click: () => deps.contents.reload?.(),
      },
    ]);
  }

  // Workbench tabs only: popups are not under the annotation layer.
  if (deps.owner.kind === "tab") {
    sections.push([
      {
        label: translate(language, "browser.context.annotate"),
        click: () => deps.sendAction({ kind: "annotate", x: params.x, y: params.y }),
      },
      {
        label: translate(language, "browser.context.screenshot"),
        click: () => deps.sendAction({ kind: "screenshot" }),
      },
    ]);
  }

  if (deps.developerMode && deps.contents.inspectElement) {
    sections.push([
      {
        label: translate(language, "browser.context.inspectElement"),
        click: () => deps.contents.inspectElement?.(params.x, params.y),
      },
    ]);
  }

  const template: MenuItemConstructorOptions[] = [];
  for (const section of sections) {
    if (section.length === 0) continue;
    if (template.length > 0) template.push({ type: "separator" });
    template.push(...section);
  }
  return template;
}
