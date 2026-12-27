import { createTranslator, type Translator } from "./catalog";

/**
 * Copy for the small conversation and composer child components rendered by MainContent:
 * attachment tiles, the temporary-session badge, the catch-up banner, the selection-reply
 * popover, the work-mode picker, the context meter, turn bookmarks, bot history, reply
 * versions, approval receipts, annotation undo, the reasoning panel, the goal evidence
 * panel and the save-as-skill and diagnostics dialogs. English stays verbatim; es-ES
 * mirrors every key. Agent-authored content, file names and external error text shown
 * literally are deliberately absent.
 */

function conversationPanelText(t: Translator) {
  return {
    attachmentTile: {
      remove: t("conversationPanel.attachmentTile.remove"),
      removeNamed: (name: string) => t("conversationPanel.attachmentTile.removeNamed", { name }),
      previewNamed: (name: string) => t("conversationPanel.attachmentTile.previewNamed", { name }),
    },
    temporaryBadge: {
      text: t("conversationPanel.temporaryBadge.text"),
    },
    catchUp: {
      text: (count: number) =>
        count === 1
          ? t("conversationPanel.catchUp.text.one")
          : t("conversationPanel.catchUp.text.many", { count }),
      jumpToFirst: t("conversationPanel.catchUp.jumpToFirst"),
      dismiss: t("conversationPanel.catchUp.dismiss"),
    },
    selectionReply: {
      dialogLabel: (agentName: string) =>
        t("conversationPanel.selectionReply.dialogLabel", { agentName }),
      replyTo: (agentName: string) => t("conversationPanel.selectionReply.replyTo", { agentName }),
      send: t("conversationPanel.selectionReply.send"),
      sendFailed: t("conversationPanel.selectionReply.sendFailed"),
    },
    modePicker: {
      ask: t("conversationPanel.modePicker.ask"),
      plan: t("conversationPanel.modePicker.plan"),
      do: t("conversationPanel.modePicker.do"),
      appliesToNextMessage: t("conversationPanel.modePicker.appliesToNextMessage"),
      workMode: t("conversationPanel.modePicker.workMode"),
      doTitle: t("conversationPanel.modePicker.doTitle"),
      askTitle: t("conversationPanel.modePicker.askTitle"),
      planTitle: t("conversationPanel.modePicker.planTitle"),
    },
    contextMeter: {
      label: (percent: number, promptTokens: string, windowTokens: string) =>
        t("conversationPanel.contextMeter.label", { percent, promptTokens, windowTokens }),
    },
    bookmark: {
      remove: t("conversationPanel.bookmark.remove"),
      add: t("conversationPanel.bookmark.add"),
    },
    botEarlier: {
      earlierMessages: (botName: string) =>
        t("conversationPanel.botEarlier.earlierMessages", { botName }),
      start: t("conversationPanel.botEarlier.start"),
      loading: t("conversationPanel.botEarlier.loading"),
      loadError: t("conversationPanel.botEarlier.loadError"),
      loadErrorFallback: t("conversationPanel.botEarlier.loadErrorFallback"),
      retry: t("conversationPanel.botEarlier.retry"),
    },
    replyVersions: {
      retry: t("conversationPanel.replyVersions.retry"),
      askForChange: t("conversationPanel.replyVersions.askForChange"),
      askForChangePlaceholder: t("conversationPanel.replyVersions.askForChangePlaceholder"),
      sendFailed: t("conversationPanel.replyVersions.sendFailed"),
      groupLabel: t("conversationPanel.replyVersions.groupLabel"),
      previousVersion: t("conversationPanel.replyVersions.previousVersion"),
      nextVersion: t("conversationPanel.replyVersions.nextVersion"),
      retried: (label: string) => t("conversationPanel.replyVersions.retried", { label }),
      earlierVersionNote: t("conversationPanel.replyVersions.earlierVersionNote"),
      choiceLabels: {
        again: t("conversationPanel.replyVersions.choiceLabels.again"),
        shorter: t("conversationPanel.replyVersions.choiceLabels.shorter"),
        longer: t("conversationPanel.replyVersions.choiceLabels.longer"),
      },
    },
    approvalReceipt: {
      youReplied: t("conversationPanel.approvalReceipt.youReplied"),
    },
    annotationUndo: {
      undone: t("conversationPanel.annotationUndo.undone"),
      failed: t("conversationPanel.annotationUndo.failed"),
      undoing: t("conversationPanel.annotationUndo.undoing"),
      undo: t("conversationPanel.annotationUndo.undo"),
    },
    reasoning: {
      title: t("conversationPanel.reasoning.title"),
      thinking: t("conversationPanel.reasoning.thinking"),
      jumpToLatest: t("conversationPanel.reasoning.jumpToLatest"),
    },
    goalEvidence: {
      goalPrefix: t("conversationPanel.goalEvidence.goalPrefix"),
      checksPassed: (passed: number, total: number) =>
        t("conversationPanel.goalEvidence.checksPassed", { passed, total }),
      addChecks: t("conversationPanel.goalEvidence.addChecks"),
      passed: t("conversationPanel.goalEvidence.passed"),
      unmet: t("conversationPanel.goalEvidence.unmet"),
      pending: t("conversationPanel.goalEvidence.pending"),
      operation: t("conversationPanel.goalEvidence.operation"),
      usePrefix: t("conversationPanel.goalEvidence.usePrefix"),
      replaceChecks: t("conversationPanel.goalEvidence.replaceChecks"),
      toContinue: t("conversationPanel.goalEvidence.toContinue"),
    },
    saveSkill: {
      title: t("conversationPanel.saveSkill.title"),
      preparing: t("conversationPanel.saveSkill.preparing"),
      close: t("conversationPanel.saveSkill.close"),
      workspace: t("conversationPanel.saveSkill.workspace"),
      reviewSteps: t("conversationPanel.saveSkill.reviewSteps"),
      name: t("conversationPanel.saveSkill.name"),
      description: t("conversationPanel.saveSkill.description"),
      instructions: t("conversationPanel.saveSkill.instructions"),
      versionHistory: (version: number) =>
        t("conversationPanel.saveSkill.versionHistory", { version }),
      restored: (version: number) => t("conversationPanel.saveSkill.restored", { version }),
      versionPreview: (version: number) =>
        t("conversationPanel.saveSkill.versionPreview", { version }),
      sourceTask: t("conversationPanel.saveSkill.sourceTask"),
      approveRestoring: (version: number) =>
        t("conversationPanel.saveSkill.approveRestoring", { version }),
      done: t("conversationPanel.saveSkill.done"),
      cancel: t("conversationPanel.saveSkill.cancel"),
      saving: t("conversationPanel.saveSkill.saving"),
      approveNewVersion: t("conversationPanel.saveSkill.approveNewVersion"),
      approveAndSave: t("conversationPanel.saveSkill.approveAndSave"),
      loadFailed: t("conversationPanel.saveSkill.loadFailed"),
      saveFailed: t("conversationPanel.saveSkill.saveFailed"),
    },
    diagnostics: {
      title: t("conversationPanel.diagnostics.title"),
      message: t("conversationPanel.diagnostics.message"),
      reportLabel: t("conversationPanel.diagnostics.reportLabel"),
      close: t("conversationPanel.diagnostics.close"),
      copy: t("conversationPanel.diagnostics.copy"),
      reportIssue: t("conversationPanel.diagnostics.reportIssue"),
      copyFailed: t("conversationPanel.diagnostics.copyFailed"),
      copied: t("conversationPanel.diagnostics.copied"),
      copiedPaste: t("conversationPanel.diagnostics.copiedPaste"),
      copiedNoBrowser: t("conversationPanel.diagnostics.copiedNoBrowser"),
    },
    messageUi: {
      attachedImages: (count: number) =>
        count === 1
          ? t("conversationPanel.messageUi.attachedImages.one", { count })
          : t("conversationPanel.messageUi.attachedImages.many", { count }),
      imageFallback: (index: number) => t("conversationPanel.messageUi.imageFallback", { index }),
      copyMessage: t("conversationPanel.messageUi.copyMessage"),
      copied: t("conversationPanel.messageUi.copied"),
      quoteMessage: t("conversationPanel.messageUi.quoteMessage"),
      forkMessage: t("conversationPanel.messageUi.forkMessage"),
      showMore: t("conversationPanel.messageUi.showMore"),
      showLess: t("conversationPanel.messageUi.showLess"),
      stopSpeaking: t("conversationPanel.messageUi.stopSpeaking"),
      loading: t("conversationPanel.messageUi.loading"),
      readAloud: t("conversationPanel.messageUi.readAloud"),
    },
  };
}

export const conversationPanelCopy = {
  en: conversationPanelText(createTranslator("en")),
  "es-ES": conversationPanelText(createTranslator("es-ES")),
};
