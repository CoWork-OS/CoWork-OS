import { useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, Check, FileText, GitBranch, RefreshCw, ShieldCheck, X } from "lucide-react";
import {
  formatHandoff,
  handoffEvidence,
  type AgentHandoffPreview,
  type HandoffDestination,
} from "../../../shared/agent-handoff";
import type { Task } from "../../../shared/types";
import { loadReviewers, findReviewer, reviewerId } from "../../second-opinion/reviewers";
import { ipcErrorMessage } from "../../utils/ipc-error-message";
import { ModalDialog } from "../ModalDialog";
import { leavingLast, type HandoffAction } from "./open-handoff";
import "../BranchReview/branch-review.css";
import "./agent-handoff.css";

interface Option {
  label: string;
  value: HandoffDestination;
}
function sameChoice(a: HandoffDestination, b: HandoffDestination | undefined) {
  if (a.kind === "model" && b?.kind === "model")
    return a.providerType === b.providerType && a.modelKey === b.modelKey;
  if (a.kind === "agent" && b?.kind === "agent") return a.agentId === b.agentId;
  return a.kind === "claude-code" && b?.kind === "claude-code" && a.model === b.model;
}
async function choices(preferred?: HandoffDestination): Promise<Option[]> {
  const [groups, programs] = await Promise.all([
    loadReviewers(),
    window.electronAPI.getConnectedAgents?.().catch(() => undefined),
  ]);
  const options: Option[] = [];
  for (const g of groups)
    for (const m of g.models) {
      const reviewer = findReviewer(groups, reviewerId(g.type, m.key))?.reviewer;
      if (!reviewer) continue;
      const dest: HandoffDestination = reviewer.runtime
        ? { kind: "claude-code", model: reviewer.modelKey }
        : { kind: "model", providerType: reviewer.providerType, modelKey: m.key };
      options.push({
        label: g.name + " · " + m.displayName,
        value: preferred && sameChoice(dest, preferred) ? preferred : dest,
      });
    }
  for (const a of programs?.agents ?? []) {
    if (!a.enabled) continue;
    const dest: HandoffDestination = { kind: "agent", agentId: a.id, choices: a.choices };
    options.push({
      label: a.name + " · installed" + (a.status.state !== "ready" ? " · check connection" : ""),
      value: preferred && sameChoice(dest, preferred) ? preferred : dest,
    });
  }
  if (preferred && !options.some((o) => sameChoice(o.value, preferred)))
    options.unshift({ label: "Selected program or model", value: preferred });
  return options;
}

