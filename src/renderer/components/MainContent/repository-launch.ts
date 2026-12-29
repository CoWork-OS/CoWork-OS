import {
  BUILTIN_ACCESS_PROFILE_IDS,
  type AccessProfileDefinition,
} from "../../../shared/access-profiles";
import type { DraftCheckout } from "../../../shared/draft-checkout";
import { draftModelConfig, type DraftModel, type DraftProgram } from "../../../shared/draft-model";
import type { ClaudeCodeState } from "../../../shared/claude-code-runtime";
import type { ConnectedAgentsState } from "../../../shared/connected-agents";
import { comparisonProgramConfig, comparisonProgramProblem } from "./comparison-programs";
import { getLlmModelReasoningEfforts } from "../../../shared/llm-model-selection";
import { matchesShortcut, type ShortcutPress } from "../CommandMenu/shortcut-overrides";
import type {
  AgentConfig,
  LLMModelInfo,
  LLMProviderInfo,
  LLMProviderType,
  WorktreeRepositoryStart,
  WorktreeStart,
  WorktreeWorkspaceInfo,
} from "../../../shared/types";
import { COMPARE_ONE_REPOSITORY, sameStarts } from "../../../shared/project-repositories";
import type { CreateTaskOptions } from "./main-content-types";

export interface RepositoryPreview {
  workspaceId: string;
  info?: WorktreeWorkspaceInfo;
  checkout: DraftCheckout;
  commit?: string;
  /** Instead of `commit`, in a folder that holds several repositories. */
  repositories?: WorktreeRepositoryStart[];
  error?: string;
}

/** Only the new repository prompt handles these chords, Cmd/Ctrl+Shift+M and O unless changed.
 * Don't override editor navigation, input methods, or the system's Control+Shift+L live-session
 * key. */
export function repositoryShortcut(
  event: ShortcutPress & Pick<KeyboardEvent, "isComposing" | "repeat">,
  mac: boolean,
) {
  if (event.isComposing || event.repeat) return;
  if (matchesShortcut("repository-model", event, mac)) return "models";
  if (matchesShortcut("repository-checkout", event, mac)) return "checkout";
}

export function checkoutAccessDescription(profile: AccessProfileDefinition): string {
  if (profile.sandbox === "read-only") return "Can read files only.";
  switch (profile.id) {
    case BUILTIN_ACCESS_PROFILE_IDS.askForApproval:
      return "Can edit the project. Asks before accessing other folders or the network.";
    case BUILTIN_ACCESS_PROFILE_IDS.approveForMe:
      return "Can edit the project. Other folders and network requests get automatic review.";
    case BUILTIN_ACCESS_PROFILE_IDS.fullAccess:
      return "Local and network access without routine prompts. Some actions still require consent.";
    default:
      return profile.description;
  }
}

export function previewProblem(
  preview: RepositoryPreview,
  access?: AccessProfileDefinition,
  executionMode?: CreateTaskOptions["executionMode"],
): string | undefined {
  const { checkout, info, commit, repositories, error } = preview;
  if (checkout.mode === "local") return;
  if (!info?.available || info.workspaceId !== preview.workspaceId)
    return error || info?.reason || "Checking the repository…";
  if (access?.sandbox === "read-only")
    return "Isolation needs a writable project. Choose Local or change access.";
  if (
    checkout.branch &&
    (!info.branches.includes(checkout.branch) || checkout.branch.length > 250)
  ) {
    return "This branch is unavailable. Choose a starting branch.";
  }
  if (error) return error;
  if (info.repositories) {
    if (checkout.mode === "compare") return `Compare approaches: ${COMPARE_ONE_REPOSITORY}.`;
    if (!repositories?.length) return "Checking the starting commit…";
  } else if (!commit || !/^[0-9a-f]{40}$/i.test(commit)) return "Checking the starting commit…";
  if (checkout.mode !== "compare" && !checkout.check?.trim()) return;
  if (access?.shellAccess === false)
    return "This access profile cannot run checks. Change access or use a single branch without a command.";
  if (!checkout.check?.trim()) return "Enter one command to check both approaches.";
  if (executionMode && executionMode !== "execute")
    return "Choose Do to run a branch check or clear the check command.";
}

