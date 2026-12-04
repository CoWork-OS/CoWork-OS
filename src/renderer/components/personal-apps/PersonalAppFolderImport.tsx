import { PersonalAppCollectionContext } from "./PersonalAppRelations";
import { useContext, useEffect, useRef, useState, type FormEvent } from "react";
import { Check, FileText, FolderOpen, Sparkles } from "lucide-react";
import {
  validatePersonalAppValues,
  type InstalledPersonalApp,
  type PersonalAppImportFolder,
} from "../../../shared/personal-apps";
import { AppError, AppRecordFields, useAppOperation } from "./PersonalAppForms";
import {
  canEdit,
  canExtract,
  candidateValues,
  extractFolderSelection,
  readFolderSelection,
  saveFolderCandidate,
  type FolderCandidate,
  type FolderImportAPI,
} from "./folder-import";

export function folderCandidateStatus(item: FolderCandidate) {
  if (item.skipped) return "Skipped";
  if (item.reviewed && item.state !== "save_failed") return "Reviewed";
  const labels = {
    ready: "Ready",
    extracted: "Extracted",
    unreadable: "Read failed",
    failed: "Extraction failed",
    save_failed: "Save failed",
    duplicate: "Duplicate",
    saved: "Saved",
  };
  return labels[item.state];
}

