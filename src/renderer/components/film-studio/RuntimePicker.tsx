/**
 * Where an agent works and with which model: on this computer with the person's own sign-ins or
 * the models set up in CoWork, or in a program signed in on a server. What can't be used yet
 * stays in view with one line on what to do. The choice is a `RuntimeDraft` of the caller;
 * `pickedRuntime` (agent-runtime.ts) makes the runtime out of it.
 */
import { useId, type KeyboardEvent, type ReactNode } from "react";
import { Laptop, Plus, Server } from "lucide-react";
import {
  CLAUDE_CODE_EFFORT_LABELS,
  CLAUDE_CODE_MODEL_LABELS,
} from "../../../shared/claude-code-runtime";
import type { StudioMachinesSnapshot, StudioServerAccount } from "../../../shared/studio";
import { CLAUDE_CODE_EFFORTS, CLAUDE_CODE_MODELS } from "../../../shared/types";
import type { StudioRead } from "../../state/film-studio-store";
import type { SettingsTarget } from "../SettingsNav/settings-pages";
import {
  accountOf,
  defaultModel,
  describeAccountProblem,
  localSources,
  PROGRAM_ICON,
  PROGRAM_NAME,
  providerTypeOf,
  sourceOf,
  type LocalSource,
  type RuntimeDraft,
} from "./agent-runtime";
import {
  Button,
  Field,
  InlineError,
  LoadingNote,
  moveRoving,
  RuntimeIcon,
  Segmented,
} from "./primitives";
import {
  useAgentOptions,
  type AgentSourcesRead,
  type ProviderModelsRead,
} from "./use-agent-sources";
import "./crew.css";

export interface RuntimePickerProps {
  draft: RuntimeDraft;
  onChange: (change: Partial<RuntimeDraft>) => void;
  /** From `useAgentSources()`. */
  read: AgentSourcesRead;
  /** From `useProviderModels()` for the picked provider. */
  models: ProviderModelsRead;
  machines: StudioRead<StudioMachinesSnapshot>;
  openSettings: (target: SettingsTarget) => void;
  /** Opens the sign-in dialog, for a new one or for one that needs a step. */
  onSignIn: (account?: StudioServerAccount) => void;
  /** What follows from the choice; stands right below it. */
  note?: ReactNode;
}

export function RuntimePicker(props: RuntimePickerProps) {
  const { draft, onChange } = props;
  return (
    <div className="fs-runtime">
      <Segmented
        label="Where it works"
        value={draft.place}
        options={[
          { value: "local", label: "On this computer", icon: Laptop },
          { value: "server", label: "On a server", icon: Server },
        ]}
        onChange={(place) => onChange({ place })}
      />
      {draft.place === "local" ? <LocalChoice {...props} /> : <ServerChoice {...props} />}
    </div>
  );
}

// ---- On this computer ------------------------------------------------------------------------

