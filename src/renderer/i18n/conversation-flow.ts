import { createTranslator, type Translator, type CatalogStringKey } from "./catalog";
import type { SupportedLanguage } from "./index";
import {
  DEFAULT_KEEP_CURRENT_TIME,
  isValidKeepCurrentTime,
  type KeepCurrentSettings,
} from "../../shared/keep-file-current";
import type { TurnFileUndoBlock } from "../../shared/turn-changes";

/**
 * Copy for the conversation timeline (TaskConversationFlow) and its status helpers
 * (task-feed-logic.ts, task-event-presentation.ts): transcript-inspect banner, new-activity
 * pill, completion labels, message receipts' own chrome, code-block-run lines, surface-origin
 * notes, the message/step feedback controls and the compact search step titles. English stays
 * verbatim; es-ES mirrors every key.
 *
 * Deliberately absent (coupling or content, documented in the lote findings):
 * - Receipt labels and delivery states from utils/agent-message-receipt.ts, and the outcome
 *   labels from shared/run-outcome.ts (classifyRunOutcome), are shown literally.
 * - Fallback message bodies ("Agent message", "User message", "Parent agent") impersonate
 *   message content and feed describeRetryMessage, so they stay English.
 * - The transcript excerpt's event-type text derives from the event-type identifier.
 * - "Suggested task, sent with Do it here" quotes the "Do it here" button label of the
 *   suggested-tasks surface, which stays English; es-ES quotes it verbatim.
 * - Feedback reason codes come from shared/message-feedback-reasons.ts; only their display
 *   labels are mapped here by code.
 */
