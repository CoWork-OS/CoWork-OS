import { ChevronDown, ChevronUp } from "lucide-react";
import { useState } from "react";
import type { DiffRow } from "../../../../shared/line-diff";
import { CopyTextButton } from "../../CommandOutput";
import { TruncatedText } from "../../TruncatedText";
import type { FileChangeView } from "./file-change-view";
import "./file-change-preview.css";

/** A longer change is folded to its start. Hiding a line or two would save nothing. */
const FOLDED_ROWS = 12;
const FOLD_ABOVE = 15;

const SIGNS = { added: "+", removed: "−", context: " " } as const;

function ChangeRow({ row }: { row: DiffRow }) {
  if (row.kind === "fold") {
    return (
      <div className="file-change-fold">
        {`${row.count.toLocaleString()} unchanged ${row.count === 1 ? "line" : "lines"}`}
      </div>
    );
  }
  return (
    <div className={`file-change-row ${row.kind}`}>
      <span className="file-change-sign">{SIGNS[row.kind]}</span>
      <code>{row.text}</code>
    </div>
  );
}

/**
 * What an approval would change, as added and removed lines. All of it can be read here: a long
 * change says how many lines are folded away, and a file that the title in `asked` does not name
 * is named above its lines.
 */
export function FileChangePreview({
  files,
  text,
  asked,
}: {
  files: FileChangeView[];
  text: string;
  asked: string;
}) {
  const [open, setOpen] = useState(false);
  const total = files.reduce((sum, file) => sum + file.rows.length, 0);
  const long = total > FOLD_ABOVE;
  const folded = long && !open;
  // With several files each gets a share, so none is hidden without a trace.
  const share = Math.max(3, Math.floor(FOLDED_ROWS / files.length));
  return (
    <figure className={`input-request-preview file-change${long && open ? " open" : ""}`}>
      <div className="input-request-preview-body">
        <div
          className="input-request-preview-text file-change-text"
          role="region"
          aria-label="Changes to approve"
          tabIndex={0}
        >
          {files.map((file) => (
            <section key={file.target || file.path} className="file-change-file">
              {(files.length > 1 || !asked.endsWith(` ${file.path}.`)) && (
                <header className="file-change-head">
                  <TruncatedText text={file.path} mode="start" title={file.target || file.path} />
                  {files.length > 1 && <span>{file.size}</span>}
                </header>
              )}
              {(folded ? file.rows.slice(0, share) : file.rows).map((row, index) => (
                <ChangeRow key={index} row={row} />
              ))}
            </section>
          ))}
        </div>
        <CopyTextButton text={text} label="Copy change" />
      </div>
      {long && (
        <button
          type="button"
          className="input-request-preview-toggle"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? "Show less" : `Show all ${total.toLocaleString()} lines`}
          {open ? (
            <ChevronUp size={13} strokeWidth={2} aria-hidden="true" />
          ) : (
            <ChevronDown size={13} strokeWidth={2} aria-hidden="true" />
          )}
        </button>
      )}
      {files.flatMap((file) =>
        file.notes.map((note) => (
          <p key={`${file.target}:${note}`} className="input-request-preview-note">
            {files.length > 1 ? `${file.path}: ${note}` : note}
          </p>
        )),
      )}
    </figure>
  );
}