export function modelFromPicker(
  selection: DraftModel,
  models: readonly LLMModelInfo[],
): DraftModel {
  const { modelKey, providerType, reasoningEffort } = selection;
  const model = models.find((entry) => entry.key === modelKey);
  const efforts =
    model?.reasoningEfforts ??
    getLlmModelReasoningEfforts(providerType, modelKey, model?.openaiAuthMethod);
  return {
    providerType,
    modelKey,
    ...(reasoningEffort && efforts.includes(reasoningEffort) ? { reasoningEffort } : {}),
  };
}

export function comparisonProblem(
  options: CreateTaskOptions | undefined,
  program: boolean,
): string | undefined {
  if (program && (options?.agentConfig?.temporary || options?.integrationMentions?.length)) {
    return "Installed programs cannot run temporary sessions or use integration mentions.";
  }
  if (options?.executionMode && options.executionMode !== "execute")
    return "Choose Do to run and check both approaches.";
  if (
    options?.agentMentions?.length ||
    options?.assignedAgentRoleId ||
    options?.collaborativeMode ||
    options?.autonomousMode ||
    options?.multitaskMode ||
    options?.verificationAgent
  ) {
    return "Use a single agent per approach. Turn off extra agents and autonomous mode before comparing.";
  }
}

/** Take a snapshot of the native model the person saw on entering Compare.
 * A later change to A must not also silently change B. Installed programs and
 * disconnected providers require an explicit second pick. */
export function comparisonCheckout(
  checkout: DraftCheckout,
  firstModel: DraftModel,
  firstProgram?: DraftProgram,
  providers?: readonly Pick<LLMProviderInfo, "type" | "configured">[],
): DraftCheckout {
  const seed =
    !checkout.alternative &&
    !checkout.alternativeProgram &&
    !firstProgram &&
    providers?.some((entry) => entry.type === firstModel.providerType && entry.configured);
  return { ...checkout, mode: "compare", ...(seed ? { alternative: firstModel } : {}) };
}

export interface LaunchRepositoryRequest {
  preview: RepositoryPreview;
  title: string;
  options?: CreateTaskOptions;
  firstModel: DraftModel;
  firstProgram?: DraftProgram;
  access?: AccessProfileDefinition;
  catalog: {
    getClaudeCodeState?: () => Promise<ClaudeCodeState>;
    getConnectedAgents?: () => Promise<ConnectedAgentsState>;
    getLLMConfigStatus: () => Promise<{
      providers: readonly Pick<LLMProviderInfo, "type" | "configured">[];
    }>;
    getProviderModels: (provider: LLMProviderType) => Promise<readonly LLMModelInfo[]>;
  };
  isCurrent: () => boolean;
  resolveBase: (input: { workspaceId: string; branch?: string }) => Promise<WorktreeStart>;
  create: (title: string, options: CreateTaskOptions) => Promise<boolean | void>;
  groupId: () => string;
  onPartial: (firstTaskId?: string, reason?: string) => void;
}

/** Re-read both routes before admitting either paid run. The host still checks each
 * task at creation time, as a provider may disappear between the two launches. */
export async function comparisonRoutes(
  catalog: LaunchRepositoryRequest["catalog"],
  checkout: DraftCheckout,
  firstModel: DraftModel,
  firstProgram?: DraftProgram,
  access?: AccessProfileDefinition,
): Promise<AgentConfig[]> {
  const programs = [firstProgram, checkout.alternativeProgram];
  const models = [firstModel, checkout.alternative ?? firstModel];
  const [claude, connected] = await Promise.all([
    programs.some((program) => program?.kind === "claude-code")
      ? catalog.getClaudeCodeState?.()
      : undefined,
    programs.some((program) => program?.kind === "agent")
      ? catalog.getConnectedAgents?.()
      : undefined,
  ]);
  const offers = { claude, agents: connected?.agents, installed: connected?.programs };
  const problem = comparisonProgramProblem(checkout, firstProgram, offers, access);
  if (problem) throw new Error(problem);
  const { providers } = programs.every(Boolean)
    ? { providers: [] }
    : await catalog.getLLMConfigStatus();
  const loaded = new Map<LLMProviderType, readonly LLMModelInfo[]>();
  for (const [index, model] of models.entries()) {
    if (programs[index]) continue;
    const label = index ? "Approach B" : "Approach A";
    if (!providers.some((provider) => provider.type === model.providerType && provider.configured))
      throw new Error(`${label} needs a connected provider. Reconnect it or choose another model.`);
    const list =
      loaded.get(model.providerType) ?? (await catalog.getProviderModels(model.providerType));
    loaded.set(model.providerType, list);
    const info = list.find((entry) => entry.key === model.modelKey);
    if (!info)
      throw new Error(`${label}’s model is unavailable. Choose another model before starting.`);
    if (model.reasoningEffort && !modelFromPicker(model, list).reasoningEffort)
      throw new Error(`${label}’s effort is unavailable. Choose the model again before starting.`);
  }
  return programs.map((program, index) =>
    program ? comparisonProgramConfig(program, offers) : draftModelConfig(models[index]),
  );
}