const browserLabelKeys: Partial<Record<string, CatalogStringKey>> = {
  browser_navigate: "conversationFlow.toolLabels.browserName.browser_navigate",
  browser_screenshot: "conversationFlow.toolLabels.browserName.browser_screenshot",
  browser_snapshot: "conversationFlow.toolLabels.browserName.browser_snapshot",
  browser_get_content: "conversationFlow.toolLabels.browserName.browser_get_content",
  browser_get_text: "conversationFlow.toolLabels.browserName.browser_get_text",
  browser_evaluate: "conversationFlow.toolLabels.browserName.browser_evaluate",
  browser_click: "conversationFlow.toolLabels.browserName.browser_click",
  browser_hover: "conversationFlow.toolLabels.browserName.browser_hover",
  browser_drag: "conversationFlow.toolLabels.browserName.browser_drag",
  browser_fill: "conversationFlow.toolLabels.browserName.browser_fill",
  browser_type: "conversationFlow.toolLabels.browserName.browser_type",
  browser_press: "conversationFlow.toolLabels.browserName.browser_press",
  browser_select: "conversationFlow.toolLabels.browserName.browser_select",
  browser_upload_file: "conversationFlow.toolLabels.browserName.browser_upload_file",
  browser_handle_dialog: "conversationFlow.toolLabels.browserName.browser_handle_dialog",
  browser_scroll: "conversationFlow.toolLabels.browserName.browser_scroll",
  browser_wait: "conversationFlow.toolLabels.browserName.browser_wait",
  browser_tabs: "conversationFlow.toolLabels.browserName.browser_tabs",
  browser_switch_tab: "conversationFlow.toolLabels.browserName.browser_switch_tab",
  browser_close_tab: "conversationFlow.toolLabels.browserName.browser_close_tab",
  browser_new_tab: "conversationFlow.toolLabels.browserName.browser_new_tab",
  browser_history_search: "conversationFlow.toolLabels.browserName.browser_history_search",
  browser_back: "conversationFlow.toolLabels.browserName.browser_back",
  browser_forward: "conversationFlow.toolLabels.browserName.browser_forward",
  browser_reload: "conversationFlow.toolLabels.browserName.browser_reload",
  browser_console: "conversationFlow.toolLabels.browserName.browser_console",
  browser_network: "conversationFlow.toolLabels.browserName.browser_network",
  browser_downloads: "conversationFlow.toolLabels.browserName.browser_downloads",
  browser_storage: "conversationFlow.toolLabels.browserName.browser_storage",
  browser_emulate: "conversationFlow.toolLabels.browserName.browser_emulate",
  browser_trace_start: "conversationFlow.toolLabels.browserName.browser_trace_start",
  browser_trace_stop: "conversationFlow.toolLabels.browserName.browser_trace_stop",
  browser_save_pdf: "conversationFlow.toolLabels.browserName.browser_save_pdf",
  browser_close: "conversationFlow.toolLabels.browserName.browser_close",
};
function conversationFlowText(t: Translator, language: SupportedLanguage) {
  return {
    newActivity: (count: number) =>
      count === 1
        ? t("conversationFlow.newActivity.one", { count })
        : t("conversationFlow.newActivity.many", { count }),
    inProgress: t("conversationFlow.inProgress"),
    done: t("conversationFlow.done"),
    messageFrom: (senderLabel: string) => t("conversationFlow.messageFrom", { senderLabel }),
    messageIdTitle: (id: string) => t("conversationFlow.messageIdTitle", { id }),
    sentTheOutputOf: t("conversationFlow.sentTheOutputOf"),
    exitCode: (code: number) => t("conversationFlow.exitCode", { code }),
    sentFromPage: t("conversationFlow.sentFromPage"),
    sentFromBrowser: t("conversationFlow.sentFromBrowser"),
    suggestedTaskOrigin: t("conversationFlow.suggestedTaskOrigin"),
    sentFromAnswerButton: t("conversationFlow.sentFromAnswerButton"),
    needsApproval: t("conversationFlow.needsApproval"),
    helpful: t("conversationFlow.helpful"),
    notHelpful: t("conversationFlow.notHelpful"),
    giveFeedback: t("conversationFlow.giveFeedback"),
    feedbackReasons: {
      incorrect: t("conversationFlow.feedbackReasons.incorrect"),
      too_verbose: t("conversationFlow.feedbackReasons.too_verbose"),
      ignored_instructions: t("conversationFlow.feedbackReasons.ignored_instructions"),
      wrong_tone: t("conversationFlow.feedbackReasons.wrong_tone"),
      unsafe: t("conversationFlow.feedbackReasons.unsafe"),
    },
    skip: t("conversationFlow.skip"),
    retry: t("conversationFlow.retry"),
    stop: t("conversationFlow.stop"),
    send: t("conversationFlow.send"),
    adjustDirection: t("conversationFlow.adjustDirection"),
    searchingFor: (running: boolean, label: string) =>
      running
        ? t("conversationFlow.searchingFor.running", { label })
        : t("conversationFlow.searchingFor.finished", { label }),
    findingFiles: (running: boolean, label: string) =>
      running
        ? t("conversationFlow.findingFiles.running", { label })
        : t("conversationFlow.findingFiles.finished", { label }),
    bootstrapPlanning: t("conversationFlow.bootstrapPlanning"),
    bootstrapThinking: t("conversationFlow.bootstrapThinking"),
    bootstrapInterrupted: t("conversationFlow.bootstrapInterrupted"),
    waitingSkillAnswer: t("conversationFlow.waitingSkillAnswer"),
    waitingInput: t("conversationFlow.waitingInput"),
    turnOutputs: {
      updatedFiles: (count: number) =>
        count === 1
          ? t("conversationFlow.turnOutputs.updatedFiles.one", { count })
          : t("conversationFlow.turnOutputs.updatedFiles.many", { count }),
      changedFiles: (count: number) =>
        count === 1
          ? t("conversationFlow.turnOutputs.changedFiles.one", { count })
          : t("conversationFlow.turnOutputs.changedFiles.many", { count }),
      createdFiles: (count: number) =>
        count === 1
          ? t("conversationFlow.turnOutputs.createdFiles.one", { count })
          : t("conversationFlow.turnOutputs.createdFiles.many", { count }),
      alreadyUndone: t("conversationFlow.turnOutputs.alreadyUndone"),
      cantUndo: (fileName: string, blockText: string, more: string) =>
        t("conversationFlow.turnOutputs.cantUndo", { blockText, fileName, more }),
      andMore: (count: number) => t("conversationFlow.turnOutputs.andMore", { count }),
      undoBlockText: {
        changed_since: t("conversationFlow.turnOutputs.undoBlockText.changed_since"),
        not_kept: t("conversationFlow.turnOutputs.undoBlockText.not_kept"),
        secret: t("conversationFlow.turnOutputs.undoBlockText.secret"),
        outside_workspace: t("conversationFlow.turnOutputs.undoBlockText.outside_workspace"),
        protected: t("conversationFlow.turnOutputs.undoBlockText.protected"),
      },
      kindText: {
        created: t("conversationFlow.turnOutputs.kindText.created"),
        modified: t("conversationFlow.turnOutputs.kindText.modified"),
        deleted: t("conversationFlow.turnOutputs.kindText.deleted"),
      },
      movesToTrash: t("conversationFlow.turnOutputs.movesToTrash"),
      undoConfirmAria: t("conversationFlow.turnOutputs.undoConfirmAria"),
      undoConfirmTitleOne: t("conversationFlow.turnOutputs.undoConfirmTitleOne"),
      undoConfirmTitleMany: (count: number) =>
        t("conversationFlow.turnOutputs.undoConfirmTitleMany", { count }),
      undoConfirmNote: t("conversationFlow.turnOutputs.undoConfirmNote"),
      undoing: t("conversationFlow.turnOutputs.undoing"),
      undoChanges: t("conversationFlow.turnOutputs.undoChanges"),
      cancel: t("conversationFlow.turnOutputs.cancel"),
      checksAria: t("conversationFlow.turnOutputs.checksAria"),
      checksAvailable: (shown: number, total: number) =>
        t("conversationFlow.turnOutputs.checksAvailable", { shown, total }),
      shaTitle: (sha: string) => t("conversationFlow.turnOutputs.shaTitle", { sha }),
      atDelivery: (short: string) => t("conversationFlow.turnOutputs.atDelivery", { short }),
      clearedOnRecheck: t("conversationFlow.turnOutputs.clearedOnRecheck"),
      undoFailed: t("conversationFlow.turnOutputs.undoFailed"),
      keptCurrent: (every: string) => t("conversationFlow.turnOutputs.keptCurrent", { every }),
      keepEveryHourly: t("conversationFlow.turnOutputs.keepEveryHourly"),
      keepEveryDaily: (time: string) => t("conversationFlow.turnOutputs.keepEveryDaily", { time }),
      keepEveryWeekdays: (time: string) =>
        t("conversationFlow.turnOutputs.keepEveryWeekdays", { time }),
      keepEveryWeekly: (time: string) =>
        t("conversationFlow.turnOutputs.keepEveryWeekly", { time }),
      openHint: t("conversationFlow.turnOutputs.openHint"),
      showFewer: t("conversationFlow.turnOutputs.showFewer"),
      moreCount: (count: number) => t("conversationFlow.turnOutputs.moreCount", { count }),
      linesAria: t("conversationFlow.turnOutputs.linesAria"),
      checksTitle: t("conversationFlow.turnOutputs.checksTitle"),
      sessionFiles: t("conversationFlow.turnOutputs.sessionFiles"),
      reviewTitle: t("conversationFlow.turnOutputs.reviewTitle"),
      review: t("conversationFlow.turnOutputs.review"),
      undone: t("conversationFlow.turnOutputs.undone"),
      undoTitle: t("conversationFlow.turnOutputs.undoTitle"),
      undo: t("conversationFlow.turnOutputs.undo"),
      filesAria: t("conversationFlow.turnOutputs.filesAria"),
    },
    outputStrip: {
      openLabel: (label: string) => t("conversationFlow.outputStrip.openLabel", { label }),
      previewUnavailable: t("conversationFlow.outputStrip.previewUnavailable"),
      generatedAria: (count: number) =>
        count === 1
          ? t("conversationFlow.outputStrip.generatedAria.one", { count })
          : t("conversationFlow.outputStrip.generatedAria.many", { count }),
      showMoreAria: (count: number) =>
        count === 1
          ? t("conversationFlow.outputStrip.showMoreAria.one", { count })
          : t("conversationFlow.outputStrip.showMoreAria.many", { count }),
      moreLabel: t("conversationFlow.outputStrip.moreLabel"),
    },
    timeline: {
      reasonColon: t("conversationFlow.timeline.reasonColon"),
      triggerColon: t("conversationFlow.timeline.triggerColon"),
      phaseColon: t("conversationFlow.timeline.phaseColon"),
      stepColon: t("conversationFlow.timeline.stepColon"),
      contextRange: (before: string, after: string) =>
        t("conversationFlow.timeline.contextRange", { after, before }),
      contextBefore: (count: string) => t("conversationFlow.timeline.contextBefore", { count }),
      contextAfter: (count: string) => t("conversationFlow.timeline.contextAfter", { count }),
      messagesSummarized: (count: number) =>
        t("conversationFlow.timeline.messagesSummarized", { count }),
      messagesRange: (input: string, replacement: string) =>
        t("conversationFlow.timeline.messagesRange", { input, replacement }),
      contextUsage: (ratio: string) => t("conversationFlow.timeline.contextUsage", { ratio }),
      automaticThreshold: (ratio: string) =>
        t("conversationFlow.timeline.automaticThreshold", { ratio }),
      compactionTarget: (ratio: string) =>
        t("conversationFlow.timeline.compactionTarget", { ratio }),
      durationColon: (text: string) => t("conversationFlow.timeline.durationColon", { text }),
      fallbackSummaryUsed: t("conversationFlow.timeline.fallbackSummaryUsed"),
      summaryHeader: t("conversationFlow.timeline.summaryHeader"),
      compactionDidNotComplete: t("conversationFlow.timeline.compactionDidNotComplete"),
      group: t("conversationFlow.timeline.group"),
      groupComplete: (label: string) => t("conversationFlow.timeline.groupComplete", { label }),
      startingGroup: (label: string) => t("conversationFlow.timeline.startingGroup", { label }),
      completedGroup: (label: string) => t("conversationFlow.timeline.completedGroup", { label }),
      parallelSuffix: (count: number) => t("conversationFlow.timeline.parallelSuffix", { count }),
      tasksInParallel: (count: number) => t("conversationFlow.timeline.tasksInParallel", { count }),
      attachedEvidenceCount: (count: number) =>
        count === 1
          ? t("conversationFlow.timeline.attachedEvidenceCount.one", { count })
          : t("conversationFlow.timeline.attachedEvidenceCount.many", { count }),
      attachedEvidence: t("conversationFlow.timeline.attachedEvidence"),
      evidenceTitle: t("conversationFlow.timeline.evidenceTitle"),
      createdColon: t("conversationFlow.timeline.createdColon"),
      createdAFile: t("conversationFlow.timeline.createdAFile"),
      removedColon: (path: string) => t("conversationFlow.timeline.removedColon", { path }),
      commandFailedOsascript: t("conversationFlow.timeline.commandFailedOsascript"),
      thinking: t("conversationFlow.timeline.thinking"),
      progressUpdateFallback: t("conversationFlow.timeline.progressUpdateFallback"),
      gettingStartedEllipsis: t("conversationFlow.timeline.gettingStartedEllipsis"),
      gettingStarted: t("conversationFlow.timeline.gettingStarted"),
      creatingAgent: t("conversationFlow.timeline.creatingAgent"),
      createdAgent: t("conversationFlow.timeline.createdAgent"),
      couldntMessageAgent: t("conversationFlow.timeline.couldntMessageAgent"),
      messagedAgent: t("conversationFlow.timeline.messagedAgent"),
      queuedFollowUp: t("conversationFlow.timeline.queuedFollowUp"),
      startedFollowUp: t("conversationFlow.timeline.startedFollowUp"),
      interruptionRequested: t("conversationFlow.timeline.interruptionRequested"),
      interruptionConfirmed: t("conversationFlow.timeline.interruptionConfirmed"),
      stoppedOneInFlight: t("conversationFlow.timeline.stoppedOneInFlight"),
      stoppedNInFlight: (count: number) =>
        t("conversationFlow.timeline.stoppedNInFlight", { count }),
      closedAgent: t("conversationFlow.timeline.closedAgent"),
      failedToCreateAgent: t("conversationFlow.timeline.failedToCreateAgent"),
      agentFailed: t("conversationFlow.timeline.agentFailed"),
      followUpTerminalOutput: (command: string, quoted: boolean) =>
        quoted
          ? t("conversationFlow.timeline.followUpTerminalOutput.quoted", { command })
          : t("conversationFlow.timeline.followUpTerminalOutput.unquoted", { command }),
      followUpColon: (text: string) => t("conversationFlow.timeline.followUpColon", { text }),
      followUpReceived: t("conversationFlow.timeline.followUpReceived"),
      continuationDecision: t("conversationFlow.timeline.continuationDecision"),
      continuing: t("conversationFlow.timeline.continuing"),
      pausedBeforeContinuing: t("conversationFlow.timeline.pausedBeforeContinuing"),
      contextCompacting: t("conversationFlow.timeline.contextCompacting"),
      contextCompacted: t("conversationFlow.timeline.contextCompacted"),
      contextCompactionFailed: t("conversationFlow.timeline.contextCompactionFailed"),
      adjustingApproach: t("conversationFlow.timeline.adjustingApproach"),
      pausedToAvoidStuck: t("conversationFlow.timeline.pausedToAvoidStuck"),
      scheduleEveryDays: (count: number) =>
        count === 1
          ? t("conversationFlow.timeline.scheduleEveryDays.one")
          : t("conversationFlow.timeline.scheduleEveryDays.many", { count }),
      scheduleEveryHours: (count: number) =>
        count === 1
          ? t("conversationFlow.timeline.scheduleEveryHours.one")
          : t("conversationFlow.timeline.scheduleEveryHours.many", { count }),
      scheduleEveryMinutes: (count: number) =>
        count === 1
          ? t("conversationFlow.timeline.scheduleEveryMinutes.one")
          : t("conversationFlow.timeline.scheduleEveryMinutes.many", { count }),
      scheduleEverySeconds: (count: number) =>
        count === 1
          ? t("conversationFlow.timeline.scheduleEverySeconds.one")
          : t("conversationFlow.timeline.scheduleEverySeconds.many", { count }),
      scheduleEveryMs: (seconds: number) =>
        t("conversationFlow.timeline.scheduleEveryMs", { seconds }),
      onceAt: (date: string) => t("conversationFlow.timeline.onceAt", { date }),
      unknownError: t("conversationFlow.timeline.unknownError"),
      scheduleTaskIssue: (clipped: string) =>
        t("conversationFlow.timeline.scheduleTaskIssue", { clipped }),
      scheduledTaskFallback: t("conversationFlow.timeline.scheduledTaskFallback"),
      nextColon: (date: string) => t("conversationFlow.timeline.nextColon", { date }),
      scheduleTaskCount: (status: string, count: number) => {
        const statusLabel =
          language === "en"
            ? status
            : t(
                status === "done"
                  ? "conversationFlow.timeline.scheduleTaskCount.doneStatus"
                  : "conversationFlow.timeline.scheduleTaskCount.issueStatus",
              );
        return t(
          count === 1
            ? "conversationFlow.timeline.scheduleTaskCount.one"
            : "conversationFlow.timeline.scheduleTaskCount.many",
          { status: statusLabel, count },
        );
      },
      verificationEvidenceMissing: t("conversationFlow.timeline.verificationEvidenceMissing"),
      directAnswerMissing: t("conversationFlow.timeline.directAnswerMissing"),
      outputArtifactMissing: t("conversationFlow.timeline.outputArtifactMissing"),
      executionEvidenceMissing: t("conversationFlow.timeline.executionEvidenceMissing"),
      requiredToolEvidenceMissing: t("conversationFlow.timeline.requiredToolEvidenceMissing"),
      stepFailed: t("conversationFlow.timeline.stepFailed"),
      stepFailedColon: (text: string) => t("conversationFlow.timeline.stepFailedColon", { text }),
      unknownStep: t("conversationFlow.timeline.unknownStep"),
      stillWorkingFirstWrite: t("conversationFlow.timeline.stillWorkingFirstWrite"),
      tryingDifferentApproach: t("conversationFlow.timeline.tryingDifferentApproach"),
      waitingFileActivity: t("conversationFlow.timeline.waitingFileActivity"),
      nudgingAgent: t("conversationFlow.timeline.nudgingAgent"),
      retryingFileWrite: t("conversationFlow.timeline.retryingFileWrite"),
      stageDiscover: t("conversationFlow.timeline.stageDiscover"),
      stageBuild: t("conversationFlow.timeline.stageBuild"),
      stageVerify: t("conversationFlow.timeline.stageVerify"),
      stageFix: t("conversationFlow.timeline.stageFix"),
      stageDeliver: t("conversationFlow.timeline.stageDeliver"),
      verificationPendingUserAction: t("conversationFlow.timeline.verificationPendingUserAction"),
      runningCommandColon: t("conversationFlow.timeline.runningCommandColon"),
      commandAria: t("conversationFlow.timeline.commandAria"),
      previewCondensed: t("conversationFlow.timeline.previewCondensed"),
      timeoutColon: t("conversationFlow.timeline.timeoutColon"),
      pendingStructuredPrompt: t("conversationFlow.timeline.pendingStructuredPrompt"),
      questionFallback: t("conversationFlow.timeline.questionFallback"),
      screenshotOutput: t("conversationFlow.timeline.screenshotOutput"),
      loading3DViewer: t("conversationFlow.timeline.loading3DViewer"),
      openAgent: t("conversationFlow.timeline.openAgent"),
      businessActions: (list: string) => t("conversationFlow.timeline.businessActions", { list }),
      permissionsUsed: (list: string) => t("conversationFlow.timeline.permissionsUsed", { list }),
      noteColon: (text: string) => t("conversationFlow.timeline.noteColon", { text }),
      pactEvidenceNote: t("conversationFlow.timeline.pactEvidenceNote"),
      approvalGranted: t("conversationFlow.timeline.approvalGranted"),
      approvalDenied: t("conversationFlow.timeline.approvalDenied"),
      foundBusinessAgent: (name: string, notSupported: boolean) =>
        notSupported
          ? t("conversationFlow.timeline.foundBusinessAgent.unsupported", { name })
          : t("conversationFlow.timeline.foundBusinessAgent.supported", { name }),
      waitingForSignIn: (business: string) =>
        t("conversationFlow.timeline.waitingForSignIn", { business }),
      businessSignInState: (state: string) =>
        t("conversationFlow.timeline.businessSignInState", { state }),
      messageSentToBusiness: t("conversationFlow.timeline.messageSentToBusiness"),
      businessAskedPermissions: t("conversationFlow.timeline.businessAskedPermissions"),
      businessOutcomeUnknown: t("conversationFlow.timeline.businessOutcomeUnknown"),
      businessRequestNotSent: (reason: string) =>
        t("conversationFlow.timeline.businessRequestNotSent", { reason }),
      verifiedBusinessReceipt: t("conversationFlow.timeline.verifiedBusinessReceipt"),
      businessEvidenceNeedsReview: (issue: string) =>
        t("conversationFlow.timeline.businessEvidenceNeedsReview", { issue }),
      askedForYourInput: t("conversationFlow.timeline.askedForYourInput"),
      youAnswered: t("conversationFlow.timeline.youAnswered"),
      youDismissed: t("conversationFlow.timeline.youDismissed"),
      verificationRequiresUserAction: t("conversationFlow.timeline.verificationRequiresUserAction"),
      attemptSuffix: (attempt: number) => t("conversationFlow.timeline.attemptSuffix", { attempt }),
      attemptOfSuffix: (attempt: number, max: number) =>
        t("conversationFlow.timeline.attemptOfSuffix", { attempt, max }),
      theBusinessFallback: t("conversationFlow.timeline.theBusinessFallback"),
      businessFallback: t("conversationFlow.timeline.businessFallback"),
      finishedFallback: t("conversationFlow.timeline.finishedFallback"),
      blockedFallback: t("conversationFlow.timeline.blockedFallback"),
      issueFallback: t("conversationFlow.timeline.issueFallback"),
      couldNotCreateLabel: (label: string) =>
        t("conversationFlow.timeline.couldNotCreateLabel", { label }),
      labelFailed: (label: string) => t("conversationFlow.timeline.labelFailed", { label }),
      labelFinished: (label: string) => t("conversationFlow.timeline.labelFinished", { label }),
      couldntMessageRecipient: (recipient: string) =>
        t("conversationFlow.timeline.couldntMessageRecipient", { recipient }),
      messagedRecipient: (recipient: string) =>
        t("conversationFlow.timeline.messagedRecipient", { recipient }),
      startedFollowUpFor: (recipient: string) =>
        t("conversationFlow.timeline.startedFollowUpFor", { recipient }),
      queuedFollowUpFor: (recipient: string) =>
        t("conversationFlow.timeline.queuedFollowUpFor", { recipient }),
      theAgentFallback: t("conversationFlow.timeline.theAgentFallback"),
      anAgentFallback: t("conversationFlow.timeline.anAgentFallback"),
      directorySuffix: t("conversationFlow.timeline.directorySuffix"),
      screenshotSuffix: t("conversationFlow.timeline.screenshotSuffix"),
      copySuffix: t("conversationFlow.timeline.copySuffix"),
      linesAndSizeSuffix: (lines: number, size: string) =>
        t("conversationFlow.timeline.linesAndSizeSuffix", { lines, size }),
      updatedColon: t("conversationFlow.timeline.updatedColon"),
      netLinesPositive: (count: number) =>
        t("conversationFlow.timeline.netLinesPositive", { count }),
      netLinesNegative: (count: number) =>
        t("conversationFlow.timeline.netLinesNegative", { count }),
      editsSuffix: (replacements: number, net: string) => {
        if (replacements === 1)
          return t("conversationFlow.timeline.editsSuffix.one", { net, replacements });
        if (replacements > 1)
          return t("conversationFlow.timeline.editsSuffix.many", { net, replacements });
        return t("conversationFlow.timeline.editsSuffix.other", { net, replacements });
      },
      annotationAnchorFallback: t("conversationFlow.timeline.annotationAnchorFallback"),
      changedWord: t("conversationFlow.timeline.changedWord"),
      addressedWord: t("conversationFlow.timeline.addressedWord"),
      undidTurnChanges: t("conversationFlow.timeline.undidTurnChanges"),
      fileFilesCount: (count: number) =>
        count === 1
          ? t("conversationFlow.timeline.fileFilesCount.one", { count })
          : t("conversationFlow.timeline.fileFilesCount.many", { count }),
      undidChangeTo: t("conversationFlow.timeline.undidChangeTo"),
      theFileFallback: t("conversationFlow.timeline.theFileFallback"),
      artifactFallback: t("conversationFlow.timeline.artifactFallback"),
      createdArtifact: (type: string) => t("conversationFlow.timeline.createdArtifact", { type }),
      diagramFallback: t("conversationFlow.timeline.diagramFallback"),
      diagramColon: t("conversationFlow.timeline.diagramColon"),
      messageToBusiness: (outcome: string) =>
        t("conversationFlow.timeline.messageToBusiness", { outcome }),
      sentFallback: t("conversationFlow.timeline.sentFallback"),
      logFallback: t("conversationFlow.timeline.logFallback"),
    },
    toolLabels: {
      runningTool: t("conversationFlow.toolLabels.runningTool"),
      toolCall: t("conversationFlow.toolLabels.toolCall"),
      toolFailedFallback: t("conversationFlow.toolLabels.toolFailedFallback"),
      readingSkill: t("conversationFlow.toolLabels.readingSkill"),
      skillLabel: (name: string) =>
        /\bskill$/i.test(name) ? name : t("conversationFlow.toolLabels.skillLabel", { name }),
      skillFallback: t("conversationFlow.toolLabels.skillFallback"),
      readingSkillLabel: (skillLabel: string) =>
        t("conversationFlow.toolLabels.readingSkillLabel", { skillLabel }),
      readSkillLabel: (skillLabel: string) =>
        t("conversationFlow.toolLabels.readSkillLabel", { skillLabel }),
      listMore: (joined: string, extra: number) =>
        t("conversationFlow.toolLabels.listMore", { extra, joined }),
      browserName: (toolName: string) =>
        t(browserLabelKeys[toolName] ?? "conversationFlow.toolLabels.browserName.fallback"),
      browserNavigateDetail: (detail: string) =>
        t("conversationFlow.toolLabels.browserNavigateDetail", { detail }),
      browserNavigateResultDetail: (detail: string) =>
        t("conversationFlow.toolLabels.browserNavigateResultDetail", { detail }),
      browserGetTextDetail: (detail: string) =>
        t("conversationFlow.toolLabels.browserGetTextDetail", { detail }),
      browserClickDetail: (detail: string) =>
        t("conversationFlow.toolLabels.browserClickDetail", { detail }),
      browserTypeDetail: (detail: string) =>
        t("conversationFlow.toolLabels.browserTypeDetail", { detail }),
      browserActionFailed: t("conversationFlow.toolLabels.browserActionFailed"),
      savingEmailDraft: t("conversationFlow.toolLabels.savingEmailDraft"),
      sendingEmail: t("conversationFlow.toolLabels.sendingEmail"),
      sendingMessage: t("conversationFlow.toolLabels.sendingMessage"),
      creatingCalendarEvent: t("conversationFlow.toolLabels.creatingCalendarEvent"),
      updatingRecord: t("conversationFlow.toolLabels.updatingRecord"),
      creatingRecord: t("conversationFlow.toolLabels.creatingRecord"),
      fetchWebPage: t("conversationFlow.toolLabels.fetchWebPage"),
      fetchingUrl: (host: string) => t("conversationFlow.toolLabels.fetchingUrl", { host }),
      searchingWeb: t("conversationFlow.toolLabels.searchingWeb"),
      readingFile: t("conversationFlow.toolLabels.readingFile"),
      listingFolder: t("conversationFlow.toolLabels.listingFolder"),
      findingFiles: t("conversationFlow.toolLabels.findingFiles"),
      searchingInFiles: t("conversationFlow.toolLabels.searchingInFiles"),
      searchingCodebase: t("conversationFlow.toolLabels.searchingCodebase"),
      writingFile: t("conversationFlow.toolLabels.writingFile"),
      editingFile: t("conversationFlow.toolLabels.editingFile"),
      runningCommand: t("conversationFlow.toolLabels.runningCommand"),
      checkingTaskHistory: t("conversationFlow.toolLabels.checkingTaskHistory"),
      recallingTask: t("conversationFlow.toolLabels.recallingTask"),
      readingMoreResult: t("conversationFlow.toolLabels.readingMoreResult"),
      usingTool: (name: string) => t("conversationFlow.toolLabels.usingTool", { name }),
      webSearchVia: (provider: string) =>
        t("conversationFlow.toolLabels.webSearchVia", { provider }),
      webSearchQuery: (via: string, query: string) =>
        t("conversationFlow.toolLabels.webSearchQuery", { query, via }),
      webSearchNoQuery: (via: string) => t("conversationFlow.toolLabels.webSearchNoQuery", { via }),
      readFileBase: (base: string) => t("conversationFlow.toolLabels.readFileBase", { base }),
      readFileBasePast: (base: string) =>
        t("conversationFlow.toolLabels.readFileBasePast", { base }),
      readFile: t("conversationFlow.toolLabels.readFile"),
      readFilePast: t("conversationFlow.toolLabels.readFilePast"),
      readFilesColon: (detail: string) =>
        t("conversationFlow.toolLabels.readFilesColon", { detail }),
      readFilesColonPast: (detail: string) =>
        t("conversationFlow.toolLabels.readFilesColonPast", { detail }),
      readFilesIn: (path: string) => t("conversationFlow.toolLabels.readFilesIn", { path }),
      readFiles: t("conversationFlow.toolLabels.readFiles"),
      readFilesPast: t("conversationFlow.toolLabels.readFilesPast"),
      readNSkills: (count: number) => t("conversationFlow.toolLabels.readNSkills", { count }),
      searchInFilesColon: (pattern: string) =>
        t("conversationFlow.toolLabels.searchInFilesColon", { pattern }),
      searchInFiles: t("conversationFlow.toolLabels.searchInFiles"),
      searchedInFiles: t("conversationFlow.toolLabels.searchedInFiles"),
      searchedInFilesColon: (pattern: string) =>
        t("conversationFlow.toolLabels.searchedInFilesColon", { pattern }),
      searchFilesColon: (query: string) =>
        t("conversationFlow.toolLabels.searchFilesColon", { query }),
      searchFiles: t("conversationFlow.toolLabels.searchFiles"),
      searchedFiles: t("conversationFlow.toolLabels.searchedFiles"),
      searchedFilesColon: (query: string) =>
        t("conversationFlow.toolLabels.searchedFilesColon", { query }),
      runColon: (command: string) => t("conversationFlow.toolLabels.runColon", { command }),
      runCommand: t("conversationFlow.toolLabels.runCommand"),
      ranCommand: t("conversationFlow.toolLabels.ranCommand"),
      writeBase: (base: string) => t("conversationFlow.toolLabels.writeBase", { base }),
      writeFile: t("conversationFlow.toolLabels.writeFile"),
      wroteFile: t("conversationFlow.toolLabels.wroteFile"),
      editBase: (base: string) => t("conversationFlow.toolLabels.editBase", { base }),
      editFile: t("conversationFlow.toolLabels.editFile"),
      editedFile: t("conversationFlow.toolLabels.editedFile"),
      findFilesColon: (pattern: string) =>
        t("conversationFlow.toolLabels.findFilesColon", { pattern }),
      findFiles: t("conversationFlow.toolLabels.findFiles"),
      matchedFiles: t("conversationFlow.toolLabels.matchedFiles"),
      fetchedBit: (bit: string) => t("conversationFlow.toolLabels.fetchedBit", { bit }),
      fetchedPage: t("conversationFlow.toolLabels.fetchedPage"),
      fetchFailed: t("conversationFlow.toolLabels.fetchFailed"),
      searchedWebQuery: (via: string, query: string) =>
        t("conversationFlow.toolLabels.searchedWebQuery", { query, via }),
      searchCompleteVia: (via: string) =>
        t("conversationFlow.toolLabels.searchCompleteVia", { via }),
      searchedWeb: t("conversationFlow.toolLabels.searchedWeb"),
      searchFailed: t("conversationFlow.toolLabels.searchFailed"),
      skillReadFailed: t("conversationFlow.toolLabels.skillReadFailed"),
      readSkill: t("conversationFlow.toolLabels.readSkill"),
      searchComplete: t("conversationFlow.toolLabels.searchComplete"),
      runningFailed: (label: string) =>
        t("conversationFlow.toolLabels.runningFailed", {
          label: language === "es-ES" ? label.charAt(0).toLowerCase() + label.slice(1) : label,
        }),
      savedEmailDraft: t("conversationFlow.toolLabels.savedEmailDraft"),
      sentEmail: t("conversationFlow.toolLabels.sentEmail"),
      sentMessage: t("conversationFlow.toolLabels.sentMessage"),
      createdCalendarEvent: t("conversationFlow.toolLabels.createdCalendarEvent"),
      updatedRecord: t("conversationFlow.toolLabels.updatedRecord"),
      createdRecord: t("conversationFlow.toolLabels.createdRecord"),
      loadedTaskHistory: t("conversationFlow.toolLabels.loadedTaskHistory"),
      recalledTask: t("conversationFlow.toolLabels.recalledTask"),
      readMoreResultPast: t("conversationFlow.toolLabels.readMoreResultPast"),
      toolDone: (name: string) => t("conversationFlow.toolLabels.toolDone", { name }),
      matchesSuffix: (count: number) =>
        count === 1
          ? t("conversationFlow.toolLabels.matchesSuffix.one", { count })
          : t("conversationFlow.toolLabels.matchesSuffix.many", { count }),
      filesSuffix: (count: number) =>
        count === 1
          ? t("conversationFlow.toolLabels.filesSuffix.one", { count })
          : t("conversationFlow.toolLabels.filesSuffix.many", { count }),
      linesSuffix: (lines: number) => t("conversationFlow.toolLabels.linesSuffix", { lines }),
      exitSuffix: (code: number) => t("conversationFlow.toolLabels.exitSuffix", { code }),
      outcomeUnknown: (label: string) => t("conversationFlow.toolLabels.outcomeUnknown", { label }),
      runningTasksParallel: t("conversationFlow.toolLabels.runningTasksParallel"),
    },
    activityLabels: {
      waitingForApproval: t("conversationFlow.activityLabels.waitingForApproval"),
      waitingForInputLabel: t("conversationFlow.activityLabels.waitingForInputLabel"),
      verificationPassed: t("conversationFlow.activityLabels.verificationPassed"),
      verificationFailed: t("conversationFlow.activityLabels.verificationFailed"),
      verificationInProgress: t("conversationFlow.activityLabels.verificationInProgress"),
      verificationNeedsInput: t("conversationFlow.activityLabels.verificationNeedsInput"),
      checkingResults: t("conversationFlow.activityLabels.checkingResults"),
      activityFailed: t("conversationFlow.activityLabels.activityFailed"),
      activityFailedLabel: t("conversationFlow.activityLabels.activityFailedLabel"),
      working: t("conversationFlow.activityLabels.working"),
      waiting: t("conversationFlow.activityLabels.waiting"),
      activityComplete: t("conversationFlow.activityLabels.activityComplete"),
      approvalRequired: t("conversationFlow.activityLabels.approvalRequired"),
      yourResponseRequired: t("conversationFlow.activityLabels.yourResponseRequired"),
      failed: t("conversationFlow.activityLabels.failed"),
      cancelled: t("conversationFlow.activityLabels.cancelled"),
      paused: t("conversationFlow.activityLabels.paused"),
      blocked: t("conversationFlow.activityLabels.blocked"),
      completed: t("conversationFlow.activityLabels.completed"),
      stepOrdinal: (index: number, total: number) =>
        t("conversationFlow.activityLabels.stepOrdinal", { index, total }),
      providerRateLimited: t("conversationFlow.activityLabels.providerRateLimited"),
      providerOverloaded: t("conversationFlow.activityLabels.providerOverloaded"),
      providerNotResponding: t("conversationFlow.activityLabels.providerNotResponding"),
      retryingAttempt: (problem: string, attempt: number, max: number) =>
        t("conversationFlow.activityLabels.retryingAttempt", { attempt, max, problem }),
      retrying: (problem: string) => t("conversationFlow.activityLabels.retrying", { problem }),
      providerErrorRetry: (seconds: string, attempt: string, max: string) =>
        t("conversationFlow.activityLabels.providerErrorRetry", { attempt, max, seconds }),
    },
    actionBlock: {
      usedBrowser: t("conversationFlow.actionBlock.usedBrowser"),
      createdAndEditedFiles: t("conversationFlow.actionBlock.createdAndEditedFiles"),
      createdAFile: t("conversationFlow.actionBlock.createdAFile"),
      createdFiles: t("conversationFlow.actionBlock.createdFiles"),
      editedAFile: t("conversationFlow.actionBlock.editedAFile"),
      editedFiles: t("conversationFlow.actionBlock.editedFiles"),
      readFilesPhrase: t("conversationFlow.actionBlock.readFilesPhrase"),
      ranACommand: t("conversationFlow.actionBlock.ranACommand"),
      ranCommands: t("conversationFlow.actionBlock.ranCommands"),
      searchedWebPhrase: t("conversationFlow.actionBlock.searchedWebPhrase"),
      fetchedAPage: t("conversationFlow.actionBlock.fetchedAPage"),
      fetchedPages: t("conversationFlow.actionBlock.fetchedPages"),
      madeAWebRequest: t("conversationFlow.actionBlock.madeAWebRequest"),
      madeWebRequests: t("conversationFlow.actionBlock.madeWebRequests"),
      calledTools: t("conversationFlow.actionBlock.calledTools"),
      worked: t("conversationFlow.actionBlock.worked"),
      approvedRequestsEllipsis: t("conversationFlow.actionBlock.approvedRequestsEllipsis"),
      exploringFilesEllipsis: t("conversationFlow.actionBlock.exploringFilesEllipsis"),
      readingFilesEllipsis: t("conversationFlow.actionBlock.readingFilesEllipsis"),
      searchingCodebaseEllipsis: t("conversationFlow.actionBlock.searchingCodebaseEllipsis"),
      gatheringWebEllipsis: t("conversationFlow.actionBlock.gatheringWebEllipsis"),
      creatingFilesEllipsis: t("conversationFlow.actionBlock.creatingFilesEllipsis"),
      editingFilesEllipsis: t("conversationFlow.actionBlock.editingFilesEllipsis"),
      runningCommandsEllipsis: t("conversationFlow.actionBlock.runningCommandsEllipsis"),
      workingEllipsis: t("conversationFlow.actionBlock.workingEllipsis"),
      approvedRequests: (count: number) =>
        count === 1
          ? t("conversationFlow.actionBlock.approvedRequests.one", { count })
          : t("conversationFlow.actionBlock.approvedRequests.many", { count }),
      createdEditedFiles: (created: number, edited: number) =>
        created === 1
          ? edited === 1
            ? t("conversationFlow.actionBlock.createdEditedFiles.createdOne.editedOne", {
                created,
                edited,
              })
            : t("conversationFlow.actionBlock.createdEditedFiles.createdOne.editedMany", {
                created,
                edited,
              })
          : edited === 1
            ? t("conversationFlow.actionBlock.createdEditedFiles.createdMany.editedOne", {
                created,
                edited,
              })
            : t("conversationFlow.actionBlock.createdEditedFiles.createdMany.editedMany", {
                created,
                edited,
              }),
      createdFilesCount: (count: number) =>
        count === 1
          ? t("conversationFlow.actionBlock.createdFilesCount.one", { count })
          : t("conversationFlow.actionBlock.createdFilesCount.many", { count }),
      editedFilesCount: (count: number) =>
        count === 1
          ? t("conversationFlow.actionBlock.editedFilesCount.one", { count })
          : t("conversationFlow.actionBlock.editedFilesCount.many", { count }),
      exploredFilesSearches: (files: number, searches: number) =>
        files === 1
          ? searches === 1
            ? t("conversationFlow.actionBlock.exploredFilesSearches.filesOne.searchesOne", {
                files,
                searches,
              })
            : t("conversationFlow.actionBlock.exploredFilesSearches.filesOne.searchesMany", {
                files,
                searches,
              })
          : searches === 1
            ? t("conversationFlow.actionBlock.exploredFilesSearches.filesMany.searchesOne", {
                files,
                searches,
              })
            : t("conversationFlow.actionBlock.exploredFilesSearches.filesMany.searchesMany", {
                files,
                searches,
              }),
      exploredFiles: (count: number) =>
        count === 1
          ? t("conversationFlow.actionBlock.exploredFiles.one", { count })
          : t("conversationFlow.actionBlock.exploredFiles.many", { count }),
      searchedTimes: (count: number) =>
        count === 1
          ? t("conversationFlow.actionBlock.searchedTimes.one", { count })
          : t("conversationFlow.actionBlock.searchedTimes.many", { count }),
      webLookups: (count: number) =>
        count === 1
          ? t("conversationFlow.actionBlock.webLookups.one", { count })
          : t("conversationFlow.actionBlock.webLookups.many", { count }),
      ranCommandsCount: (count: number, capitalized: boolean) =>
        capitalized
          ? count === 1
            ? t("conversationFlow.actionBlock.ranCommandsCount.capitalized.one", { count })
            : t("conversationFlow.actionBlock.ranCommandsCount.capitalized.many", { count })
          : count === 1
            ? t("conversationFlow.actionBlock.ranCommandsCount.lowercase.one", { count })
            : t("conversationFlow.actionBlock.ranCommandsCount.lowercase.many", { count }),
      stepsCount: (count: number) =>
        count === 1
          ? t("conversationFlow.actionBlock.stepsCount.one", { count })
          : t("conversationFlow.actionBlock.stepsCount.many", { count }),
      actionsCount: (count: number) =>
        count === 1
          ? t("conversationFlow.actionBlock.actionsCount.one", { count })
          : t("conversationFlow.actionBlock.actionsCount.many", { count }),
      lowerFirst: (label: string) => label.charAt(0).toLowerCase() + label.slice(1),
      upperFirst: (phrase: string) => phrase.charAt(0).toUpperCase() + phrase.slice(1),
    },
  };
}

