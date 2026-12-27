import { createTranslator, type Translator } from "./catalog";
import type { CommandMenuScope } from "../components/CommandMenu/command-menu-model";

/**
 * Copy for the command menu (Cmd/Ctrl+K) and the title-bar search button that opens it.
 * English stays verbatim; the Spanish (Spain) copy keeps the same keys.
 */
export type CommandMenuCopy = {
  /** Accessible name of the dialog. */
  dialogLabel: string;
  /** Accessible name of the scope tab list. */
  searchScopeLabel: string;
  placeholderWithFiles: string;
  placeholderWithoutFiles: string;
  /** Scope tab labels, keyed by scope id. */
  scopes: Record<CommandMenuScope, string>;
  /** Section headings inside the results list. */
  sections: {
    actions: string;
    settings: string;
    sessions: string;
    recentSessions: string;
    files: string;
    shortcuts: string;
    messages: string;
  };
  /** Title shown for a session without a name. */
  untitledSession: string;
  /** Speaker labels on message results. */
  messageRoles: {
    summary: string;
    you: string;
    assistant: string;
    tool: string;
    message: string;
  };
  /** The "N matches" detail on a grouped message result. */
  matches: (count: number) => string;
  /** Empty, loading and hint states of the results list. */
  empty: {
    openWorkspaceFiles: string;
    minCharsFiles: (min: number) => string;
    searchingFiles: string;
    noMatchingFilesPartial: string;
    noMatchingFiles: string;
    searchingMessages: string;
    openWorkspaceMessages: string;
    minCharsMessages: (min: number) => string;
    noResults: string;
  };
  /** Shown under file results when a very large folder was only partly searched. */
  partialNote: string;
  /** Toasts of the message-search flow (opening a hit from the menu). */
  messageSearch: {
    conversationUnavailable: string;
    conversationUnavailableMessage: string;
    couldNotOpen: string;
    couldNotOpenMessage: string;
    openedConversation: string;
    exactLocationUnavailable: string;
    meetingRecorderFailed: string;
  };
  /** The title-bar button that opens the menu. */
  searchButton: {
    title: string;
    ariaLabel: string;
    label: string;
  };
  /** The actions the app offers in the menu, with their search keywords. */
  actions: {
    openSettings: string;
    openSettingsKeywords: readonly string[];
    openApp: (appName: string) => string;
    openAppKeywords: readonly string[];
    goTo: (destinationName: string) => string;
    goToKeywords: readonly string[];
    nextAttention: string;
    nextAttentionKeywords: readonly string[];
    noOtherSessionNeedsYou: string;
    noSessionsNeedYou: string;
    markAllRead: string;
    markAllReadKeywords: readonly string[];
    recordMeeting: string;
    recordMeetingKeywords: readonly string[];
    stopRecordingMeeting: string;
    stopRecordingKeywords: readonly string[];
    keyboardShortcuts: string;
    keyboardShortcutsKeywords: readonly string[];
  };
};

