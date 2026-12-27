import type { PersonalityConfigV2, RelationshipData } from "../../../shared/types";
import { useTranslation } from "../../i18n/useTranslation";

interface PersonalityIdentityTabProps {
  config: PersonalityConfigV2;
  relationshipStats: {
    tasksCompleted: number;
    projectsCount: number;
    daysTogether: number;
    nextMilestone: number | null;
  } | null;
  onUpdate: (updates: Partial<PersonalityConfigV2>) => void;
  onSave: () => Promise<void>;
  saving: boolean;
}

export function PersonalityIdentityTab({
  config,
  relationshipStats,
  onUpdate,
  onSave,
  saving,
}: PersonalityIdentityTabProps) {
  const relationship = config.relationship ?? ({} as RelationshipData);
  const { t, language } = useTranslation();

  return (
    <div className="personality-identity-tab settings-section" lang={language}>
      <h3>{t("settings.personality.identity.heading")}</h3>
      <p className="settings-description">{t("settings.personality.identity.description")}</p>

      <div className="form-group">
        <label htmlFor="agent-name">{t("settings.personality.identity.assistantName")}</label>
        <div className="agent-name-input-row">
          <input
            id="agent-name"
            type="text"
            className="settings-input"
            placeholder="CoWork"
            // Empty shows the placeholder: a "CoWork" fallback here refilled the field as the
            // last letter was deleted, so the next keystroke made "CoWorkN".
            value={config.agentName ?? ""}
            onChange={(e) => onUpdate({ agentName: e.target.value })}
            maxLength={50}
          />
          <button
            className="button-primary"
            onClick={onSave}
            disabled={saving || !config.agentName?.trim()}
          >
            {saving
              ? t("settings.personality.identity.saving")
              : t("settings.personality.identity.save")}
          </button>
        </div>
      </div>

      <div className="form-group">
        <label htmlFor="user-name">{t("settings.personality.identity.yourName")}</label>
        <p className="style-hint">{t("settings.personality.identity.yourNameHint")}</p>
        <div className="agent-name-input-row">
          <input
            id="user-name"
            type="text"
            className="settings-input"
            placeholder={t("settings.personality.identity.yourNamePlaceholder")}
            value={relationship.userName ?? ""}
            onChange={(e) =>
              onUpdate({
                relationship: {
                  ...relationship,
                  userName: e.target.value || undefined,
                },
              })
            }
            maxLength={50}
          />
          <button className="button-primary" onClick={onSave} disabled={saving}>
            {saving
              ? t("settings.personality.identity.saving")
              : t("settings.personality.identity.save")}
          </button>
        </div>
      </div>

      {relationshipStats && (
        <div className="relationship-stats">
          <h4>{t("settings.personality.identity.journeyHeading")}</h4>
          <div className="stats-grid">
            <div className="stat-card">
              <div className="stat-value">{relationshipStats.tasksCompleted}</div>
              <div className="stat-label">
                {relationshipStats.tasksCompleted === 1
                  ? t("settings.personality.identity.tasksCompleted.one")
                  : t("settings.personality.identity.tasksCompleted.many")}
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-value">{relationshipStats.projectsCount}</div>
              <div className="stat-label">
                {relationshipStats.projectsCount === 1
                  ? t("settings.personality.identity.projects.one")
                  : t("settings.personality.identity.projects.many")}
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-value">{relationshipStats.daysTogether}</div>
              <div className="stat-label">
                {relationshipStats.daysTogether === 1
                  ? t("settings.personality.identity.daysTogether.one")
                  : t("settings.personality.identity.daysTogether.many")}
              </div>
            </div>
          </div>
          {relationshipStats.nextMilestone && (
            <div className="milestone-progress">
              <div className="progress-bar">
                <div
                  className="progress-fill"
                  style={{
                    width: `${Math.min(
                      (relationshipStats.tasksCompleted / relationshipStats.nextMilestone) * 100,
                      100,
                    )}%`,
                  }}
                />
              </div>
              <span className="progress-text">
                {t("settings.personality.identity.milestoneProgress", {
                  completed: relationshipStats.tasksCompleted,
                  nextMilestone: relationshipStats.nextMilestone,
                })}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
