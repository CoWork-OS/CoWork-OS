/**
 * "Add agent" in three parts: where it works, its name and job, its first task and access. What
 * was filled in is kept while the person sets something up in Settings; coming back to the crew
 * opens the dialog again (`hasUnfinishedAgent`).
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  BUILTIN_ACCESS_PROFILE_IDS,
  BUILTIN_ACCESS_PROFILES,
  resolveAccessProfileDefinition,
  type AccessProfileDefinition,
} from "../../../shared/access-profiles";
import {
  describeHandleProblem,
  runtimeWakesItself,
  STUDIO_LIMITS,
  type StudioRuntime,
  type StudioServerAccount,
  type StudioSeat,
} from "../../../shared/studio";
import {
  describeClaudeCodeAccess,
  describeClaudeCodeDraftProblem,
} from "../../claude-code/composer";
import type { SettingsTarget } from "../SettingsNav/settings-pages";
import { useBuildAccessProfile } from "../calm/BuildAccessPicker";
import { ConfirmDialog } from "../ConfirmDialog";
import { useFullAccessConfirmation } from "../FullAccessConfirmationDialog";
import { getAccessProfilePresentation } from "../MainContent/access-profile-presentation";
import {
  accountOf,
  areSourcesRead,
  changedRuntime,
  describeAccountProblem,
  localSources,
  NEW_RUNTIME,
  pickedRuntime,
  providerTypeOf,
  serverSignInKey,
  sourceOf,
  withDefaults,
  type RuntimeDraft,
} from "./agent-runtime";
import { AgentFields } from "./AgentFields";
import { suggestHandle } from "./crew-model";
import { Button, Checkbox, Dialog, Field, InlineError, Segmented } from "./primitives";
import { RuntimePicker } from "./RuntimePicker";
import { SignInDialog } from "./SignInDialog";
import type { ProjectPageContext } from "./studio-page";
import { useAgentSources, useProviderModels } from "./use-agent-sources";
import { useDialogActive } from "./use-answer";
import "./crew.css";

interface AgentDraft {
  runtime: RuntimeDraft;
  /** Null until it is typed: then it follows the model or the job. */
  handle: string | null;
  roleHandle: string | null;
  role: string;
  firstMessage: string;
  accessId: string | null;
}

const EMPTY: AgentDraft = {
  runtime: NEW_RUNTIME,
  handle: null,
  roleHandle: null,
  role: "",
  firstMessage: "",
  accessId: null,
};

/** Agents left half filled in for a visit to Settings, by film. */
const unfinished = new Map<string, AgentDraft>();

export const hasUnfinishedAgent = (filmId: string): boolean => unfinished.has(filmId);

/** Whether messages of the crew start this agent, or wait for the person. */
export function describeWaking(runtime: StudioRuntime, planProviders: readonly string[]): string {
  if (runtimeWakesItself(runtime, planProviders)) {
    return "It takes messages of the crew by itself, also while you are away.";
  }
  if (runtime.kind === "provider" && runtime.providerType === "moa") {
    return "A model in this mixture could use your plan. Messages wait until you hand them over.";
  }
  const why =
    runtime.kind === "provider" ? "This model runs on your plan" : "It works with your own sign-in";
  return `${why}, so messages of other agents wait until you hand them over.`;
}

