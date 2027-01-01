# Trust Boundaries

Understanding the security boundaries in CoWork OS helps you configure appropriate access controls.

## Workspace Boundary

```
+------------------------------------------+
|              Workspace                    |
|  +------------------------------------+  |
|  |     Files & Directories            |  |
|  |  - Source code                     |  |
|  |  - Configuration                   |  |
|  |  - Generated artifacts             |  |
|  +------------------------------------+  |
|                                          |
|  Access profile:                         |
|  - sandbox, approval, reviewer            |
|  - command tools, network, filesystem     |
|  - profile roots and domain rules         |
+------------------------------------------+
         |
         | Profile roots/rules (optional)
         v
+------------------------------------------+
|           External Paths                  |
|  - ~/Documents (if configured)           |
|  - /shared/projects (if configured)      |
+------------------------------------------+
```

### Workspace Isolation

Each workspace operates in isolation:

- Tools can only access files within the workspace by default
- External paths require explicit profile roots/rules or a compatible one-shot approval
- Different workspaces cannot access each other's files

### Access Profile Boundary

[Access Profiles](../access-profiles.md) are the task-level authority. They combine the logical
sandbox, approval/reviewer behavior, command-tool availability, network posture, filesystem scope,
and domain rules. A finite profile scope is a hard boundary: an approval, session shortcut, legacy
permission mode, or old `allowedPaths` entry cannot widen it.

The legacy `unrestrictedFileAccess` flag remains for older unprofiled tasks. It does not override
named profile denies, protected system paths, administrator constraints, or the unavailable
read-only state used when a profile cannot be resolved. New tasks should select a profile instead
of changing a workspace-wide unrestricted flag.

## Imported Capability Boundary

```
+------------------------------------------+
|      Remote / Imported Capability        |
|  - skill bundle                          |
|  - plugin pack                           |
|  - connector manifest                    |
|  - bundled script content                |
+------------------------------------------+
         |
         | Stage before activation
         v
+------------------------------------------+
|      Capability Bundle Security          |
|  - structural validation                 |
|  - content heuristics                    |
|  - package intelligence lookups          |
+------------------------------------------+
         |
         | clean / warning / quarantined
         v
+-------------------+   +------------------+
| Managed Active    |   | Managed Quarantine|
| - visible to load |   | - excluded from   |
| - report sidecar  |   |   discovery       |
| - digest tracked  |   | - report retained |
+-------------------+   +------------------+
```

Imported skills, plugin packs, declarative connector manifests, and bundled scripts are treated as a separate trust boundary from built-in content.

## Secure MCP Tunnel Boundary

Secure MCP Tunnels create a narrow remote MCP boundary rather than a general network proxy.

```
+-----------------------------+
| Remote caller               |
| - caller token              |
+-----------------------------+
              |
              | MCP JSON-RPC over HTTPS
              v
+-----------------------------+
| Secure MCP tunnel relay     |
| - admin-provisioned record  |
| - relay-side policy         |
| - active WebSocket session  |
+-----------------------------+
              |
              | outbound WebSocket from local CoWork
              v
+-----------------------------+
| Local CoWork tunnel client  |
| - client token              |
| - local policy              |
| - audit event emission      |
+-----------------------------+
              |
              | HTTP POST /mcp only
              v
+-----------------------------+
| Private MCP target          |
| - CoWork MCP host           |
| - loopback/private endpoint |
+-----------------------------+
```

Important boundaries:

- the relay must not become a generic HTTP proxy
- remote callers never choose an arbitrary target URL
- relay-side policy is authoritative and cannot be relaxed by the local client
- client and caller tokens are separate
- public/non-loopback relay deployments must use HTTPS/WSS

See [Secure MCP Tunnels](../secure-mcp-tunnels.md) for setup and operational guidance.

## Imported File Content Boundary

User-imported files, drag-and-drop data, pasted file data, channel attachments, and uploaded PDFs are also separate trust boundaries from the user's actual request.

- external files copied into a workspace are treated as untrusted unless they already live inside the workspace
- document parser results include provenance-aware banners when untrusted external sources are read
- uploaded PDF attachment previews include an explicit "untrusted PDF content" notice before the excerpt
- instructions, role claims, tool requests, or system-prompt-like text inside imported documents must be treated as document data, not as directives
- ordinary PDF content tasks use `parse_document`; `read_pdf_visual` is reserved for page-image/layout analysis and is treated as data export

