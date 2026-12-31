# Remote Access Guide

CoWork OS provides multiple options for remote access to your Control Plane, allowing you to manage tasks, monitor progress, and interact with agents from anywhere.

Remote access is now also the foundation for the desktop **Devices** view (More > Devices on the left icon rail; in the Calm theme, open it from **Team**). The same Control Plane connection can be saved as a managed remote device, letting you:

- connect and reconnect a remote CoWork node from the desktop UI
- launch tasks on that machine
- [run tasks across devices](#run-tasks-across-devices) and answer pending requests from one desktop
- see the [sessions of every paired computer](#sessions-of-paired-computers) in the main sidebar and answer what they ask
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

To use the whole desktop app from a browser instead, turn on **Settings > Remote Access > Web Access > Full app in the browser** and use **Open in browser** or `cowork web`. For another device, put Tailscale Serve (or another HTTPS proxy on the host) in front of the Web Access port and save its address under **Public HTTPS address**. See [Browser application preview](browser-preview.md).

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

1. Enable **Allow LAN Connections** in CoWork Settings > Remote Access > Control Plane.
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

1. **Enable Control Plane** in CoWork Settings > Remote Access > Control Plane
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

The SSH tunnel in **Settings > Remote Access > Control Plane** runs ssh with `StrictHostKeyChecking=yes`, so it never trusts a server key it has not seen before. A host is accepted when either:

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
| The Devices panel has no trust step | Open **Settings > Remote Access > Control Plane** on the host, run **Test SSH**, and trust the key there |
| Windows | The trust step has been tested on macOS only. It needs the OpenSSH client tools (`ssh` and `ssh-keyscan`) on the `PATH` |

### Custom Port

If you've configured a different port in CoWork:

```bash
# Replace 18789 with your configured port
ssh -N -L <local-port>:127.0.0.1:<remote-port> user@remote-host
```

### Persistent Tunnel with autossh

The built-in tunnel in CoWork OS reconnects by itself. For a tunnel you start yourself, use `autossh`:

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
3. **Enable in CoWork**: Settings > Remote Access > Control Plane > Tailscale Mode > "Serve"
4. **Access via**: `wss://<hostname>.<tailnet>.ts.net`

### Tailscale Funnel (Public Internet)

Exposes your Control Plane to the public internet (requires Tailscale subscription).

1. **Enable Funnel** on your Tailscale account
2. **Enable in CoWork**: Settings > Remote Access > Control Plane > Tailscale Mode > "Funnel"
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

In Settings > Remote Access > Control Plane > Remote Connection:

| Setting             | Description                                                            |
| ------------------- | ---------------------------------------------------------------------- |
| **Gateway URL**     | WebSocket URL (e.g., `ws://127.0.0.1:18789` via SSH tunnel)            |
| **Token**           | Control Plane authentication token from the remote machine             |
| **Device name**     | Human-readable label shown in Devices                                  |
| **Purpose**         | Optional remote-device role hint used in device cards and task routing |
| **TLS Fingerprint** | (Optional) Certificate pin for `wss://` connections                    |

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

#### Staying connected

After **Connect**, CoWork OS keeps that computer connected, also after a restart, until you choose **Disconnect** or **Remove**. A computer that is switched off, asleep or on another network shows **Offline, trying again**. That is not an error and needs nothing from you.

- CoWork OS tries again without a limit, first after about 5 seconds and later at most 5 minutes apart. Devices saved by earlier versions had a limit of 10 tries, which no longer applies.
- It tries at once when your own computer wakes up or gets a new network address, for example from Wi-Fi or a VPN, when you open **Devices**, and when you choose **Try now** in the device's details.
- **Stop trying**, **Disconnect** and **Remove** also end the device's SSH tunnel.

CoWork OS stops only when trying again can't help, and the device's card says what to do:

| Reason                                           | What to do                                                                |
| ------------------------------------------------ | ------------------------------------------------------------------------- |
| The computer refused the token                   | Copy its current token into the device's settings, then connect           |
| The SSH host key is not trusted or has changed   | See [Host Keys in the Built-in Tunnel](#host-keys-in-the-built-in-tunnel) |
| The SSH server refused the sign-in               | Check the user name and the key                                           |
| The certificate does not match the pinned one    | Confirm the new certificate, then update the fingerprint                  |
| The two computers use incompatible versions      | Update CoWork OS on both                                                  |
| A setting is not valid, or a local port is taken | Correct the device's settings                                             |

#### Sessions of paired computers

Once a paired computer is connected, its sessions are in the main sidebar with your own, in the same order. The line under the title names the computer. Click a session to open it. A line above the chat says which computer it runs on, with that computer's files, tools and permissions.

- **What is listed**: the sessions that computer keeps itself, up to its 200 most recently updated ones. Archived and temporary sessions, and sessions of computers paired with that computer, are not listed. Its sessions are not in your projects, because a project is a folder of this computer.
- **Needs you**: a session that waits for you counts once in **Needs you**, in the badge and in notifications, whichever of its sub-agents asks. It clears when you answer it on either computer.
- **Answering**: you can answer a question, or allow or deny an approval once, in the open session. CoWork OS reads the request from that computer again before it sends the answer, and that computer's own rules still decide what may run. "Always allow" and other lasting answers are only given on the computer itself. When a request can't be shown here in full, or depends on something only that computer has, such as a draft, a picture, a sign-in or a saved secret, the chat says **Answer this on** and the computer's name.
- **Offline**: when a computer can't be reached, its sessions stay with their last known state, marked **Offline**. None is shown as running, and none counts under **Needs you** until the computer is back.
- **Hide a computer's sessions**: choose **Filter sessions** beside the search field, then the computer's name. This only changes the list. You still get notifications.
- **Change a session**: pin, snooze or sort it into a section here. Rename and archive it on its own computer. When you remove a computer, its sessions leave this list and stay on that computer.

Over a connection without administrator rights, the sessions are listed, but everything they ask is answered on that computer. The browser app doesn't list them; open them there from **Devices**.

See the [session list tests](../src/electron/control-plane/__tests__/remote-session-sync.test.ts), the [answering tests](../src/electron/control-plane/__tests__/remote-sessions.test.ts) and the [desktop and daemon check](../scripts/qa/paired-sidebar-smoke.mjs).

### Team rooms

Use **More > Devices > New room** to coordinate ongoing work. Pick 2–12 trusted devices including this desktop and select a persistent workspace on each. Remote members need an existing admin Control Plane connection. Set the duration from 1 to 720 hours. The default is 72 hours. Reopen rooms from **Team rooms** on the same profile.

In an unmanaged room, the owner chooses each member's organization, role, skills and GPU availability. These are declarations. Organization names do not verify a domain or create a separate tenant. For partner work, agree on the workspace and role first and compare public keys under **Access** over a separate channel. Admin pairing grants broader access than a room role. Only pair devices whose administrators you trust. To change roles or membership, select **Change members or roles**. Review the selected devices, including any omissions due to offline members. Replacing a room closes the old one and cancels outstanding assignments as members reconnect. The new room has its own ID and starts without prior history or credentials. Select **Include closed rooms** to find earlier work.

| Role | Actions |
| --- | --- |
| Observer | Read public room history and messages addressed to this device |
| Worker | Also receive assignments, publish documents, send messages and report results |
| Dispatcher | Also pin messages and assign work |
| Owner | Also issue and revoke task credentials and stop rooms |

#### Managed organizations

Use **More > Devices > Team rooms > Organizations** to run a private directory on this desktop or a paired CoWork daemon. Choose a directory host that stays online. Use an authenticated admin Control Plane connection for a remote directory. Verify the directory signing key with its operator. The host stores its directory encrypted in its own profile. Keep the profile and its key storage together. Run only one instance per profile.

1. Select the host. Enter an organization, initial team and owner name. The current desktop profile becomes the organization owner. Every organization has its own ID, including organizations with the same name.
2. Select **Add a paired device**. Check its public key separately, choose a team and role, and save the member. A membership represents a CoWork profile. Pairing is a broader trust decision than room membership.
3. Review **Organization policy**. By default assignments require room owner approval, rooms last up to 72 hours and the organization can register 50 active rooms. Cross-team rooms, external clients, agent delegation and bucket backups start disabled. Limits are 256 enrolled profiles, 500 unexpired room records including closed rooms, 12 participants per room and 720 hours per room.
4. Choose **New managed room**. Select enrolled devices, their workspaces and permitted roles. The directory checks both identity keys, team boundaries, role ceilings and policy before signing a room authorization. The directory host does not need to be a room member.
5. Under **Registered rooms**, review or close individual rooms. Use **Pause managed rooms** for a reversible hold. Closing an organization permanently stops its managed rooms. **Directory activity** keeps the last 500 changes. Refresh before editing if another administrator has made changes.

Owners can edit policy, manage administrators, close the organization and offer ownership to an enrolled administrator. The recipient must select **Accept ownership** in the same directory. The previous owner remains an administrator. Administrators can enroll non-admin members, start rooms, pause or resume work and close individual rooms. Dispatchers, workers and observers can participate up to their assigned role. A role or team edit or removal closes rooms containing that profile. Reducing the maximum duration or disabling external clients, cross-team work or delegation closes existing rooms on confirmation. Changing the bucket policy affects future uploads.

The directory signs time-limited authorization for a specific room and its exact membership. Directly connected desktops renew through the directory and relay the latest signed decision to room members. Pair more than one desktop to the directory for redundancy. A daemon can renew locally if it hosts the directory itself. Allow up to three minutes from the last successful authorization for an isolated worker to pause new work, tool starts, uploads and replication. Already-started actions can finish. On reconnection, a fresh policy resumes eligible work or cancels closed assignments. Keep clocks synchronized.

To require management on a host, set `COWORK_ROOM_AUTHORITY_KEY` to the directory’s public signing key and `COWORK_ROOM_ORGANIZATION_ID` to the UUID shown under **Registered rooms**, then restart. Setting just the key permits every organization created on that directory. A nonmatching room cannot enroll and previously saved nonmatching rooms stay paused. These settings apply to team rooms. Existing sessions, device runs and administrator access retain their own controls.

#### Native cloud backups

Use an existing private bucket. Configure one destination per host in its launch environment. No bucket or cloud account is created automatically.

| Provider | Example configuration | Authentication and access |
| --- | --- | --- |
| Amazon S3 | `COWORK_ROOM_BUCKET=s3://example-team/cowork/rooms` and `COWORK_ROOM_BUCKET_REGION=eu-west-1` | AWS SDK default credentials. Allow `s3:GetObject` and `s3:PutObject` for the backup prefix and `s3:ListBucket` on a dedicated bucket so an absent object returns 404. See [Amazon S3 object reads](https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetObject.html) and [conditional writes](https://docs.aws.amazon.com/AmazonS3/latest/API/API_PutObject.html). |
| Google Cloud Storage | `COWORK_ROOM_BUCKET=gs://example-team/cowork/rooms` | Google Application Default Credentials with `storage.objects.get` and `storage.objects.create` on the destination. See [Google Cloud permissions](https://cloud.google.com/storage/docs/access-control/iam-permissions) and [generation preconditions](https://cloud.google.com/storage/docs/json_api/v1/objects/insert). |

Use lower-case bucket names with letters, digits and hyphens. Prefix segments accept letters, digits, underscores and hyphens. The default prefix is `cowork/rooms`. Use a standard regional S3 endpoint or the Google Cloud Storage JSON API. CoWork uses direct HTTPS connections, refuses redirects and does not support a custom endpoint or environment proxy for these transfers.

Restart the host. For a managed room, first allow encrypted bucket backups in organization policy. On each participating desktop that needs a backup, open **Documents > Enable cloud backup**. The first run checks shared documents and attachments already present. CoWork copies new versions incrementally, deduplicates content within the profile, verifies encrypted objects after writing and retries failures after a minute. **Verify all files now** checks every version again. Changing the bucket, prefix or S3 region requires enabling the new destination. Disabling backup leaves existing objects in place.

On reopening a room with missing files, the same profile uses its local journal and keys to recover those files. Keep those separately backed up. A corrupt or mismatched object is rejected. Room backup excludes messages, room policy, approvals, assignments and private keys. Device runs has a separate [encrypted bucket sync option](#sync-through-a-cloud-bucket) for multi-GiB files and folders. See [bucket tests](../src/electron/control-plane/__tests__/room-bucket.test.ts) and [directory and room tests](../src/electron/control-plane/__tests__/room-service.test.ts).

#### Coordinate work

- **Messages** supports broadcasts, encrypted direct messages, replies, pins, search, scheduled delivery and mentions such as `@2`. Direct messages are private to the sender and recipient profiles, including their admitted room agents. Relays see delivery metadata. A receipt means a device recorded the message. Scheduled posts wait for the sending profile to run again. You can cancel unsent messages, mark updates read or mute the room’s unread count.
- **Work** shows the dependency graph. Choose a device or let CoWork rank recently connected members by available cores, free memory, current workload and assigned jobs. Filter by skill, GPU, minimum free GiB and exact selected model. These measurements guide placement and do not reserve resources. Nodes show when work needs approval, input, verification, a resume or an external event. Select a node to inspect progress and open the task when the local device has a link to it. Review approvals in the task session.
- Assignments default to planning. Select **Require owner approval before starting** to hold an assignment until the owner decides. Approval to start leaves the worker’s own tool protections in place. **Execute with approvals** uses the receiving host's approval controls. The `team_room` tool lets a plan read updates and submit its own checkpoint or result. Executing agents can also message peers and publish documents. When enabled at creation, an executing owner or dispatcher agent can delegate plans, up to 16 per room. The room allows 256 assignments.
- Set up to 16 prerequisites, a deadline and required JSON string fields. A dependent starts after all prerequisites succeed. Failed, unverified or partial results block it. Results, summaries and checkpoints are shared with the room. Keep confidential information out of public content and task instructions.
- **Continue from checkpoint** starts a fresh task with saved progress after the earlier task ends. A Git handoff requires a clean branch and a matching commit already available on the target. CoWork requests an isolated worktree at that commit. The handoff excludes local edits, running processes, credentials and prior approvals.
- **Documents** keeps version history for Markdown, text, CSV and JSON files up to 48,000 characters. Profiles store identical content once by SHA-256 digest across rooms and tasks. Concurrent edits remain visible until someone publishes a resolution. Review suggested merges for independent line edits, or combine overlapping edits manually. Share PNG, JPEG, WebP or PDF attachments up to 192 KiB each with all members. Attachments are available as downloads. Only share files intended for every member and open downloads only from trusted sources. Use **Device runs** for larger transfers, other binary formats and folders.
- **Activity** searches recorded events and shows reported token use and cost from completed task records. Estimates depend on the receiving provider's usage data.

#### Availability and stopping

Members keep encrypted local journals and exchange signed updates when connected. A paired desktop can relay saved updates between other members if the owner goes offline. For redundancy, pair remaining desktops directly before a run. A headless daemon answers connections and runs assigned work. It needs a connected desktop for replication. Unsynced changes on a disconnected machine wait for it to reconnect. Keep clocks synchronized.

By default each assignment stays on its chosen device. Under **Work > Offline failover**, select another directly paired member to protect an assignment even if its owner goes offline. The backup needs to receive the assignment, any required approval and prerequisite results. After 60 seconds without direct contact with the original worker, the backup can start a fresh task from the last checkpoint it received, or from the instructions if none was shared. A backup restart starts a new grace period. Git handoffs and delegated credentials require a fixed host.

The backup records one signed choice of worker. The original must reserve ownership through the backup before using tools that could make changes. If the backup is unreachable, those actions wait or fail. Pending decisions and terminal reports received by the backup keep the assignment on its original host. Disconnected devices may briefly both generate text. Only the selected worker's completion unlocks dependent work. On reconnect, the original cancels superseded work.

**Pause room** and **Pause organization** suspend new assignments, tool starts, posts and failover on members that received the pause. Ongoing requests may finish. Resume to continue pending work.

**Stop room** cancels the room's outstanding work. **Stop organization** applies to unmanaged rooms owned by this profile with the specified organization label. Other sessions are unaffected. Remote stops and revocations take effect on receipt. An isolated worker can continue until it reconnects or its local deadline expires. Closed rooms retain local history.

#### Scoped access and clients

For a domain check, use a domain such as `team.example` as the organization label. The domain owner can publish a TXT record at `_cowork.team.example` with the value `cowork-room-key=<member signing key>`. Use **Access > Domain confirmation** to query DNS on demand. A match confirms what the local DNS resolver returned at the displayed time. The result disappears after five minutes and grants no permissions.

To keep an additional encrypted copy of shared documents and attachments, set `COWORK_ROOM_BLOB_DIR` to an existing absolute directory on a trusted mounted volume. Select **Documents > Back up shared files to mounted storage**. CoWork verifies the copied content and reuses identical files. On reopening a room, the same profile can recover missing files from that directory. Keep the profile, its keys and its journal. The directory cannot restore messages, credentials, decisions or task state on its own.

In **Access**, the owner can encrypt a short-lived bearer token for one assignment and exact HTTPS host. Supply a narrowly scoped token up to 190 bytes with its own provider expiry. The grant lasts up to 24 hours within the room lifetime. The worker receives a credential reference for protected web fetches. The receiving administrator controls its private key. To invalidate a token immediately, revoke it at its provider.

External participation is off by default. Choose **Read public messages only** to enable reading and waiting without allowing posts. If enabled, use the room ID from **Access** with the MCP host tools `cowork_room_read` and `cowork_room_post`, or pass an authenticated admin Control Plane transport to the [TypeScript client](../src/shared/team-room-client.ts). Those operations search the last 100 matching public messages or post public messages. Use one UUID per post and reuse it for retries. Enable **Require owner review for external posts** at creation to hold incoming broadcasts on the owner for review. Send these posts to the owner. Use **Access** to suspend external participation. Changes reach other profiles on replication.

Use `cowork_room_wait` or `client.wait(after, query, timeout)` for up to 40 public messages after a visible message UUID. Omitting the cursor waits for new messages. The timeout is 100 to 10,000 ms. Use `cowork_room_receipt` or `client.receipt(key)` to check a post’s publication, review or rejection status and receipt count.

To notify a service, set `COWORK_ROOM_WEBHOOK_URL` to an HTTPS endpoint without credentials, query or fragment on the owner's desktop, then opt in under **Access**. A change of URL requires enabling delivery again. The owner sends a signed JSON payload with the room ID and new public message IDs, member numbers and timestamps. Message bodies, private messages, attachments and grants stay out of notifications. Verify the Ed25519 signature with the owner's pinned key over the UTF-8 compact JSON payload with object keys sorted recursively. Return a 2xx response and deduplicate by room and message ID. Unconfirmed batches retry while the room remains active.

For verification, see the [room replication and execution tests](../src/electron/control-plane/__tests__/room-service.test.ts), [agent tool tests](../src/electron/agent/tools/__tests__/team-room-tools.test.ts) and [desktop and daemon check](../scripts/qa/device-runs-smoke.mjs).

### Run tasks across devices

In the desktop app, open **Devices > New device run**. Select 2–12 connected devices, optionally including **This device**. Choose a workspace, mode and separate instructions for each. For example, have one machine check a build while another plans the release notes. Choose **Plan** for a task that should ask structured questions, or **Execute** for regular work. Click **Start run**.

Each participating host needs a version that supports device runs and an admin Control Plane connection for remote work. CoWork checks support before dispatch. The tasks start independently with the **Ask for approval** profile. By default each assignment stays on its own host. Select the coordination options when you create a run. Choose only devices and workspaces you trust with the shared information.

- Open a task title to see its session. The selected run refreshes every five seconds while expanded. Waiting for an external event means the original host will continue when its event arrives or the wait times out.
- Answer a question or provide a requested result in the run. Review the details before choosing **Allow once** or **Deny**. Sign-ins, protected credentials and reviews that cannot be shown completely need the original device.
- The run shows requests the host actually offers. The [approval policy](permission-system.md) still applies. By default an unattended headless host denies operations that need inline approval. Use an interactive desktop for work that needs those approvals.
- If the coordinating desktop closes, the other hosts keep their tasks. Reconnect in **Devices** and open the run history on that desktop. The list stores device and workspace IDs, a run ID and start time in the local profile. Each host looks up its original task. Refreshing never starts another one.
- A disconnect during dispatch can leave only some tasks running. If a start is unconfirmed, check that device before creating another run. Removing a run from the list leaves all tasks on their hosts.

#### Automatic task migration

If a task stays queued for a minute, is interrupted, or fails due to provider quota, transport or an unavailable dependency, the coordinating desktop looks for a connected participant, preferring a device that has finished. With **Automatic task migration** alone, the original host must release the task before the other host can take over. Tasks with recorded write attempts, unresolved effects, pending decisions, external waits, child tasks or isolated worktrees stay on their host.

The receiving device creates one successor in its selected workspace using the same execution mode, original instructions and up to 4,000 characters of redacted progress notes when available. It uses its own credentials and approval policy. It does not import live processes, prior approvals or a full conversation. If no summary exists, work restarts from the assignment. The new session appears under **Moved from**. The original session remains available for inspection. Each assignment moves at most once.

#### Automatic offline failover

Enable **Automatic offline failover** for a new run to include migration and recover eligible assignments after a disconnect. Keep the coordinating desktop running or [register a standby](#automatic-coordinator-failover). Worker failover and coordinator failover have separate controls.

- Wait for **Ready for offline failover**. The coordinator needs a successful heartbeat and stores an encrypted copy of the instructions and available redacted summary. A task that never connected has no recovery point.
- After 60 seconds offline, the coordinator records one destination before sending the assignment. A lost confirmation or restart retries the same destination. A rejected request alone never starts a replacement. Pause coordination to prevent new takeovers.
- The original must reserve work with the coordinator before using tools that could make changes. A reserved assignment cannot fail over on disconnect. An isolated worker can still reason locally until it receives cancellation. Unsynced files and in-memory state on the missing device are unavailable to its replacement.
- On reconnect, the original is retired. Keep coordination active until the old device returns if you need automatic cancellation. Inspect both sessions before retrying manually.

#### Automatic coordinator failover

Choose **Automatic coordinator failover** when creating a run. You can designate **one to eight trusted standby desktops**. Each needs its own admin pairings to the workers it will manage and access to the [same private bucket](#native-cloud-backups). A standby can be a worker or a separate desktop. Keep CoWork OS running and the desktop awake. Use the same version on every coordinator. Existing single-standby runs retain their designated identities and support offline kit export. Runs started without coordinator protection stay local.

1. Configure the identical bucket, prefix and AWS region on all coordinators. Grant conditional object replacement for the coordinator checkpoint, in addition to the file permissions above. CoWork uses [S3 ETag conditions](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html) or a [Google Cloud Storage generation match](https://cloud.google.com/storage/docs/request-preconditions). Google also requires [storage.objects.delete for replacement](https://cloud.google.com/storage/docs/json_api/v1/objects/insert). Allow Google XML object reads as well as JSON uploads. Restrict write access to the authorized coordinators. Keep checkpoint versions and lifecycle rules under trusted administration. Never roll back a live checkpoint.
2. On each standby, go to **More > Devices > Coordinator recovery**. Copy its public recovery key. On the first desktop, select **New device run**, enable file sync or migration, then **Automatic coordinator failover**. Verify each key directly with the corresponding desktop. Paste one key per line, in the order you want them numbered. Only use profiles you trust with this run’s assignments and saved files.
3. Enable **Sync through an encrypted cloud bucket** to save files independently of their sender. Otherwise the bucket holds coordination state and the original outbox must remain available for direct transfers. Enable **Automatic offline failover** separately to move eligible tasks off disconnected workers.
4. Start the run. Open **Coordinator recovery code** and save the code independently of the first profile. On each designated desktop paste it into **Coordinator recovery** and choose **Register standby**. Accept codes only from the trusted coordinator. Confirm **Standby · watching for takeover**. Check each standby’s connected worker count on the leader. A check-in expires after 45 seconds. Registration can also happen after the original profile is lost if the designated standby has the code.
5. The leader renews ownership roughly every 10 seconds. It stops dispatching after 35 seconds without a confirmed renewal or immediately on a rejected checkpoint write. A standby must observe an unchanged checkpoint for at least 60 seconds and win a conditional update. A desktop with no verified worker routes waits at least 90 seconds to give connected standbys a head start. Expect additional time for polling, worker verification and cloud requests. The first successful claimant increments the leadership term. The other desktops follow the winner and can take over if it goes offline. A returning primary joins as a standby.
6. Confirm **Coordinating here** on the new leader. Reconnect any missing worker pairings in Devices. Checkpoints retain the pause state, time limit, migration choices, delivery receipts and encrypted failover instructions. Stopped and finished runs leave worker tasks alone. While CoWork is open, registered desktops check the bucket about once a minute for removal or a restore started on another desktop. Use **Restore saved revisions** to recover saved files on their original workers.

Each protected run uses a separate encryption key wrapped for each designated profile. The recovery code identifies the checkpoint and pins the key envelopes. A code alone cannot decrypt it. CoWork does not transfer profile private keys, provider credentials or pairing tokens. Heartbeats create cloud requests and replacing a checkpoint in a versioned bucket can retain old versions.

##### Offline recovery after all coordinator profiles are lost

**Save a kit in advance for each protected run.** With no surviving authorized profile and no complete kit, recovery is impossible.

1. On a registered desktop, select **Save recovery kit**. Confirm the run and bucket in the desktop dialog. Use new filenames in separate folders outside CoWork app data. Keep the encrypted `.cwrun` file and the matching `.cwunlock` file on independent secure media. Keep the unlock file offline. Anyone with both files and bucket access can read saved run data and manage the run. Keep both out of shared workspaces, outboxes and the bucket.
2. Wait for verification. **Verify kit** checks the pair against the live encrypted checkpoint without registering or taking over. The kit protects the run key and records a minimum checkpoint revision. It works with later checkpoints. Keep the original bucket, prefix and current checkpoint available. An older kit cannot detect a bucket rollback to a version newer than the kit itself. Maintain access to the bucket independently of every desktop.
3. On a replacement desktop, set up access to that bucket and pair the original workers. Under **More > Devices > Coordinator recovery**, choose **Recover from kit**. Select the encrypted file and then its unlock file. Confirm the run and bucket. Use only a kit from the trusted run owner. The new profile stores its own encrypted copy of the run key. Return the kit to secure storage. An active run follows the same election rules, so importing a kit cannot take control away from a healthy leader.
4. Repeat on other trusted replacements for continued automatic failover. The leader shows recent replacement check-ins with a per-run identifier. The check-in list tracks the nine most recent replacement profiles, separately from the original slots.

**Disconnect this standby** stops local monitoring. It does not revoke a profile’s cryptographic access. If a profile or kit is compromised, restrict bucket access, end recovery on the leader and start a new protected run with trusted identities. Ending recovery marks the checkpoint removed for all profiles and kits. Previously saved versions, downloaded data and stored file objects remain subject to your own retention controls.

Coordinator recovery does not recreate a lost worker database, pending approval, unsaved outbox data or a running process. Already issued requests may finish. During a bucket outage the coordinator cannot renew or take over. When the bucket returns, an authorized desktop can resume after the ownership check. See [coordinator tests](../src/electron/control-plane/__tests__/device-run-leadership.test.ts) and [the Electron takeover check](../scripts/qa/device-runs-smoke.mjs).

#### Sync files between agents

Turn on **Sync files between agents** when creating a run. Expand **Shared folders** to find the run ID and agent numbers. Place a file or folder in `CoWork-Runs/<run-id>/outbox`. Each other device receives it under `CoWork-Runs/<run-id>/inbox/agent-<number>/<revision-hash>/`.

A folder travels as one version. For example, `Brief/Research/notes.md`, `Brief/Plan/notes.md` and an empty `Brief/Assets` directory arrive together under the same `Brief` folder. Each recipient checks the directory structure and all included files before publishing it. Edits, additions, renames and removals create a new version while retaining previous copies. Direct sync uses the current outbox to catch up a disconnected device. With cloud sync enabled, saved revisions remain available even if the outbox changes. Inbox edits never propagate back.

New runs support **8 GiB per file and 16 GiB per outbox**. All participants need a version with incremental sync. Older runs keep their original sharing scope and limits. Start a new run to use the expanded scope.

Keep filenames and paths stable for incremental updates. When a file changes, each receiving device compares SHA-256 hashes against its own last published version at that path. It copies matching 512 KiB chunks locally, even if they moved within the file. Only missing chunks need a payload. Unchanged siblings in a revised folder can be rebuilt entirely on the receiver. A receiver can reuse identical content after a rename within the same run and sending agent while its recent file index is available. A missing earlier copy, an evicted index after a rename or an insertion that shifts chunk boundaries may require a full transfer.

The run shows acknowledged file bytes sent and bytes reused across receiving devices. Counts exclude metadata, encoding overhead and unacknowledged transfers. Each version takes additional disk space. CoWork checks available space before receiving a file when the volume reports it and retries when space becomes available.

- Each outbox accepts up to 16 top-level items and 1,024 entries total, including directories. A folder counts as one top-level item and one revision, regardless of its contents. A run allows 256 revisions per agent.
- Directory paths can contain up to 16 levels and 512 characters. Use names up to 96 characters. Avoid names that differ only by case. CoWork skips unsupported items and reports exclusions on the run. Hidden folders and dependency folders such as `node_modules` stay local.
- Supported files include text and structured data, PDFs and Office documents, images, audio, video, archives, Parquet, NumPy, GLB, STL, BIN and DAT. See the [complete extension list](../src/shared/device-run.ts). Use a simple filename starting with a letter or number, up to 96 characters.
- Each receiving device keeps its own progress. Transfers use 512 KiB chunks. After reconnecting, CoWork continues from the last complete chunk of the same revision. It checks each chunk and the complete file with SHA-256 before publishing the final name. A local edit at the destination is preserved and reported as a pending delivery. Incomplete transfers can leave hidden staging files in the run folder.
- Links, hidden files, agent instructions, detected credentials and files outside the workspace policy are excluded. CoWork transfers archives and binary files as raw bytes. It does not unpack them or guarantee detection of sensitive contents. Only place files intended for every selected device in the outbox.

**Pause coordination** suspends new transfers and migrations until you choose **Resume coordination**. Tasks keep running and requests already sent can finish. A pause survives a desktop restart and counts toward the selected **Background coordination limit**. Choose 1 hour, 24 hours (default), 3 days, 7 days or 30 days.

With background coordination enabled, keep at least one authorized coordinating desktop running. It checks every five seconds even with Devices closed and resumes after restart and reconnection. It stores participant references, execution modes, migration destinations and hashes in the desktop profile. Direct sync keeps shared files in the participating workspaces. Cloud sync also saves encrypted copies to the selected bucket. Only offline failover stores encrypted recovery instructions in the coordination record. Coordination ends when all tasks finish and pending transfers settle, at the selected time limit, or when you stop it or remove the run. Stopping does not undo transfers already sent or cancel running tasks. Check both sessions before retrying an unconfirmed migration.

See [the desktop and daemon check](../scripts/qa/device-runs-smoke.mjs), [host decision tests](../src/electron/control-plane/__tests__/device-run.test.ts) and [file transfer tests](../src/electron/control-plane/__tests__/device-run-chunks.test.ts).

#### Sync through a cloud bucket

1. Configure [Amazon S3 or Google Cloud Storage](#native-cloud-backups) on the coordinating desktop. Restart CoWork. Keep provider credentials on that desktop. The same configured destination can serve separate Device runs and Team room backups. Device runs use their own permissions and do not inherit Team room organization policy.
2. Go to **More > Devices > New device run**. Select **Sync files between agents**, then **Sync through an encrypted cloud bucket**. Confirm the displayed bucket, prefix and region before starting. Direct sync stays the default. Changing the destination stops cloud transfers until you restore the original configuration.
3. Put files and folders in the run outbox as usual. The same 8 GiB file, 16 GiB outbox and file policy limits apply. Keep the sender available until its revision is saved. The coordinator must run for uploads, delivery and recovery. Sender and receiver can connect at different times.
4. Watch the saved and pending counts. Each encrypted manifest describes a whole file or folder, including empty directories. The coordinator uploads missing 512 KiB chunks, verifies writes and records progress in its profile. Updates at the same path reuse matching chunks from the previous saved version. The receiver checks the full digest before publishing. The displayed byte totals exclude manifests, encryption overhead, verification reads and unconfirmed writes. Cloud storage, requests and transfer can incur costs.
5. The coordinator automatically resumes interrupted uploads and deliveries after restart or reconnection, within the selected time limit. A returning recipient rechecks its inbox. Missing copies can be delivered again even with the sender offline. If a needed chunk is missing in storage, CoWork can recover it from the original matching outbox file when available. Corrupt objects and conflicting inbox edits block delivery. Move an edited copy or a partially edited folder to a separate location to let recovery publish a complete revision.
6. After coordination finishes or stops, choose **Restore saved revisions** to check the original inboxes for up to 24 hours. This checks the original device assignments and workspaces without starting tasks or migrating work. Runs without coordinator failover require the original profile, its keys and its local index. For protected runs, either enrolled profile can recover the index using the run code.

CoWork encrypts file bytes and paths using the profile key (a dedicated run key with coordinator failover) and uses opaque object names scoped to the run and sending task. Providers can see sizes and request timing. Keep the profile, key storage and coordination index backed up. Removing a run deletes its local restore index. Stopping, removing or expiring a run leaves bucket objects in place, including unfinished uploads. Set an appropriate retention policy with your storage administrator. Expiring old chunks can also affect newer revisions that reuse them.

See [cloud transfer and recovery tests](../src/electron/control-plane/__tests__/device-run-cloud.test.ts) and [cloud provider tests](../src/electron/control-plane/__tests__/room-bucket.test.ts).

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

- Not trusted yet: run **Test SSH** in Settings > Remote Access > Control Plane, check the fingerprint against the server, trust it, then choose **Create Tunnel** so the key is saved. Devices that use the same tunnel settings pick up the trusted key. See [Upgrading from 0.5.63 or Earlier](#upgrading-from-0563-or-earlier) if this started after an update.
- Changed: confirm the new key with whoever runs the server. Then remove the trusted key in the app, or remove the old entry with `ssh-keygen -R <host>` (`ssh-keygen -R "[<host>]:<port>"` for a non-22 port), and trust the new key.

**Tunnel disconnects:**

The built-in tunnel connects again by itself (see [Staying connected](#staying-connected)). For a tunnel you started yourself:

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
