import { FileHub, type FileHubProps } from "../FileHub";
import { useTranslation } from "../../i18n/useTranslation";

/** One place for every file CoWork has produced or can reach. */
export function LibraryPanel(props: FileHubProps) {
  const { t, language } = useTranslation();
  return (
    <main className="main-content calm-view calm-library" lang={language}>
      <div className="calm-view-inner">
        <header className="calm-view-header">
          <h1 className="calm-view-title">{t("library.title")}</h1>
          <p className="calm-view-subtitle">{t("library.subtitle")}</p>
        </header>
        <section className="calm-card calm-library-card">
          <FileHub {...props} />
        </section>
      </div>
    </main>
  );
}
