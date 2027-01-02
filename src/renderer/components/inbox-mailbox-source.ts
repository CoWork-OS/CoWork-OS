import { useEffect, useState } from "react";

/** The saved accounts and channels the Inbox can bring mail in from. */
const MAIL_ACCOUNTS = new Set(["builtin:gmail", "builtin:agentmail"]);

export function hasMailboxSource(
  accounts: ReadonlyArray<{ id: string }> | null,
  channels: ReadonlyArray<{ type: string }> | null,
): boolean {
  return (
    (accounts ?? []).some((account) => MAIL_ACCOUNTS.has(account.id)) ||
    (channels ?? []).some((channel) => channel.type === "email")
  );
}

/**
 * Whether a mailbox is connected that was never synced. The Inbox lists an account only after its
 * first sync, so without this a person who just connected one would be sent to connect it again.
 */
export function useUnsyncedMailbox(noAccounts: boolean): boolean {
  const [found, setFound] = useState(false);
  useEffect(() => {
    if (!noAccounts) return;
    let current = true;
    void Promise.all([
      window.electronAPI.listIntegrationMentionOptions().catch(() => null),
      window.electronAPI.getGatewayChannels().catch(() => null),
    ]).then(([accounts, channels]) => {
      if (current) setFound(hasMailboxSource(accounts, channels));
    });
    return () => {
      current = false;
    };
  }, [noAccounts]);
  return noAccounts && found;
}
