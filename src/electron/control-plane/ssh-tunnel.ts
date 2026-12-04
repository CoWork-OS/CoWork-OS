/**
 * SSH Tunnel Manager
 *
 * Creates and manages SSH tunnels for remote Control Plane connections.
 * Uses the system's ssh command to establish port forwarding.
 */

import { spawn, spawnSync, ChildProcess } from "child_process";
import { createHash } from "crypto";
import { EventEmitter } from "events";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import * as net from "net";
import type {
  SSHHostKeyIssue,
  SSHHostKeyScanResult,
  SSHTunnelConfig,
  SSHTunnelStatus,
  SSHTunnelState,
} from "../../shared/types";
import { parseSshHostKey, SSH_HOST_KEY_TYPES } from "../../shared/ssh-host-key";

/**
 * Reject anything OpenSSH could read as an option rather than a login name.
 * A username of `-oProxyCommand=<cmd>` becomes `-oProxyCommand=<cmd>@host`,
 * which ssh parses as an option and executes via /bin/sh.
 */
export function isSafeSshUsername(username: string): boolean {
  return /^[A-Za-z0-9_][A-Za-z0-9._@-]*$/.test(username);
}

/**
 * Accept a DNS hostname or an IP literal (including bracketed IPv6). Same
 * reasoning as isSafeSshUsername: the value lands in a bare argv element.
 */
export function isSafeSshHost(host: string): boolean {
  if (/^\[[0-9A-Fa-f:.]+\]$/.test(host)) return true;
  if (/^[0-9A-Fa-f:]+$/.test(host) && host.includes(":")) return true;
  return /^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)*$/.test(
    host,
  );
}

export function isValidSshPort(port: unknown): port is number {
  return typeof port === "number" && Number.isInteger(port) && port >= 1 && port <= 65535;
}

/**
 * The name ssh looks up in known_hosts: `host` on port 22, `[host]:port`
 * otherwise. ssh lowercases the host it was given; IPv6 brackets are removed
 * so the port form is not double-bracketed.
 */
export function knownHostsHostLabel(host: string, port: number): string {
  const bare = host
    .trim()
    .toLowerCase()
    .replace(/^\[(.*)\]$/, "$1");
  return port === 22 ? bare : `[${bare}]:${port}`;
}

/**
 * The single known_hosts line for a pinned key. Callers must have validated
 * host and port; the key is re-validated here so an unchecked value can never
 * add a second line, a marker, or a wildcard pattern.
 */
export function pinnedKnownHostsLine(host: string, port: number, hostKey: string): string {
  const parsed = parseSshHostKey(hostKey);
  if (!parsed || !isSafeSshHost(host.trim()) || !isValidSshPort(port)) {
    throw new Error("Invalid pinned SSH host key");
  }
  return `${knownHostsHostLabel(host, port)} ${parsed.keyType} ${parsed.base64}\n`;
}

/**
 * Quote a file path for an ssh `-o` option value. ssh splits the value on
 * spaces but honours double quotes, so the path is wrapped in them. Paths
 * containing a quote, `$`, or a control character are refused instead of
 * escaped. UserKnownHostsFile also expands `%` tokens, so `percent` doubles
 * them; GlobalKnownHostsFile does not expand and must not be doubled.
 */