export const conversationFlowCopy = {
  en: conversationFlowText(createTranslator("en"), "en"),
  "es-ES": conversationFlowText(createTranslator("es-ES"), "es-ES"),
};

/** Localized mirror of TURN_FILE_UNDO_BLOCK_TEXT; shared stays untouched. */
export function getTurnFileUndoBlockText(
  block: TurnFileUndoBlock,
  language: SupportedLanguage = "en",
): string {
  return conversationFlowCopy[language].turnOutputs.undoBlockText[block];
}

function formatKeepCurrentTime(time: string): string {
  const [hours, minutes] = (isValidKeepCurrentTime(time) ? time : DEFAULT_KEEP_CURRENT_TIME).split(
    ":",
  );
  return `${Number(hours)}:${minutes}`;
}

/** Localized mirror of shared describeKeepCurrentEvery; shared stays untouched. */
export function describeKeepCurrentEveryLocalized(
  settings: Pick<KeepCurrentSettings, "every" | "time">,
  language: SupportedLanguage = "en",
): string {
  const copy = conversationFlowCopy[language].turnOutputs;
  switch (settings.every) {
    case "hourly":
      return copy.keepEveryHourly;
    case "daily":
      return copy.keepEveryDaily(formatKeepCurrentTime(settings.time));
    case "weekdays":
      return copy.keepEveryWeekdays(formatKeepCurrentTime(settings.time));
    case "weekly":
      return copy.keepEveryWeekly(formatKeepCurrentTime(settings.time));
  }
}

