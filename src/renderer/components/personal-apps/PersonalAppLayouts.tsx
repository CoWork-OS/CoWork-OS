import { ArrowLeft, ArrowRight, Plus } from "lucide-react";
import {
  personalAppLocalDate,
  type PersonalAppField,
  type PersonalAppRow,
} from "../../../shared/personal-apps";

export function recordTitle(row: PersonalAppRow, fields: PersonalAppField[]): string {
  const titleField = fields.find((field) => field.type === "text");
  return (titleField && String(row.values[titleField.id] ?? "").trim()) || "Untitled record";
}

export function PersonalAppBoard({
  rows,
  field,
  fields,
  busy,
  onOpen,
  onMove,
}: {
  rows: PersonalAppRow[];
  field: PersonalAppField;
  fields: PersonalAppField[];
  busy: boolean;
  onOpen: (row: PersonalAppRow) => void;
  onMove: (row: PersonalAppRow, value: string | null) => void;
}) {
  const lanes = (field.options ?? []).map((label) => ({ label, value: label as string | null }));
  if (!field.required || rows.some((row) => row.values[field.id] == null))
    lanes.push({ label: "Unassigned", value: null });
  return (
    <div className="pa-board" aria-label="Record board">
      {lanes.map(({ label, value }) => (
        <section
          className="pa-board-lane pa-stack"
          aria-label={label}
          key={value === null ? "missing" : "value:" + value}
        >
          <h3>{label}</h3>
          {rows
            .filter((row) => (row.values[field.id] ?? null) === value)
            .map((row) => {
              const title = recordTitle(row, fields);
              return (
                <article className="pa-box pa-stack pa-board-card" key={row.id}>
                  <button className="pa-card-link" onClick={() => onOpen(row)}>
                    {title}
                  </button>
                  <select
                    aria-label={`Move ${title}`}
                    disabled={busy}
                    value={value === null ? "" : value}
                    onChange={(event) => onMove(row, event.target.value || null)}
                  >
                    {lanes
                      .filter((lane) => lane.value !== null || !field.required)
                      .map((lane) => (
                        <option value={lane.value ?? ""} key={lane.value ?? ""}>
                          {lane.label}
                        </option>
                      ))}
                  </select>
                </article>
              );
            })}
        </section>
      ))}
    </div>
  );
}

function monthDate(month: string) {
  return new Date(month + "-01T00:00:00Z");
}

function shiftMonth(month: string, delta: number): string {
  const date = monthDate(month);
  date.setUTCMonth(date.getUTCMonth() + delta);
  const result = date.toISOString().slice(0, 7);
  return /^\d{4}-\d{2}$/.test(result) ? result : month;
}