export function quoteSshOptionPath(filePath: string, options: { percent: boolean }): string {
  let value = process.platform === "win32" ? filePath.replace(/\\/g, "/") : filePath;
  if (/["$\\\x00-\x1f\x7f]/.test(value)) {
    throw new Error("Unsupported characters in SSH known_hosts path");
  }
  if (options.percent) value = value.replace(/%/g, "%%");
  return `"${value}"`;
}

/**
 * Map ssh stderr to a host-key failure. With a pinned key, any host-key
 * failure means the server did not present the pinned key, which is treated
 * as a change rather than an unknown host.
 */
export function classifyHostKeyFailure(stderr: string, pinned: boolean): SSHHostKeyIssue | null {
  if (
    /REMOTE HOST IDENTIFICATION HAS CHANGED/.test(stderr) ||
    /POSSIBLE DNS SPOOFING DETECTED/.test(stderr) ||
    /Host key for \S+ has changed/.test(stderr)
  ) {
    return "changed";
  }
  if (/Host key verification failed/.test(stderr) || /No \S+ host key is known for/.test(stderr)) {
    return pinned ? "changed" : "unknown";
  }
  return null;
}

export function hostKeyIssueMessage(issue: SSHHostKeyIssue, host: string, pinned: boolean): string {
  if (issue === "unknown") {
    return (
      `The SSH host key for ${host} is not trusted yet. ` +
      "Check its fingerprint and trust it in Settings > Access > Remote Access > SSH Tunnel " +
      "(Test SSH), or add the host to your own known_hosts file with ssh first."
    );
  }
  return (
    `The SSH host key for ${host} does not match the trusted key, so the connection was blocked. ` +
    "The server may have been reinstalled, or someone may be intercepting the connection. " +
    (pinned
      ? "Confirm the new key with the server's administrator before removing the trusted key in Settings > Access > Remote Access > SSH Tunnel."
      : "Confirm the new key with the server's administrator before removing the old entry with ssh-keygen -R.")
  );
}

/** Error thrown by connect() when ssh refused the server's host key. */
export class SSHHostKeyError extends Error {
  constructor(
    readonly issue: SSHHostKeyIssue,
    message: string,
  ) {
    super(message);
    this.name = "SSHHostKeyError";
  }
}

/** OpenSSH-style fingerprint: "SHA256:" + unpadded base64 of sha256(key blob). */
export function sshHostKeyFingerprint(base64: string): string {
  const digest = createHash("sha256").update(Buffer.from(base64, "base64")).digest("base64");
  return `SHA256:${digest.replace(/=+$/, "")}`;
}

/** Preference order when a server offers several host key types. */
const SCAN_PREFERENCE: readonly string[] = SSH_HOST_KEY_TYPES;

/** Pick the preferred valid key from ssh-keyscan output. Exported for tests. */
export function pickScannedHostKey(output: string): SSHHostKeyScanResult | null {
  const found = new Map<string, string>();
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const fields = line.split(/\s+/);
    if (fields.length !== 3) continue;
    const publicKey = `${fields[1]} ${fields[2]}`;
    const parsed = parseSshHostKey(publicKey);
    if (parsed && !found.has(parsed.keyType)) found.set(parsed.keyType, parsed.base64);
  }
  for (const keyType of SCAN_PREFERENCE) {
    const base64 = found.get(keyType);
    if (base64) {
      return {
        keyType,
        publicKey: `${keyType} ${base64}`,
        fingerprint: sshHostKeyFingerprint(base64),
      };
    }
  }
  return null;
}

/**
 * Read the host key a server presents, so the person can compare it before
 * trusting it. The result is unverified by definition. Host and port come
 * from the renderer and are validated here before anything is spawned; the
 * host also follows "--" so ssh-keyscan can never read it as an option.
 *
 * One ssh-keyscan run asks for ed25519, ecdsa and rsa together and the
 * preferred type is picked from what comes back, so ecdsa or rsa is only used
 * when the server has no ed25519 key, without paying up to three timeouts.
 */
export function scanSshHostKey(
  target: { host: unknown; sshPort: unknown },
  options: { timeoutSecs?: number } = {},
): Promise<SSHHostKeyScanResult> {
  const host = typeof target.host === "string" ? target.host.trim() : "";
  if (!host || !isSafeSshHost(host)) {
    return Promise.reject(
      new Error("SSH host must be a hostname or IP address, without spaces or leading dashes."),
    );
  }
  if (!isValidSshPort(target.sshPort)) {
    return Promise.reject(new Error("SSH port must be a whole number from 1 to 65535."));
  }
  const timeoutSecs = Math.min(Math.max(Math.floor(options.timeoutSecs ?? 10), 1), 30);
  const scanHost = host.replace(/^\[(.*)\]$/, "$1");
  const args = [
    "-T",
    String(timeoutSecs),
    "-p",
    String(target.sshPort),
    "-t",
    "ed25519,ecdsa,rsa",
    "--",
    scanHost,
  ];

  return new Promise((resolve, reject) => {
    let stdout = "";
    let settled = false;
    const child = spawn("ssh-keyscan", args, { stdio: ["ignore", "pipe", "pipe"] });
    const finish = (error: Error | null, result?: SSHHostKeyScanResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(result!);
    };
    // ssh-keyscan's -T bounds each read; this bounds the whole run.
    const timer = setTimeout(
      () => {
        child.kill("SIGKILL");
        finish(new Error("Timed out reading the SSH host key."));
      },
      (timeoutSecs + 5) * 1000,
    );
    child.stdout?.on("data", (data) => {
      if (stdout.length < 64 * 1024) stdout += data.toString();
    });
    child.on("error", (error) => finish(new Error(`Could not run ssh-keyscan: ${error.message}`)));
    child.on("close", () => {
      const key = pickScannedHostKey(stdout);
      if (key) finish(null, key);
      else finish(new Error(`Could not read an SSH host key from ${host}.`));
    });
  });
}

