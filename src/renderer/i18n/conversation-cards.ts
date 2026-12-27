import { createTranslator, type Translator } from "./catalog";

/**
 * Copy for the input-request cards rendered inside the composer: the structured question
 * card, the protected-credential card, the connector sign-in card, the calendar action card
 * and the approval draft review. English stays verbatim; es-ES mirrors every key.
 *
 * Deliberately absent (coupling or content, documented in the lote findings):
 * - Agent-authored question text, option labels and descriptions, preview labels and text,
 *   file references, paths, hashes and grant targets are content and stay as delivered.
 * - Matches on payload labels ("deny once"/"allow once", preview label "Command") and the
 *   answer payloads (optionLabel/otherText) are protocol, not display text.
 * - actionCardButtonLabel, actionCardReceipt, actionCardProviderLabel and
 *   formatActionCardWhen come from shared/approval-action-card.ts and are shown literally.
 * - The connector card's question text comes from shared/connector-connect.ts and is shown
 *   literally; only the component's own fallback is localized.
 * - «Deny» / «Allow once» inside two notes quote the payload option labels, which stay
 *   English, so the Spanish text quotes them verbatim.
 */

function conversationCardText(t: Translator) {
  return {
    inputPrompt: {
      inputNeeded: t("conversationCard.inputPrompt.inputNeeded"),
      previewNote: (formattedCount: string) =>
        t("conversationCard.inputPrompt.previewNote", { formattedCount }),
      typeYourAnswer: t("conversationCard.inputPrompt.typeYourAnswer"),
      yourAnswer: t("conversationCard.inputPrompt.yourAnswer"),
      shellCommand: t("conversationCard.inputPrompt.shellCommand"),
      mayUseNetwork: t("conversationCard.inputPrompt.mayUseNetwork"),
      keepsRunning: t("conversationCard.inputPrompt.keepsRunning"),
      scope: t("conversationCard.inputPrompt.scope"),
      replyInstead: t("conversationCard.inputPrompt.replyInstead"),
      back: t("conversationCard.inputPrompt.back"),
      send: t("conversationCard.inputPrompt.send"),
      hideDetails: t("conversationCard.inputPrompt.hideDetails"),
      details: t("conversationCard.inputPrompt.details"),
      suggestChange: t("conversationCard.inputPrompt.suggestChange"),
      questionFallback: t("conversationCard.inputPrompt.questionFallback"),
      questionOf: (index: number, count: number) =>
        t("conversationCard.inputPrompt.questionOf", { count, index }),
      other: t("conversationCard.inputPrompt.other"),
      typeCustomResponse: t("conversationCard.inputPrompt.typeCustomResponse"),
      chooseHint: t("conversationCard.inputPrompt.chooseHint"),
      submitHint: t("conversationCard.inputPrompt.submitHint"),
      nextHint: t("conversationCard.inputPrompt.nextHint"),
      dismissHint: t("conversationCard.inputPrompt.dismissHint"),
      dismiss: t("conversationCard.inputPrompt.dismiss"),
      submit: t("conversationCard.inputPrompt.submit"),
      next: t("conversationCard.inputPrompt.next"),
    },
    credentialCard: {
      regionAria: t("conversationCard.credentialCard.regionAria"),
      header: t("conversationCard.credentialCard.header"),
      titlePrefix: t("conversationCard.credentialCard.titlePrefix"),
      hint: (name: string, singleSite: boolean) =>
        singleSite
          ? t("conversationCard.credentialCard.hint.singleSite", { name })
          : t("conversationCard.credentialCard.hint.multipleSites", { name }),
      inputAria: (name: string) => t("conversationCard.credentialCard.inputAria", { name }),
      placeholder: t("conversationCard.credentialCard.placeholder"),
      desktopHint: t("conversationCard.credentialCard.desktopHint"),
      saveFailed: t("conversationCard.credentialCard.saveFailed"),
      notNow: t("conversationCard.credentialCard.notNow"),
      saving: t("conversationCard.credentialCard.saving"),
      saved: t("conversationCard.credentialCard.saved"),
      save: t("conversationCard.credentialCard.save"),
    },
    connectorCard: {
      regionAria: t("conversationCard.connectorCard.regionAria"),
      header: t("conversationCard.connectorCard.header"),
      questionFallback: (serverName: string) =>
        t("conversationCard.connectorCard.questionFallback", { serverName }),
      hintSigningIn: t("conversationCard.connectorCard.hintSigningIn"),
      hintCancelled: t("conversationCard.connectorCard.hintCancelled"),
      hintSignInHere: (serverName: string) =>
        t("conversationCard.connectorCard.hintSignInHere", { serverName }),
      hintNative: (serverName: string) =>
        t("conversationCard.connectorCard.hintNative", { serverName }),
      hintMcp: (serverName: string) => t("conversationCard.connectorCard.hintMcp", { serverName }),
      signInFailed: t("conversationCard.connectorCard.signInFailed"),
      notNow: t("conversationCard.connectorCard.notNow"),
      openSettings: t("conversationCard.connectorCard.openSettings"),
      signingIn: t("conversationCard.connectorCard.signingIn"),
      signIn: t("conversationCard.connectorCard.signIn"),
    },
    approvalCard: {
      eyebrow: {
        create: t("conversationCard.approvalCard.eyebrow.create"),
        update: t("conversationCard.approvalCard.eyebrow.update"),
        delete: t("conversationCard.approvalCard.eyebrow.delete"),
      },
      attendeesAria: (count: number) =>
        count === 1
          ? t("conversationCard.approvalCard.attendeesAria.one", { count })
          : t("conversationCard.approvalCard.attendeesAria.many", { count }),
      moreAttendees: (count: number) => t("conversationCard.approvalCard.moreAttendees", { count }),
    },
    draftReview: {
      previewTruncated: t("conversationCard.draftReview.previewTruncated"),
      draftAria: t("conversationCard.draftReview.draftAria"),
      draftTitle: t("conversationCard.draftReview.draftTitle"),
      draftUnavailable: t("conversationCard.draftReview.draftUnavailable"),
      draftCaptured: t("conversationCard.draftReview.draftCaptured"),
      missingWhenRequested: t("conversationCard.draftReview.missingWhenRequested"),
      fileVersion: (sha: string) => t("conversationCard.draftReview.fileVersion", { sha }),
      loadingRevision: t("conversationCard.draftReview.loadingRevision"),
      previewUnavailable: t("conversationCard.draftReview.previewUnavailable"),
      responsibilityAria: t("conversationCard.draftReview.responsibilityAria"),
      responsibilityTitle: t("conversationCard.draftReview.responsibilityTitle"),
      reviewInvalid: t("conversationCard.draftReview.reviewInvalid"),
      grantNote: t("conversationCard.draftReview.grantNote"),
      notPermitted: t("conversationCard.draftReview.notPermitted"),
      mayOnlyWrite: (targets: string) =>
        t("conversationCard.draftReview.mayOnlyWrite", { targets }),
      noFiles: t("conversationCard.draftReview.noFiles"),
      targetLabel: t("conversationCard.draftReview.targetLabel"),
      contentSizeLabel: t("conversationCard.draftReview.contentSizeLabel"),
      exactContent: t("conversationCard.draftReview.exactContent"),
      fullContentAria: t("conversationCard.draftReview.fullContentAria"),
      loadingAria: t("conversationCard.draftReview.loadingAria"),
      loadingReview: t("conversationCard.draftReview.loadingReview"),
    },
  };
}

export const conversationCardCopy = {
  en: conversationCardText(createTranslator("en")),
  "es-ES": conversationCardText(createTranslator("es-ES")),
};
