/**
 * Client tokens of the outbound memory endpoint (docs/linked-memory-design.md §5). A token is
 * created in Settings > Memory with a name, a workspace scope and an "include browsing history"
 * choice. The token itself is returned once, by `create`, and never kept: the encrypted
 * `memory-host-tokens` row of SecureSettingsRepository stores its sha256 hash, compared in
 * constant time by `verify`. Lists never carry the hash.
 */
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import {
  DELETE_SECURE_SETTINGS,
  SecureSettingsRepository,
} from "../database/SecureSettingsRepository";
import {
  MEMORY_HOST_MAX_TOKENS,
  MEMORY_HOST_TOKEN_NAME_MAX,
  type MemoryHostTokenView,
} from "../../shared/memory-host-types";

const CATEGORY = "memory-host-tokens" as const;
/** Every token starts with this, so a leaked one is recognisable (secret scanners, logs). */
export const MEMORY_HOST_TOKEN_PREFIX = "cwm_";
/** `lastUsedAt` is written at most this often per token. */
const LAST_USED_WRITE_MS = 60_000;

export interface StoredMemoryHostToken extends MemoryHostTokenView {
  /** sha256 of the token, hex. */
  hash: string;
}

export interface MemoryHostTokenDocument {
  version: 1;
  tokens: StoredMemoryHostToken[];
}

/** Where the document lives: the encrypted settings row in production, memory in tests. */
export interface MemoryHostTokenBacking {
  load(): MemoryHostTokenDocument | undefined;
  update(
    mutate: (
      current: MemoryHostTokenDocument | undefined,
    ) => MemoryHostTokenDocument | undefined | typeof DELETE_SECURE_SETTINGS,
  ): void;
}

export function hashMemoryHostToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function view(token: StoredMemoryHostToken): MemoryHostTokenView {
  return {
    id: token.id,
    name: token.name,
    workspaceId: token.workspaceId,
    includeHistory: token.includeHistory,
    createdAt: token.createdAt,
    lastUsedAt: token.lastUsedAt,
  };
}

function isStoredToken(value: unknown): value is StoredMemoryHostToken {
  if (!value || typeof value !== "object") return false;
  const token = value as Record<string, unknown>;
  return (
    typeof token.id === "string" &&
    typeof token.name === "string" &&
    (token.workspaceId === null || typeof token.workspaceId === "string") &&
    typeof token.includeHistory === "boolean" &&
    typeof token.createdAt === "number" &&
    typeof token.hash === "string" &&
    /^[0-9a-f]{64}$/.test(token.hash)
  );
}

function normalize(doc: MemoryHostTokenDocument | undefined): StoredMemoryHostToken[] {
  const tokens = Array.isArray(doc?.tokens) ? doc.tokens : [];
  return tokens.filter(isStoredToken).map((token) => ({
    ...token,
    lastUsedAt: typeof token.lastUsedAt === "number" ? token.lastUsedAt : null,
  }));
}

export class MemoryHostTokenStore {
  private readonly lastUsedWritten = new Map<string, number>();

  constructor(
    private readonly backing: MemoryHostTokenBacking,
    private readonly now: () => number = Date.now,
  ) {}

  list(): MemoryHostTokenView[] {
    return normalize(this.backing.load()).map(view);
  }

