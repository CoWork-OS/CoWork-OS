/**
 * The SSH key CoWork uses for machines it rents, and host keys for clouds that install one at
 * the first start. Both are made with the system's `ssh-keygen`. Only the public half of the
 * machine key ever goes to a provider; the private half stays in `<data>/keys`.
 */
import { spawn } from "child_process";
import * as fs from "fs/promises";
import * as path from "path";
import { isValidSshHostKey } from "../../../shared/ssh-host-key";

const FILE = "rented_machines_ed25519";
const COMMENT = "cowork-studio";
const TIMEOUT_MS = 20_000;

/** Runs `ssh-keygen` with these arguments and answers what it printed. */
export type RunKeygen = (args: readonly string[]) => Promise<string>;

export interface HostKeyPair {
  privateKey: string;
  /** `ssh-ed25519 <base64>`, without a comment. */
  publicKey: string;
}

export const runSshKeygen: RunKeygen = (args) =>
  new Promise((resolve, reject) => {
    // Without an input it can't wait for an answer, such as whether to overwrite a file.
    const child = spawn("ssh-keygen", [...args], { stdio: ["ignore", "pipe", "ignore"] });
    let output = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), TIMEOUT_MS);
    child.stdout.on("data", (chunk: Buffer) => {
      if (output.length < 64 * 1024) output += chunk.toString("utf8");
    });
    child.on("error", () => {
      clearTimeout(timer);
      reject(new Error("CoWork OS needs ssh-keygen, which comes with OpenSSH, to rent a machine."));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(output);
      else reject(new Error("ssh-keygen could not make a key."));
    });
  });

export class MachineKey {
  private pending: Promise<string> | null = null;

  constructor(
    private readonly dataDir: string,
    private readonly keygen: RunKeygen,
  ) {}

  /** The private key file that ssh is told to use. */
  get identityFile(): string {
    return path.join(this.folder, FILE);
  }

  private get folder(): string {
    return path.join(this.dataDir, "keys");
  }

  /** The public key, made on first use. */
  publicKey(): Promise<string> {
    this.pending ??= this.ensure().finally(() => {
      this.pending = null;
    });
    return this.pending;
  }

  private async ensure(): Promise<string> {
    await this.openFolder();
    if (!(await exists(this.identityFile))) {
      const made = await this.generate();
      try {
        // A link never replaces a file: if another CoWork window was faster, its key is used.
        await fs.link(path.join(made, "key"), this.identityFile);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      } finally {
        await fs.rm(made, { recursive: true, force: true });
      }
    }
    await fs.chmod(this.identityFile, 0o600);
    // Read from the private key, so the two halves can't have drifted apart.
    const line = await this.keygen(["-y", "-P", "", "-f", this.identityFile]);
    return `${publicPart(line)} ${COMMENT}`;
  }

  /** A pair for one machine. Its private half is sent to the provider once and not kept. */
  async hostKey(): Promise<HostKeyPair> {
    await this.openFolder();
    const made = await this.generate();
    try {
      return {
        privateKey: await fs.readFile(path.join(made, "key"), "utf8"),
        publicKey: publicPart(await fs.readFile(path.join(made, "key.pub"), "utf8")),
      };
    } finally {
      await fs.rm(made, { recursive: true, force: true });
    }
  }

  private async openFolder(): Promise<void> {
    await fs.mkdir(this.folder, { recursive: true, mode: 0o700 });
    await fs.chmod(this.folder, 0o700);
  }

  private async generate(): Promise<string> {
    const folder = await fs.mkdtemp(path.join(this.folder, "new-"));
    try {
      const file = path.join(folder, "key");
      await this.keygen(["-q", "-t", "ed25519", "-N", "", "-C", COMMENT, "-f", file]);
      await fs.chmod(file, 0o600);
      return folder;
    } catch (error) {
      await fs.rm(folder, { recursive: true, force: true });
      throw error;
    }
  }
}

function publicPart(line: string): string {
  const key = line.trim().split(/\s+/).slice(0, 2).join(" ");
  if (!isValidSshHostKey(key)) throw new Error("ssh-keygen made a key CoWork OS can't use.");
  return key;
}

async function exists(file: string): Promise<boolean> {
  try {
    await fs.stat(file);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}
