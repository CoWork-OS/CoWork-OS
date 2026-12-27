import { useTranslation } from "../../i18n/useTranslation";

/** Browser preview explanations must never alter the native composer. */
export function BrowserProfileNotice({
  notice,
  onReview,
}: {
  notice: string | null;
  onReview: () => void;
}) {
  const { language, t } = useTranslation();
  if (window.coworkBrowserHost !== true || !notice) return null;
  return (
    <div className="permission-profile-notice" role="note" lang={language}>
      <span>{notice}</span>
      <button type="button" className="permission-profile-notice-action" onClick={onReview}>
        {t("browserWorkbench.profileNotice.reviewProfiles")}
      </button>
    </div>
  );
}
