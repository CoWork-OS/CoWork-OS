import "./needs-input-status.css";

export const NEEDS_INPUT_LABEL = "Needs your input";

/** The amber dot and label shown while a task waits for the person's answer or approval. */
export function NeedsInputStatus({ label }: { label: string }) {
  return (
    <span className="needs-input-status">
      <span className="needs-input-status-dot" aria-hidden="true" />
      <span className="needs-input-status-label">{label}</span>
    </span>
  );
}
