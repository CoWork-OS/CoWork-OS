import type {
  PersonalAppFieldChange,
  PersonalAppMigrationEffect,
  PersonalAppMigrationPreview,
  PersonalAppValue,
} from "../../../shared/personal-apps";
import { getLanguage } from "../../i18n";
import { translate, type CatalogStringKey, type Translator } from "../../i18n/catalog";
import { useTranslation } from "../../i18n/useTranslation";

const effectKeys: Record<PersonalAppMigrationEffect, CatalogStringKey> = {
  hidden: "personalApps.migration.effect.hidden",
  revealed: "personalApps.migration.effect.revealed",
  converted: "personalApps.migration.effect.converted",
  cleared: "personalApps.migration.effect.cleared",
  defaulted: "personalApps.migration.effect.defaulted",
  replaced: "personalApps.migration.effect.replaced",
  recalculated: "personalApps.migration.effect.recalculated",
  recovered: "personalApps.migration.effect.recovered",
  conflict: "personalApps.migration.effect.conflict",
  blocked: "personalApps.migration.effect.blocked",
};

function showValue(value: PersonalAppValue | undefined) {
  if (value == null) return translate(getLanguage(), "personalApps.migration.blank");
  if (typeof value === "boolean")
    return value
      ? translate(getLanguage(), "personalApps.fields.yes")
      : translate(getLanguage(), "personalApps.fields.no");
  return String(value);
}

function fieldDescription({ before, after }: PersonalAppFieldChange, t: Translator) {
  if (!after) return t("personalApps.migration.fieldRemoved");
  if (!before)
    return after.required
      ? t("personalApps.migration.fieldAddedRequired", { type: after.type })
      : t("personalApps.migration.fieldAdded", { type: after.type });
  return [
    before.label !== after.label &&
      t("personalApps.migration.renamedFrom", { label: before.label }),
    before.type !== after.type &&
      t("personalApps.migration.typeChange", { before: before.type, after: after.type }),
    !!before.required !== !!after.required &&
      (after.required
        ? t("personalApps.migration.nowRequired")
        : t("personalApps.migration.nowOptional")),
    before.default !== after.default &&
      t("personalApps.migration.defaultChange", {
        before: showValue(before.default),
        after: showValue(after.default),
      }),
    ...(before.options ?? [])
      .filter((option) => !after.options?.includes(option))
      .map((option) => t("personalApps.migration.choiceRemoved", { option })),
    ...(after.options ?? [])
      .filter((option) => !before.options?.includes(option))
      .map((option) => t("personalApps.migration.choiceAdded", { option })),
    JSON.stringify(before.formula) !== JSON.stringify(after.formula) &&
      t("personalApps.migration.formulaChanges"),
  ]
    .filter(Boolean)
    .join(" · ");
}

export function PersonalAppMigration({ preview }: { preview: PersonalAppMigrationPreview }) {
  const { t, language } = useTranslation();
  const hidden = preview.fields.some(({ after }) => !after);
  const overwrites = preview.fields.some(
    ({ counts }) => counts.converted || counts.cleared || counts.replaced,
  );
  return (
    <section
      className="pa-box pa-stack pa-migration"
      aria-label={t("personalApps.migration.aria")}
      lang={language}
    >
      <h3>{t("personalApps.migration.title")}</h3>
      <p role="status">
        {preview.recordsScanned === 1
          ? t("personalApps.migration.checkedOne", {
              formattedCount: preview.recordsScanned.toLocaleString(),
            })
          : t("personalApps.migration.checkedMany", {
              formattedCount: preview.recordsScanned.toLocaleString(),
            })}
        {(!preview.blockers.length || preview.recordsAffected > 0) &&
          ` ${t("personalApps.migration.affected", {
            formattedCount: preview.recordsAffected.toLocaleString(),
          })}`}
      </p>
      {preview.blockers.length > 0 && (
        <ul className="pa-error">
          {preview.blockers.map((blocker, index) => (
            <li key={index}>{blocker}</li>
          ))}
        </ul>
      )}
      {preview.recordsBlocked > 0 && (
        <p className="pa-error">
          {preview.recordsBlocked === 1
            ? t("personalApps.migration.blockedOne", {
                formattedCount: preview.recordsBlocked.toLocaleString(),
              })
            : t("personalApps.migration.blockedMany", {
                formattedCount: preview.recordsBlocked.toLocaleString(),
              })}
        </p>
      )}
      {hidden && <p>{t("personalApps.migration.hiddenNote")}</p>}
      {preview.recordsConflicted > 0 && (
        <p className="pa-error">
          {preview.recordsConflicted === 1
            ? t("personalApps.migration.conflictedOne", {
                formattedCount: preview.recordsConflicted.toLocaleString(),
              })
            : t("personalApps.migration.conflictedMany", {
                formattedCount: preview.recordsConflicted.toLocaleString(),
              })}
        </p>
      )}
      {overwrites && <p>{t("personalApps.migration.overwriteNote")}</p>}
      {preview.fields.map((field) => {
        const { collectionId, collectionName, before, after, counts, examples } = field;
        const description = fieldDescription(field, t);
        return (
          <section className="pa-migration-field" key={collectionId + "/" + (after ?? before)!.id}>
            <h4>
              {collectionName} · {(after ?? before)!.label}
            </h4>
            {description && <p>{description}</p>}
            {Object.keys(counts).length > 0 && (
              <ul>
                {Object.entries(counts).map(([effect, count]) => (
                  <li key={effect}>
                    {t(effectKeys[effect as PersonalAppMigrationEffect])} ({count.toLocaleString()})
                  </li>
                ))}
              </ul>
            )}
            {examples.length > 0 && (
              <div className="pa-table-wrap">
                <table>
                  <caption>{t("personalApps.migration.examples")}</caption>
                  <thead>
                    <tr>
                      <th scope="col">{t("personalApps.migration.columnRecord")}</th>
                      <th scope="col">{t("personalApps.migration.columnBefore")}</th>
                      <th scope="col">{t("personalApps.migration.columnAfter")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {examples.map(({ record, effect, before, after }) => (
                      <tr key={effect}>
                        <th scope="row">{record}</th>
                        <td>
                          {effect === "revealed"
                            ? t("personalApps.migration.fieldAbsent")
                            : showValue(before)}
                        </td>
                        <td>
                          {effect === "hidden"
                            ? t("personalApps.migration.fieldRemoved")
                            : effect === "blocked"
                              ? t("personalApps.migration.needsValue")
                              : effect === "conflict"
                                ? t("personalApps.migration.blockedOriginal", {
                                    value: showValue(after),
                                  })
                                : showValue(after)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        );
      })}
    </section>
  );
}
