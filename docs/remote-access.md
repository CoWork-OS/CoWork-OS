# Remote Access Guide

CoWork OS provides multiple options for remote access to your Control Plane, allowing you to manage tasks, monitor progress, and interact with agents from anywhere.

Remote access is now also the foundation for the desktop **Devices** view (More > Devices on the left icon rail; in the Calm theme, open it from **Team**). The same Control Plane connection can be saved as a managed remote device, letting you:

- connect and reconnect a remote CoWork node from the desktop UI
- launch tasks on that machine
- inspect remote task history in a remote session view
- browse remote workspaces
- attach files directly from the remote filesystem before dispatching a task

## Overview

The Control Plane WebSocket server binds to `127.0.0.1:18789` by default for security. For remote access, you have three options:

| Method               | Use Case                                  | Setup Complexity |
| -------------------- | ----------------------------------------- | ---------------- |
| **SSH Tunnel**       | Personal use, existing SSH infrastructure | Low              |
| **Tailscale Serve**  | Private network access (Tailnet only)     | Medium           |
| **Tailscale Funnel** | Public internet access                    | Medium           |

For private MCP tool access, use [Secure MCP Tunnels](secure-mcp-tunnels.md) instead of exposing a local MCP port. Secure MCP Tunnels open an outbound WebSocket from the local CoWork app to a relay you operate and forward only authenticated MCP JSON-RPC requests.

When the server is running, it also serves a minimal web dashboard at `/` (same host/port).
This is useful for headless/VPS setups: open the URL in a browser (via tunnel/Tailscale), paste the token, and manage tasks, approvals, and pending structured input requests.
It also includes basic workspace, channel, and account management so you can bring up a fresh VPS without a desktop UI.

To use the whole desktop app from a browser instead, turn on **Settings > Web Access > Full app in the browser** and use **Open in browser** or `cowork web`. For another device, put Tailscale Serve (or another HTTPS proxy on the host) in front of the Web Access port and save its address under **Public HTTPS address**. See [Browser application preview](browser-preview.md).

In headless/managed deployments, CoWork fails closed on raw public binds. Binding the Control Plane to `0.0.0.0` or `::` is blocked unless Tailscale is enabled, the process is running inside a privately published container (`COWORK_CONTROL_PLANE_BIND_CONTEXT=container`), or you set the break-glass `COWORK_CONTROL_PLANE_ALLOW_INSECURE_PUBLIC_BIND=1`.

## Live phone voice preview

The authenticated dashboard at `/ui` includes opt-in **Talk to CoWork** for streaming task summaries and reviewable drafts, with host-only OpenAI credentials and a persistent USD allowance. See [Live phone voice](live-phone-voice.md) for HTTPS setup, permissions, interruption and hard-stop limitations.

## Remote task access profiles

Remote access transports task requests; it does not transfer local authority. A remote task may
include an explicit `accessProfileId`, and the target CoWork node resolves and enforces that id
using its own profile settings, sandbox backend, administrator policy, workspace boundary, and
guardrails. The local client cannot use a remote connection to widen the target's policy.

- Prefer an explicit profile such as `ask_for_approval` or a target-defined custom id when creating
  a remote task.
- The target's configured default is used only when the request does not specify a profile and the
  task is eligible for modern defaulting.
- Missing, invalid, or backend-incompatible profiles fail closed as unavailable read-only tasks and
  may require user action on the target node.
- Child tasks, scheduled follow-ups, managed sessions, and worktrees keep the remote task's profile
  ceiling and may only narrow it.
- Local provider credentials, cookies, browser partitions, and other secrets are not transferred
  by selecting a profile. Configure the required provider or connector on the target separately.

