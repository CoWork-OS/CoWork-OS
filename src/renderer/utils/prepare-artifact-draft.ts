import {
  buildComposerDraftKey,
  composerDraftMatchesOwner,
  createEmptyComposerDraft,
  type ComposerDraftGetRequest,
  type DraftAttachmentRef,
} from "../../shared/composer-drafts";
import { MAX_ATTACHMENTS } from "../components/MainContent/main-content-constants";
import { composerDraftStore } from "../state/composer-draft-store";

/** Stage a verified library file for the local new-session composer. Never submit the draft. */
export async function prepareArtifactDraft(
  workspaceId: string,
  artifactId: string,
  expectedSha256?: string,
): Promise<void> {
  const {
    getComposerDraft,
    upsertComposerDraft,
    putComposerDraftAttachment,
    releaseComposerDraftAttachment,
  } = window.electronAPI;
  if (
    !getComposerDraft ||
    !upsertComposerDraft ||
    !putComposerDraftAttachment ||
    !releaseComposerDraftAttachment
  ) {
    throw new Error("This host cannot attach library files to drafts.");
  }
  const input = { scope: "local", workspaceId, surface: "main", taskId: null } as const;
  const owner: ComposerDraftGetRequest = { ...input, draftKey: buildComposerDraftKey(input) };
  const ref: DraftAttachmentRef = await putComposerDraftAttachment({ ...owner, artifactId });
  if (!ref?.refId) throw new Error("The file could not be attached.");

  let linked = false;
  let writeInFlight = false;
  try {
    if (expectedSha256 && (ref.sha256 !== expectedSha256 || ref.status === "unavailable")) {
      throw new Error("The approved file changed while attaching it. Check the export again.");
    }
    // Each contender adds just its file to the current durable revision. A renderer edit
    // racing the host write is flushed first on the next attempt.
    for (let attempt = 0; attempt < 4; attempt++) {
      await composerDraftStore.flush(owner.draftKey);
      const local = composerDraftStore.get(owner.draftKey);
      const saved = await getComposerDraft(owner);
      if (saved && !composerDraftMatchesOwner(saved, owner))
        throw new Error("Draft ownership changed.");
      const base = saved ?? createEmptyComposerDraft(input);
      const duplicate = base.attachments.find(
        (file) =>
          file.name === ref.name && file.sha256 === ref.sha256 && file.status !== "unavailable",
      );
      if (duplicate) {
        linked = duplicate.refId === ref.refId;
        if (composerDraftStore.acceptHostDraft(base, local)) return;
        continue;
      }
      if (base.attachments.length >= MAX_ATTACHMENTS) {
        throw new Error(
          `You can attach up to ${MAX_ATTACHMENTS} files. Remove one from the draft first.`,
        );
      }
      writeInFlight = true;
      const result = await upsertComposerDraft({
        ...base,
        attachments: [...base.attachments, ref],
        revision: base.revision + 1,
        updatedAt: Date.now(),
      });
      writeInFlight = false;
      if (!result.draft || !composerDraftMatchesOwner(result.draft, owner))
        throw new Error("The draft could not be saved.");
      linked = result.draft.attachments.some((file) => file.refId === ref.refId);
      if (linked && composerDraftStore.acceptHostDraft(result.draft, local)) return;
    }
    throw new Error("The draft changed while attaching the file. Open it and try again.");
  } finally {
    if (writeInFlight) {
      // The reply may have been lost after the write committed. If the host is still
      // unavailable, its attachment reconciliation will safely reap any unused copy.
      linked = await getComposerDraft(owner)
        .then((draft) => draft?.attachments.some((file) => file.refId === ref.refId) ?? false)
        .catch(() => true);
    }
    if (!linked)
      await releaseComposerDraftAttachment({ ...owner, refId: ref.refId }).catch(() => undefined);
  }
}
