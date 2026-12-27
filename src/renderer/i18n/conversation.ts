import { createTranslator, type Translator } from "./catalog";
import type { SupportedLanguage } from "./index";

/**
 * Copy for the conversation and composer surface of MainContent: attachments, long paste,
 * send and read errors, session lineage, the composer's skills selector, conversation
 * actions and the status banners around the composer. English stays verbatim; es-ES
 * mirrors every key. Message content, file names, skill names and protocol values are
 * deliberately absent: they are not interface copy.
 */

function conversationText(t: Translator) {
  return {
    attachments: {
      attachFiles: t("conversation.attachments.attachFiles"),
      addFiles: t("conversation.attachments.addFiles"),
      fileUploadsUnavailable: t("conversation.attachments.fileUploadsUnavailable"),
      maxFiles: (max: number) => t("conversation.attachments.maxFiles", { max }),
      failedToAdd: t("conversation.attachments.failedToAdd"),
      couldNotSaveForLater: (name: string) =>
        t("conversation.attachments.couldNotSaveForLater", { name }),
      failedDroppedFiles: t("conversation.attachments.failedDroppedFiles"),
      failedPastedFiles: t("conversation.attachments.failedPastedFiles"),
      pasteTooLarge: t("conversation.attachments.pasteTooLarge"),
      longPasteAdded: t("conversation.attachments.longPasteAdded"),
      putInMessage: t("conversation.attachments.putInMessage"),
      selectWorkspaceFirst: t("conversation.attachments.selectWorkspaceFirst"),
      failedReadFileData: t("conversation.attachments.failedReadFileData"),
      loadingAccessProfiles: t("conversation.attachments.loadingAccessProfiles"),
      reattachBeforeSending: (name: string) =>
        t("conversation.attachments.reattachBeforeSending", { name }),
      theMissingFile: t("conversation.attachments.theMissingFile"),
      extractionTrouble: (files: string) =>
        t("conversation.attachments.extractionTrouble", { files }),
    },
    sendErrors: {
      noConversation: t("conversation.sendErrors.noConversation"),
      notSent: t("conversation.sendErrors.notSent"),
      failedToSend: t("conversation.sendErrors.failedToSend"),
      couldNotLoadDraft: t("conversation.sendErrors.couldNotLoadDraft"),
      couldNotCheckDraft: t("conversation.sendErrors.couldNotCheckDraft"),
      switchToSmartShortcuts: t("conversation.sendErrors.switchToSmartShortcuts"),
      switchToSmartSkill: t("conversation.sendErrors.switchToSmartSkill"),
      clearUnavailableBot: t("conversation.sendErrors.clearUnavailableBot"),
      openMyApps: t("conversation.sendErrors.openMyApps"),
      describeAppFirst: t("conversation.sendErrors.describeAppFirst"),
      inboxAskTextOnly: t("conversation.sendErrors.inboxAskTextOnly"),
      addQuestionAfterInbox: t("conversation.sendErrors.addQuestionAfterInbox"),
      sideNeedsTask: t("conversation.sendErrors.sideNeedsTask"),
      sideTextOnly: t("conversation.sendErrors.sideTextOnly"),
      backgroundTextOnly: t("conversation.sendErrors.backgroundTextOnly"),
      backgroundStartFailed: t("conversation.sendErrors.backgroundStartFailed"),
      addGoalAfter: t("conversation.sendErrors.addGoalAfter"),
      addTaskAfter: (command: string) => t("conversation.sendErrors.addTaskAfter", { command }),
      reviewRequiresWorkspace: t("conversation.sendErrors.reviewRequiresWorkspace"),
      replaceDraftConfirm: t("conversation.sendErrors.replaceDraftConfirm"),
    },
    skills: {
      label: t("conversation.skills.label"),
      customSkills: t("conversation.skills.customSkills"),
      search: t("conversation.skills.search"),
      noMatch: (query: string) => t("conversation.skills.noMatch", { query }),
      empty: t("conversation.skills.empty"),
      createNew: t("conversation.skills.createNew"),
    },
    lineage: {
      previousBotConversation: t("conversation.lineage.previousBotConversation"),
      forkedFrom: t("conversation.lineage.forkedFrom"),
      openPreviousBot: t("conversation.lineage.openPreviousBot"),
      openSource: t("conversation.lineage.openSource"),
      sourceUnavailable: t("conversation.lineage.sourceUnavailable"),
      regionLabel: t("conversation.lineage.regionLabel"),
    },
    actions: {
      menuBot: t("conversation.actions.menuBot"),
      menuTask: t("conversation.actions.menuTask"),
      nounConversation: t("conversation.actions.nounConversation"),
      nounTask: t("conversation.actions.nounTask"),
      pin: (noun: string) => t("conversation.actions.pin", { noun }),
      unpin: (noun: string) => t("conversation.actions.unpin", { noun }),
      rename: (noun: string) => t("conversation.actions.rename", { noun }),
      archive: (noun: string) => t("conversation.actions.archive", { noun }),
      copyId: (noun: string) => t("conversation.actions.copyId", { noun }),
      copyLinkBot: t("conversation.actions.copyLinkBot"),
      copyLinkTask: t("conversation.actions.copyLinkTask"),
      forkBot: t("conversation.actions.forkBot"),
      forkTask: t("conversation.actions.forkTask"),
      editBot: t("conversation.actions.editBot"),
      editBotNamed: (name: string) => t("conversation.actions.editBotNamed", { name }),
      newConversation: t("conversation.actions.newConversation"),
      conversationHistory: t("conversation.actions.conversationHistory"),
      bot: t("conversation.actions.bot"),
      backToParentThread: t("conversation.actions.backToParentThread"),
      parentThread: t("conversation.actions.parentThread"),
      saveAsSkill: t("conversation.actions.saveAsSkill"),
      openBrowser: t("conversation.actions.openBrowser"),
      openBrowserUnavailable: (reason: string) =>
        t("conversation.actions.openBrowserUnavailable", { reason }),
      copyWorkingDirectory: t("conversation.actions.copyWorkingDirectory"),
      copyAsMarkdown: t("conversation.actions.copyAsMarkdown"),
      sessionDiagnostics: t("conversation.actions.sessionDiagnostics"),
      jumpTo: (label: string) => t("conversation.actions.jumpTo", { label }),
      openSideChat: t("conversation.actions.openSideChat"),
      openSideChatUnavailable: (reason: string) =>
        t("conversation.actions.openSideChatUnavailable", { reason }),
      unavailableSuffix: (action: string, reason: string) =>
        t("conversation.actions.unavailableSuffix", { action, reason }),
      createRoutine: t("conversation.actions.createRoutine"),
      createRoutineLabel: t("conversation.actions.createRoutineLabel"),
      createRoutineUnavailable: (reason: string) =>
        t("conversation.actions.createRoutineUnavailable", { reason }),
      verboseTimeline: t("conversation.actions.verboseTimeline"),
      expandCodePreviews: t("conversation.actions.expandCodePreviews"),
      replaySession: t("conversation.actions.replaySession"),
      showReplayControls: t("conversation.actions.showReplayControls"),
      viewOutputs: t("conversation.actions.viewOutputs"),
      advanced: t("conversation.actions.advanced"),
      advancedActions: t("conversation.actions.advancedActions"),
      pinningUnavailableHost: t("conversation.actions.pinningUnavailableHost"),
      renamingUnavailableHost: t("conversation.actions.renamingUnavailableHost"),
      archivingUnavailableHost: t("conversation.actions.archivingUnavailableHost"),
      stopBeforeArchiving: t("conversation.actions.stopBeforeArchiving"),
      browserUnavailableRemote: t("conversation.actions.browserUnavailableRemote"),
      selectWorkspaceBeforeBrowser: t("conversation.actions.selectWorkspaceBeforeBrowser"),
      browserUnavailableTask: t("conversation.actions.browserUnavailableTask"),
      workspaceReadOnly: t("conversation.actions.workspaceReadOnly"),
      forkingUnavailableRemote: t("conversation.actions.forkingUnavailableRemote"),
      forkingUnavailableHost: t("conversation.actions.forkingUnavailableHost"),
      routinesUnavailableRemote: t("conversation.actions.routinesUnavailableRemote"),
      selectWorkspaceBeforeRoutine: t("conversation.actions.selectWorkspaceBeforeRoutine"),
      routineCreationUnavailableHost: t("conversation.actions.routineCreationUnavailableHost"),
      renameConfirm: t("conversation.actions.renameConfirm"),
    },
    composer: {
      stopTask: t("conversation.composer.stopTask"),
      removeQuotedMessage: t("conversation.composer.removeQuotedMessage"),
      preparingMessage: t("conversation.composer.preparingMessage"),
      enterToSend: t("conversation.composer.enterToSend"),
      shiftEnterForNewLine: t("conversation.composer.shiftEnterForNewLine"),
      scrollToBottom: t("conversation.composer.scrollToBottom"),
      voiceAvailableDesktop: t("conversation.composer.voiceAvailableDesktop"),
      talkModeActive: t("conversation.composer.talkModeActive"),
      startVoiceInput: t("conversation.composer.startVoiceInput"),
      stopRecording: t("conversation.composer.stopRecording"),
      processing: t("conversation.composer.processing"),
      voiceNotConfigured: t("conversation.composer.voiceNotConfigured"),
      openVoiceSettings: t("conversation.composer.openVoiceSettings"),
      dismiss: t("conversation.composer.dismiss"),
      workInFolder: t("conversation.composer.workInFolder"),
      selectWorkspaceFolder: t("conversation.composer.selectWorkspaceFolder"),
      selectProject: t("conversation.composer.selectProject"),
      noFolderSelected: t("conversation.composer.noFolderSelected"),
      moreOptions: t("conversation.composer.moreOptions"),
      clickToResetMode: t("conversation.composer.clickToResetMode"),
      checkIns: t("conversation.composer.checkIns"),
      collab: t("conversation.composer.collab"),
      useMode: (label: string) => t("conversation.composer.useMode", { label }),
      modePlanLabel: t("conversation.composer.modePlanLabel"),
      modePlanDescription: t("conversation.composer.modePlanDescription"),
      modeCollabLabel: t("conversation.composer.modeCollabLabel"),
      modeCollabDescription: t("conversation.composer.modeCollabDescription"),
      disclaimer: t("conversation.composer.disclaimer"),
      taskDomain: t("conversation.composer.taskDomain"),
      temporaryTitle: t("conversation.composer.temporaryTitle"),
      temporary: t("conversation.composer.temporary"),
      permissionAccessProfiles: t("conversation.composer.permissionAccessProfiles"),
      customProfiles: t("conversation.composer.customProfiles"),
      configureCustomProfiles: t("conversation.composer.configureCustomProfiles"),
    },
    banners: {
      automationCreated: t("conversation.banners.automationCreated"),
      automationSavedWith: (name: string, trigger: string) =>
        t("conversation.banners.automationSavedWith", { name, trigger }),
      triggerScheduledAndManual: t("conversation.banners.triggerScheduledAndManual"),
      triggerManual: t("conversation.banners.triggerManual"),
      automationLibraryUnavailable: t("conversation.banners.automationLibraryUnavailable"),
      view: t("conversation.banners.view"),
      remoteSessionView: t("conversation.banners.remoteSessionView"),
      remoteSessionDetail: (deviceName: string) =>
        t("conversation.banners.remoteSessionDetail", { deviceName }),
      waitingOnTeammate: t("conversation.banners.waitingOnTeammate"),
      blockedNeedsApproval: t("conversation.banners.blockedNeedsApproval"),
      verifyingBeforeCompletion: t("conversation.banners.verifyingBeforeCompletion"),
      blockedWaitingOnYou: t("conversation.banners.blockedWaitingOnYou"),
      teammateRepliesDetail: t("conversation.banners.teammateRepliesDetail"),
      cancelled: t("conversation.banners.cancelled"),
      cancelledReconcileDetail: t("conversation.banners.cancelledReconcileDetail"),
      cancelledDetail: t("conversation.banners.cancelledDetail"),
      resumeAvailable: t("conversation.banners.resumeAvailable"),
      resumeAvailableDetail: t("conversation.banners.resumeAvailableDetail"),
      needsAttention: t("conversation.banners.needsAttention"),
    },
    loading: {
      conversation: t("conversation.loading.conversation"),
      questions: t("conversation.loading.questions"),
      showFullTimeline: t("conversation.loading.showFullTimeline"),
      showOnlyFinalOutput: t("conversation.loading.showOnlyFinalOutput"),
      adaptiveContinuationStatus: t("conversation.loading.adaptiveContinuationStatus"),
      researchMode: t("conversation.loading.researchMode"),
    },
    headerErrors: {
      couldNotSaveFeedback: t("conversation.headerErrors.couldNotSaveFeedback"),
      couldNotSendFeedback: t("conversation.headerErrors.couldNotSendFeedback"),
      couldNotRename: t("conversation.headerErrors.couldNotRename"),
      couldNotArchive: t("conversation.headerErrors.couldNotArchive"),
      couldNotArchiveWithReason: (reason: string) =>
        t("conversation.headerErrors.couldNotArchiveWithReason", { reason }),
      couldNotFork: t("conversation.headerErrors.couldNotFork"),
    },
    taskNotices: {
      errorTitle: t("conversation.taskNotices.errorTitle"),
      sendFailed: t("conversation.taskNotices.sendFailed"),
      cancelFailed: t("conversation.taskNotices.cancelFailed"),
      wrapUpFailed: t("conversation.taskNotices.wrapUpFailed"),
      remoteViewTitle: t("conversation.taskNotices.remoteViewTitle"),
      remoteWrapUpUnavailable: t("conversation.taskNotices.remoteWrapUpUnavailable"),
    },
    domains: {
      labels: {
        auto: t("conversation.domains.labels.auto"),
        code: t("conversation.domains.labels.code"),
        research: t("conversation.domains.labels.research"),
        operations: t("conversation.domains.labels.operations"),
        writing: t("conversation.domains.labels.writing"),
        general: t("conversation.domains.labels.general"),
        media: t("conversation.domains.labels.media"),
      },
      hints: {
        auto: t("conversation.domains.hints.auto"),
        code: t("conversation.domains.hints.code"),
        research: t("conversation.domains.hints.research"),
        operations: t("conversation.domains.hints.operations"),
        writing: t("conversation.domains.hints.writing"),
        general: t("conversation.domains.hints.general"),
        media: t("conversation.domains.hints.media"),
      },
    },
    runningSend: {
      steersNow: t("conversation.runningSend.steersNow"),
      sendsAfterRun: t("conversation.runningSend.sendsAfterRun"),
      runsInBackground: t("conversation.runningSend.runsInBackground"),
    },
    sessionHeader: {
      agentCount: (total: number) =>
        total === 1
          ? t("conversation.sessionHeader.agentCount.one", { total })
          : t("conversation.sessionHeader.agentCount.many", { total }),
      agentsDescription: (total: number, running: number) =>
        total === 1
          ? running > 0
            ? t("conversation.sessionHeader.agentsDescription.one.withRunning", { running, total })
            : t("conversation.sessionHeader.agentsDescription.one.noneRunning", { total })
          : running > 0
            ? t("conversation.sessionHeader.agentsDescription.many.withRunning", { running, total })
            : t("conversation.sessionHeader.agentsDescription.many.noneRunning", { total }),
    },
    hostCapability: {
      workflowUnavailableBrowser: t("conversation.hostCapability.workflowUnavailableBrowser"),
    },
    accessProfile: {
      approvalCardSuffix: t("conversation.accessProfile.approvalCardSuffix"),
    },
    commands: {
      findInSession: t("conversation.commands.findInSession"),
      createRoutineFromSession: t("conversation.commands.createRoutineFromSession"),
      copySessionAsMarkdown: t("conversation.commands.copySessionAsMarkdown"),
      showSessionDiagnostics: t("conversation.commands.showSessionDiagnostics"),
    },
    overflow: {
      autonomous: t("conversation.overflow.autonomous"),
      autonomousTooltip: t("conversation.overflow.autonomousTooltip"),
      checkInsTooltip: t("conversation.overflow.checkInsTooltip"),
      collabTooltip: t("conversation.overflow.collabTooltip"),
      domain: t("conversation.overflow.domain"),
      domainColon: t("conversation.overflow.domainColon"),
      domainOptions: t("conversation.overflow.domainOptions"),
      verify: t("conversation.overflow.verify"),
      verifyTooltip: t("conversation.overflow.verifyTooltip"),
      chronicle: t("conversation.overflow.chronicle"),
      chronicleTooltip: t("conversation.overflow.chronicleTooltip"),
      temporaryTooltip: t("conversation.overflow.temporaryTooltip"),
    },
    find: {
      previousMatch: t("conversation.find.previousMatch"),
      nextMatch: t("conversation.find.nextMatch"),
      close: t("conversation.find.close"),
      closeFind: t("conversation.find.closeFind"),
      loadingEarlier: t("conversation.find.loadingEarlier"),
      searchEarlier: t("conversation.find.searchEarlier"),
      noResults: t("conversation.find.noResults"),
      countOf: (index: number, count: number, capped: boolean) =>
        capped
          ? t("conversation.find.countOf.capped", {
              count,
              position: Math.min(index, count - 1) + 1,
            })
          : t("conversation.find.countOf.uncapped", {
              count,
              position: Math.min(index, count - 1) + 1,
            }),
    },
    searchJump: {
      showingAround: t("conversation.searchJump.showingAround"),
      returnToLatest: t("conversation.searchJump.returnToLatest"),
      inspectingTranscript: t("conversation.searchJump.inspectingTranscript"),
      backToLiveView: t("conversation.searchJump.backToLiveView"),
      selectedResultAria: t("conversation.searchJump.selectedResultAria"),
    },
    welcome: {
      mentionAgents: t("conversation.welcome.mentionAgents"),
      mentionIntegrations: t("conversation.welcome.mentionIntegrations"),
      mentionOpenInBrowser: t("conversation.welcome.mentionOpenInBrowser"),
      mentionSessions: t("conversation.welcome.mentionSessions"),
      nextActions: t("conversation.welcome.nextActions"),
      snoozeTitle: t("conversation.welcome.snoozeTitle"),
      snoozeAria: (title: string) => t("conversation.welcome.snoozeAria", { title }),
      dismissTitle: t("conversation.welcome.dismissTitle"),
      dismissAria: (title: string) => t("conversation.welcome.dismissAria", { title }),
      signals: (count: number) => t("conversation.welcome.signals", { count }),
      actionNeedsResponse: t("conversation.welcome.actionNeedsResponse"),
      actionSetting: t("conversation.welcome.actionSetting"),
      actionLink: t("conversation.welcome.actionLink"),
      actionAsk: t("conversation.welcome.actionAsk"),
      vaultAria: t("conversation.welcome.vaultAria"),
      vaultKicker: t("conversation.welcome.vaultKicker"),
      vaultCopy: t("conversation.welcome.vaultCopy"),
      vaultIngest: t("conversation.welcome.vaultIngest"),
      vaultQuery: t("conversation.welcome.vaultQuery"),
      vaultAudit: t("conversation.welcome.vaultAudit"),
      vaultExplore: t("conversation.welcome.vaultExplore"),
      vaultBrief: t("conversation.welcome.vaultBrief"),
      vaultOpenIndex: t("conversation.welcome.vaultOpenIndex"),
      vaultLoading: t("conversation.welcome.vaultLoading"),
      vaultStatsAria: t("conversation.welcome.vaultStatsAria"),
      vaultPages: t("conversation.welcome.vaultPages"),
      vaultQueries: t("conversation.welcome.vaultQueries"),
      vaultRawSources: t("conversation.welcome.vaultRawSources"),
      vaultOutputs: t("conversation.welcome.vaultOutputs"),
      vaultCoreFiles: t("conversation.welcome.vaultCoreFiles"),
      vaultCoreFilesEmpty: t("conversation.welcome.vaultCoreFilesEmpty"),
      vaultRecentNotes: t("conversation.welcome.vaultRecentNotes"),
      vaultRecentNotesEmpty: t("conversation.welcome.vaultRecentNotesEmpty"),
      vaultRecentQueries: t("conversation.welcome.vaultRecentQueries"),
      vaultRecentQueriesEmpty: t("conversation.welcome.vaultRecentQueriesEmpty"),
      vaultRecentOutputs: t("conversation.welcome.vaultRecentOutputs"),
      vaultRecentOutputsEmpty: t("conversation.welcome.vaultRecentOutputsEmpty"),
      vaultRecentRaw: t("conversation.welcome.vaultRecentRaw"),
      vaultRecentRawEmpty: t("conversation.welcome.vaultRecentRawEmpty"),
      vaultEmptyTitle: t("conversation.welcome.vaultEmptyTitle"),
      vaultEmptyCopy: t("conversation.welcome.vaultEmptyCopy"),
      quickStart: t("conversation.welcome.quickStart"),
      quickStartTerminal: t("conversation.welcome.quickStartTerminal"),
      quickOrganizeTitle: t("conversation.welcome.quickOrganizeTitle"),
      quickOrganizeDesc: t("conversation.welcome.quickOrganizeDesc"),
      quickWriteTitle: t("conversation.welcome.quickWriteTitle"),
      quickWriteDesc: t("conversation.welcome.quickWriteDesc"),
      quickAnalyzeTitle: t("conversation.welcome.quickAnalyzeTitle"),
      quickAnalyzeDesc: t("conversation.welcome.quickAnalyzeDesc"),
      quickDocsTitle: t("conversation.welcome.quickDocsTitle"),
      quickDocsDesc: t("conversation.welcome.quickDocsDesc"),
      quickResearchTitle: t("conversation.welcome.quickResearchTitle"),
      quickResearchDesc: t("conversation.welcome.quickResearchDesc"),
      quickValidateTitle: t("conversation.welcome.quickValidateTitle"),
      quickValidateDesc: t("conversation.welcome.quickValidateDesc"),
      useCasesLink: t("conversation.welcome.useCasesLink"),
      focusedHint: t("conversation.welcome.focusedHint"),
    },
  };
}

