/**
 * A sign-in of Claude Code or Codex on one of the person's servers: which machine, program, name
 * and folder, then the command for the person's own terminal, then a check. CoWork never sees the
 * sign-in itself. Used by "Add agent" and by the Machines page.
 *
 *   account   an existing sign-in: checked again or edited; without it a new one is made
 *   onSaved   each time it was saved or checked, with its newest state
 */
import { useEffect, useRef, useState } from "react";
import {
  STUDIO_LIMITS,
  STUDIO_SERVER_PROGRAMS,
  type StudioMachine,
  type StudioServerAccount,
  type StudioServerProgram,
} from "../../../shared/studio";
import type { StudioActions } from "../../state/film-studio-store";
import { describeAccountProblem, PROGRAM_NAME, serverSignInKey } from "./agent-runtime";
import { useDialogActive } from "./use-answer";
import {
  Button,
  Chip,
  CopyButton,
  Dialog,
  Field,
  InlineError,
  RuntimeIcon,
  Segmented,
} from "./primitives";
import "./crew.css";

const PROGRAMS = STUDIO_SERVER_PROGRAMS.map((value) => ({
  value,
  label: PROGRAM_NAME[value],
  icon: ({ size }: { size?: number }) => <RuntimeIcon icon={value} size={size} />,
}));

export interface SignInDialogProps {
  account?: StudioServerAccount;
  machines: ReadonlyArray<Pick<StudioMachine, "id" | "name" | "address">>;
  /** All sign-ins, so that a second one of a program gets a folder of its own. */
  accounts: readonly StudioServerAccount[];
  actions: StudioActions;
  onClose: () => void;
  onSaved?: (account: StudioServerAccount) => void;
}

export function SignInDialog({ account, ...props }: SignInDialogProps) {
  const [saved, setSaved] = useState<StudioServerAccount | null>(account ?? null);
  const [editing, setEditing] = useState(!account);
  const keep = (next: StudioServerAccount) => {
    setSaved(next);
    props.onSaved?.(next);
  };
  return saved && !editing ? (
    <CheckStep {...props} account={saved} onChecked={keep} onEdit={() => setEditing(true)} />
  ) : (
    <AccountForm
      {...props}
      account={saved ?? undefined}
      onDone={(next) => {
        keep(next);
        setEditing(false);
      }}
    />
  );
}

