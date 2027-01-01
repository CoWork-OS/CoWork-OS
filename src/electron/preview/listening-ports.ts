import { execFile } from "node:child_process";

export interface ListeningPort {
  port: number;
  /** It answers at 127.0.0.1. Otherwise only at IPv6's loopback address. */
  ipv4: boolean;
}

/** `lsof -Fn` prints one `n<address>:<port>` line for each socket. */
export function parseListeningPorts(output: string): ListeningPort[] {
  const ports = new Map<number, boolean>();
  for (const line of output.split("\n")) {
    const match = /^n(.+):(\d+)$/.exec(line.trim());
    if (!match) continue;
    const ipv4 = match[1] === "*" || match[1] === "127.0.0.1";
    if (!ipv4 && match[1] !== "[::1]") continue;
    const port = Number(match[2]);
    ports.set(port, ports.get(port) || ipv4);
  }
  return [...ports].map(([port, ipv4]) => ({ port, ipv4 }));
}

/**
 * Ports on which one process group listens. Asking the system, and not reading an address from
 * what the program printed, keeps a page from leading to another program's port.
 */
export function listeningPorts(group: number): Promise<ListeningPort[]> {
  if (process.platform === "win32") return Promise.resolve([]);
  return new Promise((resolve) => {
    execFile(
      "lsof",
      ["-nP", "-a", "-g", String(group), "-iTCP", "-sTCP:LISTEN", "-Fn"],
      {
        timeout: 4_000,
        env: { ...process.env, PATH: `${process.env.PATH ?? ""}:/usr/sbin:/usr/bin` },
      },
      // It exits with 1 when nothing listens yet.
      (_error, stdout) => resolve(parseListeningPorts(stdout || "")),
    );
  });
}