  /** Create a token; the returned `secret` is the only copy of it. */
  create(input: { name: string; workspaceId: string | null; includeHistory: boolean }): {
    token: MemoryHostTokenView;
    secret: string;
  } {
    const name = input.name.trim().slice(0, MEMORY_HOST_TOKEN_NAME_MAX);
    if (!name) throw new Error("Give the token a name.");
    const secret = `${MEMORY_HOST_TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
    const stored: StoredMemoryHostToken = {
      id: randomUUID(),
      name,
      workspaceId: input.workspaceId,
      includeHistory: input.includeHistory,
      createdAt: this.now(),
      lastUsedAt: null,
      hash: hashMemoryHostToken(secret),
    };
    this.backing.update((current) => {
      const tokens = normalize(current);
      if (tokens.length >= MEMORY_HOST_MAX_TOKENS) {
        throw new Error(`At most ${MEMORY_HOST_MAX_TOKENS} tokens. Revoke one first.`);
      }
      return { version: 1, tokens: [...tokens, stored] };
    });
    return { token: view(stored), secret };
  }

  /** Remove a token; a client using it is refused from the next request on. */
  revoke(id: string): boolean {
    let removed = false;
    this.backing.update((current) => {
      const tokens = normalize(current);
      const rest = tokens.filter((token) => token.id !== id);
      removed = rest.length !== tokens.length;
      if (!removed) return undefined;
      return rest.length > 0 ? { version: 1, tokens: rest } : DELETE_SECURE_SETTINGS;
    });
    this.lastUsedWritten.delete(id);
    return removed;
  }

  /**
   * The token a bearer value belongs to, or null. Hashes are compared with `timingSafeEqual`
   * and every stored token is compared, so timing tells nothing about which one is close.
   */
  verify(presented: string | null | undefined): MemoryHostTokenView | null {
    if (typeof presented !== "string" || !presented.startsWith(MEMORY_HOST_TOKEN_PREFIX)) {
      return null;
    }
    if (presented.length > 200) return null;
    const presentedHash = Buffer.from(hashMemoryHostToken(presented), "hex");
    let match: StoredMemoryHostToken | null = null;
    for (const token of normalize(this.backing.load())) {
      const storedHash = Buffer.from(token.hash, "hex");
      if (
        storedHash.length === presentedHash.length &&
        timingSafeEqual(storedHash, presentedHash)
      ) {
        match = token;
      }
    }
    return match ? view(match) : null;
  }

  /** Record a use (throttled, best effort: a failed write never refuses the request). */
  touch(id: string): void {
    const at = this.now();
    const last = this.lastUsedWritten.get(id);
    if (last !== undefined && at - last < LAST_USED_WRITE_MS) return;
    this.lastUsedWritten.set(id, at);
    try {
      this.backing.update((current) => {
        const tokens = normalize(current);
        if (!tokens.some((token) => token.id === id)) return undefined;
        return {
          version: 1,
          tokens: tokens.map((token) => (token.id === id ? { ...token, lastUsedAt: at } : token)),
        };
      });
    } catch {
      // Last-used is informational; the request goes on.
    }
  }
}

/** The encrypted settings row. */
export function secureMemoryHostTokenBacking(
  repository: () => SecureSettingsRepository = () => {
    if (!SecureSettingsRepository.isInitialized()) {
      throw new Error("Secure settings are not ready.");
    }
    return SecureSettingsRepository.getInstance();
  },
): MemoryHostTokenBacking {
  return {
    load() {
      const result = repository().loadWithStatus<MemoryHostTokenDocument>(CATEGORY);
      if (result.status === "not_found") return undefined;
      if (result.status !== "success") {
        throw new Error(`Memory tokens are unreadable (${result.status}).`);
      }
      return result.data ?? undefined;
    },
    update(mutate) {
      repository().update<MemoryHostTokenDocument>(CATEGORY, mutate);
    },
  };
}

/** An in-memory backing (tests). */
export function memoryHostTokenBackingInMemory(): MemoryHostTokenBacking & {
  raw(): MemoryHostTokenDocument | undefined;
} {
  let doc: MemoryHostTokenDocument | undefined;
  return {
    load: () => (doc ? (JSON.parse(JSON.stringify(doc)) as MemoryHostTokenDocument) : undefined),
    update(mutate) {
      const next = mutate(
        doc ? (JSON.parse(JSON.stringify(doc)) as MemoryHostTokenDocument) : undefined,
      );
      if (next === undefined) return;
      doc = next === DELETE_SECURE_SETTINGS ? undefined : next;
    },
    raw: () => doc,
  };
}

let defaultStore: MemoryHostTokenStore | null = null;

export function getMemoryHostTokenStore(): MemoryHostTokenStore {
  defaultStore ??= new MemoryHostTokenStore(secureMemoryHostTokenBacking());
  return defaultStore;
}
