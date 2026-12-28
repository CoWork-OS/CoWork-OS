import { sameDraftCheckout } from "../../../shared/draft-checkout";
import {
  selectedAgentMentions,
  type ComposerAgentMention,
  type ComposerDraft,
} from "../../../shared/composer-drafts";
import { connectorsOffField } from "../../../shared/connectors-off";
import { sameDraftModel, sameDraftProgram } from "../../../shared/draft-model";
import type { CreateTaskOptions } from "./main-content-types";

export interface SubmittedConnectorDraftMessage {
  text: string;
  attachmentRefIds: readonly (string | undefined)[];
  agentMentions?: readonly ComposerAgentMention[];
}

export async function readTaskConnectorSelection({
  workspaceId,
  currentDraft,
  readDraft,
  supported,
  isCurrentOwner,
  message,
}: {
  workspaceId: string;
  currentDraft: ComposerDraft | null;
  readDraft?: () => Promise<ComposerDraft | null>;
  supported: boolean;
  isCurrentOwner: () => boolean;
  message?: SubmittedConnectorDraftMessage;
}) {
  let draft = currentDraft;
  if (readDraft) {
    try {
      draft = await readDraft();
    } catch {
      throw new Error("Couldn’t load the draft’s connector choices. Try sending again.");
    }
  }
  if (
    !isCurrentOwner() ||
    (draft &&
      (draft.workspaceId !== workspaceId ||
        draft.remoteDeviceId ||
        draft.taskId ||
        draft.surface !== "main"))
  ) {
    throw new Error("The active draft changed. Try sending again.");
  }
  const connectorsOff = [...(draft?.connectorsOff ?? [])];
  if (message && draft && draft !== currentDraft) {
    const refIds = new Set(message.attachmentRefIds);
    // Two drafts can show the same text but authorize different roles, or none.
    const restored = selectedAgentMentions(draft.text, draft.mentions);
    const selected = message.agentMentions ?? [];
    if (
      draft.text !== message.text ||
      !sameDraftModel(currentDraft?.model, draft.model) ||
      !sameDraftProgram(currentDraft?.program, draft.program) ||
      !sameDraftCheckout(currentDraft?.checkout, draft.checkout) ||
      draft.attachments.some((item) => !refIds.has(item.refId)) ||
      restored.length !== selected.length ||
      restored.some(
        (role, index) =>
          role.id !== selected[index].id ||
          role.source !== selected[index].source ||
          role.label !== selected[index].label,
      )
    ) {
      throw new Error("Your draft changed while loading. Review it and send again.");
    }
  }
  if (connectorsOff.length && !supported) {
    throw new Error("Update the desktop host to use this draft’s connector choices.");
  }
  return { draft, connectorsOff, isCurrentOwner };
}

export function withTaskConnectorSelection(
  options: CreateTaskOptions | undefined,
  connectorsOff: readonly string[],
): CreateTaskOptions | undefined {
  if (!connectorsOff.length) return options;
  return {
    ...options,
    agentConfig: {
      ...options?.agentConfig,
      ...connectorsOffField(options?.agentConfig?.connectorsOff, connectorsOff),
    },
  };
}