/**
 * Default SSH tunnel configuration
 */
export const DEFAULT_SSH_TUNNEL_CONFIG: SSHTunnelConfig = {
  enabled: false,
  host: "",
  sshPort: 22,
  username: "",
  keyPath: undefined,
  localPort: 18789,
  remotePort: 18789,
  remoteBindAddress: "127.0.0.1",
  autoReconnect: true,
  reconnectDelayMs: 5000,
  maxReconnectAttempts: 10,
  connectionTimeoutMs: 30000,
};

/**
 * SSH Tunnel Manager
 *
 * Creates SSH tunnels using the system's ssh command.
 * Supports automatic reconnection and health monitoring.
 */
export class SSHTunnelManager extends EventEmitter {
  private config: SSHTunnelConfig;
  private state: SSHTunnelState = "disconnected";
  private sshProcess: ChildProcess | null = null;
  private connectedAt: number | null = null;
  private reconnectAttempts = 0;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private healthCheckTimer: NodeJS.Timeout | null = null;
  private lastError: string | null = null;
  private lastHostKeyIssue: SSHHostKeyIssue | null = null;
  private isShuttingDown = false;
  /** Private known_hosts directory for a pinned key; lives while ssh runs. */
  private pinnedKnownHostsDir: string | null = null;

  constructor(config: Partial<SSHTunnelConfig>) {
    super();
    this.config = {
      ...DEFAULT_SSH_TUNNEL_CONFIG,
      ...config,
    };
  }

  /**
   * Get current tunnel status
   */
  getStatus(): SSHTunnelStatus {
    return {
      state: this.state,
      config: {
        host: this.config.host,
        sshPort: this.config.sshPort,
        username: this.config.username,
        localPort: this.config.localPort,
        remotePort: this.config.remotePort,
        enabled: this.config.enabled,
      },
      connectedAt: this.connectedAt ?? undefined,
      error: this.lastError ?? undefined,
      ...(this.lastHostKeyIssue ? { hostKeyIssue: this.lastHostKeyIssue } : {}),
      reconnectAttempts: this.reconnectAttempts > 0 ? this.reconnectAttempts : undefined,
      pid: this.sshProcess?.pid,
      localEndpoint:
        this.state === "connected" ? `ws://127.0.0.1:${this.config.localPort}` : undefined,
    };
  }

  /**
   * Get the local WebSocket URL for the tunnel
   */
  getLocalUrl(): string {
    return `ws://127.0.0.1:${this.config.localPort}`;
  }

  /**
   * Update configuration (disconnects if connected)
   */
  updateConfig(config: Partial<SSHTunnelConfig>): void {
    const wasConnected = this.state === "connected";
    if (wasConnected) {
      this.disconnect();
    }

    this.config = {
      ...this.config,
      ...config,
    };

    // Reconnect if was connected and still enabled
    if (wasConnected && this.config.enabled) {
      this.connect();
    }
  }

  /**
   * Connect the SSH tunnel
   */
  async connect(): Promise<void> {
    if (this.state === "connected" || this.state === "connecting") {
      console.log("[SSHTunnel] Already connected or connecting");
      return;
    }

    if (!this.validateConfig()) {
      const error = new Error("Invalid SSH tunnel configuration");
      this.lastError = error.message;
      this.setState("error");
      throw error;
    }

    this.isShuttingDown = false;
    this.reconnectAttempts = 0;
    return this.doConnect();
  }

