/**
 * A remote such as `git@github-work:acme/widgets.git` names a `Host` of the person's SSH config,
 * which is how people keep two accounts apart. Only ssh knows which server that is.
 */
import path from "path";
import { describeRemote } from "../onboarding/project-history";
import { isInstalled, runHostCli, type RunHostCli } from "./host-cli";

/** The config can change while CoWork OS runs. */
const FRESH_MS = 60_000;
/** An address comes from a repository's settings: nothing here can be read as an option of ssh. */
const HOST = /^[A-Za-z0-9][\w.-]{0,252}$/;
/** Also where SSH is reached on port 443. */
const KNOWN: ReadonlyMap<string, string> = new Map([
  ["github.com", "github.com"],
  ["ssh.github.com", "github.com"],
  ["gitlab.com", "gitlab.com"],
  ["altssh.gitlab.com", "gitlab.com"],
]);

function sshCandidates(platform: NodeJS.Platform = process.platform): string[] {
  if (platform !== "win32") return ["/usr/bin/ssh", "/usr/local/bin/ssh"];
  return [
    path.win32.join(process.env.SystemRoot || "C:\\Windows", "System32", "OpenSSH", "ssh.exe"),
    path.win32.join(
      process.env.ProgramFiles || "C:\\Program Files",
      "Git",
      "usr",
      "bin",
      "ssh.exe",
    ),
  ];
}

const runSsh: RunHostCli = (args, options) =>
  runHostCli(sshCandidates().find(isInstalled) ?? null, args, options);

/** The parts of an address that is reached over SSH: `before + host + after`. */
function sshAddress(address: string): { before: string; host: string; after: string } | null {
  const match =
    /^((?:ssh|git\+ssh|ssh\+git):\/\/(?:[^@/\s]+@)?)([^:/\s]+)((?::\d+)?\/.*)$/i.exec(address) ??
    // `C:\folder` is a folder on Windows, not a host named C.
    /^((?:[^@:/\s]+@)?)([^:/\s]{2,})(:(?!\/\/).+)$/.exec(address);
  return match && { before: match[1], host: match[2], after: match[3] };
}

export class SshHosts {
  private readonly cache = new Map<string, { at: number; host: Promise<string> }>();

  constructor(
    private readonly run: RunHostCli = runSsh,
    private readonly now: () => number = Date.now,
  ) {}

  private serverOf(host: string): Promise<string> {
    const known = KNOWN.get(host.toLowerCase());
    if (known) return Promise.resolve(known);
    if (!HOST.test(host)) return Promise.resolve(host);
    const cached = this.cache.get(host);
    const age = cached ? this.now() - cached.at : -1;
    if (cached && age >= 0 && age < FRESH_MS) return cached.host;
    const found = this.run(["-G", "--", host]).then(
      ({ code, stdout }) => {
        const server = code === 0 ? /^hostname (\S+)\s*$/m.exec(stdout)?.[1] : undefined;
        if (!server || !HOST.test(server)) return host;
        return KNOWN.get(server.toLowerCase()) ?? server;
      },
      () => host,
    );
    this.cache.set(host, { at: this.now(), host: found });
    return found;
  }

  /** The address with the real server in place of an SSH alias. Others come back as they are. */
  async resolve(address: string): Promise<string> {
    const parts = sshAddress(address);
    if (!parts) return address;
    const server = await this.serverOf(parts.host);
    return server.toLowerCase() === parts.host.toLowerCase()
      ? address
      : `${parts.before}${server}${parts.after}`;
  }

  /** A repository's Git settings with its addresses resolved. */
  async resolveConfig(config: string): Promise<string> {
    const lines = await Promise.all(
      config.split("\n").map(async (line) => {
        const url = /^(\s*url\s*=\s*)(\S+)(\s*)$/.exec(line);
        return url ? `${url[1]}${await this.resolve(url[2])}${url[3]}` : line;
      }),
    );
    return lines.join("\n");
  }

  /** `owner/repo` on github.com, from any spelling of a remote. */
  async gitHubName(address: string): Promise<string | null> {
    const described = describeRemote((await this.resolve(address)).trim());
    return /^github\.com\/([^/]+\/[^/]+)$/i.exec(described ?? "")?.[1] ?? null;
  }
}

export const sshHosts = new SshHosts();
