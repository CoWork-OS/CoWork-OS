/** A wanted computer that cannot be reached: it is off, asleep or on another network. */
export const REMOTE_OFFLINE_LABEL = "Offline, trying again";

/**
 * Why CoWork OS stopped trying to reach a paired computer. Everything else (the computer is off,
 * the network is down, a proxy answers for it) is retried for as long as the person wants the
 * computer connected.
 */
export const REMOTE_CONNECTION_STOP_REASONS = [
  "token",
  "host_key",
  "ssh_login",
  "certificate",
  "version",
  "configuration",
] as const;

export type RemoteConnectionStopReason = (typeof REMOTE_CONNECTION_STOP_REASONS)[number];

/** What to do about it, without details that may name hosts, users or files. */
export function remoteConnectionStopAdvice(reason: RemoteConnectionStopReason): string {
  switch (reason) {
    case "token":
      return "This computer did not accept the saved token. Copy its current token from Settings > Remote Access there, save it here and connect again.";
    case "host_key":
      return "The SSH host key of this computer is not the trusted one. Check the key before you connect again.";
    case "ssh_login":
      return "This computer refused the SSH sign-in. Check the user name and key, then connect again.";
    case "certificate":
      return "The certificate of this computer is not the pinned one. Check it, update the fingerprint and connect again.";
    case "version":
      return "This computer runs a version of CoWork OS that does not work with this one. Update CoWork OS on both, then connect again.";
    case "configuration":
      return "The connection settings of this computer are not complete or not valid. Correct them and connect again.";
  }
}