  /**
   * Disconnect the SSH tunnel
   */
  disconnect(): void {
    this.isShuttingDown = true;
    this.clearReconnectTimer();
    this.clearHealthCheckTimer();

    if (this.sshProcess) {
      console.log(`[SSHTunnel] Terminating SSH process (PID: ${this.sshProcess.pid})`);
      this.sshProcess.kill("SIGTERM");

      // Force kill after timeout
      setTimeout(() => {
        if (this.sshProcess && !this.sshProcess.killed) {
          console.log("[SSHTunnel] Force killing SSH process");
          this.sshProcess.kill("SIGKILL");
        }
      }, 5000);

      this.sshProcess = null;
    }
    this.removePinnedKnownHosts();

    this.connectedAt = null;
    this.lastError = null;
    this.lastHostKeyIssue = null;
    this.setState("disconnected");
    this.emit("disconnected", "User requested disconnect");
    console.log("[SSHTunnel] Disconnected");
  }

  /**
   * Test SSH connectivity without establishing a tunnel
   */
  async testConnection(): Promise<{
    success: boolean;
    error?: string;
    latencyMs?: number;
    hostKeyIssue?: SSHHostKeyIssue;
  }> {
    const startTime = Date.now();

    // connect() validates before spawning; this path must too. It is reachable
    // directly from the renderer via SSH_TUNNEL_TEST_CONNECTION with a
    // caller-supplied config and no workspace or permission gate.
    if (!this.validateConfig()) {
      return { success: false, error: this.lastError || "Invalid SSH tunnel configuration" };
    }

    let pinnedDir: string | null = null;
    let args: string[];
    try {
      pinnedDir = this.writePinnedKnownHosts();
      args = this.buildSSHArgs(true, pinnedDir); // Test mode
    } catch (error) {
      removeDirQuietly(pinnedDir);
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }

    return new Promise((resolve) => {
      console.log("[SSHTunnel] Testing connection:", this.maskCommand(args));

      const testProcess = spawn("ssh", args, {
        stdio: ["pipe", "pipe", "pipe"],
        env: { ...process.env, SSH_AUTH_SOCK: process.env.SSH_AUTH_SOCK },
      });

      const timeout = setTimeout(() => {
        testProcess.kill("SIGTERM");
        removeDirQuietly(pinnedDir);
        resolve({ success: false, error: "Connection timeout" });
      }, this.config.connectionTimeoutMs || 30000);

      let stderrOutput = "";

      testProcess.stderr?.on("data", (data) => {
        stderrOutput += data.toString();
      });

      testProcess.on("close", (code) => {
        clearTimeout(timeout);
        removeDirQuietly(pinnedDir);
        const latencyMs = Date.now() - startTime;

        if (code === 0) {
          resolve({ success: true, latencyMs });
        } else {
          const hostKeyIssue = classifyHostKeyFailure(stderrOutput, this.isPinned());
          if (hostKeyIssue) {
            resolve({
              success: false,
              error: hostKeyIssueMessage(hostKeyIssue, this.config.host.trim(), this.isPinned()),
              hostKeyIssue,
            });
            return;
          }
          resolve({
            success: false,
            error: this.parseSSHError(stderrOutput) || `SSH exited with code ${code}`,
          });
        }
      });

      testProcess.on("error", (error) => {
        clearTimeout(timeout);
        removeDirQuietly(pinnedDir);
        resolve({ success: false, error: error.message });
      });
    });
  }

  // ===== Private Methods =====

  private validateConfig(): boolean {
    if (!this.config.host || !this.config.host.trim()) {
      this.lastError = "SSH host is required";
      return false;
    }

    if (!this.config.username || !this.config.username.trim()) {
      this.lastError = "SSH username is required";
      return false;
    }

    // buildSSHArgs passes `${username}@${host}` as a bare positional argument.
    // spawn() uses an argv array so there is no shell, but OpenSSH still parses
    // a leading "-" as an option — and `-oProxyCommand=...` executes its value
    // via /bin/sh. Reject anything that could be read as an option or inject a
    // second token.
    if (!isSafeSshUsername(this.config.username.trim())) {
      this.lastError =
        "SSH username contains unsupported characters. Use letters, digits, and . _ - @ only.";
      return false;
    }

    if (!isSafeSshHost(this.config.host.trim())) {
      this.lastError =
        "SSH host must be a hostname or IP address, without spaces or leading dashes.";
      return false;
    }

    if (!isValidSshPort(this.config.sshPort)) {
      this.lastError = "SSH port must be a whole number from 1 to 65535.";
      return false;
    }

    // The pinned key becomes a line in a known_hosts file ssh trusts. Reject
    // anything that is not exactly one allowed key (no extra lines, markers,
    // or patterns) rather than trying to clean it up.
    if (this.config.hostKey !== undefined && !parseSshHostKey(this.config.hostKey)) {
      this.lastError = "The trusted SSH host key is not a valid public key.";
      return false;
    }

    if (this.config.keyPath) {
      const keyPath = this.expandPath(this.config.keyPath);
      if (!fs.existsSync(keyPath)) {
        this.lastError = `SSH key file not found: ${this.config.keyPath}`;
        return false;
      }

      // Preflight only malformed keys. Passphrase-protected keys may still
      // authenticate non-interactively through ssh-agent or Keychain.
      const keyCheck = this.inspectPrivateKey(keyPath);
      if (keyCheck.error) {
        this.lastError = keyCheck.error;
        return false;
      }
    }

    return true;
  }