const monthLabel = new Intl.DateTimeFormat(undefined, {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short", timeZone: "UTC" });
const dayLabel = new Intl.DateTimeFormat(undefined, { dateStyle: "long", timeZone: "UTC" });

export function PersonalAppCalendar({
  rows,
  fieldId,
  fields,
  month,
  undated,
  onMonth,
  onUndated,
  onOpen,
  onAdd,
  loading,
}: {
  rows: PersonalAppRow[];
  fieldId: string;
  fields: PersonalAppField[];
  month: string;
  undated: boolean;
  onMonth: (month: string) => void;
  onUndated: (undated: boolean) => void;
  onOpen: (row: PersonalAppRow) => void;
  onAdd: (day: string) => void;
  loading: boolean;
}) {
  const first = monthDate(month);
  const next = new Date(first);
  next.setUTCMonth(next.getUTCMonth() + 1);
  next.setUTCDate(0);
  const start = (first.getUTCDay() + 6) % 7;
  const labels = Array.from({ length: 7 }, (_, index) =>
    weekday.format(new Date(Date.UTC(2026, 0, index + 5))),
  );
  const dates = Array.from({ length: start + next.getUTCDate() }, (_, index) => {
    const day = index - start + 1;
    return day > 0 ? month + "-" + String(day).padStart(2, "0") : "";
  });
  const byDay = new Map<string, PersonalAppRow[]>();
  for (const row of rows) {
    const date = String(row.values[fieldId] ?? "");
    const items = byDay.get(date) ?? [];
    items.push(row);
    byDay.set(date, items);
  }
  return (
    <section className="pa-stack" aria-label="Record calendar" aria-busy={loading}>
      <div className="pa-heading">
        <h3>{undated ? "Undated records" : monthLabel.format(first)}</h3>
        <div className="pa-actions">
          <button
            aria-label="Previous month"
            onClick={() => {
              onUndated(false);
              onMonth(shiftMonth(month, -1));
            }}
          >
            <ArrowLeft size={14} />
          </button>
          <button
            onClick={() => {
              onUndated(false);
              onMonth(personalAppLocalDate().slice(0, 7));
            }}
          >
            Today
          </button>
          <button
            aria-label="Next month"
            onClick={() => {
              onUndated(false);
              onMonth(shiftMonth(month, 1));
            }}
          >
            <ArrowRight size={14} />
          </button>
          <button aria-pressed={undated} onClick={() => onUndated(!undated)}>
            Undated
          </button>
        </div>
      </div>
      {undated ? (
        <ul className="pa-stack">
          {rows.map((row) => (
            <li key={row.id}>
              <button onClick={() => onOpen(row)}>{recordTitle(row, fields)}</button>
            </li>
          ))}
          {!rows.length && !loading && <li>No undated records.</li>}
        </ul>
      ) : (
        <div className="pa-calendar">
          {labels.map((label, index) => (
            <span className="pa-calendar-weekday" key={index}>
              {label}
            </span>
          ))}
          {dates.map((date, index) =>
            date ? (
              <div className="pa-calendar-day" key={date}>
                <div className="pa-heading">
                  <time dateTime={date}>{Number(date.slice(-2))}</time>
                  <button
                    className="pa-quiet"
                    aria-label={`Add record on ${dayLabel.format(new Date(date + "T00:00:00Z"))}`}
                    onClick={() => onAdd(date)}
                  >
                    <Plus size={13} />
                  </button>
                </div>
                {byDay.get(date)?.map((row) => (
                  <button className="pa-calendar-event" onClick={() => onOpen(row)} key={row.id}>
                    {recordTitle(row, fields)}
                  </button>
                ))}
              </div>
            ) : (
              <div className="pa-calendar-blank" aria-hidden="true" key={index} />
            ),
          )}
        </div>
      )}
    </section>
  );
}

export function PersonalAppChart({
  points,
  category,
  metric,
  showCounts,
  format,
}: {
  points: import("../../../shared/personal-apps").PersonalAppChartPoint[];
  category: string;
  metric: string;
  showCounts: boolean;
  format: (value: number | null) => string;
}) {
  const max = Math.max(0, ...points.map((point) => point.value ?? 0));
  const min = Math.min(0, ...points.map((point) => point.value ?? 0));
  const magnitude = Math.max(max, -min, 1);
  const range = max / magnitude - min / magnitude || 1;
  const zero = (-min / magnitude / range) * 100;
  return (
    <section className="pa-box pa-stack" aria-label="Record chart">
      <h3>
        {metric} by {category}
      </h3>
      {!points.length ? (
        <p>No matching records.</p>
      ) : (
        <div className="pa-table-wrap pa-chart">
          <table>
            <thead>
              <tr>
                <th scope="col">{category}</th>
                <th scope="col">{metric}</th>
                {showCounts && <th scope="col">Records</th>}
              </tr>
            </thead>
            <tbody>
              {points.map((point) => {
                const width = (Math.abs((point.value ?? 0) / magnitude) / range) * 100;
                const start = (point.value ?? 0) < 0 ? zero - width : zero;
                return (
                  <tr key={point.group === null ? "missing" : "value:" + point.group}>
                    <th scope="row">{point.group ?? "Unassigned"}</th>
                    <td>
                      <span>{format(point.value)}</span>
                      <div className="pa-chart-track" aria-hidden="true">
                        <div className="pa-chart-zero" style={{ left: `${zero}%` }} />
                        <div
                          className="pa-chart-bar"
                          data-negative={(point.value ?? 0) < 0}
                          style={{ left: `${start}%`, width: `${width}%` }}
                        />
                      </div>
                    </td>
                    {showCounts && <td>{point.count.toLocaleString()}</td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
