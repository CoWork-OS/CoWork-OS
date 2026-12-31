import type { ReactNode, Ref } from "react";
import { GitBranch, Monitor } from "lucide-react";
import type { DraftCheckout } from "../../../shared/draft-checkout";
import { COMPARE_ONE_REPOSITORY, describeRepositories } from "../../../shared/project-repositories";
import type { WorktreeWorkspaceInfo } from "../../../shared/types";
import { ExistingEdits } from "./ExistingEdits";
import {
  LaunchMenu,
  type LaunchChoice,
  type LaunchChoiceGroup,
  type LaunchMenuHandle,
} from "./LaunchMenu";
import "./repository-launch.css";

type CheckoutMode = DraftCheckout["mode"];

/** Which computer a build uses. Home always works on this one. */
export interface LaunchComputer {
  value: string;
  choices: LaunchChoice[];
  onSelect: (value: string) => void;
}

interface LaunchLineProps {
  folder: ReactNode;
  workspaceId?: string;
  /** Git facts about the folder; absent outside a repository or before the first read. */
  info?: WorktreeWorkspaceInfo;
  /** Leave out where the folder has no Git choices to offer. */
  checkout?: DraftCheckout;
  /** Why new branches are not available here. */
  unavailable?: string;
  compareUnavailable?: string;
  /** The commit a new branch starts from. */
  commit?: string;
  computer?: LaunchComputer;
  busy?: boolean;
  placeHandle?: Ref<LaunchMenuHandle>;
  placeKeys?: { keys: string; ariaKeys: string };
  onMode: (mode: CheckoutMode) => void;
  onBranch: (branch: string | undefined) => void;
  onRefresh?: () => void;
  /** Reminders about the next session, on the right. */
  children?: ReactNode;
}

/** Same limit as the main process: a longer name cannot be used as a starting branch. */
const MAX_BRANCH_NAME = 250;

export function placeChoices(input: {
  branch?: string;
  available: boolean;
  unavailable?: string;
  compareUnavailable?: string;
  /** The folders of the project's repositories, when it holds several. */
  repositories?: string[];
}): LaunchChoice[] {
  const reason = input.available ? undefined : input.unavailable;
  const { repositories } = input;
  return [
    {
      value: "local",
      label: "In this folder",
      detail: input.branch ? `Changes your files on ${input.branch}` : "Changes your files",
    },
    {
      value: "worktree",
      label: "On a new branch",
      detail:
        reason ??
        (repositories
          ? `One in ${repositories.length > 2 ? "each of " : ""}${describeRepositories(repositories)}`
          : "Your files stay as they are until you merge"),
      disabled: !input.available,
    },
    {
      value: "compare",
      label: "Compare approaches",
      // The reason is already on the row above.
      detail: input.available
        ? (input.compareUnavailable ??
          (repositories ? COMPARE_ONE_REPOSITORY : undefined) ??
          "Same request on separate branches, then keep one")
        : undefined,
      disabled: !input.available || Boolean(input.compareUnavailable || repositories),
    },
  ];
}

export function branchChoices(info: WorktreeWorkspaceInfo, selected?: string): LaunchChoice[] {
  const current = info.currentBranch || "HEAD";
  const missing = selected && selected !== current && !info.branches.includes(selected);
  return [
    { value: "", label: current, detail: "Current branch" },
    ...(missing
      ? [{ value: selected, label: selected, detail: "Unavailable", disabled: true }]
      : []),
    ...info.branches
      .filter((name) => name !== current)
      .map((name) => ({ value: name, label: name, disabled: name.length > MAX_BRANCH_NAME })),
  ];
}

/** The branch the folder is on: with several repositories only when they all agree. */
function folderBranch(info: WorktreeWorkspaceInfo): string | undefined {
  if (!info.repositories) return info.currentBranch || "HEAD";
  const branches = new Set(info.repositories.map((item) => item.branch));
  return branches.size === 1 ? [...branches][0] : undefined;
}

/** Undefined when a count is missing, as an unknown number of edits isn't none. */
export function existingEditCount(info: WorktreeWorkspaceInfo): number | undefined {
  if (!info.repositories) return info.dirtyFiles;
  let sum = 0;
  for (const { dirtyFiles } of info.repositories) {
    if (dirtyFiles === undefined) return undefined;
    sum += dirtyFiles;
  }
  return sum;
}

/** The one line under the message box, on Home and in Build: folder, branch and existing edits. */
export function LaunchLine({
  folder,
  workspaceId,
  info,
  checkout,
  unavailable,
  compareUnavailable,
  commit,
  computer,
  busy,
  placeHandle,
  placeKeys,
  onMode,
  onBranch,
  onRefresh,
  children,
}: LaunchLineProps) {
  const available = info?.available === true;
  const mode = checkout?.mode ?? "local";
  const isolated = mode !== "local";
  const repositories = info?.repositories?.map((item) => item.path);
  const branch = available && info ? folderBranch(info) : undefined;
  const selected = checkout?.branch === branch ? undefined : checkout?.branch || undefined;
  const missing = Boolean(available && selected && !info?.branches.includes(selected));
  const computerLabel = computer?.choices.find((choice) => choice.value === computer.value)?.label;
  const elsewhere = computer && computer.value !== computer.choices[0]?.value;
  const place =
    mode === "compare" ? "Compare approaches" : mode === "worktree" ? "New branch" : branch;
  const label = !place
    ? (computerLabel ?? "In this folder")
    : elsewhere && computerLabel
      ? `${place} · ${computerLabel}`
      : place;
  const groups: LaunchChoiceGroup[] = [
    {
      heading: computer ? "Where changes go" : undefined,
      value: mode,
      choices: placeChoices({
        branch,
        available,
        unavailable,
        compareUnavailable,
        repositories,
      }),
      onSelect: (value) => onMode(value as CheckoutMode),
    },
    ...(computer ? [{ heading: "Computer", ...computer }] : []),
  ];
  const edits = info && existingEditCount(info);
  return (
    <div className="launch-line">
      {folder}
      {checkout && (
        <LaunchMenu
          name="Where to work"
          label={label}
          title={`Where to work${placeKeys ? ` (${placeKeys.keys})` : ""}`}
          icon={place ? GitBranch : Monitor}
          groups={groups}
          disabled={busy}
          onOpen={onRefresh}
          handle={placeHandle}
          keyShortcuts={placeKeys?.ariaKeys}
        />
      )}
      {checkout && isolated && available && info && !repositories && (
        <LaunchMenu
          name="Starting branch"
          label={`from ${selected ?? branch}`}
          title={commit ? `Starts at commit ${commit.slice(0, 8)}` : "Starting branch"}
          groups={[
            {
              value: selected ?? "",
              choices: branchChoices(info, selected),
              onSelect: (value) => onBranch(value || undefined),
            },
          ]}
          disabled={busy}
          invalid={missing}
          onOpen={onRefresh}
        />
      )}
      {checkout && available && workspaceId && Boolean(edits) && (
        <ExistingEdits
          workspaceId={workspaceId}
          branch={branch}
          count={edits}
          isolated={isolated}
          isSubfolder={info?.isSubfolder}
          refresh={onRefresh}
        />
      )}
      {children && <div className="launch-line-end">{children}</div>}
    </div>
  );
}
