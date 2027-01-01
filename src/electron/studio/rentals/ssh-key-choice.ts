/**
 * Which SSH key the machines of a cloud account are reached with: the one CoWork made for itself,
 * or a private key file the person already uses there. Only the path of such a file is kept.
 * ssh-keygen derives the public half on this computer, which is matched with the keys the account
 * knows; a key that is not registered is refused, never uploaded.
 */
import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import { z } from "zod";
import {
  STUDIO_CLOUD_LABELS,
  type StudioCloudId,
  type StudioCloudSshKey,
} from "../../../shared/studio";
import { isValidSshHostKey } from "../../../shared/ssh-host-key";
import type { StudioStore } from "../contracts";
import type { MachineKey, RunKeygen } from "./machine-key";
import type { CloudProvider } from "./providers/types";

/** Private keys are a few kilobytes; anything larger is another kind of file. */
const MAX_KEY_BYTES = 64 * 1024;
const choiceSchema = z.object({
  file: z.string().min(1).max(2_000),
  name: z.string().max(200).optional(),
});
const choiceKey = (cloud: StudioCloudId) => `rental-ssh-key:${cloud}`;

export interface RentalSshKey {
  /** What `launch` needs to name it. */
  id: string;
  /** For the person and the agent: never a path. */
  label: string;
  /** Absent for CoWork's own key. */
  identityFile?: string;
}

export class SshKeyChoice {
  constructor(
    private readonly store: Pick<StudioStore, "getValue" | "setValue">,
    private readonly machineKey: MachineKey,
    private readonly keygen: RunKeygen,
  ) {}

  /** The chosen file, or undefined for CoWork's own key. Fails when the choice can't be read. */
  async chosen(cloud: StudioCloudId): Promise<StudioCloudSshKey | undefined> {
    const stored = await this.store.getValue(choiceKey(cloud));
    if (stored === null) return undefined;
    try {
      return choiceSchema.parse(JSON.parse(stored));
    } catch {
      // Falling back to another key would rent a machine the person did not expect.
      throw new Error("The SSH key chosen for this cloud can't be read. Choose it again.");
    }
  }

  async useOwn(cloud: StudioCloudId): Promise<void> {
    await this.store.setValue(choiceKey(cloud), null);
  }

  /** Keeps the path once the account knows the key. Nothing is kept or sent otherwise. */
  async useFile(provider: CloudProvider, chosen: string): Promise<StudioCloudSshKey> {
    const file = expandHome(chosen);
    const { name } = await this.registered(provider, file);
    const choice: StudioCloudSshKey = { file, ...(name ? { name } : {}) };
    await this.store.setValue(choiceKey(provider.cloud), JSON.stringify(choice));
    return choice;
  }

  /** The key for a machine that is about to be rented, matched again with the account. */
  async forRental(provider: CloudProvider): Promise<RentalSshKey> {
    const file = (await this.chosen(provider.cloud))?.file;
    if (!file) {
      const id = await provider.prepareKey(await this.machineKey.publicKey());
      return { id, label: OWN_KEY_LABEL };
    }
    const { id, name } = await this.registered(provider, file);
    return { id, label: name ?? path.basename(file), identityFile: file };
  }

  /** What `forRental` would use, without registering anything. */
  async preview(provider: CloudProvider): Promise<string> {
    const file = (await this.chosen(provider.cloud))?.file;
    if (!file) return OWN_KEY_LABEL;
    return (await this.registered(provider, file)).name ?? path.basename(file);
  }

  private async registered(provider: CloudProvider, file: string) {
    const found = await provider.findKey(await this.publicKey(file));
    if (found) return found;
    const label = STUDIO_CLOUD_LABELS[provider.cloud];
    throw new Error(
      `${label} does not know the key ${path.basename(file)}. Add its public half on ${label}'s page first, or use CoWork OS's own key. Nothing was uploaded.`,
    );
  }

  private async publicKey(file: string): Promise<string> {
    const name = path.basename(file);
    const stat = await fs.stat(file).catch(() => null);
    if (!stat?.isFile() || stat.size > MAX_KEY_BYTES) {
      throw new Error(`The private key file ${name} is not there, or is not a key.`);
    }
    // An empty passphrase, so that ssh-keygen never waits for one.
    const line = await this.keygen(["-y", "-P", "", "-f", file]).catch(() => "");
    const key = line.trim().split(/\s+/).slice(0, 2).join(" ");
    if (!isValidSshHostKey(key)) {
      throw new Error(
        `CoWork OS can't use the key ${name}. It has to be a private key without a passphrase that only you may read.`,
      );
    }
    return key;
  }
}

export const OWN_KEY_LABEL = "CoWork OS's own key";

function expandHome(file: string): string {
  return path.resolve(file.replace(/^~(?=\/|$)/, os.homedir()));
}
