import { createTranslator, type Translator } from "./catalog";

/**
 * Copy for the app shell's title bar: history and panel toggles, the More menu, the
 * window controls, the browser-host sign-out and provider notice, and the session tab
 * strip. The title-bar search button lives in command-menu.ts (it opens the command
 * menu). English stays verbatim; the Spanish (Spain) copy keeps the same keys.
 */
export type AppShellCopy = {
  titleBar: {
    back: string;
    forward: string;
    showSidebar: string;
    hideSidebar: string;
    showPanel: string;
    hidePanel: string;
    /** Badge on the panel toggle: "N new outputs". */
    newOutputs: (count: number) => string;
    more: string;
    openBrowser: string;
    terminal: string;
    switchToLightMode: string;
    switchToDarkMode: string;
    switchToFocusedMode: string;
    signOutBrowser: string;
    signOut: string;
    minimize: string;
    maximize: string;
    close: string;
  };
  /** Notice shown on a browser host with no model provider configured. */
  providerNotice: {
    noProvider: string;
    connectProvider: string;
    openAiModels: string;
  };
  /** The session tab strip in the title bar. */
  tabs: {
    openTabs: string;
    needsYou: string;
    running: string;
    closeTab: string;
    closeTabFor: (title: string) => string;
    newTab: string;
    /** Fallback title for a tab whose session has no name. */
    session: string;
    /** Fallback label for a page tab that is not a known destination. */
    page: string;
    settings: string;
    browser: string;
  };
  /** Accessible labels of the resizable divider handles in the main layout. */
  resize: {
    sideConversation: string;
    workbenchSidebar: string;
  };
  /** The fullscreen workbench/artifact dock bar. */
  workbench: {
    backToConversation: string;
    answerPendingQuestion: string;
  };
};

function appShellText(t: Translator): AppShellCopy {
  return {
    titleBar: {
      back: t("appShell.titleBar.back"),
      forward: t("appShell.titleBar.forward"),
      showSidebar: t("appShell.titleBar.showSidebar"),
      hideSidebar: t("appShell.titleBar.hideSidebar"),
      showPanel: t("appShell.titleBar.showPanel"),
      hidePanel: t("appShell.titleBar.hidePanel"),
      newOutputs: (count: number) =>
        count === 1
          ? t("appShell.titleBar.newOutputs.one", { count })
          : t("appShell.titleBar.newOutputs.many", { count }),
      more: t("appShell.titleBar.more"),
      openBrowser: t("appShell.titleBar.openBrowser"),
      terminal: t("appShell.titleBar.terminal"),
      switchToLightMode: t("appShell.titleBar.switchToLightMode"),
      switchToDarkMode: t("appShell.titleBar.switchToDarkMode"),
      switchToFocusedMode: t("appShell.titleBar.switchToFocusedMode"),
      signOutBrowser: t("appShell.titleBar.signOutBrowser"),
      signOut: t("appShell.titleBar.signOut"),
      minimize: t("appShell.titleBar.minimize"),
      maximize: t("appShell.titleBar.maximize"),
      close: t("appShell.titleBar.close"),
    },
    providerNotice: {
      noProvider: t("appShell.providerNotice.noProvider"),
      connectProvider: t("appShell.providerNotice.connectProvider"),
      openAiModels: t("appShell.providerNotice.openAiModels"),
    },
    tabs: {
      openTabs: t("appShell.tabs.openTabs"),
      needsYou: t("appShell.tabs.needsYou"),
      running: t("appShell.tabs.running"),
      closeTab: t("appShell.tabs.closeTab"),
      closeTabFor: (title: string) => t("appShell.tabs.closeTabFor", { title }),
      newTab: t("appShell.tabs.newTab"),
      session: t("appShell.tabs.session"),
      page: t("appShell.tabs.page"),
      settings: t("appShell.tabs.settings"),
      browser: t("appShell.tabs.browser"),
    },
    resize: {
      sideConversation: t("appShell.resize.sideConversation"),
      workbenchSidebar: t("appShell.resize.workbenchSidebar"),
    },
    workbench: {
      backToConversation: t("appShell.workbench.backToConversation"),
      answerPendingQuestion: t("appShell.workbench.answerPendingQuestion"),
    },
  };
}

export const appShellCopy = {
  en: appShellText(createTranslator("en")),
  "es-ES": appShellText(createTranslator("es-ES")),
};
