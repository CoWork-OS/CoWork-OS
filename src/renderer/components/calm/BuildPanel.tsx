import { classifyRunOutcome, type RunSnapshot } from "../../../shared/run-outcome";
import { draftModelProblem, needsDraftConnection } from "../../../shared/draft-model";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowUp,
  ChevronRight,
  LayoutDashboard,
  AppWindow,
  Gauge,
  Plus,
  TriangleAlert,
} from "lucide-react";
import {
  isTempWorkspaceId,
  type AgentConfig,
  type TaskStatus,
  type Workspace,
  WorktreeStart,
} from "../../../shared/types";
import { COMPARE_ONE_REPOSITORY } from "../../../shared/project-repositories";
import { getWorkspaceStatusFolderLabel } from "../MainContent/welcome-suggestions";
import { useIsCalmTheme } from "../../hooks/useIsCalmTheme";
import { ModelDropdown, type ModelDropdownProps } from "../MainContent/ModelDropdown";
import { LaunchLine } from "../MainContent/LaunchLine";
import { LaunchOptions } from "../MainContent/RepositoryLaunchControls";
import {
  comparisonProgramAccess,
  comparisonProgramPicker,
  comparisonProgramProblem,
} from "../MainContent/comparison-programs";
import {
  comparisonCheckout,
  comparisonRoutes,
  modelFromPicker,
} from "../MainContent/repository-launch";
import { useRepositoryPreview } from "../MainContent/useRepositoryPreview";
import { useClaudeCodeState } from "../../claude-code/use-claude-code";
import { useConnectedAgents } from "../../connected-agents/use-connected-agents";
import { type PendingAttachment } from "../MainContent/attachments";
import { hasHostMethod, isBrowserHost } from "../../host/browser-capabilities";
import {
  describeTaskComputerCapacity,
  useTaskComputerCapacity,
} from "../../hooks/useTaskComputerCapacity";
import { CalmFolderMenu } from "./CalmTopBar";
import { BuildAccessPicker, useBuildAccessProfile } from "./BuildAccessPicker";
import type { AccessProfileId } from "../../../shared/access-profiles";
import type { SettingsTab } from "../MainContent/main-content-types";
import { BUILD_FOCUS_COMPOSER_EVENT } from "./build-events";
import {
  BUILD_INSTRUCTIONS,
  GUEST_BUILD_INSTRUCTIONS,
  PROGRAM_COMPARISON_INSTRUCTIONS,
  getBuildComputerPolicyIssue,
} from "./build-task";
import { resolveAccessProfileDefinition } from "../../../shared/access-profiles";
import { UseCasesGallery } from "../UseCasesGallery";
import { OPEN_USE_CASES_EVENT } from "../use-cases-events";
import { AttachmentTile } from "../AttachmentTile";
import { BuildMergeReview } from "./BuildMergeReview";
import type { DraftCheckout } from "../../../shared/draft-checkout";
import { COMPOSER_DRAFT_MAX_TEXT_LENGTH } from "../../../shared/composer-drafts";
import {
  prepareBuildDraft,
  previewBuildAttachment,
  removeBuildFile,
  stageBuildFiles,
  type BuildDraft,
} from "./build-draft";

/** Where a build runs: its checkout, and for Build Compare the shared commit and check. */
export type BuildCheckoutOptions = Pick<
  AgentConfig,
  | "executionEnvironment"
  | "worktreeMode"
  | "worktreeBaseBranch"
  | "worktreeBaseCommit"
  | "worktreeRepositories"
  | "worktreeCheckCommand"
  | "compareGroupId"
  | "compareVariant"
  | "compareCheckCommand"
> & {
  route?: Pick<
    AgentConfig,
    "providerType" | "modelKey" | "modelPinned" | "modelOptions" | "externalRuntime"
  >;
  programComparison?: boolean;
  openAfterCreate?: boolean;
  onCreated?: (taskId: string) => void;
};