export function PersonalAppFolderImport({
  app,
  folder,
  api,
  onClose,
}: {
  app: InstalledPersonalApp;
  folder: PersonalAppImportFolder;
  api: FolderImportAPI;
  onClose: () => void;
}) {
  const { collectionId } = useContext(PersonalAppCollectionContext);
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [stage, setStage] = useState<"choose" | "review">("choose");
  const [candidates, setCandidates] = useState<FolderCandidate[]>([]);
  const [activeId, setActiveId] = useState("");
  const [activity, setActivity] = useState("");
  const [progress, setProgress] = useState("");
  const [stopping, setStopping] = useState(false);
  const [notice, setNotice] = useState("");
  const current = useRef<AbortController | null>(null);
  const { busy, error, run, clearError } = useAppOperation();
  useEffect(
    () => () => {
      current.current?.abort();
    },
    [],
  );
  const active = candidates.find((item) => item.file.id === activeId) ?? candidates[0];
  const savedRow =
    active?.savedRow ?? candidates.find((item) => item.file.id === active?.duplicateOfId)?.savedRow;
  const selectedCount = candidates.filter((item) => canExtract(item) && item.selected).length;
  const reviewed = candidates.filter((item) => canEdit(item) && item.reviewed);
  function patch(id: string, changes: Partial<FolderCandidate>) {
    setCandidates((rows) => rows.map((row) => (row.file.id === id ? { ...row, ...changes } : row)));
  }
  function operate(label: string, job: (signal: AbortSignal) => Promise<void>) {
    void run(async () => {
      const controller = new AbortController();
      current.current = controller;
      setActivity(label);
      setProgress("");
      setStopping(false);
      setNotice("");
      try {
        await job(controller.signal);
      } catch (cause) {
        if (!controller.signal.aborted) throw cause;
      } finally {
        if (current.current === controller) {
          current.current = null;
          setActivity("");
          setStopping(false);
        }
      }
    });
  }

  const read = () =>
    operate("Reading selected files locally…", async (signal) => {
      const files = folder.files.filter((file) => picked.has(file.id));
      setStage("review");
      await readFolderSelection(
        api,
        app,
        folder.sessionId,
        files,
        signal,
        (item) => {
          setCandidates((items) => [...items, item]);
        },
        collectionId,
      );
    });
  const extract = () =>
    operate("Extracting selected files…", async (signal) => {
      await extractFolderSelection(
        api,
        app,
        candidates,
        signal,
        patch,
        (file, delay) => {
          setProgress(
            delay
              ? "Waiting for model capacity. " +
                  file.name +
                  " resumes after " +
                  new Date(Date.now() + delay).toLocaleTimeString() +
                  "."
              : "Extracting " + file.name + "…",
          );
        },
        collectionId,
      );
    });
  const save = (items: FolderCandidate[]) =>
    operate("Saving reviewed records…", async (signal) => {
      let count = 0;
      for (const item of items) {
        signal.throwIfAborted();
        try {
          const row = await saveFolderCandidate(api, app, item, signal, collectionId);
          signal.throwIfAborted();
          patch(item.file.id, {
            state: row.alreadyImported ? "duplicate" : "saved",
            savedRow: row,
            reviewed: false,
            selected: false,
            message: row.alreadyImported ? "Already imported into this app." : "",
          });
          if (!row.alreadyImported) count++;
        } catch (cause) {
          signal.throwIfAborted();
          patch(item.file.id, {
            state: "save_failed",
            selected: false,
            message: cause instanceof Error ? cause.message : String(cause),
          });
        }
      }
      setNotice(count === 1 ? "1 record saved." : count + " records saved.");
    });

  function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!active || busy) return;
    try {
      validatePersonalAppValues(app.definition, candidateValues(app, active));
      clearError();
      const button = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
      if (button?.value === "save") save([active]);
      else {
        patch(active.file.id, { reviewed: true, selected: false, message: "" });
        setNotice(active.file.name + " marked reviewed.");
      }
    } catch (cause) {
      patch(active.file.id, { message: cause instanceof Error ? cause.message : String(cause) });
    }
  }

  return (
    <section className="pa-stack pa-folder-import" aria-label="Folder import">
      <header className="pa-heading">
        <div>
          <h3>
            <FolderOpen size={17} /> Import from {folder.folderName}
          </h3>
          <p>
            {folder.files.length} supported {folder.files.length === 1 ? "file" : "files"}
            {folder.skipped > 0 && " · " + folder.skipped + " entries skipped"}
            {folder.truncated && " · Folder listing limit reached"}
          </p>
        </div>
        <button
          onClick={() => {
            current.current?.abort();
            onClose();
          }}
        >
          Close folder import
        </button>
      </header>
      {stage === "choose" ? (
        <>
          {folder.files.length ? (
            <>
              <div className="pa-heading">
                <h4>Select files to read locally</h4>
                <button
                  onClick={() =>
                    setPicked(
                      picked.size === folder.files.length
                        ? new Set()
                        : new Set(folder.files.map((file) => file.id)),
                    )
                  }
                >
                  {picked.size === folder.files.length ? "Clear selection" : "Select all"}
                </button>
              </div>
              <p>Each selected file becomes one record, including CSV files.</p>
              <div className="pa-pick-list">
                {folder.files.map((file) => (
                  <label key={file.id}>
                    <input
                      type="checkbox"
                      aria-label={file.name}
                      checked={picked.has(file.id)}
                      onChange={(event) => {
                        const next = new Set(picked);
                        if (event.target.checked) next.add(file.id);
                        else next.delete(file.id);
                        setPicked(next);
                      }}
                    />
                    <FileText size={14} />
                    <span>{file.name}</span>
                    <small>{Math.max(1, Math.ceil(file.size / 1024))} KB</small>
                  </label>
                ))}
              </div>
              <div>
                <button className="pa-primary" disabled={busy || !picked.size} onClick={read}>
                  Review selected files
                </button>
              </div>
            </>
          ) : (
            <div className="pa-empty">
              <h4>No supported files</h4>
              <p>Choose a folder containing text-based PDFs, text files, Markdown or CSV.</p>
            </div>
          )}
        </>
      ) : (
        <>
          <section className="pa-box pa-stack">
            <div className="pa-heading">
              <h4>Extract or enter records</h4>
              <span className="pa-version">{selectedCount} selected for extraction</span>
            </div>
            <p>
              Review the source text below. Extraction sends each selected file’s displayed text and
              this app’s field definitions to your configured model. You can also enter the fields
              yourself.
            </p>
            <div className="pa-actions">
              <button disabled={busy || !selectedCount} onClick={extract}>
                <Sparkles size={15} />
                Extract selected with model
              </button>
              {activity === "Extracting selected files…" && (
                <button
                  disabled={stopping}
                  onClick={() => {
                    setStopping(true);
                    current.current?.abort();
                  }}
                >
                  Stop extraction
                </button>
              )}
              <button disabled={busy || !reviewed.length} onClick={() => save(reviewed)}>
                <Check size={15} />
                Save reviewed records
              </button>
            </div>
          </section>
          {activity && (
            <p role="status">{stopping ? "Stopping extraction…" : progress || activity}</p>
          )}
          {candidates.length > 0 && (
            <div className="pa-import-layout">
              <div className="pa-import-list" aria-label="Selected files">
                {candidates.map((item) => (
                  <div
                    key={item.file.id}
                    className={item.file.id === active?.file.id ? "is-current" : ""}
                  >
                    <input
                      type="checkbox"
                      aria-label={"Include " + item.file.name + " in extraction"}
                      disabled={busy || !canExtract(item)}
                      checked={item.selected && canExtract(item)}
                      onChange={(event) => patch(item.file.id, { selected: event.target.checked })}
                    />
                    <button
                      aria-pressed={item.file.id === active?.file.id}
                      aria-label={"Review " + item.file.name}
                      onClick={() => {
                        setActiveId(item.file.id);
                        setNotice("");
                      }}
                    >
                      <span>{item.file.name}</span>
                      <small>{folderCandidateStatus(item)}</small>
                    </button>
                  </div>
                ))}
              </div>
              {active && (
                <section
                  className="pa-box pa-stack"
                  aria-label={"File review for " + active.file.name}
                >
                  <div className="pa-heading">
                    <h4>{active.file.name}</h4>
                    {(canEdit(active) || active.skipped) && (
                      <button
                        disabled={busy}
                        onClick={() =>
                          patch(active.file.id, {
                            skipped: !active.skipped,
                            reviewed: false,
                            selected: false,
                          })
                        }
                      >
                        {active.skipped ? "Include file" : "Skip file"}
                      </button>
                    )}
                  </div>
                  {active.source && (
                    <label className="pa-label">
                      Source text
                      <textarea rows={4} readOnly value={active.source} />
                    </label>
                  )}
                  {active.message && (
                    <p
                      role={
                        active.state === "failed" ||
                        active.state === "unreadable" ||
                        active.state === "save_failed"
                          ? "alert"
                          : "status"
                      }
                    >
                      {active.message}
                    </p>
                  )}
                  {savedRow && (
                    <details className="pa-action-mapping" key={active.file.id}>
                      <summary>View saved record</summary>
                      <dl className="pa-record-detail">
                        {app.definition.fields.map((field) => (
                          <div key={field.id}>
                            <dt>{field.label}</dt>
                            <dd>{String(savedRow.values[field.id] ?? "—")}</dd>
                          </div>
                        ))}
                      </dl>
                    </details>
                  )}
                  {canEdit(active) && (
                    <form className="pa-stack" onSubmit={review}>
                      <AppRecordFields
                        fields={app.definition.fields}
                        values={candidateValues(app, active)}
                        evidence={active.evidence}
                        isFieldEdited={(id) =>
                          Object.hasOwn(active.entered, id) &&
                          active.entered[id] !== active.extracted[id]
                        }
                        disabled={busy}
                        onChange={(id, value) => {
                          patch(active.file.id, {
                            entered: { ...active.entered, [id]: value },
                            reviewed: false,
                          });
                        }}
                      />
                      <div className="pa-actions">
                        <button type="submit" value="review" disabled={busy || active.reviewed}>
                          Mark reviewed
                        </button>
                        <button type="submit" value="save" className="pa-primary" disabled={busy}>
                          Save record
                        </button>
                      </div>
                    </form>
                  )}
                </section>
              )}
            </div>
          )}
        </>
      )}
      {notice && <p role="status">{notice}</p>}
      <AppError>{error}</AppError>
    </section>
  );
}
