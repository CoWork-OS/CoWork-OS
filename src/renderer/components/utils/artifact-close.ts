import { getLanguage } from "../../i18n";
import { translate } from "../../i18n/catalog";

/** Close only after the user explicitly discards edits; saving must finish first. */
export function requestArtifactClose({
  fileName,
  hasUnsavedChanges,
  saving,
  onClose,
}: {
  fileName: string;
  hasUnsavedChanges: boolean;
  saving: boolean;
  onClose: () => void;
}): void {
  if (saving) return;
  if (
    hasUnsavedChanges &&
    !window.confirm(translate(getLanguage(), "artifactViewer.confirmClose", { name: fileName }))
  ) {
    return;
  }
  onClose();
}