The CLI equivalent is `cowork run "task" --remote --access-profile <id>`. See [Access Profiles](access-profiles.md#surfaces-and-inheritance)
and [CoWork OS CLI](cli.md#access-profiles).

## Finding the Remote Address

Before connecting from your main CoWork machine, determine the address that is actually reachable from the client.

### Same Local Network

If the remote machine is a Mac mini, laptop, or VM on the same LAN:

1. Enable **Allow LAN Connections** in CoWork Settings > Access > Control Plane.
2. On the remote machine, find its local IP:

```bash
ifconfig | grep "inet "
```

3. Use the private LAN address, usually something like:
   - `192.168.x.x`
   - `10.x.x.x`
   - `172.16.x.x` to `172.31.x.x`
4. Do not use:
   - `127.0.0.1` because that is loopback on the remote machine only
   - `0.0.0.0` because that is a bind address, not a destination address

Example:

```text
ws://192.168.64.4:18789
```

### Public / External Network

If the remote machine is not on the same local network:

- Preferred: use **Tailscale** and connect with the Tailscale hostname / `wss://` URL
- Safe fallback: use an **SSH tunnel** and connect locally to `ws://127.0.0.1:18789`
- Direct public IP is possible only with an explicit break-glass public-bind override, firewall rules, TLS, and a strong token
- Reverse proxies should preserve a loopback/private daemon bind when possible. If the browser dashboard is served through a public origin, set `COWORK_CONTROL_PLANE_ALLOWED_ORIGINS=https://your-host.example`; only set `COWORK_CONTROL_PLANE_TRUST_PROXY=1` behind a proxy you control.

If you are using a VPS or another network you do not fully control, prefer Tailscale or SSH tunnel over a raw public WebSocket endpoint.

## SSH Tunnel (Recommended for Personal Use)

SSH tunnels provide secure remote access using standard SSH port forwarding. This is ideal if you already have SSH access to the machine running CoWork.

### Prerequisites

- SSH access to the remote machine running CoWork
- Control Plane enabled. For a packaged Linux server release or source Node daemon, start `node bin/coworkd-node.js`; for headless Electron, start `node bin/coworkd.js`; for desktop, use Settings UI.
- Authentication token available (printed on first generation, or via `--print-control-plane-token`)

### Setup

1. **Enable Control Plane** in CoWork Settings > Access > Control Plane
   - Packaged Linux server release: run `node bin/coworkd-node.js --print-control-plane-token` from the extracted package directory.
   - Source/headless: start with `node bin/coworkd-node.js` (Node daemon) or `node bin/coworkd.js` (headless Electron).
2. **Note your token** (copy it for client configuration)
3. **Create SSH tunnel** from your local machine:

```bash
# Basic SSH tunnel
ssh -N -L 18789:127.0.0.1:18789 user@remote-host

# With keep-alive for long sessions
ssh -N -L 18789:127.0.0.1:18789 -o ServerAliveInterval=60 user@remote-host

# Background mode
ssh -fN -L 18789:127.0.0.1:18789 user@remote-host
```

4. **Connect your client** to `ws://127.0.0.1:18789` with your token

### SSH Tunnel Options

| Flag                        | Description                                 |
| --------------------------- | ------------------------------------------- |
| `-N`                        | Don't execute remote commands (tunnel only) |
| `-L`                        | Local port forwarding                       |
| `-f`                        | Run in background                           |
| `-o ServerAliveInterval=60` | Keep connection alive                       |

### Host Keys in the Built-in Tunnel

The SSH tunnel in **Settings > Access > Remote Access** runs ssh with `StrictHostKeyChecking=yes`, so it never trusts a server key it has not seen before. A host is accepted when either:

- it is already in your own OpenSSH `known_hosts` file (for example because you connected with `ssh` before), or
- you trusted its key in the app. When **Test SSH** or **Create Tunnel** reports an unknown host, the app shows the key type and SHA256 fingerprint the server presented. Compare it with the key on the server (for example `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` run there) before choosing **Trust this host**.

A key trusted in the app is the only key accepted for that host and port; your `known_hosts` file is not consulted for it. Changing the host or port, or choosing **Remove**, drops it. If a server presents a different key from the trusted one, the connection is blocked with a warning and there is no one-click accept.

#### Upgrading from 0.5.63 or Earlier

Versions up to 0.5.63 accepted and saved a new server's key on the first connection without asking. Later versions never do. When you upgrade:

- **A tunnel you have connected before keeps working, and you do nothing.** The earlier version saved that server's key to your `known_hosts` file, and the tunnel still reads it.
- **A tunnel to a server you have never connected to** stops with "not trusted yet" until you check the fingerprint and choose **Trust this host**. You do this once per host and port.
- **A server whose key no longer matches** is blocked, as it was before. The app now names the cause instead of showing a general connection error.

Nothing changes on the server, in your `known_hosts` file, or in your CoWork data. The trusted key is public information. It is saved with the tunnel settings when **Create Tunnel** succeeds; a successful **Test SSH** on its own does not save it. If you go back to 0.5.63 or earlier, that version ignores the trusted key and accepts a new host on first connection again.

#### Risks and Limits

| Risk or limit | What to do |
| --- | --- |
| Trusting a key without checking it. The fingerprint the app shows comes from the network and proves nothing by itself | Compare it with the server's own key (`ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` on the server, or the fingerprint your host provider shows) before choosing **Trust this host** |
| The server is reinstalled or its key is replaced, and the tunnel is blocked | Confirm the new key with whoever runs the server, choose **Remove** next to the trusted key, then trust the new one |
| The key was never saved to `known_hosts` (for example your ssh config points `UserKnownHostsFile` at a temporary file), so a tunnel that worked before now reports "not trusted yet" | Trust the host in the app. A key trusted in the app does not depend on `known_hosts` |
| A machine nobody sits at needs a tunnel to a new host | Add the host to that machine's `known_hosts` first by connecting once with `ssh` in a terminal and checking the fingerprint there |
| The host is an alias from `~/.ssh/config`. The fingerprint check does not read that file, so it can fail or show another server's key | Enter the real host name and port in the app, or connect once with `ssh <alias>` in a terminal so the key is in `known_hosts` |
| The Devices panel has no trust step | Open **Settings > Access > Remote Access** on the host, run **Test SSH**, and trust the key there |
| Windows | The trust step has been tested on macOS only. It needs the OpenSSH client tools (`ssh` and `ssh-keyscan`) on the `PATH` |

### Custom Port

If you've configured a different port in CoWork:

```bash
# Replace 18789 with your configured port
ssh -N -L <local-port>:127.0.0.1:<remote-port> user@remote-host
```

### Persistent Tunnel with autossh

For automatic reconnection, use `autossh`:

```bash
# Install autossh
brew install autossh  # macOS
apt install autossh   # Debian/Ubuntu

# Create persistent tunnel
autossh -M 0 -N -L 18789:127.0.0.1:18789 \
  -o "ServerAliveInterval=30" \
  -o "ServerAliveCountMax=3" \
  user@remote-host
```

## Tailscale Integration

Tailscale provides zero-config VPN networking. CoWork supports two modes:

### Tailscale Serve (Private Network)

Exposes your Control Plane to devices on your Tailnet only.

1. **Install Tailscale** from [tailscale.com](https://tailscale.com)
2. **Connect to your Tailnet**: `tailscale up`
3. **Enable in CoWork**: Settings > Access > Control Plane > Tailscale Mode > "Serve"
4. **Access via**: `wss://<hostname>.<tailnet>.ts.net`

### Tailscale Funnel (Public Internet)

Exposes your Control Plane to the public internet (requires Tailscale subscription).

1. **Enable Funnel** on your Tailscale account
2. **Enable in CoWork**: Settings > Access > Control Plane > Tailscale Mode > "Funnel"
3. **Access via**: `wss://<hostname>.<tailnet>.ts.net` from anywhere

## Security Considerations

### Best Practices

1. **Keep gateway loopback-only**: Headless/managed startup blocks `0.0.0.0`/`::` unless Tailscale, private container context, or a break-glass override is configured
2. **Use strong tokens**: CoWork generates 256-bit tokens by default
3. **Pin browser origins behind proxies**: set `COWORK_CONTROL_PLANE_ALLOWED_ORIGINS` for reverse-proxied dashboards
4. **Rotate tokens regularly**: Use the "Regenerate Token" button periodically
5. **Enable TLS**: Use `wss://` over public networks (automatic with Tailscale)
6. **Rate limiting**: CoWork automatically blocks IPs after 5 failed auth attempts

### Authentication Flow

```
Client                              CoWork Control Plane
  │                                        │
  │  ─────── WebSocket Connect ──────────► │
  │                                        │
  │  ◄────── Challenge (nonce) ─────────── │
  │                                        │
  │  ─────── Connect { token } ──────────► │
  │                                        │
  │  ◄────── Success + Client ID ───────── │
  │                                        │
  │  ═══════ Authenticated Session ═══════ │
```

### Token Storage

- Tokens are encrypted using the OS keychain (via Electron's safeStorage)
- Never share tokens in plain text
- Use environment variables or secure vaults for automation

## Client Configuration

### Example: Node.js Client

```javascript
const WebSocket = require("ws");

const ws = new WebSocket("ws://127.0.0.1:18789");

ws.on("open", () => {
  // Send connect request with token
  ws.send(
    JSON.stringify({
      type: "req",
      id: "1",
      method: "connect",
      params: {
        token: "your-token-here",
        deviceName: "My CLI Client",
      },
    }),
  );
});

ws.on("message", (data) => {
  const frame = JSON.parse(data);
  console.log("Received:", frame);
});
```

### Example: Python Client

```python
import asyncio
import websockets
import json

async def connect():
    uri = "ws://127.0.0.1:18789"
    async with websockets.connect(uri) as ws:
        # Authenticate
        await ws.send(json.dumps({
            "type": "req",
            "id": "1",
            "method": "connect",
            "params": {
                "token": "your-token-here",
                "deviceName": "Python Client"
            }
        }))

        response = await ws.recv()
        print(f"Response: {response}")

asyncio.run(connect())
```

## Remote Client Mode (Connecting to Remote CoWork)

CoWork can also operate as a client connecting to a remote Control Plane. This is useful when you want to use a local CoWork instance to manage tasks on a remote machine.

### Configuration

In Settings > Access > Control Plane > Remote Connection:

| Setting         | Description                                                            |
| --------------- | ---------------------------------------------------------------------- |
| **Gateway URL** | WebSocket URL (e.g., `ws://127.0.0.1:18789` via SSH tunnel)            |
| **Token**       | Control Plane authentication token from the remote machine             |
| **Device name** | Human-readable label shown in Devices                                  |
| **Purpose**     | Optional remote-device role hint used in device cards and task routing |

### Devices workflow

Once the remote endpoint is reachable:

1. Open **More > Devices** in the desktop app (in the Calm theme, **Team > Add a device**).
2. Click **Add new device**.
3. Enter the gateway URL, token, device name, and optional purpose.
4. Save and connect the device.
5. Select the device to:
   - run a task remotely
   - list remote workspaces
   - attach files from a remote workspace
   - inspect tasks, alerts, apps, storage, and device details

When you open a remote task from that tab, CoWork shows a remote-session banner so you can tell you are reviewing another machine's task history rather than the local machine's active session.
| **TLS Fingerprint** | (Optional) Certificate pin for `wss://` connections |

### Examples

- Same network Mac mini or laptop: `ws://192.168.1.25:18789`
- Same host over SSH tunnel: `ws://127.0.0.1:18789`
- Tailscale: `wss://my-mac.tailnet-name.ts.net`

### Connection Modes

| Mode       | Description                                        |
| ---------- | -------------------------------------------------- |
| **Local**  | This CoWork instance runs the Control Plane server |
| **Remote** | Connect to a Control Plane on another machine      |

## Troubleshooting

### SSH Tunnel Issues

**Connection refused:**

```bash
# Check if CoWork is running and Control Plane is enabled
curl http://127.0.0.1:18789/health
```

**"Host key changed" or "not trusted yet" in the built-in tunnel:**

- Not trusted yet: run **Test SSH** in Settings > Access > Remote Access, check the fingerprint against the server, trust it, then choose **Create Tunnel** so the key is saved. Devices that use the same tunnel settings pick up the trusted key. See [Upgrading from 0.5.63 or Earlier](#upgrading-from-0563-or-earlier) if this started after an update.
- Changed: confirm the new key with whoever runs the server. Then remove the trusted key in the app, or remove the old entry with `ssh-keygen -R <host>` (`ssh-keygen -R "[<host>]:<port>"` for a non-22 port), and trust the new key.

**Tunnel disconnects:**

```bash
# Use keep-alive options
ssh -N -L 18789:127.0.0.1:18789 \
  -o ServerAliveInterval=30 \
  -o ServerAliveCountMax=3 \
  user@remote-host
```

### Authentication Failures

**"Too many failed attempts":**

- Wait 5 minutes (automatic ban expires)
- Or restart the Control Plane server

**"Invalid token":**

- Verify token matches the one in CoWork settings
- Check for extra whitespace when copying

### Tailscale Issues

**"Funnel not available":**

- Ensure you have a Tailscale subscription with Funnel enabled
- Run `tailscale serve status` to check configuration

## API Reference

Protocol reference (methods/events/error codes) lives in `src/electron/control-plane/protocol.ts`.
