import { useTasteProfile } from "../../hooks/useTasteProfile";
import { useTranslation } from "../../i18n/useTranslation";
import { TasteEditor } from "../taste/TasteEditor";

/** Settings > Personality > Taste: what design work should look like for this user. */
export function PersonalityTasteTab() {
  const taste = useTasteProfile();
  const { t, language } = useTranslation();
  return (
    <div className="personality-taste-tab settings-section" lang={language}>
      <h3>{t("settings.personality.taste.heading")}</h3>
      <p className="settings-description">{t("settings.personality.taste.description")}</p>
      {!taste.available ? (
        <p className="settings-description">{t("settings.personality.taste.unavailable")}</p>
      ) : taste.loading ? (
        <div className="settings-loading">{t("settings.personality.taste.loading")}</div>
      ) : (
        <TasteEditor taste={taste} variant="settings" />
      )}
    </div>
  );
}
