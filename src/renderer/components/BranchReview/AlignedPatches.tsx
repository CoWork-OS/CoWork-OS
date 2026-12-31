import { useMemo, useState, type CSSProperties } from "react";
import type { AlignedPatch, AlignedRow } from "./align-patches";
import { patchLineText } from "./patch-header";
import { usePatchColors } from "./patch-colors";

const PAGE = 2500;

function Column({
  name,
  path,
  rows,
  side,
  limit,
}: {
  name: string;
  path: string;
  rows: AlignedRow[];
  side: "left" | "right";
  limit: number;
}) {
  const lines = useMemo(() => rows.flatMap((row) => row[side] ?? []), [rows, side]);
  const colored = usePatchColors(lines, path);
  return (
    <section className="br-code wrap" aria-label={"Changes for " + name} tabIndex={0}>
      <b>{name}</b>
      {rows.slice(0, limit).map((row, index) => {
        const line = row[side];
        if (!line) return <div className="br-line" data-gap key={index} aria-hidden="true" />;
        const header = line.tone === "hunk" || line.tone === "info";
        return (
          <div
            className="br-line"
            key={index}
            data-tone={line.tone}
            data-differs={(!row.same && !header) || undefined}
          >
            <i>{line.after || line.before}</i>
            <code>{header ? patchLineText(line) : (colored?.get(line) ?? line.line)}</code>
          </div>
        );
      })}
    </section>
  );
}

/** Two columns whose rows share one grid, so a line that wraps on one side keeps the other
 * side in step. */
export function AlignedPatches({
  path,
  patch,
  names,
}: {
  path: string;
  patch: AlignedPatch;
  names: [string, string];
}) {
  const [limit, setLimit] = useState(PAGE);
  const rows = patch.rows;
  const visible = Math.min(limit, rows.length);
  return (
    <>
      <div
        className="br-dual-grid br-pair-files br-aligned"
        style={{ "--br-rows": visible + 1 } as CSSProperties}
      >
        <Column name={names[0]} path={path} rows={rows} side="left" limit={visible} />
        <Column name={names[1]} path={path} rows={rows} side="right" limit={visible} />
      </div>
      {rows.length > visible && (
        <button type="button" onClick={() => setLimit(visible + PAGE)}>
          Show {Math.min(rows.length - visible, PAGE).toLocaleString()} more lines ·{" "}
          {rows.length - visible} remaining
        </button>
      )}
    </>
  );
}
