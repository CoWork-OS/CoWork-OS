/** Programs the person signed in to on their servers. CoWork checks them and stores no sign-in. */
import { useState } from "react";
import { Ellipsis, LogIn, RefreshCw, Trash2 } from "lucide-react";
import type { StudioServerAccount } from "../../../shared/studio";
import type { StudioActions } from "../../state/film-studio-store";
import { ConfirmDialog } from "../ConfirmDialog";
import { PROGRAM_ICON, PROGRAM_NAME, serverSignInKey } from "./agent-runtime";
import type { StudioTone } from "./format";
import { Button, Chip, InlineError, Menu, RelativeTime, RuntimeIcon, Section } from "./primitives";

/** What the last check found; "Not checked" when there was none. */
export function describeAccount({ status }: Pick<StudioServerAccount, "status">): {
  label: string;
  tone: StudioTone;
} {
  if (status.error) return { label: "Check failed", tone: "error" };
  if (status.installed === false) return { label: "Not installed", tone: "warning" };
  if (status.signedIn === true) return { label: "Signed in", tone: "success" };
  if (status.signedIn === false) return { label: "Not signed in", tone: "attention" };
  return { label: "Not checked", tone: "neutral" };
}

export function ServerAccounts({
  accounts,
  hasMachines,
  actions,
  onSignIn,
}: {
  accounts: readonly StudioServerAccount[];
  hasMachines: boolean;
  actions: StudioActions;
  /** Without an account: a new one. */
  onSignIn: (accountId?: string) => void;
}) {
  const [removing, setRemoving] = useState<StudioServerAccount | null>(null);
  return (
    <Section
      title="Sign-ins on servers"
      note={accounts.length || undefined}
      actions={
        hasMachines && (
          <Button size="sm" onClick={() => onSignIn()}>
            Add a sign-in…
          </Button>
        )
      }
    >
      {accounts.length === 0 ? (
        <p className="fs-quiet">
          {hasMachines
            ? "Sign in to Claude Code or Codex on a machine, and it can join a crew from there."
            : "Add a machine first. Then Claude Code or Codex can work on it with your own sign-in."}
        </p>
      ) : (
        <ul className="fs-list">
          {accounts.map((account) => {
            const { status } = account;
            const state = describeAccount(account);
            const checkKey = `account-check:${serverSignInKey(account)}`;
            const removeKey = `account-remove:${account.id}`;
            const checking = actions.isPending(checkKey);
            const problem = actions.errorOf(checkKey) ?? actions.errorOf(removeKey);
            const program = `${PROGRAM_NAME[account.program]}${status.version ? ` ${status.version}` : ""}`;
            return (
              <li key={account.id}>
                <div className="fs-plain-row">
                  <RuntimeIcon icon={PROGRAM_ICON[account.program]} />
                  <span className="fs-plain-row-main">
                    <span className="fs-truncate" title={account.label}>
                      {account.label}
                    </span>
                    <span className="fs-quiet fs-truncate">
                      {[program, account.machineName, status.plan].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  <span role="status" className={checking ? "fs-quiet" : "fs-visually-hidden"}>
                    {checking ? "Checking…" : ""}
                  </span>
                  {status.checkedAt !== undefined && !checking && (
                    <span className="fs-quiet">
                      Checked <RelativeTime at={status.checkedAt} />
                    </span>
                  )}
                  <Chip tone={state.tone}>{state.label}</Chip>
                  <span className="fs-plain-row-actions">
                    {status.signedIn === false && (
                      <Button size="sm" onClick={() => onSignIn(account.id)}>
                        Sign in…
                      </Button>
                    )}
                    <Menu
                      label={`More for ${account.label}`}
                      items={[
                        {
                          id: "check",
                          label: "Check now",
                          icon: RefreshCw,
                          disabled: checking,
                          onSelect: () =>
                            void actions.request(checkKey, "accounts.check", {
                              accountId: account.id,
                            }),
                        },
                        {
                          id: "signin",
                          label: status.signedIn ? "Sign in again…" : "Sign in…",
                          icon: LogIn,
                          onSelect: () => onSignIn(account.id),
                        },
                        {
                          id: "remove",
                          label: "Remove from CoWork OS…",
                          icon: Trash2,
                          danger: true,
                          separated: true,
                          onSelect: () => setRemoving(account),
                        },
                      ]}
                    >
                      <Ellipsis size={16} aria-hidden="true" />
                    </Menu>
                  </span>
                </div>
                {status.error && <p className="fs-plain-row-note">{status.error}</p>}
                {problem && <InlineError>{problem}</InlineError>}
              </li>
            );
          })}
        </ul>
      )}
      {removing && (
        <ConfirmDialog
          title={`Remove ${removing.label}?`}
          message={`CoWork OS forgets it. The sign-in itself stays on ${removing.machineName}; sign out there if you want to end it.`}
          confirmLabel="Remove"
          danger
          onConfirm={() => {
            void actions.request(`account-remove:${removing.id}`, "accounts.remove", {
              accountId: removing.id,
            });
            setRemoving(null);
          }}
          onCancel={() => setRemoving(null)}
        />
      )}
    </Section>
  );
}