interface BuildPanelProps {
  draft: BuildDraft;
  onStart: (
    prompt: string,
    attachments?: PendingAttachment[],
    options?: { accessProfileId?: AccessProfileId } & BuildCheckoutOptions,
  ) => void | boolean | Promise<void | boolean>;
  /** Folder the new build task will run in. */
  workspace: Workspace | null;
  onSelectWorkspace: (workspace: Workspace) => void;
  onPickFolder: () => void;
  folderPickerUnavailableReason?: string;
  showWorkspacePaths?: boolean;
  /** Model picker shown in the composer, as in the modern theme. */
  model: ModelDropdownProps;
  onOpenSettings?: (tab?: SettingsTab) => void;
  /** Latest tasks started from Build, newest first. */
  recentBuilds?: RecentBuild[];
  onOpenPersonalApps?: (prompt: string) => void;
  onOpenBuild?: (taskId: string) => void;
}

export interface RecentBuild extends RunSnapshot {
  id: string;
  title: string;
  status: TaskStatus;
  updatedAt: number;
}

const RUNNING_STATUSES: ReadonlySet<TaskStatus> = new Set([
  "pending",
  "queued",
  "planning",
  "executing",
]);

export function getRecentBuildState(task: RecentBuild): { label: string; tone: string } {
  const outcome = classifyRunOutcome(task);
  if (outcome.successful) return { label: "ready", tone: "done" };
  if (outcome.kind === "active" && RUNNING_STATUSES.has(task.status))
    return { label: "building", tone: "running" };
  if (outcome.kind === "waiting") return { label: outcome.label, tone: "idle" };
  return { label: outcome.label, tone: "error" };
}

