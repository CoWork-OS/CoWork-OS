import { useState } from "react";
import { FolderSearch } from "lucide-react";
import { formatLimitAge } from "../../claude-code/limits-text";
import { TruncatedText } from "../TruncatedText";
import type { useFindProjects } from "./find-projects-state";

export function FindProjects({
  search,
  sources,
  disabled,
}: {
  search: ReturnType<typeof useFindProjects>;
  /** The agents whose history there is to look through, for example "Claude Code and Codex". */
  sources: string;
  disabled: boolean;
}) {
  const [includeUsage, setIncludeUsage] = useState(true);
  const { found, chosen, setChosen, busy } = search;
  const projects = found?.projects ?? [];
  const now = Date.now();
  const toggle = (path: string) => {
    const next = new Set(chosen);
    if (!next.delete(path)) next.add(path);
    setChosen(next);
  };

  return (
    <>
      <div className="welcome-row">
        <FolderSearch size={18} strokeWidth={1.5} aria-hidden="true" />
        <div className="welcome-row-text">
          <strong>Bring in your projects</strong>
          <span role={found || busy ? "status" : undefined}>
            {busy === "finding"
              ? `Looking through your ${sources} history…`
              : projects.length > 0
                ? chosen.size === 0
                  ? "None chosen."
                  : `${chosen.size} of ${projects.length} chosen, added when you start.`
                : found
                  ? found.alreadyAdded > 0
                    ? "Your projects are in CoWork OS."
                    : "No project folders found in the history."
                  : `CoWork OS can look through your ${sources} history for the folders you worked in, and their git remotes. Nothing leaves this computer.`}
          </span>
        </div>
        {!found ? (
          <button
            type="button"
            className="welcome-button"
            disabled={disabled || busy !== null}
            onClick={() => void search.find(includeUsage)}
          >
            Find my projects
          </button>
        ) : (
          projects.length > 0 && (
            <button
              type="button"
              className="onboarding-route-link"
              disabled={disabled || busy !== null}
              onClick={() =>
                setChosen(new Set(chosen.size ? [] : projects.map((project) => project.path)))
              }
            >
              {chosen.size ? "Clear all" : "Choose all"}
            </button>
          )
        )}
      </div>
      {!found && (
        <label className="welcome-check">
          <input
            type="checkbox"
            checked={includeUsage}
            disabled={disabled || busy !== null}
            onChange={(event) => setIncludeUsage(event.target.checked)}
          />
          <span>
            Also show my recent use, from the same history. CoWork OS never reads their sign-ins.
          </span>
        </label>
      )}
      {projects.length > 0 && (
        <ul className="welcome-projects" aria-label="Found projects">
          {projects.map((project) => (
            <li key={project.path}>
              <label title={project.path}>
                <input
                  type="checkbox"
                  checked={chosen.has(project.path)}
                  disabled={disabled || busy !== null}
                  onChange={() => toggle(project.path)}
                />
                <strong>{project.name}</strong>
                <TruncatedText
                  text={project.remote ?? project.path}
                  mode="start"
                  title={null}
                  className="welcome-project-place"
                />
                <span>{formatLimitAge(project.lastUsedAt, now)}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
      {found?.incomplete && (
        <p className="welcome-note">The history is long, so some folders may be missing.</p>
      )}
      {search.error && (
        <p className="welcome-error" role="alert">
          {search.error}
        </p>
      )}
    </>
  );
}
