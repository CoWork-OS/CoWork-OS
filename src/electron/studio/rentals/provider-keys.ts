/**
 * API keys of the clouds the person rents machines from. They are kept in their own encrypted
 * row of SecureSettingsRepository, and leave it only in the header of a request to that cloud:
 * never in an answer to the window, a log, an error or a message to an agent.
 */
import { STUDIO_CLOUDS, type StudioCloudId } from "../../../shared/studio";
import {
  DELETE_SECURE_SETTINGS,
  SecureSettingsRepository,
} from "../../database/SecureSettingsRepository";

const CATEGORY = "studio-provider-keys" as const;

export interface ProviderKeyStore {
  /** Fails when the saved keys can't be read: that is not the same as having none. */
  get(cloud: StudioCloudId): string | undefined;
  set(cloud: StudioCloudId, key: string): void;
  remove(cloud: StudioCloudId): void;
}

interface KeyDocument {
  version: 1;
  keys: Partial<Record<StudioCloudId, string>>;
}

function requireRepository(): SecureSettingsRepository {
  if (!SecureSettingsRepository.isInitialized()) {
    throw new Error("Secure settings are not ready.");
  }
  return SecureSettingsRepository.getInstance();
}

export class SecureProviderKeyStore implements ProviderKeyStore {
  constructor(private readonly repository: () => SecureSettingsRepository = requireRepository) {}

  get(cloud: StudioCloudId): string | undefined {
    const stored = this.repository().loadWithStatus<KeyDocument>(CATEGORY);
    if (stored.status === "not_found") return undefined;
    if (stored.status !== "success") {
      throw new Error("The saved cloud keys can't be read right now.");
    }
    const key = STUDIO_CLOUDS.includes(cloud) ? stored.data?.keys?.[cloud] : undefined;
    return typeof key === "string" && key ? key : undefined;
  }

  set(cloud: StudioCloudId, key: string): void {
    // `update` throws on a refused write, so a key is never called saved when it is not.
    this.repository().update<KeyDocument>(CATEGORY, (current) => ({
      version: 1,
      keys: { ...current?.keys, [cloud]: key },
    }));
  }

  remove(cloud: StudioCloudId): void {
    this.repository().update<KeyDocument>(CATEGORY, (current) => {
      if (!current?.keys?.[cloud]) return undefined;
      const { [cloud]: _removed, ...keys } = current.keys;
      return Object.keys(keys).length > 0 ? { version: 1, keys } : DELETE_SECURE_SETTINGS;
    });
  }
}

/** One word without spaces or control characters, so it can stand in a header. */
export function isPlausibleKey(key: string): boolean {
  return /^[\x21-\x7e]{8,400}$/.test(key);
}