function formatAgo(timestamp: number, now = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - timestamp) / 60_000));
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.round(hours / 24)}d`;
}

const BUILD_STARTERS = [
  {
    id: "dashboard",
    icon: LayoutDashboard,
    title: "Dashboard from a spreadsheet",
    prompt: "Turn a spreadsheet I'll share into an interactive dashboard with filters and KPIs.",
  },
  {
    id: "tool",
    icon: AppWindow,
    title: "Small internal tool",
    prompt: "Build a small internal tool for my team. I'll describe what it should do.",
  },
  {
    id: "tracker",
    icon: Gauge,
    title: "Live status tracker",
    prompt: "Build a live status tracker that shows what is on track, at risk and blocked.",
  },
];

/** Same cap as the home composer: grow with the text, then scroll. */
const COMPOSER_MAX_HEIGHT = 200;

function splitPathLines(value: string): string[] {
  return value
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

/**
 * Build Compare: the same request as `count` worktree builds, all started from the commit the
 * branch points to now and all checked by the same command, to compare and merge one. Stops at
 * the first variant that is not admitted.
 */
export async function submitBuildCompare(
  onStart: BuildPanelProps["onStart"],
  text: string,
  attachments: PendingAttachment[],
  options: {
    workspaceId: string;
    branch?: string;
    count: number;
    check: string;
    accessProfileId?: AccessProfileId;
    routes?: AgentConfig[];
    expectedCommit?: string;
    isCurrent?: () => boolean;
    onPartial?: (started: number, firstTaskId?: string) => void;
    resolveBaseCommit: (input: { workspaceId: string; branch?: string }) => Promise<WorktreeStart>;
    newGroupId: () => string;
  },
): Promise<boolean> {
  const { commit } = await options.resolveBaseCommit({
    workspaceId: options.workspaceId,
    ...(options.branch ? { branch: options.branch } : {}),
  });
  if (!commit) throw new Error("Comparing approaches works in one repository at a time.");
  if (options.expectedCommit && commit !== options.expectedCommit)
    throw new Error("The starting commit changed. Review the refreshed branch before building.");
  const compareGroupId = options.newGroupId();
  const check = options.check.trim();
  const count = Math.min(Math.max(options.count, 2), 3);
  const programComparison = options.routes?.some((route) => route.externalRuntime);
  if (programComparison && (count !== 2 || !check))
    throw new Error("Compare installed programs in two branches with one check.");
  if (options.routes && (!options.routes[0] || !options.routes[1]))
    throw new Error("Choose a source for both approaches.");
  let firstTaskId: string | undefined;
  for (let variant = 1; variant <= count; variant += 1) {
    if (options.isCurrent && !options.isCurrent()) {
      if (variant > 1) options.onPartial?.(variant - 1, firstTaskId);
      return false;
    }
    const route = options.routes?.[variant === 2 ? 1 : 0];
    const admitted = await submitBuildTask(onStart, text, attachments, {
      ...(route
        ? {
            route,
            programComparison,
            openAfterCreate: variant === count,
            onCreated: (taskId: string) => {
              if (variant === 1) firstTaskId = taskId;
            },
          }
        : {}),
      ...(options.accessProfileId ? { accessProfileId: options.accessProfileId } : {}),
      worktreeMode: "worktree",
      ...(options.branch ? { worktreeBaseBranch: options.branch } : {}),
      worktreeBaseCommit: commit,
      compareGroupId,
      compareVariant: variant,
      ...(check ? { compareCheckCommand: check } : {}),
    }).catch((error) => {
      if (variant === 1) throw error;
      return false;
    });
    if (!admitted) {
      if (variant > 1) options.onPartial?.(variant - 1, firstTaskId);
      return false;
    }
  }
  return true;
}

export async function submitBuildTask(
  onStart: BuildPanelProps["onStart"],
  text: string,
  attachments: PendingAttachment[] = [],
  options?: { accessProfileId?: AccessProfileId } & BuildCheckoutOptions,
): Promise<boolean> {
  const trimmed =
    text.trim() || (attachments.length > 0 ? "Build something from the attached files." : "");
  if (!trimmed) return false;
  const instructions = options?.programComparison
    ? PROGRAM_COMPARISON_INSTRUCTIONS
    : options?.executionEnvironment
      ? GUEST_BUILD_INSTRUCTIONS
      : BUILD_INSTRUCTIONS;
  const result = await onStart(`${trimmed}\n\n${instructions}`, attachments, options);
  return result !== false;
}

/**
 * Entry point for building small apps, dashboards and tools from plain
 * language. Starts a normal task with instructions that steer it toward a
 * previewable web artifact.
 */
export function BuildPanel({
  draft,
  onStart,
  workspace,
  onSelectWorkspace,
  onPickFolder,
  folderPickerUnavailableReason,
  showWorkspacePaths,
  model,
  onOpenSettings,
  onOpenPersonalApps,
  recentBuilds = [],
  onOpenBuild,
}: BuildPanelProps) {
  const access = useBuildAccessProfile();
  const isCalm = useIsCalmTheme();
  const value = draft.draft?.text ?? "";
  const setValue = (text: string) => draft.update({ text });
  const checkout = draft.draft?.checkout ?? { mode: "local" };
  const setCheckout = (patch: Partial<DraftCheckout>) =>
    draft.update({ checkout: { ...checkout, ...patch } });
  const computer = checkout.computer ?? "host";
  const computerInputs = checkout.inputPaths ?? "";
  const computerOutputs = checkout.outputPaths ?? "";
  const checkoutMode = checkout.mode;
  const compareCount = checkout.variants ?? 2;
  const compareCheck = checkout.check ?? "";
  const [draftError, setDraftError] = useState<string | null>(null);
  const [partialBuild, setPartialBuild] = useState<{ count: number; taskId?: string }>();
  const activeKey = useRef<string | null>(draft.draftKey);
  useLayoutEffect(() => {
    activeKey.current = draft.draftKey;
    setDraftError(null);
    setPartialBuild(undefined);
    return () => {
      activeKey.current = null;
    };
  }, [draft.draftKey]);
  const isCurrent = () => activeKey.current === draft.draftKey;

  const project =
    workspace && !workspace.isTemp && !isTempWorkspaceId(workspace.id) ? workspace : undefined;
  const {
    preview,
    info: worktreeWorkspace,
    error: worktreeError,
    refresh: refreshRepository,
  } = useRepositoryPreview(
    project?.id,
    checkout,
    project
      ? {
          path: project.path,
          writable: project.permissions.write,
          useIsolationDefault: false,
        }
      : undefined,
  );
  const several = Boolean(worktreeWorkspace?.repositories);
  // Several repositories each start at their own branch, whatever was chosen in another folder.
  const startingBranch = (!several && checkout.branch) || "";
  const worktreeAvailable =
    worktreeWorkspace?.workspaceId === workspace?.id && worktreeWorkspace?.available === true;
  const worktreeReason = !project
    ? "Choose a Git project folder to use a worktree."
    : !hasHostMethod("getWorktreeWorkspaceInfo")
      ? "Worktree selection is unavailable on this host. Use the desktop app."
      : worktreeError || worktreeWorkspace?.reason || "Checking Git repository…";
  const [useCasesOpen, setUseCasesOpen] = useState(false);

  useEffect(() => {
    const onOpen = (event: Event) => {
      event.preventDefault();
      setUseCasesOpen(true);
    };
    window.addEventListener(OPEN_USE_CASES_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_USE_CASES_EVENT, onOpen);
  }, []);
  const [recentWorkspaces, setRecentWorkspaces] = useState<Workspace[]>([]);

  const loadRecentWorkspaces = useCallback(async () => {
    try {
      const workspaces = await window.electronAPI.listWorkspaces();
      setRecentWorkspaces(
        workspaces
          .filter((w: Workspace) => !w.isTemp && !isTempWorkspaceId(w.id))
          .sort(
            (a: Workspace, b: Workspace) =>
              (b.lastUsedAt ?? b.createdAt) - (a.lastUsedAt ?? a.createdAt),
          ),
      );
    } catch {
      setRecentWorkspaces([]);
    }
  }, []);
  const [submitting, setSubmitting] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const attachments = (draft.draft?.attachments ?? []).map(previewBuildAttachment);
  const canAttach = Boolean(
    workspace && hasHostMethod("selectFiles") && hasHostMethod("putComposerDraftAttachment"),
  );
  const [staging, setStaging] = useState(false);

  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, COMPOSER_MAX_HEIGHT)}px`;
  }, [value]);

  const attachFiles = async () => {
    if (!workspace || staging) return;
    setDraftError(null);
    setStaging(true);
    try {
      const pickerDefaultPath =
        !workspace.isTemp && !isTempWorkspaceId(workspace.id) ? workspace.path : undefined;
      const files = await window.electronAPI.selectFiles(pickerDefaultPath);
      if (files?.length && isCurrent())
        await stageBuildFiles(draft, workspace.id, files, isCurrent);
    } catch (error) {
      if (isCurrent())
        setDraftError(error instanceof Error ? error.message : "Could not attach the files.");
    } finally {
      setStaging(false);
      inputRef.current?.focus();
    }
  };

  // The composer is the view's starting point: focus it on arrival and when the
  // sidebar's New build asks again.
  useEffect(() => {
    const focusComposer = () => inputRef.current?.focus();
    focusComposer();
    window.addEventListener(BUILD_FOCUS_COMPOSER_EVENT, focusComposer);
    return () => window.removeEventListener(BUILD_FOCUS_COMPOSER_EVENT, focusComposer);
  }, []);

  const transferInputCount = splitPathLines(computerInputs).length;
  const transferOutputCount = splitPathLines(computerOutputs).length;
  const computerPolicyIssue = getBuildComputerPolicyIssue(
    computer,
    resolveAccessProfileDefinition(access.profileId, access.customProfiles),
  );
  const capacity = useTaskComputerCapacity(computer === "bot-desktop");
  const computerIssue =
    computerPolicyIssue ??
    (capacity && !capacity.available ? describeTaskComputerCapacity(capacity) : null);
  const missingBranch = Boolean(
    checkoutMode !== "local" &&
    worktreeAvailable &&
    startingBranch &&
    (!worktreeWorkspace?.branches.includes(startingBranch) || startingBranch.length > 250),
  );
  const comparing = checkoutMode === "compare";
  const waitingForCommit = comparing && !isBrowserHost() && !preview?.commit;
  const branchProblem = !worktreeAvailable
    ? worktreeReason
    : missingBranch
      ? "This branch is unavailable. Choose a starting branch."
      : comparing && several
        ? `Compare approaches: ${COMPARE_ONE_REPOSITORY}.`
        : (preview?.error ?? (waitingForCommit ? "Checking the starting commit…" : undefined));
  const firstModel =
    draft.draft?.model ??
    modelFromPicker(
      {
        providerType: model.selectedProvider,
        modelKey: model.selectedModel,
        reasoningEffort: model.selectedReasoningEffort,
      },
      model.models,
    );
  const firstProgram = draft.draft?.program;
  const programComparison = comparing && Boolean(firstProgram || checkout.alternativeProgram);
  const offerPrograms = !isBrowserHost() && Boolean(comparing || firstProgram);
  const claude = useClaudeCodeState(offerPrograms);
  const connected = useConnectedAgents(offerPrograms);
  const offers = offerPrograms
    ? { claude, agents: connected?.agents, installed: connected?.programs }
    : undefined;
  const programPicker = comparisonProgramPicker(
    offers,
    firstProgram,
    (program) => {
      if (!submitting) draft.update({ program, ...(!program ? { model: firstModel } : {}) });
    },
    onOpenSettings,
  );
  const profile = resolveAccessProfileDefinition(access.profileId, access.customProfiles);
  const modelProblem =
    (!firstProgram && draftModelProblem(draft.draft?.model, model.providers, model.models)) ||
    (firstProgram && !comparing
      ? "Choose Compare to use this program in Build, or choose a model."
      : undefined) ||
    (comparing &&
      (draftModelProblem(checkout.alternative, model.providers) ||
        comparisonProgramProblem(checkout, firstProgram, offers ?? {}, profile))) ||
    undefined;
  const connectBeforeBuilding = needsDraftConnection(
    model.providers,
    draft.draft?.model,
    Boolean(firstProgram),
  );
  const canSubmit =
    Boolean(workspace) &&
    !modelProblem &&
    !waitingForCommit &&
    !missingBranch &&
    !staging &&
    (value.trim().length > 0 || attachments.length > 0) &&
    !submitting &&
    !computerIssue &&
    (checkoutMode === "local" || worktreeAvailable);

  /**
   * Build Compare: the same request as several worktree builds, all started from one commit
   * and checked by the same command, to compare and merge one.
   */
  const submitCompare = async (text: string, files: PendingAttachment[]): Promise<boolean> => {
    const resolveBaseCommit = window.electronAPI?.resolveWorktreeBaseCommit;
    if (!workspace || !resolveBaseCommit) return false;
    const routes = await comparisonRoutes(
      window.electronAPI,
      checkout,
      firstModel,
      firstProgram,
      profile,
    );
    if (!isCurrent()) return false;
    return submitBuildCompare(onStart, text, files, {
      routes,
      expectedCommit: preview?.commit,
      isCurrent,
      onPartial: (count, taskId) => {
        if (isCurrent()) setPartialBuild({ count, taskId });
      },
      workspaceId: workspace.id,
      ...(startingBranch ? { branch: startingBranch } : {}),
      count: compareCount,
      check: compareCheck,
      accessProfileId: access.profileId,
      resolveBaseCommit: (input) => resolveBaseCommit(input),
      newGroupId: () => crypto.randomUUID(),
    });
  };

  const submit = async (text: string) => {
    if (!canSubmit || !workspace) return;
    if (connectBeforeBuilding) {
      if (onOpenSettings) onOpenSettings("llm");
      else setDraftError("Connect an AI source before building. Your draft is saved here.");
      return;
    }
    setDraftError(null);
    setPartialBuild(undefined);
    setSubmitting(true);
    try {
      const { saved, attachments: files } = await prepareBuildDraft(draft, workspace.id, isCurrent);
      const singleBase =
        checkoutMode === "worktree" && computer === "host"
          ? await window.electronAPI.resolveWorktreeBaseCommit({
              workspaceId: workspace.id,
              ...(startingBranch ? { branch: startingBranch } : {}),
            })
          : undefined;
      if (!isCurrent()) return;
      const admitted =
        checkoutMode === "compare"
          ? await submitCompare(text, files)
          : await submitBuildTask(onStart, text, files, {
              accessProfileId: access.profileId,
              worktreeMode: checkoutMode,
              ...(singleBase
                ? {
                    ...(singleBase.repositories
                      ? { worktreeRepositories: singleBase.repositories }
                      : { worktreeBaseCommit: singleBase.commit }),
                    ...(compareCheck.trim() ? { worktreeCheckCommand: compareCheck.trim() } : {}),
                  }
                : {}),
              ...(computer !== "host"
                ? {
                    executionEnvironment: {
                      backend: computer,
                      lifetime: "task" as const,
                      inputPaths: splitPathLines(computerInputs),
                      outputPaths: splitPathLines(computerOutputs),
                    },
                  }
                : {}),
              ...(checkoutMode === "worktree" && startingBranch
                ? { worktreeBaseBranch: startingBranch }
                : {}),
            });
      if (admitted) await draft.clearAfterAcceptedDraft(saved, saved.revision);
    } catch (error) {
      if (isCurrent()) {
        if (comparing) refreshRepository();
        setDraftError(error instanceof Error ? error.message : "Could not start this build.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="main-content calm-view calm-build">
      <UseCasesGallery
        open={useCasesOpen}
        contained
        initialCategory="build"
        onClose={() => setUseCasesOpen(false)}
        onSelect={(prompt) => {
          setValue(prompt);
          inputRef.current?.focus();
        }}
      />
      <div className="calm-view-inner calm-build-inner">
        <h1 className="calm-greeting calm-build-title">What should we build?</h1>
        <p className="calm-view-subtitle">
          {programComparison
            ? "Build the same app in two branches. Review each result before merging."
            : "Describe a dashboard, tool or small app."}
        </p>

        <form
          className="calm-build-composer"
          onSubmit={(event) => {
            event.preventDefault();
            void submit(value);
          }}
        >
          {attachments.length > 0 && (
            <div className="attachment-list calm-build-attachments">
              {attachments.map((attachment) => (
                <AttachmentTile
                  key={attachment.id}
                  attachment={attachment}
                  onRemove={() => removeBuildFile(draft, attachment.id)}
                  disabled={submitting || staging}
                />
              ))}
            </div>
          )}
          <textarea
            ref={inputRef}
            value={value}
            maxLength={COMPOSER_DRAFT_MAX_TEXT_LENGTH}
            disabled={!workspace || submitting}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void submit(value);
              }
            }}
            placeholder="Turn my supplier report into a live app for the team…"
            rows={1}
            aria-label="Describe what to build"
          />
          <div className="calm-build-controls">
            <button
              type="button"
              className="attachment-btn calm-build-attach"
              onClick={() => void attachFiles()}
              disabled={submitting || staging || !canAttach}
              title={canAttach ? "Add files" : "File uploads are unavailable on this host"}
              aria-label="Add files"
            >
              <Plus size={18} aria-hidden="true" />
            </button>
            <BuildAccessPicker
              profileId={access.profileId}
              customProfiles={access.customProfiles}
              approvalPromptsEnabled={access.approvalPromptsEnabled}
              onSelect={access.select}
              onOpenSettings={onOpenSettings ? () => onOpenSettings("system") : undefined}
              disabled={submitting}
            />
            <div className="calm-build-send">
              <ModelDropdown
                {...model}
                {...programPicker}
                repositoryDraft={comparing || Boolean(firstProgram)}
                scopeLabel={comparing ? "Approach A" : model.scopeLabel}
                variant="label"
                align="right"
              />
              <button
                type="submit"
                className={isCalm ? "calm-send-button" : "lets-go-btn lets-go-btn-sm"}
                disabled={!canSubmit}
                aria-label={connectBeforeBuilding ? "Connect AI to build" : "Start building"}
                title={connectBeforeBuilding ? "Connect AI to build" : "Start building"}
              >
                <ArrowUp size={16} aria-hidden="true" />
              </button>
            </div>
          </div>
        </form>

        <LaunchLine
          folder={
            <CalmFolderMenu
              scope={{
                label: getWorkspaceStatusFolderLabel(workspace),
                workspaces: recentWorkspaces,
                activeWorkspaceId: workspace?.id,
                onSelect: onSelectWorkspace,
                onNewFolder: onPickFolder,
                onNewFolderDisabledReason: folderPickerUnavailableReason,
                showWorkspacePaths,
                onOpen: () => void loadRecentWorkspaces(),
              }}
            />
          }
          workspaceId={workspace?.id}
          info={worktreeWorkspace?.workspaceId === workspace?.id ? worktreeWorkspace : undefined}
          checkout={checkout}
          unavailable={worktreeReason}
          compareUnavailable={
            computer === "host" ? undefined : "Compare works on this computer only"
          }
          commit={preview?.commit}
          busy={submitting}
          computer={{
            value: computer,
            choices: [
              { value: "host", label: isBrowserHost() ? "The server" : "This computer" },
              ...[
                {
                  value: "bot-desktop",
                  label: "Fresh Linux computer",
                  detail: capacity?.available
                    ? `Deleted when the task ends. ${describeTaskComputerCapacity(capacity)}`
                    : "Deleted when the task ends",
                },
                { value: "cua", label: "Fresh Cua Space", detail: "Deleted when the task ends" },
              ].map((choice) => ({ ...choice, disabled: comparing })),
            ],
            onSelect: (value) =>
              setCheckout({
                computer: value === "host" ? undefined : (value as DraftCheckout["computer"]),
              }),
          }}
          onMode={(mode) =>
            setCheckout(
              mode === "compare"
                ? comparisonCheckout(checkout, firstModel, firstProgram, model.providers)
                : { mode },
            )
          }
          onBranch={(branch) => setCheckout({ branch })}
          onRefresh={refreshRepository}
        />
        {(checkoutMode !== "local" || worktreeWorkspace?.isSubfolder) && (
          <LaunchOptions
            preview={preview ?? { workspaceId: workspace?.id ?? "", checkout }}
            firstModel={firstModel}
            firstProgram={firstProgram}
            offers={offers}
            models={model.models}
            providers={model.providers}
            onOpenSettings={onOpenSettings}
            onCheckout={setCheckout}
            busy={submitting}
            offerCheck={computer === "host" && worktreeAvailable}
            offerThirdRun={!programComparison}
            checkRequired={programComparison}
            problem={branchProblem}
            access={
              programComparison
                ? comparisonProgramAccess(
                    firstProgram,
                    checkout.alternativeProgram,
                    profile,
                    offers,
                  )
                : undefined
            }
            onRefresh={refreshRepository}
            onSubmit={() => void submit(value)}
          />
        )}
        {partialBuild && (
          <p className="calm-build-notice" role="alert">
            <TriangleAlert size={14} aria-hidden="true" />
            <span>
              {partialBuild.count === 1 ? "Approach A started." : "Approaches A and B started."} The
              next approach could not start. Your draft is here. Sending again starts a new
              comparison.
            </span>
            {partialBuild.taskId && onOpenBuild && (
              <button type="button" onClick={() => onOpenBuild(partialBuild.taskId!)}>
                Open approach A
              </button>
            )}
          </p>
        )}
        {(draftError || modelProblem) && (
          <p className="calm-build-notice" role="alert">
            <TriangleAlert size={14} aria-hidden="true" />
            <span>{modelProblem ?? draftError}</span>
          </p>
        )}
        {computerIssue ? (
          <p className="calm-build-notice" role="status">
            <TriangleAlert size={14} aria-hidden="true" />
            <span>{computerIssue}</span>
          </p>
        ) : null}
        {computer !== "host" && checkoutMode !== "compare" ? (
          <details className="calm-build-transfers">
            <summary>
              <ChevronRight className="calm-build-transfers-chevron" size={14} aria-hidden="true" />
              <span>Files for this computer</span>
              <span className="calm-build-transfers-count">
                {transferInputCount || transferOutputCount
                  ? `${transferInputCount} in · ${transferOutputCount} out`
                  : "None selected"}
              </span>
            </summary>
            <div className="calm-build-transfer-fields">
              <label>
                <span className="calm-build-transfer-label">Input files</span>
                <span className="calm-build-transfer-hint">
                  From this folder, one path per line
                </span>
                <textarea
                  value={computerInputs}
                  rows={3}
                  spellCheck={false}
                  placeholder="data/input.csv"
                  maxLength={32768}
                  onChange={(event) => setCheckout({ inputPaths: event.target.value })}
                />
              </label>
              <label>
                <span className="calm-build-transfer-label">Result files</span>
                <span className="calm-build-transfer-hint">
                  From its work folder, one path per line
                </span>
                <textarea
                  value={computerOutputs}
                  rows={3}
                  spellCheck={false}
                  placeholder="result.csv"
                  maxLength={32768}
                  onChange={(event) => setCheckout({ outputPaths: event.target.value })}
                />
              </label>
            </div>
            <p className="calm-build-transfer-note">
              Only listed files are copied in. Results are saved before the fresh computer is
              deleted. Needs Docker, Podman or Cua Spaces.
            </p>
          </details>
        ) : null}
        <div className="calm-build-starters">
          {BUILD_STARTERS.map((starter) => {
            const Icon = starter.icon;
            return (
              <button
                key={starter.id}
                type="button"
                className="calm-build-starter"
                onClick={() => {
                  setValue(starter.prompt);
                  inputRef.current?.focus();
                }}
              >
                <Icon size={18} aria-hidden="true" />
                <span>{starter.title}</span>
              </button>
            );
          })}
        </div>

        {workspace && worktreeAvailable && (
          <BuildMergeReview workspaceId={workspace.id} onOpenBuild={onOpenBuild} />
        )}

        {recentBuilds.length > 0 && onOpenBuild && (
          <section className="calm-build-recent" aria-label="Recent builds">
            <div className="calm-build-recent-head">
              <span>recent builds</span>
            </div>
            <ul>
              {recentBuilds.map((build) => {
                const state = getRecentBuildState(build);
                return (
                  <li key={build.id}>
                    <button
                      type="button"
                      className="calm-build-recent-row"
                      onClick={() => onOpenBuild(build.id)}
                    >
                      <span
                        className={`calm-build-recent-dot tone-${state.tone}`}
                        aria-hidden="true"
                      />
                      <span className="calm-build-recent-title">{build.title}</span>
                      <span className={`calm-build-recent-state tone-${state.tone}`}>
                        {state.label}
                      </span>
                      <span className="calm-build-recent-time">{formatAgo(build.updatedAt)}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        <div className="calm-build-links">
          <button
            type="button"
            className="use-cases-link use-cases-welcome-link"
            onClick={() => setUseCasesOpen(true)}
          >
            See what people build with CoWork OS
          </button>
          {onOpenPersonalApps && (
            <button
              type="button"
              className="use-cases-link use-cases-welcome-link"
              onClick={() => onOpenPersonalApps(value.trim())}
            >
              Build a personal app
            </button>
          )}
        </div>
      </div>
    </main>
  );
}
