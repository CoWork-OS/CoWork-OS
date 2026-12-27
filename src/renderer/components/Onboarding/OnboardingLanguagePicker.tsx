import { changeLanguage } from "../../i18n";
import { translate } from "../../i18n/catalog";
import { useLanguage } from "../../i18n/useLanguage";

/** Make the optional Spanish UI discoverable before Settings is available. */
export function OnboardingLanguagePicker() {
  const language = useLanguage();
  const nextLanguage = language === "en" ? "es-ES" : "en";
  // The label is written in the language the button switches TO.
  const label = translate(nextLanguage, "onboarding.controls.switchLanguage");

  return (
    <button
      type="button"
      className="onboarding-language-btn"
      lang={nextLanguage}
      title={label}
      aria-label={label}
      onClick={() => void changeLanguage(nextLanguage)}
    >
      <span aria-hidden="true">{nextLanguage === "es-ES" ? "ES" : "EN"}</span>
    </button>
  );
}