  /**
   * Synchronously probe a private key file with `ssh-keygen -y -P ""`.
   * - exit 0 → key is unencrypted and parseable
   * - non-zero with "passphrase" → key is encrypted; let ssh-agent handle it
   * - non-zero with "invalid format" → key is malformed
   * - any other failure (ssh-keygen missing, unknown error) → return {} and
   *   let the real ssh connection surface the error.
   */
  private inspectPrivateKey(keyPath: string): { error?: string } {
    try {
      const result = spawnSync("ssh-keygen", ["-y", "-P", "", "-f", keyPath], {
        encoding: "utf8",
      });
      if (result.error || result.status === 0) {
        return {};
      }
      const stderr = (result.stderr || "").toString();
      if (/passphrase/i.test(stderr)) {
        return {};
      }
      if (/invalid format|not a valid|unknown key type/i.test(stderr)) {
        return {
          error: `SSH key "${this.config.keyPath}" is not a valid private key (ssh-keygen: ${stderr.trim().split("\n")[0]}).`,
        };
      }
      return {};
    } catch {
      return {};
    }
  }

  private async doConnect(): Promise<void> {
    this.lastHostKeyIssue = null;
    this.setState("connecting");

    return new Promise((resolve, reject) => {
      try {
        // A fresh private file per ssh process; the previous one (if any)
        // belonged to a process that has exited.
        this.removePinnedKnownHosts();
        const pinnedDir = this.writePinnedKnownHosts();
        this.pinnedKnownHostsDir = pinnedDir;
        const args = this.buildSSHArgs(false, pinnedDir);
        console.log("[SSHTunnel] Connecting:", this.maskCommand(args));

        this.sshProcess = spawn("ssh", args, {
          stdio: ["pipe", "pipe", "pipe"],
          env: { ...process.env, SSH_AUTH_SOCK: process.env.SSH_AUTH_SOCK },
          detached: false,
        });

        let stderrBuffer = "";
        let connected = false;

        // Connection timeout
        const connectionTimeout = setTimeout(() => {
          if (!connected && this.sshProcess) {
            this.sshProcess.kill("SIGTERM");
            const error = new Error("SSH connection timeout");
            this.lastError = error.message;
            this.setState("error");
            reject(error);
          }
        }, this.config.connectionTimeoutMs || 30000);

        this.sshProcess.stderr?.on("data", (data) => {
          const output = data.toString();
          stderrBuffer += output;
          this.emit("output", output);

          // Check for successful connection indicators
          if (!connected && this.isConnectionEstablished(stderrBuffer)) {
            connected = true;
            clearTimeout(connectionTimeout);
            this.onConnected();
            resolve();
          }

          // Check for authentication failures
          if (this.isAuthFailure(stderrBuffer)) {
            clearTimeout(connectionTimeout);
            const detail = this.parseSSHError(stderrBuffer) || "SSH authentication failed";
            const error = new Error(detail);
            this.lastError = detail;
            this.setState("error");
            this.sshProcess?.kill("SIGTERM");
            reject(error);
          }
        });

        this.sshProcess.stdout?.on("data", (data) => {
          this.emit("output", data.toString());
        });

        this.sshProcess.on("close", (code, signal) => {
          clearTimeout(connectionTimeout);
          // Remove only this process's file. After a quick disconnect and
          // reconnect, a newer ssh process may already own the field, and
          // deleting its file would make it fail host-key verification.
          removeDirQuietly(pinnedDir);
          if (this.pinnedKnownHostsDir === pinnedDir) this.pinnedKnownHostsDir = null;

          if (connected) {
            console.log(`[SSHTunnel] Connection closed: code=${code}, signal=${signal}`);
            this.handleDisconnect(code, signal);
          } else if (!this.isShuttingDown) {
            const hostKeyIssue = classifyHostKeyFailure(stderrBuffer, this.isPinned());
            if (hostKeyIssue) {
              const message = hostKeyIssueMessage(
                hostKeyIssue,
                this.config.host.trim(),
                this.isPinned(),
              );
              this.lastError = message;
              this.lastHostKeyIssue = hostKeyIssue;
              this.setState("error");
              reject(new SSHHostKeyError(hostKeyIssue, message));
              return;
            }
            const error = new Error(
              this.parseSSHError(stderrBuffer) || `SSH failed with code ${code}`,
            );
            this.lastError = error.message;
            this.setState("error");
            reject(error);
          }
        });

        this.sshProcess.on("error", (error) => {
          clearTimeout(connectionTimeout);
          console.error("[SSHTunnel] Process error:", error);
          this.lastError = error.message;
          this.setState("error");
          this.emit("error", error);
          reject(error);
        });

        // For tunnels, we also verify by checking if the local port becomes available
        this.waitForLocalPort()
          .then(() => {
            if (!connected) {
              connected = true;
              clearTimeout(connectionTimeout);
              this.onConnected();
              resolve();
            }
          })
          .catch(() => {
            // Port check failed, but SSH might still work via stderr
          });
      } catch (error: Any) {
        this.removePinnedKnownHosts();
        this.lastError = error.message;
        this.setState("error");
        reject(error);
      }
    });
  }

