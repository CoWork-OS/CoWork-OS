import {
  COMPOSER_DRAFT_MAX_ATTACHMENTS,
  COMPOSER_DRAFT_MAX_ATTACHMENT_TOTAL_BYTES,
  type ComposerDraft,
  type ComposerDraftGetRequest,
  type DraftAttachmentRef,
} from "../../../shared/composer-drafts";
import { sameDraftModel, sameDraftProgram } from "../../../shared/draft-model";
import { sameDraftCheckout } from "../../../shared/draft-checkout";
import type { useComposerDraft } from "../../hooks/useComposerDraft";
import type { PendingAttachment, SelectedFileInfo } from "../MainContent/attachments";

export type BuildDraft = ReturnType<typeof useComposerDraft>;

function owner(workspaceId: string, draftKey: string): ComposerDraftGetRequest {
  return { scope: "local", workspaceId, surface: "build", taskId: null, draftKey };
}

export function previewBuildAttachment(file: DraftAttachmentRef): PendingAttachment {
  return {
    id: file.refId,
    draftRefId: file.refId,
    draftSha256: file.sha256,
    name: file.name,
    size: file.size,
    mimeType: file.mimeType,
    status: file.status,
  };
}

export async function stageBuildFiles(
  draft: BuildDraft,
  workspaceId: string,
  files: SelectedFileInfo[],
  isCurrent: () => boolean,
): Promise<void> {
  const put = window.electronAPI.putComposerDraftAttachment;
  if (!put) throw new Error("File uploads are unavailable on this host.");
  const target = owner(workspaceId, draft.draftKey);
  const staged: DraftAttachmentRef[] = [];
  try {
    const saved = await draft.readForSubmission();
    const existing = saved?.attachments ?? [];
    const size = [...existing, ...files].reduce((sum, item) => sum + item.size, 0);
    if (
      existing.length + files.length > COMPOSER_DRAFT_MAX_ATTACHMENTS ||
      size > COMPOSER_DRAFT_MAX_ATTACHMENT_TOTAL_BYTES
    ) {
      throw new Error("Select up to 32 files totaling 100 MB or less.");
    }
    for (const file of files) {
      if (!isCurrent()) throw new Error("The selected build folder changed.");
      const ref = await put({
        ...target,
        sourcePath: file.path,
        name: file.name,
        size: file.size,
        mimeType: file.mimeType,
      });
      if (!ref?.refId) throw new Error(`Could not attach ${file.name}.`);
      staged.push(ref);
    }
    const current = await draft.readForSubmission();
    if (
      !isCurrent() ||
      (current?.attachments ?? []).some((file, i) => file.refId !== existing[i]?.refId) ||
      (current?.attachments.length ?? 0) !== existing.length
    ) {
      throw new Error("The draft changed. Choose the files again.");
    }
    draft.update({ attachments: [...existing, ...staged] });
  } catch (error) {
    await Promise.allSettled(
      staged.map(({ refId }) =>
        window.electronAPI.releaseComposerDraftAttachment?.({ ...target, refId }),
      ),
    );
    throw error;
  }
}

export function removeBuildFile(draft: BuildDraft, refId: string) {
  const current = draft.draft;
  if (!current) return;
  draft.update({ attachments: current.attachments.filter((file) => file.refId !== refId) });
  void window.electronAPI
    .releaseComposerDraftAttachment?.({
      ...owner(current.workspaceId, draft.draftKey),
      refId,
    })
    .catch(() => undefined);
}

function matchesPreview(
  current: ComposerDraft | null,
  preview: ComposerDraft | null,
  workspaceId: string,
): current is ComposerDraft {
  return Boolean(
    current &&
    preview &&
    current.surface === "build" &&
    current.workspaceId === workspaceId &&
    current.draftKey === preview.draftKey &&
    !current.taskId &&
    !current.remoteDeviceId &&
    current.text === preview.text &&
    sameDraftModel(current.model, preview.model) &&
    sameDraftProgram(current.program, preview.program) &&
    sameDraftCheckout(current.checkout, preview.checkout) &&
    current.attachments.length === preview.attachments.length &&
    current.attachments.every(
      (file, i) =>
        file.refId === preview.attachments[i]?.refId &&
        file.sha256 === preview.attachments[i]?.sha256,
    ),
  );
}

/** Await restore and resolve references before admitting a build from the visible snapshot. */
export async function prepareBuildDraft(
  draft: BuildDraft,
  workspaceId: string,
  isCurrent: () => boolean,
) {
  const saved = await draft.readForSubmission();
  const changed = "Your build draft changed. Review it and start again.";
  if (!isCurrent() || !matchesPreview(saved, draft.draft, workspaceId)) throw new Error(changed);
  const attachments = await Promise.all(
    saved.attachments.map(async (file) => {
      const result = await window.electronAPI.resolveComposerDraftAttachment?.({
        ...owner(workspaceId, draft.draftKey),
        refId: file.refId,
      });
      if (!result?.path || result.ref?.refId !== file.refId || result.ref.sha256 !== file.sha256) {
        throw new Error(`Remove or attach ${file.name} again before building.`);
      }
      return { ...previewBuildAttachment(file), path: result.path as string };
    }),
  );
  const current = await draft.readForSubmission();
  if (!isCurrent() || !matchesPreview(current, saved, workspaceId)) throw new Error(changed);
  return { saved: current, attachments };
}
