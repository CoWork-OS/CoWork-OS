import { LLM_PROVIDER_TYPES, type LLMProviderType, type Workspace } from "../../../shared/types";
import { getLanguage, SUPPORTED_LANGUAGES } from "../../i18n";
import { translate } from "../../i18n/catalog";

/** What runs the first task: a model CoWork is connected to, or the person's own Claude Code. */
export type FirstTaskRoute =
  | { providerType: LLMProviderType; modelKey: string }
  | { runtime: "claude-code" };

export function firstTaskRoute(config: {
  currentProvider: LLMProviderType;
  currentModel: string;
}): FirstTaskRoute {
  return { providerType: config.currentProvider, modelKey: config.currentModel };
}

export function sameFirstTaskRoute(a?: FirstTaskRoute, b?: FirstTaskRoute): boolean {
  if (!a || !b) return a === b;
  if ("runtime" in a || "runtime" in b) return "runtime" in a && "runtime" in b;
  return a.providerType === b.providerType && a.modelKey === b.modelKey;
}

function restoreRoute(route: unknown): FirstTaskRoute | undefined {
  if (!route || typeof route !== "object") return;
  const { runtime, providerType, modelKey } = route as Record<string, unknown>;
  if (runtime === "claude-code") return { runtime };
  const provider = LLM_PROVIDER_TYPES.find((type) => type === providerType);
  if (!provider || typeof modelKey !== "string" || !modelKey.trim() || modelKey.length > 200) {
    return;
  }
  return { providerType: provider, modelKey };
}

export type OnboardingExit =
  | { kind: "skip" | "explore" | "cancel" }
  | {
      kind: "submit" | "retry";
      prompt: string;
      workspaceId: string | null;
      route?: FirstTaskRoute;
    };

export interface FirstTaskDraft {
  prompt: string;
  workspaceId: string | null;
  submissionId: string;
  route?: FirstTaskRoute;
  /** A retry after losing the host reply must use exactly the same temporary workspace. */
  temporaryWorkspace?: Workspace;
  message?: string;
}

export type FirstTaskCommand = FirstTaskDraft & { kind: "submit" | "retry" };

export function firstTaskAction(
  prompt: string,
  workspaceId: string | null,
  draft?: FirstTaskDraft,
): OnboardingExit | undefined {
  if (!prompt.trim()) return;
  const retry = draft?.workspaceId === workspaceId && draft.prompt.trim() === prompt.trim();
  return { kind: retry ? "retry" : "submit", prompt, workspaceId };
}

export type FirstTaskNoticeKey =
  | "onboarding.firstTask.workspaceChanged"
  | "onboarding.firstTask.unconfirmed"
  | "onboarding.firstTask.routeChanged"
  | "onboarding.firstTask.couldNotCreateWorkspace";

const FIRST_TASK_NOTICE_KEYS: readonly FirstTaskNoticeKey[] = [
  "onboarding.firstTask.workspaceChanged",
  "onboarding.firstTask.unconfirmed",
  "onboarding.firstTask.routeChanged",
  "onboarding.firstTask.couldNotCreateWorkspace",
];

/**
 * Retained for App.tsx, which throws this message when the workspace changes mid-setup.
 * The onboarding flow re-resolves it through matchFirstTaskMessageKey, so the value stays
 * owned by the catalog instead of being a second copy of the English string.
 */
export const FIRST_TASK_WORKSPACE_CHANGED = translate(
  "en",
  "onboarding.firstTask.workspaceChanged",
);

/**
 * Maps an emitted notice back to its catalog key, in either language, so a view can
 * re-resolve it in the current language instead of showing the language it was emitted in.
 */
export function matchFirstTaskMessageKey(message: string): FirstTaskNoticeKey | null {
  for (const key of FIRST_TASK_NOTICE_KEYS) {
    for (const language of SUPPORTED_LANGUAGES) {
      if (translate(language, key) === message) return key;
    }
  }
  return null;
}

/** Resolves a notice in the given language; defaults to the language at emission time. */
export type FirstTaskNoticeResolver = (key: FirstTaskNoticeKey) => string;

const defaultNoticeResolver: FirstTaskNoticeResolver = (key) => translate(getLanguage(), key);

type DraftStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const DRAFT_KEY = "cowork:first-task:draft:v1";
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

/** Reloads of the same window restore text and identity only. Never hydrate workspace objects,
 * permissions, credentials or a command from a browser storage record. */
function restoreDraft(
  storage?: DraftStore,
  resolveNotice: FirstTaskNoticeResolver = defaultNoticeResolver,
): FirstTaskDraft | undefined {
  try {
    const raw = storage?.getItem(DRAFT_KEY);
    if (!raw) return;
    const { prompt, workspaceId, submissionId, route } = JSON.parse(raw);
    if (
      typeof prompt !== "string" ||
      !prompt.trim() ||
      prompt.length > 500_000 ||
      typeof submissionId !== "string" ||
      !UUID.test(submissionId) ||
      (workspaceId !== null &&
        (typeof workspaceId !== "string" || !workspaceId.trim() || workspaceId.length > 256))
    )
      return;
    const restoredRoute = restoreRoute(route);
    if (route !== undefined && !restoredRoute) return;
    return {
      prompt,
      workspaceId,
      submissionId,
      message: resolveNotice("onboarding.firstTask.unconfirmed"),
      ...(restoredRoute ? { route: restoredRoute } : {}),
    };
  } catch {
    return;
  }
}