/**
 * Stage labels that read as work in progress, per language. Used by the status strip to
 * avoid stacking a running-sounding label next to "Paused"/"Cancelled". The Spanish set
 * mirrors the English one; activity labels written as "-ing" verbs are detected with a
 * per-language pattern (English -ing, Spanish -ando/-iendo/-yendo gerunds).
 */
function inProgressStageLabels(t: Translator): ReadonlySet<string> {
  return new Set([
    t("conversationFlow.activityLabels.working"),
    t("conversationFlow.timeline.stageDiscover"),
    t("conversationFlow.timeline.stageBuild"),
    t("conversationFlow.timeline.stageVerify"),
    t("conversationFlow.timeline.stageFix"),
    t("conversationFlow.timeline.stageDeliver"),
  ]);
}

const IN_PROGRESS_STAGE_LABELS: Record<SupportedLanguage, ReadonlySet<string>> = {
  en: inProgressStageLabels(createTranslator("en")),
  "es-ES": inProgressStageLabels(createTranslator("es-ES")),
};

const IN_PROGRESS_VERB_PATTERN: Record<SupportedLanguage, RegExp> = {
  en: /^[A-Za-z]+ing\b/,
  "es-ES": /^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+(?:ando|iendo|yendo)\b/i,
};

/** Whether an activity label reads as still running, in the given language. */
export function readsAsInProgressLabel(label: string, language: SupportedLanguage = "en"): boolean {
  return (
    IN_PROGRESS_STAGE_LABELS[language].has(label) || IN_PROGRESS_VERB_PATTERN[language].test(label)
  );
}