  private isPinned(): boolean {
    return typeof this.config.hostKey === "string" && this.config.hostKey.length > 0;
  }

  /**
   * Write the pinned key to a new private directory (0700) holding one
   * known_hosts file (0600) with exactly one line. Returns null when no key is
   * pinned. The caller removes the directory once ssh has exited.
   */
  private writePinnedKnownHosts(): string | null {
    if (!this.isPinned()) return null;
    const line = pinnedKnownHostsLine(
      this.config.host,
      this.config.sshPort,
      this.config.hostKey as string,
    );
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-ssh-"));
    try {
      fs.chmodSync(dir, 0o700);
      fs.writeFileSync(path.join(dir, "known_hosts"), line, { mode: 0o600, flag: "wx" });
    } catch (error) {
      removeDirQuietly(dir);
      throw error;
    }
    return dir;
  }

  private removePinnedKnownHosts(): void {
    removeDirQuietly(this.pinnedKnownHostsDir);
    this.pinnedKnownHostsDir = null;
  }

  private buildSSHArgs(testMode: boolean, pinnedKnownHostsDir: string | null = null): string[] {
    const args: string[] = [];

    // SSH options
    args.push("-o", "BatchMode=yes"); // No interactive prompts
    // Never trust a key ssh has not seen before: the host must be in the
    // user's known_hosts or pinned in the app after the person confirmed it.
    args.push("-o", "StrictHostKeyChecking=yes");
    if (pinnedKnownHostsDir) {
      // The pin is authoritative: it is the only file ssh consults, both as
      // the user and global list, and the alias makes the lookup use exactly
      // the name written in that file regardless of ~/.ssh/config HostName or
      // HostKeyAlias settings. ssh does not write to it (UpdateHostKeys=no).
      const file = path.join(pinnedKnownHostsDir, "known_hosts");
      args.push("-o", `UserKnownHostsFile=${quoteSshOptionPath(file, { percent: true })}`);
      args.push("-o", `GlobalKnownHostsFile=${quoteSshOptionPath(file, { percent: false })}`);
      args.push("-o", `HostKeyAlias=${knownHostsHostLabel(this.config.host, this.config.sshPort)}`);
      args.push("-o", "CheckHostIP=no");
      args.push("-o", "UpdateHostKeys=no");
    }
    args.push("-o", "ServerAliveInterval=30"); // Keepalive
    args.push("-o", "ServerAliveCountMax=3"); // Disconnect after 3 missed keepalives
    args.push("-o", "ExitOnForwardFailure=yes"); // Exit if tunnel fails
    args.push("-o", "ConnectTimeout=30"); // Connection timeout

    // Verbose mode for debugging (shows when tunnel is ready)
    args.push("-v");

    // SSH key if specified
    if (this.config.keyPath) {
      args.push("-i", this.expandPath(this.config.keyPath));
    }

    // SSH port
    if (this.config.sshPort !== 22) {
      args.push("-p", String(this.config.sshPort));
    }

    if (testMode) {
      // Test mode: just verify connection and exit
      args.push("-o", "PasswordAuthentication=no");
      args.push(`${this.config.username}@${this.config.host}`);
      args.push("exit");
    } else {
      // Tunnel mode: don't execute remote command, just forward
      args.push("-N");

      // Local port forwarding: -L localPort:remoteBindAddress:remotePort
      const remoteBindAddress = this.config.remoteBindAddress || "127.0.0.1";
      args.push("-L", `${this.config.localPort}:${remoteBindAddress}:${this.config.remotePort}`);

      // User@host
      args.push(`${this.config.username}@${this.config.host}`);
    }

    return args;
  }

