import { useLayoutEffect, useState } from "react";
import { getLanguage } from "../i18n";
import { translate } from "../i18n/catalog";
import { useTranslation } from "../i18n/useTranslation";
import { confirmLeaveArtifact } from "../utils/artifact-tabs";

type Revision = string | number | null | undefined;

/** The loaded revision can lag the file while the user is editing it. */
export function useArtifactRefresh(
  filePath: string,
  incoming: Revision,
  unsaved: boolean,
  saving: boolean,
  onUnsavedChange?: (unsaved: boolean, saving?: boolean) => void,
) {
  const { t, language } = useTranslation();
  const [loaded, setLoaded] = useState(incoming);
  const protectedEdit = unsaved || saving;
  useLayoutEffect(() => {
    onUnsavedChange?.(protectedEdit, saving);
  }, [onUnsavedChange, protectedEdit, saving]);
  useLayoutEffect(() => {
    if (!protectedEdit && incoming != null) setLoaded(incoming);
  }, [incoming, protectedEdit]);

  const changed = incoming != null && loaded !== incoming;
  const notice =
    changed && protectedEdit ? (
      <div className="artifact-refresh-notice" role="status" lang={language}>
        <span>{t("artifactViewer.fileChanged")}</span>
        <button
          type="button"
          disabled={saving}
          onClick={() => {
            if (confirmLeaveArtifact(filePath, unsaved)) setLoaded(incoming);
          }}
        >
          {t("artifactViewer.reload")}
        </button>
      </div>
    ) : null;
  const confirmSave = () =>
    !changed || window.confirm(translate(getLanguage(), "artifactViewer.confirmSave"));
  return { loaded, notice, confirmSave };
}
