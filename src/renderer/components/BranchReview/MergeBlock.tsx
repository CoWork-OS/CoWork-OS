import { AlertCircle } from "lucide-react";
import type { WorktreeCandidate } from "../../../shared/types";

/** Why nothing can be merged right now. This is about the project folder, not the candidate,
 * so it is shown apart from the check result. */
export function MergeBlock({ candidate }: { candidate: WorktreeCandidate }) {
  if (!candidate.targetBlock) return null;
  const files = candidate.targetPending ?? [];
  const more = candidate.targetDirty - files.length;
  return (
    <div className="br-block" role="note" aria-label="Merge blocked">
      <AlertCircle size={14} aria-hidden="true" />
      <div>
        <p>{candidate.targetBlock}</p>
        {files.length > 0 && (
          <ul>
            {files.map((file) => (
              <li key={file.path}>
                <code>{file.path}</code>
                {file.untracked && " · untracked"}
              </li>
            ))}
            {more > 0 && <li>and {more} more</li>}
          </ul>
        )}
      </div>
    </div>
  );
}