function LocalChoice({ draft, onChange, read, models, openSettings, note }: RuntimePickerProps) {
  const sources = localSources(read);
  const picked = sourceOf(draft, sources);
  const ready = sources.filter((source) => !source.problem);
  const waiting = sources.filter((source) => source.problem);
  return (
    <>
      {read.error && <InlineError onRetry={read.retry}>{read.error}</InlineError>}
      {read.loading && sources.length === 0 && <LoadingNote>Looking for your models…</LoadingNote>}
      {ready.length > 0 && (
        <Tiles label="What it works with">
          {ready.map((source, index) => (
            <Tile
              key={source.id}
              tabStop={picked ? source === picked : index === 0}
              icon={source.icon}
              name={source.name}
              detail={source.detail}
              checked={source.id === picked?.id}
              onPick={() => onChange({ source: source.id })}
            />
          ))}
        </Tiles>
      )}
      {picked && (
        <LocalOptions
          source={picked}
          draft={draft}
          onChange={onChange}
          read={read}
          models={models}
        />
      )}
      {note}
      {waiting.length > 0 && (
        <ul className="fs-list fs-not-ready" aria-label="Needs a step first">
          {waiting.map((source) => (
            <li key={source.id}>
              <NotReady icon={source.icon} name={source.name} problem={source.problem}>
                <Button
                  size="sm"
                  aria-label={`Open Settings for ${source.name}`}
                  onClick={() => openSettings(source.settings)}
                >
                  Open Settings
                </Button>
              </NotReady>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function LocalOptions({
  source,
  draft,
  onChange,
  read,
  models,
}: Pick<RuntimePickerProps, "draft" | "onChange" | "read" | "models"> & { source: LocalSource }) {
  const setModel = (model: string) => onChange({ models: { ...draft.models, [source.id]: model } });
  if (source.id === "claude_code") {
    const own = read.claude?.newSession;
    return (
      <div className="fs-form-columns">
        <Select
          label="Model"
          value={draft.models[source.id] ?? own?.model ?? "opus"}
          own="Claude Code's own choice"
          options={CLAUDE_CODE_MODELS.map((value) => [value, CLAUDE_CODE_MODEL_LABELS[value]])}
          onChange={setModel}
        />
        <Select
          label="Effort"
          value={draft.effort ?? own?.effort ?? ""}
          own="Claude Code's own choice"
          options={CLAUDE_CODE_EFFORTS.map((value) => [value, CLAUDE_CODE_EFFORT_LABELS[value]])}
          onChange={(effort) => onChange({ effort })}
        />
      </div>
    );
  }
  const type = providerTypeOf(source);
  if (!type) {
    return (
      <AgentOptions agentId={source.id.slice("agent:".length)} {...{ draft, onChange, read }} />
    );
  }
  if (models.error) return <InlineError onRetry={models.retry}>{models.error}</InlineError>;
  const list = models.models ?? [];
  const known = list.find((model) => model.key === draft.models[source.id]);
  return (
    <Select
      label="Model"
      value={(known ?? defaultModel(type, list, read.providers))?.key ?? ""}
      own={list.length > 0 ? undefined : models.models ? "No models" : "Reading the models…"}
      options={list.map((model) => [model.key, model.displayName || model.key])}
      disabled={list.length === 0}
      onChange={setModel}
    />
  );
}

/** What the added agent itself offers: its models, and what belongs to the picked one. */
function AgentOptions({
  agentId,
  draft,
  onChange,
  read,
}: Pick<RuntimePickerProps, "draft" | "onChange" | "read"> & { agentId: string }) {
  const agent = read.agents?.agents.find((entry) => entry.id === agentId);
  const { model, choices, others, checking, error } = useAgentOptions(agent, draft);
  if (!agent) return null;
  const choose = (id: string, value: string) => {
    const { [id]: _old, ...rest } = choices;
    onChange({
      choices: { ...draft.choices, [agentId]: value ? { ...rest, [id]: value } : rest },
    });
  };
  const own = model?.values.find((entry) => entry.value === model.current)?.name;
  if (!model && others.length === 0) return null;
  return (
    <>
      <div className="fs-form-columns">
        {(model ? [model, ...others] : others).map((option) => (
          <Select
            key={option.id}
            label={option.kind === "model" ? "Model" : option.name}
            value={choices[option.id] ?? ""}
            own={option === model && own ? `Its own choice, last ${own}` : "Its own choice"}
            options={option.values.map((entry) => [entry.value, entry.name])}
            onChange={(value) => choose(option.id, value)}
          />
        ))}
      </div>
      {checking && (
        <p className="fs-field-note" role="status">
          Asking {agent.name} what this model offers…
        </p>
      )}
      {error && <InlineError>{error}</InlineError>}
    </>
  );
}

// ---- On a server -----------------------------------------------------------------------------

/** Names the programs know by themselves. Any other name can be typed. */
const SERVER_MODELS = {
  claude: ["opus", "sonnet", "haiku"],
  codex: ["gpt-6.3-astra", "gpt-6.2-sol"],
} as const;

function ServerChoice({
  draft,
  onChange,
  machines,
  openSettings,
  onSignIn,
  note,
}: RuntimePickerProps) {
  const listId = useId();
  const { data, error, loading, refresh } = machines;
  const accounts = data?.accounts ?? [];
  const picked = accountOf(draft, accounts);
  const ready = accounts.filter((account) => !describeAccountProblem(account));
  const waiting = accounts.filter((account) => describeAccountProblem(account));
  if (loading) return <LoadingNote>Looking for your servers…</LoadingNote>;
  if (data && data.machines.length === 0) {
    return (
      <NotReady
        icon="server"
        name="No server yet"
        problem="Add a Linux machine you can reach by SSH."
      >
        <Button size="sm" onClick={() => openSettings({ tab: "integrations", sub: "gpu" })}>
          Open Settings
        </Button>
      </NotReady>
    );
  }
  return (
    <>
      {error && <InlineError onRetry={() => void refresh()}>{error}</InlineError>}
      {ready.length > 0 && (
        <Tiles label="Sign-in on a server">
          {ready.map((account, index) => (
            <Tile
              key={account.id}
              tabStop={picked ? account === picked : index === 0}
              icon={PROGRAM_ICON[account.program]}
              name={account.label}
              detail={[
                `${PROGRAM_NAME[account.program]} on ${account.machineName}`,
                account.status.plan,
              ]
                .filter(Boolean)
                .join(" · ")}
              checked={account.id === picked?.id}
              onPick={() => onChange({ accountId: account.id })}
            />
          ))}
        </Tiles>
      )}
      {picked && (
        <div className="fs-form-columns">
          <Field label="Model" optional hint="Empty uses the program's own choice.">
            {(control) => (
              <>
                <input
                  {...control}
                  className="fs-input"
                  list={listId}
                  maxLength={100}
                  spellCheck={false}
                  value={draft.models[picked.id] ?? ""}
                  onChange={(event) =>
                    onChange({ models: { ...draft.models, [picked.id]: event.target.value } })
                  }
                />
                <datalist id={listId}>
                  {SERVER_MODELS[picked.program].map((model) => (
                    <option key={model} value={model} />
                  ))}
                </datalist>
              </>
            )}
          </Field>
          <Field
            label="Folder on the server"
            optional
            hint="Empty uses the project folder shared with its jobs. A custom folder is separate, below the server home."
          >
            {(control) => (
              <input
                {...control}
                className="fs-input fs-mono"
                placeholder="~/projects/notes"
                maxLength={300}
                spellCheck={false}
                value={draft.serverFolder}
                onChange={(event) => onChange({ serverFolder: event.target.value })}
              />
            )}
          </Field>
        </div>
      )}
      {note}
      {waiting.length > 0 && (
        <ul className="fs-list fs-not-ready" aria-label="Needs a step first">
          {waiting.map((account) => (
            <li key={account.id}>
              <NotReady
                icon={PROGRAM_ICON[account.program]}
                name={`${account.label} · ${account.machineName}`}
                problem={describeAccountProblem(account)}
              >
                <Button
                  size="sm"
                  aria-label={`Sign in to ${account.label}`}
                  onClick={() => onSignIn(account)}
                >
                  Sign in…
                </Button>
              </NotReady>
            </li>
          ))}
        </ul>
      )}
      {data && (
        <div className="fs-row">
          <Button size="sm" icon={Plus} onClick={() => onSignIn()}>
            Add a sign-in…
          </Button>
          {accounts.length === 0 && (
            <span className="fs-quiet">
              Claude Code or Codex on your own server, with your own account there.
            </span>
          )}
        </div>
      )}
    </>
  );
}

// ---- Parts -----------------------------------------------------------------------------------

function Tiles({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div
      className="fs-tiles"
      role="radiogroup"
      aria-label={label}
      onKeyDown={(event: KeyboardEvent<HTMLElement>) => moveRoving(event, '[role="radio"]')}
    >
      {children}
    </div>
  );
}

function Tile({
  icon,
  name,
  detail,
  checked,
  tabStop,
  onPick,
}: {
  icon: string;
  name: string;
  detail: string;
  checked: boolean;
  /** The one that Tab reaches: the checked one, or the first while none is. */
  tabStop: boolean;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      className="fs-tile"
      aria-checked={checked}
      tabIndex={tabStop ? 0 : -1}
      title={`${name}, ${detail}`}
      onClick={onPick}
    >
      <RuntimeIcon icon={icon} size={18} />
      <span className="fs-tile-text">
        <strong className="fs-truncate">{name}</strong>
        <small className="fs-truncate">{detail}</small>
      </span>
    </button>
  );
}

function NotReady({
  icon,
  name,
  problem,
  children,
}: {
  icon: string;
  name: string;
  problem: string | null;
  children: ReactNode;
}) {
  return (
    <div className="fs-not-ready-row">
      {icon === "server" ? (
        <Server size={18} strokeWidth={1.5} aria-hidden="true" />
      ) : (
        <RuntimeIcon icon={icon} size={18} />
      )}
      <span className="fs-tile-text">
        <strong className="fs-truncate">{name}</strong>
        <small>{problem}</small>
      </span>
      {children}
    </div>
  );
}

function Select({
  label,
  value,
  own,
  options,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  /** Name of the empty choice; without it there is none. */
  own?: string;
  options: ReadonlyArray<readonly [value: string, name: string]>;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <Field label={label}>
      {(control) => (
        <select
          {...control}
          className="fs-input"
          disabled={disabled}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        >
          {own !== undefined && <option value="">{own}</option>}
          {options.map(([key, name]) => (
            <option key={key} value={key}>
              {name}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}