  private maskCommand(args: string[]): string {
    // Mask sensitive parts for logging
    return `ssh ${args.join(" ")}`;
  }

  private expandPath(filePath: string): string {
    if (filePath.startsWith("~")) {
      return path.join(os.homedir(), filePath.slice(1));
    }
    return filePath;
  }

  private isConnectionEstablished(output: string): boolean {
    // SSH verbose output indicators that connection is ready
    return (
      output.includes("Entering interactive session") ||
      output.includes("Local forwarding listening") ||
      output.includes("Local connections to LOCALHOST:") ||
      output.includes("channel 0: new")
    );
  }

  private isAuthFailure(output: string): boolean {
    return (
      output.includes("Permission denied") ||
      output.includes("Authentication failed") ||
      output.includes("Too many authentication failures") ||
      output.includes("All configured authentication methods failed")
    );
  }

  private parseSSHError(output: string): string | null {
    // Ordered most-specific first. Auth-related patterns come before the
    // generic "Permission denied" so we surface the real cause (e.g. bad
    // passphrase on the key file) instead of the downstream symptom.
    const errorPatterns: RegExp[] = [
      /Load key [^\n]+: (?:incorrect passphrase|bad passphrase)[^\n]*/i,
      /Load key [^\n]+: invalid format[^\n]*/i,
      /no such identity:[^\n]+/,
      /Unable to negotiate[^\n]+/,
      /no matching host key type found[^\n]*/,
      /no mutual signature algorithm[^\n]*/,
      /All configured authentication methods failed/,
      /Too many authentication failures/,
      /Permission denied[^\n]*/,
      /Authentication failed/,
      /Connection refused/,
      /Connection timed out/,
      /No route to host/,
      /Could not resolve hostname[^\n]*/,
      /Host key verification failed/,
      /Connection closed by remote host/,
      /Network is unreachable/,
      /Address already in use/,
    ];

    let primary: string | null = null;
    for (const pattern of errorPatterns) {
      const match = output.match(pattern);
      if (match) {
        primary = match[0].trim();
        break;
      }
    }

    // OpenSSH -v prints one of these lines each time the server advertises
    // its accepted auth methods. The last one is the most informative —
    // e.g. "publickey,password" tells the user the server will accept a
    // password, which this client currently can't send.
    const methodsMatches = [...output.matchAll(/Authentications that can continue:\s*([^\r\n]+)/g)];
    const methods = methodsMatches.length
      ? methodsMatches[methodsMatches.length - 1][1].trim()
      : null;

    if (primary && methods) {
      return `${primary} (server accepts: ${methods})`;
    }
    return primary;
  }

  private async waitForLocalPort(): Promise<void> {
    const maxAttempts = 30;
    const delayMs = 500;

    for (let i = 0; i < maxAttempts; i++) {
      if (await this.isPortOpen(this.config.localPort)) {
        return;
      }
      await this.delay(delayMs);
    }

    throw new Error("Local port did not become available");
  }

