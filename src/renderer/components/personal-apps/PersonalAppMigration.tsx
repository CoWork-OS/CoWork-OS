import type {
  PersonalAppFieldChange,
  PersonalAppMigrationEffect,
  PersonalAppMigrationPreview,
  PersonalAppValue,
} from "../../../shared/personal-apps";

const effectLabels: Record<PersonalAppMigrationEffect, string> = {
  hidden: "Hidden from the current app",
  revealed: "Restored to the current app",
  converted: "Converted to the new type",
  cleared: "Set to blank",
  defaulted: "Filled with the default",
  replaced: "Replaced with the default",
  recalculated: "Recalculated",
  recovered: "Original values recovered",
  conflict: "Edited since the migration",
  blocked: "Needs a valid value",
};

function showValue(value: PersonalAppValue | undefined) {
  if (value == null) return "Blank";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return String(value);
}

function fieldDescription({ before, after }: PersonalAppFieldChange) {
  if (!after) return "Field removed";
  if (!before) return `Field added · ${after.type}${after.required ? " · Required" : ""}`;
  return [
    before.label !== after.label && `Renamed from ${before.label}`,
    before.type !== after.type && `${before.type} → ${after.type}`,
    !!before.required !== !!after.required && (after.required ? "Now required" : "Now optional"),
    before.default !== after.default &&
      `Default changes from ${showValue(before.default)} to ${showValue(after.default)}`,
    ...(before.options ?? [])
      .filter((option) => !after.options?.includes(option))
      .map((option) => `Choice removed · ${option}`),
    ...(after.options ?? [])
      .filter((option) => !before.options?.includes(option))
      .map((option) => `Choice added · ${option}`),
    JSON.stringify(before.formula) !== JSON.stringify(after.formula) && "Formula changes",
  ]
    .filter(Boolean)
    .join(" · ");
}

export function PersonalAppMigration({ preview }: { preview: PersonalAppMigrationPreview }) {
  const hidden = preview.fields.some(({ after }) => !after);
  const overwrites = preview.fields.some(
    ({ counts }) => counts.converted || counts.cleared || counts.replaced,
  );
  return (
    <section className="pa-box pa-stack pa-migration" aria-label="Schema migration preview">
      <h3>Schema migration preview</h3>
      <p role="status">
        {preview.recordsScanned.toLocaleString()}{" "}
        {preview.recordsScanned === 1 ? "record" : "records"} checked.
        {(!preview.blockers.length || preview.recordsAffected > 0) &&
          ` ${preview.recordsAffected.toLocaleString()} affected.`}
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
          {preview.recordsBlocked.toLocaleString()}{" "}
          {preview.recordsBlocked === 1 ? "record needs" : "records need"} a valid required value.
          Update the records or propose a default and review again.
        </p>
      )}
      {hidden && (
        <p>Removed fields leave the active app. Their saved values are kept for version history.</p>
      )}
      {preview.recordsConflicted > 0 && (
        <p className="pa-error">
          {preview.recordsConflicted.toLocaleString()}{" "}
          {preview.recordsConflicted === 1 ? "record has" : "records have"} later edits to values
          this restore would replace. Choose Review schema only to see how the earlier schema would
          use today's values.
        </p>
      )}
      {overwrites && (
        <p>
          Conversions, replacements, and clearing overwrite existing values. CoWork OS keeps the
          prior values locally for recovery in History.
        </p>
      )}
      {preview.fields.map((field) => {
        const { collectionId, collectionName, before, after, counts, examples } = field;
        const description = fieldDescription(field);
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
                    {effectLabels[effect as PersonalAppMigrationEffect]} ({count.toLocaleString()})
                  </li>
                ))}
              </ul>
            )}
            {examples.length > 0 && (
              <div className="pa-table-wrap">
                <table>
                  <caption>Examples</caption>
                  <thead>
                    <tr>
                      <th scope="col">Record</th>
                      <th scope="col">Before</th>
                      <th scope="col">After</th>
                    </tr>
                  </thead>
                  <tbody>
                    {examples.map(({ record, effect, before, after }) => (
                      <tr key={effect}>
                        <th scope="row">{record}</th>
                        <td>{effect === "revealed" ? "Field absent" : showValue(before)}</td>
                        <td>
                          {effect === "hidden"
                            ? "Field removed"
                            : effect === "blocked"
                              ? "Needs a value"
                              : effect === "conflict"
                                ? `Blocked · original value ${showValue(after)}`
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