export function AddAgentDialog({
  snapshot,
  actions,
  machines,
  openSettings,
  onClose,
}: Pick<ProjectPageContext, "snapshot" | "actions" | "machines" | "openSettings"> & {
  /** Closed; with the new agent when one was added. */
  onClose: (added?: StudioSeat) => void;
}) {
  const { film, seats, planProviders } = snapshot;
  const [draft, setDraft] = useState<AgentDraft>(() => unfinished.get(film.id) ?? EMPTY);
  // Not kept with the draft: agreeing to Full access counts for the agent on screen only.
  const [agreedTo, setAgreedTo] = useState<string | null>(null);
  const [signIn, setSignIn] = useState<{ account?: StudioServerAccount } | null>(null);
  const [askFullServer, setAskFullServer] = useState<string | null>(null);
  const active = useDialogActive();

  const sources = useAgentSources();
  const accounts = machines.data?.accounts;
  // The first entry into the form also settles what was preselected by then.
  const settled = (current: AgentDraft): AgentDraft => {
    const runtime = withDefaults(current.runtime, sources, accounts ?? []);
    return runtime === current.runtime ? current : { ...current, runtime };
  };
  const change = (part: Partial<AgentDraft>) =>
    setDraft((current) => ({ ...settled(current), ...part }));
  const changeRuntime = (part: Partial<RuntimeDraft>) =>
    setDraft((current) => {
      const before = settled(current);
      return { ...before, runtime: changedRuntime(before.runtime, part) };
    });
  // So does having read everything: a sign-in that fails later must not hand over to another one.
  const known = draft.runtime.place === "server" ? !!accounts : areSourcesRead(sources);
  const settledDraft = known ? settled(draft) : draft;
  useEffect(() => {
    if (settledDraft !== draft) setDraft(settled);
  });
  const source =
    draft.runtime.place === "local" ? sourceOf(draft.runtime, localSources(sources)) : undefined;
  const models = useProviderModels(providerTypeOf(source));
  const picked = pickedRuntime(draft.runtime, {
    sources,
    accounts: accounts ?? [],
    models: models.models,
  });
  const { runtime } = picked;
  const server = runtime?.kind === "server" ? accountOf(draft.runtime, accounts ?? []) : undefined;
  const signInKey = server && serverSignInKey(server);
  useEffect(() => {
    if (askFullServer && askFullServer !== signInKey) setAskFullServer(null);
  }, [askFullServer, signInKey]);

  const access = useAccess(runtime, draft.accessId);
  const fullAccess = useFullAccessConfirmation();
  const agentId = runtime?.kind === "agent" ? runtime.agentId : null;
  const agreed = agentId === null || agreedTo === agentId;

  const taken = useMemo(() => seats.map((seat) => seat.handle), [seats]);
  const handle =
    draft.handle ?? suggestHandle(draft.roleHandle ?? (runtime ? picked.name : "agent"), taken);
  const handleProblem = describeHandleProblem(handle, taken);
  const firstMessage = draft.firstMessage.trim();

  const key = `seat-add:${film.id}`;
  const pending = actions.isPending(key);
  const error = actions.errorOf(key);
  const close = (added?: StudioSeat) => {
    unfinished.delete(film.id);
    actions.clearError(key);
    onClose(added);
  };
  const leaveFor = (target: SettingsTarget) => {
    unfinished.set(film.id, draft);
    openSettings(target);
  };

  const canAdd = runtime !== null && !handleProblem && !access.problem && agreed;
  const add = async () => {
    if (!runtime || !canAdd) return;
    const answer = await actions.request(key, "seats.add", {
      filmId: film.id,
      handle,
      role: draft.role.trim(),
      runtime,
      ...(signInKey ? { expectedServerSignIn: signInKey } : {}),
      ...(access.profileId ? { accessProfileId: access.profileId } : {}),
      firstMessage,
    });
    if (active.current && answer.ok) close(answer.value);
  };

  return (
    <>
      <Dialog
        title="Add agent"
        description={`A new member of the crew of ${film.name}`}
        dirty={Boolean(draft.handle || draft.role.trim() || firstMessage)}
        onClose={() => close()}
        onSubmit={() => {
          if (!pending) fullAccess.request(access.isFull, () => void add());
        }}
        footer={
          <>
            <p className="fs-footer-start fs-quiet">
              {runtime === null
                ? picked.problem
                : !agreed
                  ? "It needs your yes to Full access."
                  : firstMessage
                    ? `Starts @${handle} with this task.`
                    : `@${handle} starts with your first message.`}
            </p>
            <Button onClick={() => close()}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={!canAdd} pending={pending}>
              {firstMessage ? "Add and start" : "Add agent"}
            </Button>
          </>
        }
      >
        <Part title="Where it works">
          <RuntimePicker
            draft={draft.runtime}
            onChange={changeRuntime}
            read={sources}
            models={models}
            machines={machines}
            openSettings={leaveFor}
            onSignIn={(account) => setSignIn({ account })}
            note={
              runtime && <p className="fs-field-note">{describeWaking(runtime, planProviders)}</p>
            }
          />
        </Part>
        <Part title="Name and job">
          <AgentFields
            kind={film.kind}
            handle={handle}
            role={draft.role}
            handleError={handleProblem}
            onHandle={(next) => change({ handle: next })}
            onRole={(role) => change({ role })}
            onPickRole={(role) => change({ roleHandle: role.handle })}
          />
        </Part>
        <Part title="Start">
          <Field label="First task" optional>
            {(control) => (
              <textarea
                {...control}
                className="fs-input"
                rows={3}
                maxLength={STUDIO_LIMITS.message}
                value={draft.firstMessage}
                placeholder="It knows your brief and the team. What should it do first?"
                onChange={(event) => change({ firstMessage: event.target.value })}
              />
            )}
          </Field>
          {runtime?.kind === "server" ? (
            <div className="fs-field">
              <span className="fs-field-label">Access on the server</span>
              <Segmented
                label="Access on the server"
                value={runtime.access}
                options={[
                  { value: "edit", label: "The project folder" },
                  { value: "full", label: "Everything" },
                ]}
                onChange={(serverAccess) => {
                  if (serverAccess === "edit")
                    changeRuntime({ serverAccess, serverGrant: undefined });
                  else if (runtime.access !== "full" && signInKey) setAskFullServer(signInKey);
                }}
              />
              <p className="fs-field-note">
                {runtime.access === "full"
                  ? "It changes files, runs commands and uses the network there without asking."
                  : "It changes files in the project folder. What goes beyond that is refused, because nobody is there to ask."}
              </p>
            </div>
          ) : draft.runtime.place === "server" ? null : agentId !== null ? (
            <div className="fs-field">
              <span className="fs-field-label">Access</span>
              <Checkbox
                checked={agreed}
                onChange={(checked) => setAgreedTo(checked ? agentId : null)}
              >
                Give @{handle} Full access to this computer
              </Checkbox>
              <p className="fs-field-note">
                {source?.name} runs outside CoWork's sandbox and decides itself what to ask, so it
                works only with Full access.
              </p>
            </div>
          ) : (
            <Field label="Access" hint={access.description} error={access.problem}>
              {(control) => (
                <select
                  {...control}
                  className="fs-input"
                  value={access.profileId ?? ""}
                  onChange={(event) => change({ accessId: event.target.value })}
                >
                  {access.profiles.map((profile) => (
                    <option key={profile.id} value={profile.id}>
                      {profile.label}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          )}
        </Part>
        {error && <InlineError>{error}</InlineError>}
      </Dialog>
      {signIn && (
        <SignInDialog
          account={signIn.account}
          machines={machines.data?.machines ?? []}
          accounts={accounts ?? []}
          actions={actions}
          onSaved={(account) => {
            // Until it works, the agent keeps the sign-in that was chosen before.
            if (!describeAccountProblem(account)) changeRuntime({ accountId: account.id });
          }}
          onClose={() => setSignIn(null)}
        />
      )}
      {askFullServer && askFullServer === signInKey && (
        <ConfirmDialog
          title="Let it do everything on the server?"
          message="It will change any file your user can change there, run any command and use the network, without asking. A text it reads could lead it to do harm."
          confirmLabel="Allow everything"
          danger
          onConfirm={() => {
            changeRuntime({ serverAccess: "full", serverGrant: askFullServer });
            setAskFullServer(null);
          }}
          onCancel={() => setAskFullServer(null)}
        />
      )}
      {fullAccess.dialog}
    </>
  );
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="fs-part">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

/**
 * Access of a session on this computer. An added agent takes only Full access, a server has its
 * own setting. The person's usual choice is shown, never changed.
 */
function useAccess(runtime: StudioRuntime | null, chosen: string | null) {
  const { profileId, customProfiles, approvalPromptsEnabled } = useBuildAccessProfile();
  const profiles: AccessProfileDefinition[] = [...BUILTIN_ACCESS_PROFILES, ...customProfiles];
  const none = { profileId: undefined, profiles, isFull: false, problem: null, description: "" };
  if (runtime?.kind === "server") return none;
  if (runtime?.kind === "agent") {
    return { ...none, profileId: BUILTIN_ACCESS_PROFILE_IDS.fullAccess, isFull: true };
  }
  // With what the profile inherits, which decides what a program may be asked to keep to.
  const profile = resolveAccessProfileDefinition(chosen ?? profileId, customProfiles);
  const forClaude = runtime?.kind === "claude_code";
  return {
    profiles,
    profileId: profile.id,
    isFull: profile.sandbox === "danger-full-access",
    problem: forClaude ? describeClaudeCodeDraftProblem({ access: profile }) : null,
    description: forClaude
      ? describeClaudeCodeAccess(profile)
      : getAccessProfilePresentation(profile, approvalPromptsEnabled).description,
  };
}
