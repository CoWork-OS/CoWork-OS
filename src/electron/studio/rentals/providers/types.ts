/**
 * What the Studio needs from a company that rents out GPU machines. The adapters turn each
 * provider's answers into these few words; everything that decides about money is in the
 * rental service and never depends on one provider's names.
 */
import type { StudioCloudId, StudioOffer } from "../../../../shared/studio";

/**
 * pending   being built, no address yet
 * active    up, and paid for
 * stopped   switched off, its disk may still cost money
 * ending    being erased
 * gone      the provider says it no longer exists
 * broken    the provider reports a failure; it may still cost money
 * unclear   a word this version doesn't know: nothing is concluded from it
 */
export type InstancePhase =
  | "pending"
  | "active"
  | "stopped"
  | "ending"
  | "gone"
  | "broken"
  | "unclear";

export interface InstanceAddress {
  host: string;
  port: number;
  user: string;
}

export interface ProviderInstance {
  id: string;
  name: string;
  /** The provider's own tags, in which a rental's tag is looked for beside the name. */
  labels: string[];
  phase: InstancePhase;
  /** Why it is broken, in our own words. */
  detail?: string;
  address?: InstanceAddress;
  /** For the whole machine, disks included. */
  hourlyUsd?: number;
  title?: string;
  region?: string;
  createdAt?: number;
  /** Since when it costs money. */
  billedFrom?: number;
  endedAt?: number;
  /** When the provider ends or stops it by itself; null: never, absent: not reported. */
  endsAt?: number | null;
  /** The cost at which the provider ends it; null: no such limit, absent: not reported. */
  capUsd?: number | null;
}

export interface LaunchRequest {
  offerId: string;
  /** Carries the tag, for providers and people who only look at names. */
  name: string;
  tag: string;
  /** What `prepareKey` answered. */
  sshKey: string;
  hostKey?: { privateKey: string; publicKey: string };
  endsAt: number;
  capUsd: number;
  /** Name of a disk that `accountDisks` listed for the same region. */
  disk?: string;
}

/** A disk of the account that outlives machines. CoWork never makes or deletes one. */
export interface CloudDisk {
  name: string;
  /** As in `StudioOffer.region`: it can only be attached there. */
  region: string;
  /** Where a machine finds it. */
  mountPoint: string;
  usedGb?: number;
  inUse: boolean;
}

/** A public key the account knows: what `launch` needs to name it, and its name for a person. */
export interface CloudSshKey {
  id: string;
  name?: string;
}

export interface CloudProvider {
  readonly cloud: StudioCloudId;
  /** It ends or stops a machine itself at the agreed time, also when this computer is off. */
  readonly endsItself: boolean;
  /** It also ends the machine once it has cost the agreed amount. */
  readonly capsSpend: boolean;
  /** The first connection can be checked against a host key made here. */
  readonly pinsHostKey: boolean;
  /** Where CoWork's files go on the machine; empty is the home folder. */
  readonly baseFolder?: string;
  /** What a stopped machine still costs an hour. */
  readonly stoppedHourlyUsd: number;
  /** Fails when the provider does not accept the key. */
  verify(signal?: AbortSignal): Promise<void>;
  offers(signal?: AbortSignal): Promise<StudioOffer[]>;
  /** Makes our public key usable for new machines and answers what `launch` needs to name it. */
  prepareKey(publicKey: string): Promise<string>;
  /** The same key if the account has it already. Registers nothing; null when it is not there. */
  findKey(publicKey: string): Promise<CloudSshKey | null>;
  /** Disks that can be attached at the start; absent where CoWork doesn't support that. */
  accountDisks?(signal?: AbortSignal): Promise<CloudDisk[]>;
  /**
   * Sends one request and never repeats it. An error with `outcome: "unknown"` means that a
   * machine may exist and cost money.
   */
  launch(request: LaunchRequest): Promise<{ instanceId: string }>;
  /** Every machine of the account that still exists, foreign ones too. */
  list(signal?: AbortSignal): Promise<ProviderInstance[]>;
  /** Null only when the provider clearly says that there is no such machine. */
  get(instanceId: string, signal?: AbortSignal): Promise<ProviderInstance | null>;
  /** Safe to repeat. */
  terminate(instanceId: string): Promise<void>;
  /** Moves the end the provider keeps by itself. */
  setEnd?(instanceId: string, plan: { endsAt: number; capUsd: number }): Promise<void>;
}

export type ProviderErrorKind =
  | "auth"
  | "no_capacity"
  | "balance"
  | "quota"
  | "rate_limited"
  | "not_found"
  | "conflict"
  | "refused"
  /** No answer, a broken one, or a fault on the provider's side. */
  | "unavailable";

/** The message is written by us and safe to show; it never carries a key or an answer's body. */
export class ProviderError extends Error {
  constructor(
    readonly kind: ProviderErrorKind,
    message: string,
    /** `unknown`: the request may have been carried out. */
    readonly outcome: "refused" | "unknown" = kind === "unavailable" ? "unknown" : "refused",
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}