/** Never share an uncommitted checkout between two agents. The preview is checked once and the
 * very same resolved commit, user prompt and success criterion go to both ordinary tasks. */
export async function launchRepositoryTask(input: LaunchRepositoryRequest): Promise<boolean> {
  const { preview, options, isCurrent, create, title } = input;
  const { checkout, workspaceId } = preview;
  const issue = previewProblem(preview, input.access, options?.executionMode);
  if (issue) throw new Error(issue);
  if (!isCurrent()) return false;
  if (checkout.mode === "local") {
    return (
      (await create(title, {
        ...options,
        agentConfig: { ...options?.agentConfig, worktreeMode: "local" },
      })) !== false
    );
  }
  const compare = checkout.mode === "compare";
  let candidates: AgentConfig[] = [];
  if (compare) {
    if (options?.agentConfig?.externalRuntime && !input.firstProgram)
      throw new Error("Review the selected program for approach A before sending.");
    const problem = comparisonProblem(
      options,
      Boolean(input.firstProgram || checkout.alternativeProgram),
    );
    if (problem) throw new Error(problem);
    candidates = await comparisonRoutes(
      input.catalog,
      checkout,
      input.firstModel,
      input.firstProgram,
      input.access,
    );
    if (!isCurrent()) return false;
  }
  const { commit, repositories } = await input.resolveBase({
    workspaceId,
    ...(checkout.branch ? { branch: checkout.branch } : {}),
  });
  if (!isCurrent()) return false;
  if (commit !== preview.commit || !sameStarts(repositories, preview.repositories))
    throw new Error("The starting commit changed. Review the refreshed branch before sending.");
  const config = {
    ...options?.agentConfig,
    worktreeMode: "worktree" as const,
    ...(repositories ? { worktreeRepositories: repositories } : { worktreeBaseCommit: commit }),
    ...(!compare && checkout.check?.trim() ? { worktreeCheckCommand: checkout.check.trim() } : {}),
    ...(checkout.branch ? { worktreeBaseBranch: checkout.branch } : {}),
  };
  if (!compare) return (await create(title, { ...options, agentConfig: config })) !== false;

  // The prompt, access and checkout are shared. Route B must not inherit A's
  // program, provider pin, effort or profile, even when crossing runtime types.
  delete config.externalRuntime;
  delete config.providerType;
  delete config.modelPinned;
  delete config.modelKey;
  delete config.modelOptions;
  delete config.llmProfile;
  delete config.llmProfileForced;
  const compareGroupId = input.groupId();
  let firstTaskId: string | undefined;
  let admitted = false;
  for (const [index, route] of candidates.entries()) {
    if (!isCurrent()) {
      if (admitted) input.onPartial(firstTaskId);
      return false;
    }
    const label = index ? "B" : "A";
    try {
      const result = await create(`Approach ${label} · ${title}`.slice(0, 500), {
        ...options,
        generateTitle: false,
        openAfterCreate: index === 0 ? false : options?.openAfterCreate,
        onCreated: (id) => {
          if (!index) firstTaskId = id;
          options?.onCreated?.(id);
        },
        agentConfig: {
          ...config,
          ...route,
          compareGroupId,
          compareVariant: index + 1,
          compareCheckCommand: checkout.check!.trim(),
        },
      });
      if (result === false) {
        if (admitted) input.onPartial(firstTaskId);
        return false;
      }
      admitted = true;
    } catch (error) {
      if (!admitted) throw error;
      input.onPartial(firstTaskId, error instanceof Error ? error.message : undefined);
      return false;
    }
  }
  return admitted;
}
