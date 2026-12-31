import { settingsTargetKey, type SettingsPage, type SettingsTarget } from "./settings-pages";

interface SettingsPageHeaderProps {
  page: SettingsPage;
  target: SettingsTarget;
  onSelect: (target: SettingsTarget) => void;
  /** Why a tab can't be opened here; undefined when it can. */
  unavailableReason?: (target: SettingsTarget) => string | undefined;
}

/** Title and one line about the page, and its tabs when it has more than one. */
export function SettingsPageHeader({
  page,
  target,
  onSelect,
  unavailableReason,
}: SettingsPageHeaderProps) {
  const activeKey = settingsTargetKey(target);
  const unavailable = page.tabs.filter((tab) => unavailableReason?.(tab.target));
  return (
    <header className="settings-page-header">
      <h2>{page.label}</h2>
      {page.description && <p className="settings-description">{page.description}</p>}
      {page.tabs.length > 1 && (
        <nav className="more-channels-tabs settings-page-tabs" aria-label={page.label}>
          {page.tabs.map((tab) => {
            const key = settingsTargetKey(tab.target);
            const reason = unavailableReason?.(tab.target);
            return (
              <button
                key={key}
                type="button"
                className={`more-channels-tab ${key === activeKey ? "active" : ""}`}
                aria-current={key === activeKey ? "true" : undefined}
                data-settings-target={key}
                disabled={Boolean(reason)}
                title={reason}
                onClick={() => onSelect(tab.target)}
              >
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>
      )}
      {page.tabs.length > 1 && unavailable.length > 0 && (
        <p className="settings-description" role="status">
          Only in the desktop app: {unavailable.map((tab) => tab.label).join(", ")}.
        </p>
      )}
    </header>
  );
}