/**
 * A draft is never executable. A click creates one command, consumed at most once after
 * setup and the disclaimer. Command identity fences late replies even when a retry reuses
 * the host submission id.
 */
export class FirstTaskSubmission {
  private command?: FirstTaskCommand;
  private running = false;
  private saved?: FirstTaskDraft;

  constructor(
    private readonly storage?: DraftStore,
    private readonly resolveNotice: FirstTaskNoticeResolver = defaultNoticeResolver,
  ) {
    this.saved = restoreDraft(storage, resolveNotice);
  }

  static forWindow() {
    try {
      return new FirstTaskSubmission(window.sessionStorage);
    } catch {
      return new FirstTaskSubmission();
    }
  }

  private remember(draft?: FirstTaskDraft) {
    this.saved = draft;
    try {
      if (!draft) this.storage?.removeItem(DRAFT_KEY);
      else
        this.storage?.setItem(
          DRAFT_KEY,
          JSON.stringify({
            prompt: draft.prompt,
            submissionId: draft.submissionId,
            workspaceId: draft.temporaryWorkspace?.id ?? draft.workspaceId,
            route: draft.route,
          }),
        );
    } catch {
      // Private or full storage must not break in-memory retry or restore a different request.
      try {
        this.storage?.removeItem(DRAFT_KEY);
      } catch {
        /* Storage is disabled. */
      }
    }
  }

  get draft() {
    return this.saved;
  }

  begin(action: OnboardingExit): FirstTaskCommand | undefined {
    if (!("prompt" in action)) {
      this.clear();
      return;
    }
    if (this.command || !action.prompt.trim()) return;
    const previous = this.saved;
    const same =
      action.kind === "retry" &&
      previous?.workspaceId === action.workspaceId &&
      previous.prompt.trim() === action.prompt.trim();
    const draft: FirstTaskDraft = {
      prompt: action.prompt,
      workspaceId: action.workspaceId,
      submissionId: same ? previous.submissionId : crypto.randomUUID(),
      route: same ? (previous.route ?? action.route) : action.route,
      ...(same && previous.temporaryWorkspace
        ? { temporaryWorkspace: previous.temporaryWorkspace }
        : {}),
    };
    this.remember(draft);
    this.command = { ...draft, kind: action.kind };
    return this.command;
  }

  current(command: FirstTaskCommand) {
    return this.command === command;
  }

  workspaceChanged(workspaceId: string | null) {
    const current = this.command;
    if (!current || current.workspaceId === workspaceId) return false;
    return this.fail(current, this.resolveNotice("onboarding.firstTask.workspaceChanged"));
  }

  fail(command: FirstTaskCommand, message: string) {
    if (!this.current(command)) return false;
    this.saved = { ...this.saved!, message };
    this.command = undefined;
    this.running = false;
    return true;
  }

  clear() {
    this.remember();
    this.detach();
  }

  detach() {
    this.command = undefined;
    this.running = false;
  }

  async dispatch(
    command: FirstTaskCommand,
    host: {
      currentWorkspace: () => Workspace | null;
      temporaryWorkspace: () => Promise<Workspace | null>;
      route?: () => Promise<FirstTaskRoute>;
      create: (
        workspace: Workspace,
        isCurrent: () => boolean,
        route?: FirstTaskRoute,
      ) => Promise<boolean>;
      onSuccess: (workspace: Workspace) => void;
      onFailure: (draft: FirstTaskDraft) => void;
    },
  ) {
    if (this.running || !this.current(command)) return;
    this.running = true;
    const valid = () =>
      this.current(command) && command.workspaceId === (host.currentWorkspace()?.id ?? null);
    const failed = (message: string) => {
      if (this.fail(command, message)) host.onFailure(this.saved!);
    };
    try {
      if (!valid()) return failed(this.resolveNotice("onboarding.firstTask.workspaceChanged"));
      const workspace =
        host.currentWorkspace() ?? command.temporaryWorkspace ?? (await host.temporaryWorkspace());
      if (!valid()) return failed(this.resolveNotice("onboarding.firstTask.workspaceChanged"));
      if (!workspace)
        return failed(this.resolveNotice("onboarding.firstTask.couldNotCreateWorkspace"));
      if (!command.workspaceId) this.remember({ ...this.saved!, temporaryWorkspace: workspace });
      const route = host.route ? await host.route() : command.route;
      if (!valid()) return failed(this.resolveNotice("onboarding.firstTask.workspaceChanged"));
      if (command.route && !sameFirstTaskRoute(command.route, route)) {
        return failed(this.resolveNotice("onboarding.firstTask.routeChanged"));
      }
      if (route) this.remember({ ...this.saved!, route });
      const started = await host.create(workspace, valid, route);
      if (!valid()) return failed(this.resolveNotice("onboarding.firstTask.workspaceChanged"));
      if (!started) return failed(this.resolveNotice("onboarding.firstTask.unconfirmed"));
      this.clear();
      host.onSuccess(workspace);
    } catch (error) {
      failed(
        error instanceof Error
          ? error.message
          : this.resolveNotice("onboarding.firstTask.unconfirmed"),
      );
    }
  }
}