  private isPortOpen(port: number): Promise<boolean> {
    return new Promise((resolve) => {
      const socket = new net.Socket();
      socket.setTimeout(1000);

      socket.on("connect", () => {
        socket.destroy();
        resolve(true);
      });

      socket.on("timeout", () => {
        socket.destroy();
        resolve(false);
      });

      socket.on("error", () => {
        socket.destroy();
        resolve(false);
      });

      socket.connect(port, "127.0.0.1");
    });
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private onConnected(): void {
    this.connectedAt = Date.now();
    this.reconnectAttempts = 0;
    this.lastError = null;
    this.setState("connected");
    this.startHealthCheck();
    this.emit("connected");
    console.log(`[SSHTunnel] Connected - Local endpoint: ws://127.0.0.1:${this.config.localPort}`);
  }

  private handleDisconnect(code: number | null, signal: NodeJS.Signals | null): void {
    this.clearHealthCheckTimer();
    this.sshProcess = null;
    this.connectedAt = null;

    if (this.isShuttingDown) {
      this.setState("disconnected");
      return;
    }

    // Attempt reconnection if configured
    if (
      this.config.autoReconnect &&
      code !== 0 && // Not a clean exit
      (this.config.maxReconnectAttempts === 0 ||
        this.reconnectAttempts < (this.config.maxReconnectAttempts || 10))
    ) {
      this.scheduleReconnect();
    } else {
      this.setState("disconnected");
      this.emit("disconnected", `SSH exited: code=${code}, signal=${signal}`);
    }
  }

  private scheduleReconnect(): void {
    this.setState("reconnecting");
    this.reconnectAttempts++;

    // Exponential backoff
    const baseDelay = this.config.reconnectDelayMs || 5000;
    const delay = Math.min(baseDelay * Math.pow(1.5, this.reconnectAttempts - 1), 60000);

    console.log(
      `[SSHTunnel] Reconnecting in ${Math.round(delay / 1000)}s (attempt ${this.reconnectAttempts})`,
    );

    this.reconnectTimer = setTimeout(() => {
      this.doConnect().catch((error) => {
        console.error("[SSHTunnel] Reconnection failed:", error.message);
        if (
          this.config.maxReconnectAttempts !== 0 &&
          this.reconnectAttempts >= (this.config.maxReconnectAttempts || 10)
        ) {
          this.lastError = "Max reconnection attempts reached";
          this.setState("error");
          this.emit("error", new Error(this.lastError));
        }
      });
    }, delay);
  }

  private startHealthCheck(): void {
    // Periodically verify the tunnel is still working
    this.healthCheckTimer = setInterval(async () => {
      if (this.state !== "connected") return;

      const isOpen = await this.isPortOpen(this.config.localPort);
      if (!isOpen) {
        console.warn("[SSHTunnel] Health check failed - tunnel port not responding");
        // The SSH process should exit and trigger reconnect
        if (this.sshProcess) {
          this.sshProcess.kill("SIGTERM");
        }
      }
    }, 30000);
  }

  private setState(state: SSHTunnelState): void {
    if (this.state !== state) {
      this.state = state;
      console.log(`[SSHTunnel] State: ${state}${this.lastError ? ` (${this.lastError})` : ""}`);
      this.emit("stateChange", state, this.lastError ?? undefined);
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private clearHealthCheckTimer(): void {
    if (this.healthCheckTimer) {
      clearInterval(this.healthCheckTimer);
      this.healthCheckTimer = null;
    }
  }
}

function removeDirQuietly(dir: string | null): void {
  if (!dir) return;
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // Best effort: it holds only a public key.
  }
}

// Singleton instance
let sshTunnelManager: SSHTunnelManager | null = null;

/**
 * Get the SSH tunnel manager instance
 */
export function getSSHTunnelManager(): SSHTunnelManager | null {
  return sshTunnelManager;
}

/**
 * Initialize the SSH tunnel manager with config
 */
export function initSSHTunnelManager(config: Partial<SSHTunnelConfig>): SSHTunnelManager {
  if (sshTunnelManager) {
    sshTunnelManager.disconnect();
  }
  sshTunnelManager = new SSHTunnelManager(config);
  return sshTunnelManager;
}

/**
 * Shutdown the SSH tunnel manager
 */
export function shutdownSSHTunnelManager(): void {
  if (sshTunnelManager) {
    sshTunnelManager.disconnect();
    sshTunnelManager = null;
  }
}
