import { useLayoutEffect, useState } from "react";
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
      <div className="artifact-refresh-notice" role="status">
        <span>The file changed on disk. Your edits are still here.</span>
        <button
          type="button"
          disabled={saving}
          onClick={() => {
            if (confirmLeaveArtifact(filePath, unsaved)) setLoaded(incoming);
          }}
        >
          Reload file
        </button>
      </div>
    ) : null;
  const confirmSave = () =>
    !changed ||
    window.confirm(
      "This file changed since you opened it. Saving your edits may replace the newer changes. Save anyway?",
    );
  return { loaded, notice, confirmSave };
}
