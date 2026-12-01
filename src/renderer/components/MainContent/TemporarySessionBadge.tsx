/** At the top of a temporary session: it keeps no memory and is deleted once you leave it. */
export function TemporarySessionBadge() {
  return (
    <div className="temporary-session-badge" role="note">
      <span className="temporary-session-badge-dot" aria-hidden="true" />
      Temporary session · no memory, deleted when you leave
    </div>
  );
}