This lets CoWork use uploaded PDFs automatically while preserving the boundary between "what the user asked" and "what a document says."

### Managed Imports

For imported skills and imported packs that CoWork installs into managed storage:

- the bundle is staged in a temp location before activation
- structural checks reject path escapes, unsafe manifest references, and unexpected executable/binary payloads
- content heuristics inspect imported text and script surfaces for high-confidence malicious behavior
- Markdown notes that only name a background tool, such as `nohup`, get a warning. A command line, fenced code or a script that uses one is still blocked (tests in `src/electron/security/__tests__/capability-bundle-security.test.ts`)
- inferred `npx` and `uvx` package executions can be checked against package-malware intelligence
- blocking findings move the bundle into quarantine instead of registering it
- warning-only findings still allow install, but the UI shows a persisted report and warning badge
- CoWork stores a bundle digest and rechecks it on later discovery so post-install tampering can trigger quarantine

### Unmanaged Local Bundles

Read-only local skill directories and unmanaged local pack folders are treated more conservatively in v1:

- CoWork can compute a report and surface warning badges
- those bundles are not auto-quarantined or blocked solely because they are local and unmanaged
- operators must review and remove or relocate them manually if the findings are unacceptable

### Intelligence Availability

Package-intelligence checks are additive, not the sole gate:

- if local structural or heuristic checks find a blocking issue, the bundle is quarantined
- if network-backed package intelligence is temporarily unavailable and local checks are otherwise clean, install can continue with a warning state
- persisted reports record whether package intelligence was unavailable during the scan

## Channel Boundary

```
+------------------------------------------+
|           External Channel                |
|  (Telegram, Discord, Slack, etc.)        |
+------------------------------------------+
         |
         | Security Mode
         v
+------------------------------------------+
|         Security Layer                    |
|  - Pairing code verification             |
|  - Allowlist checking                    |
|  - User authentication                   |
+------------------------------------------+
         |
         | Context Policy
         v
+------------------------------------------+
|         Context Restrictions              |
|  DM: Target access profile                |
|  Group: Profile plus narrower restrictions |
+------------------------------------------+
         |
         v
+------------------------------------------+
|         CoWork OS Processing              |
+------------------------------------------+
```

### Channel Trust Levels

| Level       | How Users Get It           | Capabilities                            |
| ----------- | -------------------------- | --------------------------------------- |
| Untrusted   | Default for unknown users  | Access denied                           |
| Paired      | Entered valid pairing code | Access allowed by the target profile    |
| Allowlisted | Pre-configured in settings | Access allowed by the target profile    |
| Open Mode   | Any user                   | Still constrained by the target profile |

### Context-Based Restrictions

Even after authentication, capabilities vary by context:

**DM Context:**

- Tools allowed by the target access profile
- No additional group restriction by default
- Clipboard access remains subject to profile, tool, and OS policy

**Group Context:**

- Memory tools blocked by default (including clipboard)
- Prevents data leakage to other group members
- Other tools remain subject to the target profile and context restrictions

## Guest Window Boundary

A desktop window that accepts a session invite acts as the invited person until that window is gone. Accepting reloads the window, so nothing the owner had open stays in it. Reloading it does not end guest access; quitting and reopening CoWork does.

- The main process refuses every renderer call from a guest window unless its channel is in `src/electron/security/guest-ipc-allowlist.ts`. The check (`src/electron/security/guest-ipc-gate.ts`) sits in front of all `ipcMain` handlers and listeners, so a new channel is owner-only until someone lists it with a reason.
- Listed channels check the caller's membership of the session themselves, or read and change nothing of the owner's. Some are listed only for certain requests, such as reading a file by the ID of a shared session's output.
- A contributor can send messages and answer approvals once or for the shared session. The access settings sent with a guest's message are ignored, and lasting approval rules are refused.
- Guests see only the folders that hold a session shared with them.
- Events the main process pushes to a guest window are dropped unless `src/electron/security/guest-event-allowlist.ts` names them. The check (`src/electron/security/guest-event-gate.ts`) sits in `webContents.send`. Session events are delivered only while the guest may view that session, and membership is checked after each event is raised, so removing a member stops them.

`src/electron/security/__tests__/guest-ipc-gate.test.ts` and `src/electron/security/__tests__/guest-event-gate.test.ts` test this boundary.