export default function AgentHandoffDialog({
  action,
  onClose,
  onOpen,
}: {
  action: HandoffAction;
  onClose: () => void;
  onOpen: (task: Task) => Promise<void>;
}) {
  const { taskId, destination, keepConversation, leaving } = action;
  const [options, setOptions] = useState<Option[]>([]);
  const [to, setTo] = useState(destination);
  const [preview, setPreview] = useState<AgentHandoffPreview>();
  const [paths, setPaths] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [accepted, setAccepted] = useState(false);
  const [working, setWorking] = useState(false);
  const [counter, setCounter] = useState(0);
  const lock = useRef(false);
  useEffect(() => {
    let live = true;
    void choices(destination)
      .then((list) => {
        if (live) setOptions(leavingLast(list, leaving));
      })
      .catch((e) => {
        if (live) setError(ipcErrorMessage(e));
      });
    return () => {
      live = false;
    };
  }, [destination, counter, leaving]);
  useEffect(() => {
    let live = true;
    setLoading(true);
    setError("");
    setAccepted(false);
    setPreview(undefined);
    void window.electronAPI
      .previewAgentHandoff({ taskId, destination: to })
      .then((result) => {
        if (!live) return;
        setPreview(result);
        setPaths(result.files.filter((file) => !file.pending).map((file) => file.path));
      })
      .catch((e) => {
        if (live) setError(ipcErrorMessage(e));
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [taskId, to, counter]);
  const act = async (mode: "new" | "keep") => {
    if (!to || !accepted || !preview || preview.blocked || lock.current) return;
    lock.current = true;
    setWorking(true);
    setError("");
    try {
      if (mode === "keep" && keepConversation && sameChoice(to, destination)) {
        const fresh = await window.electronAPI.previewAgentHandoff({ taskId, destination: to });
        if (fresh.revision !== preview.revision || fresh.blocked)
          throw new Error(
            fresh.blocked || "The source or connection changed. Refresh this handoff.",
          );
        await keepConversation();
      } else if (mode === "new" && preview && !preview.blocked) {
        const created = await window.electronAPI.createAgentHandoff({
          taskId,
          destination: to,
          revision: preview.revision,
          note,
          paths,
          confirmAccess: true,
        });
        await onOpen(created);
      } else return;
      onClose();
    } catch (e) {
      setError(ipcErrorMessage(e));
      setAccepted(false);
    } finally {
      lock.current = false;
      setWorking(false);
    }
  };
  const existing = keepConversation && to && sameChoice(to, destination);
  const selected = options.findIndex((option) => sameChoice(option.value, to));
  const pending = preview?.files.filter((f) => f.pending && paths.includes(f.path)).length ?? 0;
  return createPortal(
    <div className="br-overlay ah-overlay">
      <ModalDialog
        className="branch-review ah-dialog"
        aria-label="Continue with another agent"
        onClose={() => {
          if (!working) onClose();
        }}
      >
        <header className="br-bar">
          <ArrowRight size={16} />
          <strong>Continue with another agent</strong>
          <span>New session</span>
          <button
            type="button"
            disabled={working || loading}
            onClick={() => setCounter((n) => n + 1)}
            aria-label="Refresh handoff"
          >
            <RefreshCw size={14} />
          </button>
          <button type="button" disabled={working} onClick={onClose} aria-label="Close handoff">
            <X size={16} />
          </button>
        </header>
        <div className="ah-scroll">
          <label className="br-field">
            Destination
            <select
              aria-label="Handoff destination"
              value={selected}
              disabled={working}
              onChange={(event) => setTo(options[Number(event.target.value)]?.value)}
            >
              <option value={-1}>Choose a model or installed agent</option>
              {options.map((option, i) => (
                <option value={i} key={i}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          {loading ? (
            <p role="status">Reading the current version…</p>
          ) : (
            preview && (
              <>
                <div className="ah-scope">
                  <ShieldCheck size={16} />
                  <div>
                    <strong>
                      {preview.profile.replaceAll("_", " ")} · {preview.rules}
                    </strong>
                    <p>
                      {preview.authority ||
                        "The receiving agent will keep this session’s restrictions."}
                    </p>
                    {preview.destination && (
                      <small>
                        Usage and costs depend on the selected account. No request until you send.
                      </small>
                    )}
                  </div>
                </div>
                {preview.blocked && <p role="alert">{preview.blocked}</p>}
                <div className="ah-summary">
                  <strong>Original goal</strong>
                  <p>{preview.goal}</p>
                  {preview.progress.length > 0 && (
                    <details>
                      <summary>Earlier activity on the source</summary>
                      {preview.progress.map((step, i) => (
                        <p key={i}>{step}</p>
                      ))}
                    </details>
                  )}
                  {!!preview.tests.length && (
                    <>
                      <strong>Acceptance</strong>
                      <p>{preview.tests.join(" · ")}</p>
                    </>
                  )}
                </div>
                {preview.checkout ? (
                  <div className="ah-git">
                    <GitBranch size={15} />
                    <code>
                      {preview.checkout.branch} · {preview.checkout.head.slice(0, 8)}
                    </code>
                    <span>New isolated copy</span>
                  </div>
                ) : (
                  <p>The original folder stays in use. Review it before allowing new writes.</p>
                )}
                <p className="ah-check" role="status">
                  {handoffEvidence(preview, paths)}
                </p>
                {preview.checkout && (
                  <p>
                    A new checkout uses the whole commit, excluding ignored setup files. Select any
                    pending edits to copy. Unchecking a committed file removes its reference from
                    the summary. The agent can still read allowed files.
                  </p>
                )}
                {!!preview.files.length && (
                  <div className="ah-files">
                    {preview.files.map((f) => (
                      <label key={f.path} className="br-selectable">
                        <input
                          type="checkbox"
                          aria-label={"Transfer " + f.path}
                          disabled={working}
                          checked={paths.includes(f.path)}
                          onChange={(e) => {
                            setAccepted(false);
                            setPaths(
                              e.target.checked
                                ? [...paths, f.path]
                                : paths.filter((p) => p !== f.path),
                            );
                          }}
                        />
                        <code>{f.path}</code>
                        <small title={f.version}>
                          {f.pending ? (f.deleted ? "Copy deletion" : "Copy edit") : "Reference"} ·{" "}
                          {f.version.slice(0, 10)}
                        </small>
                      </label>
                    ))}
                  </div>
                )}
                <p>
                  Excluded from the summary · conversation history, attachments, raw tool output,
                  private reasoning and old grants.
                </p>
                {!!preview.attachments.length &&
                  preview.attachments.map((item) => <p key={item}>{item}</p>)}
                {!!preview.omissions.length && (
                  <details>
                    <summary>{preview.omissions.length} more omissions</summary>
                    {preview.omissions.map((s, i) => (
                      <p key={i}>{s}</p>
                    ))}
                  </details>
                )}
                <label className="br-field">
                  Next instruction or open question
                  <textarea
                    rows={2}
                    placeholder="What should the next agent pick up?"
                    value={note}
                    maxLength={2000}
                    onChange={(e) => {
                      setNote(e.target.value);
                      setAccepted(false);
                    }}
                  />
                </label>
                <details className="ah-packet">
                  <summary>
                    <FileText size={14} /> Preview exact summary · {preview.constraints.length}{" "}
                    constraints · {preview.superseded.length} superseded
                  </summary>
                  <pre>{formatHandoff(preview, paths, note)}</pre>
                </details>
              </>
            )
          )}
          {existing && (
            <details className="ah-packet">
              <summary>Switch in this session instead</summary>
              <p>
                This shares the existing conversation and supported context with the chosen provider
                on your next turn. It keeps this checkout. File selections above apply only to a new
                session.
              </p>
              <button
                type="button"
                disabled={working || loading || !preview || !accepted || !!preview?.blocked}
                onClick={() => void act("keep")}
              >
                Keep and switch this conversation
              </button>
            </details>
          )}
        </div>
        <footer>
          {error && <p role="alert">{error}</p>}
          <label className="br-selectable">
            <input
              type="checkbox"
              disabled={!to || working || loading || !preview || !!preview.blocked}
              checked={accepted}
              onChange={(e) => setAccepted(e.target.checked)}
            />
            I approve this destination and access for my next turn.
          </label>
          <div>
            <small>
              {pending ? pending + " pending changes selected" : "Original session preserved"}
            </small>
            <button type="button" disabled={working} onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="br-primary"
              disabled={working || loading || !accepted || !to || !preview || !!preview.blocked}
              onClick={() => void act("new")}
            >
              <Check size={14} />
              {working ? "Preparing…" : "Create handoff"}
            </button>
          </div>
        </footer>
      </ModalDialog>
    </div>,
    document.body,
  );
}