/** A folder for one more sign-in of a program on a machine; empty when it is the first. */
export function suggestConfigDir(
  program: StudioServerProgram,
  machineId: string,
  accounts: ReadonlyArray<Pick<StudioServerAccount, "machineId" | "program" | "configDir">>,
): string {
  const used = accounts
    .filter((account) => account.machineId === machineId && account.program === program)
    .map((account) => account.configDir.replace(/^~\//, ""));
  if (!used.includes("")) return "";
  for (let copy = 2; ; copy += 1) {
    if (!used.includes(`.${program}-${copy}`)) return `~/.${program}-${copy}`;
  }
}

const shownFolder = (configDir: string) =>
  configDir && !configDir.startsWith("~") ? `~/${configDir}` : configDir;

function AccountForm({
  account,
  machines,
  accounts,
  actions,
  onClose,
  onDone,
}: Omit<SignInDialogProps, "onSaved"> & { onDone: (account: StudioServerAccount) => void }) {
  const active = useDialogActive();
  const [machineId, setMachineId] = useState(account?.machineId ?? machines[0]?.id ?? "");
  const [program, setProgram] = useState<StudioServerProgram>(account?.program ?? "claude");
  const [label, setLabel] = useState<string | null>(account?.label ?? null);
  const [folder, setFolder] = useState<string | null>(
    account ? shownFolder(account.configDir) : null,
  );
  const suggested = suggestConfigDir(program, machineId, accounts);
  const shownLabel = label ?? (suggested ? `${PROGRAM_NAME[program]} 2` : PROGRAM_NAME[program]);
  const key = `account-save:${account?.id ?? "new"}`;
  const error = actions.errorOf(key);
  const close = () => {
    actions.clearError(key);
    onClose();
  };
  const save = async () => {
    if (!machineId || !shownLabel.trim()) return;
    const answer = await actions.request(key, "accounts.save", {
      ...(account ? { id: account.id } : {}),
      machineId,
      program,
      label: shownLabel.trim(),
      configDir: (folder ?? suggested).trim(),
    });
    if (answer.ok && active.current) onDone(answer.value);
  };
  return (
    <Dialog
      title={account ? `Edit ${account.label}` : "Add a sign-in"}
      description="Claude Code or Codex works on your server with your own account. CoWork OS keeps no password or token of it."
      size="sm"
      dirty={
        account
          ? shownLabel !== account.label || folder !== shownFolder(account.configDir)
          : Boolean(label || folder)
      }
      onClose={close}
      onSubmit={() => void save()}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button
            type="submit"
            variant="primary"
            disabled={!machineId || !shownLabel.trim()}
            pending={actions.isPending(key)}
          >
            Save and check
          </Button>
        </>
      }
    >
      <Field
        label="Machine"
        error={machines.length === 0 ? "Add a machine first, under Machines or in Settings." : null}
      >
        {(control) => (
          <select
            {...control}
            className="fs-input"
            value={machineId}
            disabled={machines.length === 0}
            onChange={(event) => setMachineId(event.target.value)}
          >
            {machines.map((machine) => (
              <option key={machine.id} value={machine.id}>
                {machine.name} · {machine.address}
              </option>
            ))}
          </select>
        )}
      </Field>
      <div className="fs-field">
        <span className="fs-field-label">Program</span>
        <Segmented label="Program" value={program} options={PROGRAMS} onChange={setProgram} />
      </div>
      <Field label="Name" hint="Your own name for this account.">
        {(control) => (
          <input
            {...control}
            className="fs-input"
            maxLength={STUDIO_LIMITS.name}
            value={shownLabel}
            onChange={(event) => setLabel(event.target.value)}
          />
        )}
      </Field>
      <Field
        label="Folder of the sign-in"
        optional
        hint="Empty uses the program's own folder. A second account on the same machine needs one of its own."
      >
        {(control) => (
          <input
            {...control}
            className="fs-input fs-mono"
            placeholder={`~/.${program}-2`}
            maxLength={200}
            spellCheck={false}
            value={folder ?? suggested}
            onChange={(event) => setFolder(event.target.value)}
          />
        )}
      </Field>
      {error && <InlineError>{error}</InlineError>}
    </Dialog>
  );
}

function CheckStep({
  account,
  actions,
  onClose,
  onChecked,
  onEdit,
}: Pick<SignInDialogProps, "actions" | "onClose"> & {
  account: StudioServerAccount;
  onChecked: (account: StudioServerAccount) => void;
  onEdit: () => void;
}) {
  const active = useDialogActive();
  const [command, setCommand] = useState<string | null>(null);
  const { id, status } = account;
  const name = PROGRAM_NAME[account.program];
  const identity = serverSignInKey(account);
  const checkKey = `account-check:${identity}`;
  const commandKey = `account-command:${identity}`;
  const checking = actions.isPending(checkKey);
  const error = actions.errorOf(checkKey);
  const commandError = actions.errorOf(commandKey);
  const problem = describeAccountProblem(account);

  const check = async () => {
    const answer = await actions.request(checkKey, "accounts.check", { accountId: id });
    if (active.current && answer.ok && identity === serverSignInKey(answer.value)) {
      onChecked(answer.value);
    }
  };
  const readCommand = async () => {
    const answer = await actions.request(commandKey, "accounts.signIn", { accountId: id });
    if (active.current && answer.ok) setCommand(answer.value.command);
  };
  const start = useRef({ check, readCommand });
  start.current = { check, readCommand };
  const known = status.checkedAt !== undefined;
  useEffect(() => {
    if (!known) void start.current.check();
  }, [identity, known]);
  useEffect(() => {
    void start.current.readCommand();
  }, [identity]);

  return (
    <Dialog
      title={account.label}
      description={`${name} on ${account.machineName}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="plain" className="fs-footer-start" onClick={onEdit}>
            Edit
          </Button>
          <Button
            variant={problem ? "primary" : "quiet"}
            pending={checking}
            onClick={() => void check()}
          >
            Check again
          </Button>
          <Button variant={problem ? "quiet" : "primary"} onClick={onClose}>
            {problem ? "Close" : "Done"}
          </Button>
        </>
      }
    >
      <div className="fs-row" role="status">
        {checking ? (
          <Chip tone="accent" dot>
            Checking
          </Chip>
        ) : (
          <Chip tone={problem ? "attention" : "success"} dot>
            {problem ? "Not ready" : "Signed in"}
          </Chip>
        )}
        <span className="fs-quiet">
          {checking
            ? `Asking ${name} on ${account.machineName}. This can take a minute.`
            : (problem ?? [status.plan, status.version].filter(Boolean).join(" · "))}
        </span>
      </div>
      {error && <InlineError>{error}</InlineError>}
      {status.installed === false && !checking && (
        <p className="fs-quiet">
          Install {name} on {account.machineName} the way its maker describes, then check again.
        </p>
      )}
      {problem && status.installed !== false && (
        <div className="fs-field">
          <span className="fs-field-label">Run this in your own terminal</span>
          <div className="fs-command">
            <code className="fs-mono">{command ?? "Preparing the command…"}</code>
            {command && <CopyButton text={command} label="Copy the command" />}
          </div>
          <p className="fs-field-note">
            It opens {name}'s own sign-in on the server. Follow it to the end, then check again.
          </p>
        </div>
      )}
      {commandError && <InlineError onRetry={() => void readCommand()}>{commandError}</InlineError>}
    </Dialog>
  );
}