export const conversationCopy = {
  en: conversationText(createTranslator("en")),
  "es-ES": conversationText(createTranslator("es-ES")),
};

/** Fallback keys for the task-action error toasts emitted from App.tsx. */
export type TaskActionErrorFallback = "sendFailed" | "cancelFailed" | "wrapUpFailed";

export interface TaskActionNotice {
  type: "error" | "info";
  title: string;
  language: SupportedLanguage;
  message: string;
  messageLanguage?: SupportedLanguage;
}

/**
 * Error toast for a failed task action (send / cancel / wrap up). The fallback template is
 * renderer copy and carries the active language; a captured Error's message is external
 * content, shown literally with no language tag. Callers resolve `language` with
 * getLanguage() when the notice is emitted, not when the operation started, so a language
 * switch mid-operation is honored.
 */
export function taskActionErrorNotice(
  error: unknown,
  fallback: TaskActionErrorFallback,
  language: SupportedLanguage = "en",
): TaskActionNotice {
  const notices = conversationCopy[language].taskNotices;
  const external = error instanceof Error;
  return {
    type: "error",
    title: notices.errorTitle,
    language,
    message: external ? error.message : notices[fallback],
    messageLanguage: external ? undefined : language,
  };
}

/** Info toast for a wrap-up attempted from a remote session view. */
export function remoteWrapUpNotice(language: SupportedLanguage = "en"): TaskActionNotice {
  const notices = conversationCopy[language].taskNotices;
  return {
    type: "info",
    title: notices.remoteViewTitle,
    language,
    message: notices.remoteWrapUpUnavailable,
    messageLanguage: language,
  };
}