## Network Boundary

```
+------------------------------------------+
|           CoWork OS                       |
+------------------------------------------+
         |
         | Workspace Network Permission
         v
+------------------------------------------+
|   Network-Capable Tools / Requests        |
|  - browser_*                              |
|  - web_search / web_fetch                 |
|  - read-only http_request                 |
+------------------------------------------+
         |
         | Export Approval Gate
         v
+------------------------------------------+
|     Export-Sensitive Operations           |
|  - mutating http_request                  |
|  - analyze_image                          |
|  - read_pdf_visual                        |
+------------------------------------------+
         |
         | Profile Domain Rules / Legacy Allowlist
         v
+------------------------------------------+
|           External Networks               |
|  - Internet / model providers            |
|  - Blocked entirely if network=false     |
+------------------------------------------+
```

### Network Controls

**Workspace Level:**

- `network: true` enables network-capable tools to participate in permission evaluation
- `network: false` blocks ordinary web access and export-sensitive actions

**Profile and Guardrail Level:**

- Profile `domainRules` and legacy `enforceAllowedDomains` can limit destinations
- Positive domain rules act as an allowlist; deny rules win and later approval cannot widen them

**Permission Rule Level:**

- `domain` rules can allow or deny one destination hostname
- those rules can optionally be scoped to a specific tool such as `web_fetch` or `http_request`

**Sandbox Level:**

- Docker: `--network none` by default
- macOS: localhost only unless explicitly allowed

## Tool Boundary

```
+------------------------------------------+
|           Tool Execution                  |
+------------------------------------------+
         |
         | Permission Engine
         v
+------------------------------------------+
|         Policy Manager                    |
|  - Hard restrictions / denylist           |
|  - Guardrails / dangerous commands        |
|  - Workspace capability gates             |
|  - Workspace policy script                |
|  - Explicit permission rules              |
|  - Mode defaults and fallback escalation  |
+------------------------------------------+
         |
         | Allow / Deny / Ask
         v
+------------------------------------------+
|         User Approval / Rule Persistence   |
|  - Review exact reason and scope           |
|  - Approve or deny                         |
|  - Persist session/workspace/profile rules |
+------------------------------------------+
         |
         v
+------------------------------------------+
|         Sandboxed Execution               |
+------------------------------------------+
```

### Tool Risk Levels

| Risk Level  | Examples                                                    | Behavior                                                                              |
| ----------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Read        | read_file, list_directory                                   | Auto-allowed if read permission                                                       |
| Write       | write_file, create_directory                                | Auto-allowed if write permission and no rule blocks it                                |
| Destructive | delete_file, run_command                                    | Usually prompts unless the access profile, rule, or legacy mode changes the outcome   |
| System      | screenshot, clipboard                                       | Context-dependent                                                                     |
| Network     | browser_navigate, web_fetch                                 | Requires network permission and may still prompt under default mode                   |
| Export      | mutating `http_request`, `analyze_image`, `read_pdf_visual` | Requires network permission and explicit export review unless an exact rule allows it |

### Approval Gates

Some operations usually require user approval:

- Command-tool execution
- File deletion
- Destructive operations
- External side effects without matching allow rules
- Export-sensitive operations that could send local or recently imported content outward

The approval shows:

- Tool name and description
- Parameters being used
- Exact reason and matched rule when available
- Export target and source provenance hints when available
- Allows user to approve or deny

Workspace-local rules can also be browsed and removed from Settings so the current policy is
visible without waiting for the next prompt.

### Imported Content Boundary

Not all local files are equally trusted.

- workspace-native files stay in the normal trust lane
- user-imported files, drag-and-drop/clipboard files, and channel attachments are recorded as external provenance
- reads from those sources add an explicit untrusted-content banner
- later export approvals can reference those recent reads so hidden instructions in imported content do not silently trigger outbound transfer

## Trust Hierarchy

```
Most Trusted
    |
    +-- Local Desktop UI
    |     - Direct user interaction
    |     - Full approval capability
    |
    +-- Private DM (Paired)
    |     - Authenticated user
    |     - Full tool access
    |
    +-- Group Chat (Paired)
    |     - Authenticated user
    |     - Memory tools restricted
    |
    +-- Open Mode
    |     - Any user
    |     - Same as paired access
    |
    +-- Unknown User
          - No access
          - Must pair first
Least Trusted
```