function commandMenuText(t: Translator): CommandMenuCopy {
  return {
    dialogLabel: t("commandMenu.dialogLabel"),
    searchScopeLabel: t("commandMenu.searchScopeLabel"),
    placeholderWithFiles: t("commandMenu.placeholderWithFiles"),
    placeholderWithoutFiles: t("commandMenu.placeholderWithoutFiles"),
    scopes: {
      all: t("commandMenu.scopes.all"),
      actions: t("commandMenu.scopes.actions"),
      sessions: t("commandMenu.scopes.sessions"),
      files: t("commandMenu.scopes.files"),
      settings: t("commandMenu.scopes.settings"),
      messages: t("commandMenu.scopes.messages"),
      shortcuts: t("commandMenu.scopes.shortcuts"),
    },
    sections: {
      actions: t("commandMenu.sections.actions"),
      settings: t("commandMenu.sections.settings"),
      sessions: t("commandMenu.sections.sessions"),
      recentSessions: t("commandMenu.sections.recentSessions"),
      files: t("commandMenu.sections.files"),
      shortcuts: t("commandMenu.sections.shortcuts"),
      messages: t("commandMenu.sections.messages"),
    },
    untitledSession: t("commandMenu.untitledSession"),
    messageRoles: {
      summary: t("commandMenu.messageRoles.summary"),
      you: t("commandMenu.messageRoles.you"),
      assistant: t("commandMenu.messageRoles.assistant"),
      tool: t("commandMenu.messageRoles.tool"),
      message: t("commandMenu.messageRoles.message"),
    },
    matches: (count: number) =>
      count === 1
        ? t("commandMenu.matches.one", { count })
        : t("commandMenu.matches.many", { count }),
    empty: {
      openWorkspaceFiles: t("commandMenu.empty.openWorkspaceFiles"),
      minCharsFiles: (min: number) => t("commandMenu.empty.minCharsFiles", { min }),
      searchingFiles: t("commandMenu.empty.searchingFiles"),
      noMatchingFilesPartial: t("commandMenu.empty.noMatchingFilesPartial"),
      noMatchingFiles: t("commandMenu.empty.noMatchingFiles"),
      searchingMessages: t("commandMenu.empty.searchingMessages"),
      openWorkspaceMessages: t("commandMenu.empty.openWorkspaceMessages"),
      minCharsMessages: (min: number) => t("commandMenu.empty.minCharsMessages", { min }),
      noResults: t("commandMenu.empty.noResults"),
    },
    partialNote: t("commandMenu.partialNote"),
    messageSearch: {
      conversationUnavailable: t("commandMenu.messageSearch.conversationUnavailable"),
      conversationUnavailableMessage: t("commandMenu.messageSearch.conversationUnavailableMessage"),
      couldNotOpen: t("commandMenu.messageSearch.couldNotOpen"),
      couldNotOpenMessage: t("commandMenu.messageSearch.couldNotOpenMessage"),
      openedConversation: t("commandMenu.messageSearch.openedConversation"),
      exactLocationUnavailable: t("commandMenu.messageSearch.exactLocationUnavailable"),
      meetingRecorderFailed: t("commandMenu.messageSearch.meetingRecorderFailed"),
    },
    searchButton: {
      title: t("commandMenu.searchButton.title"),
      ariaLabel: t("commandMenu.searchButton.ariaLabel"),
      label: t("commandMenu.searchButton.label"),
    },
    actions: {
      openSettings: t("commandMenu.actions.openSettings"),
      openSettingsKeywords: t("commandMenu.actions.openSettingsKeywords"),
      openApp: (appName: string) => t("commandMenu.actions.openApp", { appName }),
      openAppKeywords: t("commandMenu.actions.openAppKeywords"),
      goTo: (destinationName: string) => t("commandMenu.actions.goTo", { destinationName }),
      goToKeywords: t("commandMenu.actions.goToKeywords"),
      nextAttention: t("commandMenu.actions.nextAttention"),
      nextAttentionKeywords: t("commandMenu.actions.nextAttentionKeywords"),
      noOtherSessionNeedsYou: t("commandMenu.actions.noOtherSessionNeedsYou"),
      noSessionsNeedYou: t("commandMenu.actions.noSessionsNeedYou"),
      markAllRead: t("commandMenu.actions.markAllRead"),
      markAllReadKeywords: t("commandMenu.actions.markAllReadKeywords"),
      recordMeeting: t("commandMenu.actions.recordMeeting"),
      recordMeetingKeywords: t("commandMenu.actions.recordMeetingKeywords"),
      stopRecordingMeeting: t("commandMenu.actions.stopRecordingMeeting"),
      stopRecordingKeywords: t("commandMenu.actions.stopRecordingKeywords"),
      keyboardShortcuts: t("commandMenu.actions.keyboardShortcuts"),
      keyboardShortcutsKeywords: t("commandMenu.actions.keyboardShortcutsKeywords"),
    },
  };
}

export const commandMenuCopy = {
  en: commandMenuText(createTranslator("en")),
  "es-ES": commandMenuText(createTranslator("es-ES")),
};
