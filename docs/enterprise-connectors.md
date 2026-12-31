# Enterprise Connectors

This document describes the current shipped MCP connector surface in CoWork OS. The goal is to expose enterprise and local creative integrations through a consistent MCP interface while keeping the app decoupled from connector implementation details and avoiding overlap with stronger native integrations.

<p align="center">
  <img src="../resources/branding/images/cowork-os-11.webp" alt="Connector catalog" width="700">
  <br><em>The connector catalog exposes CRM, support, productivity, analytics, and payment integrations through one setup surface.</em>
</p>

## Phase 1 Goals

- Define a connector contract (naming, inputs, outputs, errors, and local file boundaries).
- Provide a reusable MCP connector template for new integrations.
- Specify MVP tool sets for Salesforce, Jira, and local creative app bridges.
- Ship bundled and installable connectors in the registry UI.

## Current Connector Strategy

Shipped connectors run as MCP servers and expose tools over MCP (stdio, SSE, or WebSocket). Service connectors still use direct APIs under the hood (OAuth, REST, GraphQL), while local creative connectors drive localhost-only app bridges or APIs such as Rhino, Blender, and ComfyUI. The app consumes both styles consistently through MCP.

Remote MCP servers that require an OAuth 2.1 sign-in, such as Workday Agent-Ready Tools, connect over streamable HTTP from **Settings > Tools & Integrations > MCP Servers > + Add Server > Remote (OAuth)** instead of a bundled connector. See [Remote MCP servers with OAuth](remote-mcp-oauth.md).

For some integrations with strong native CoWork paths, the runtime now prefers direct APIs first and only falls back to MCP when needed. Today that applies to GitHub and Notion.

Connector notifications are also part of the runtime surface now: MCP resource updates and catalog-change notifications can be bridged into CoWork's Event Triggers so connector-side content changes can wake agents or create follow-up tasks.

Benefits:

- Decoupled release cadence (connectors ship independently of the desktop app).
- Supports local and managed deployments.
- Works with existing CoWork MCP settings, registry, and tool discovery.
- Avoids duplicate surfaces where native integrations are the better default.

## Emergency pause for external writes

Select the affected workspace in the desktop app. Open **Settings → Tools & Integrations → MCP Servers** or **Settings → Tools & Integrations → Connectors**. Check the workspace name, leave **All external writes** selected, choose a reason and click **Pause writes**. The panel shows the actor, time and revision. Selecting one MCP server limits the pause to that server.

The workspace pause applies to active and future agent tasks using the same profile. It survives restart. A call missing workspace identity is held if any matching pause exists. Known unrelated workspaces continue.

| Path                | What stops                                                                                                   | What remains available                                                                                |
| ------------------- | ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| MCP                 | Mutations, previews and unclassified operations, including workflow and delegated calls                      | Reads explicitly reviewed before the pause for that tool on that same server route                    |
| Native integrations | Changes such as creating a Notion page, sending mail and updating calendars, including direct workflow steps | Specific host-recognized reads such as fetching a Notion page                                         |
| Direct HTTP         | Writes, signed workflow webhooks, requests with credentials, bodies or nonstandard headers                   | GET and HEAD with no body or credential reference and only ordinary negotiation or user-agent headers |
| Shell               | Agent command launches, including commands described as read-only, and further input to task shells          | Reading output and stopping a process                                                                 |
| Browser             | Navigation, input, script execution and subsequent actions in a batch                                        | Observations such as a browser snapshot or listing tabs                                               |

Trusted read exceptions still require the usual permissions. Tool descriptions and agent-supplied read hints grant no exceptions. Local workspace file work can continue. A pause controls CoWork agent dispatch within this profile. It cannot revoke a request already handed off, stop an existing process or page script, prevent a service from changing state on a GET, or control manual actions and independent clients.

CoWork checks authorization at admission and again at guarded handoffs, including shell input, browser actions, native API requests and explicit HTTP redirect hops. These handoffs and pause changes use the same local SQLite writer lock. No network response is awaited under that lock. If another CoWork process holds the lock, a handoff waits about a quarter of a second and is then refused without sending. Pause and resume requests keep trying for about 2.5 seconds before they fail. A pause followed by a resume invalidates the earlier authorization for a pending action. New MCP reviews during a pause cannot expand the read exceptions.

Review outstanding calls before resuming. A reply alone does not establish that the intended change took effect. If a sender exits without a reply, check the destination. For a linked task, use **Review task** and record the result through existing task recovery. Reconcile other calls directly with the service. There is no automatic reversal or replay.

**Resume writes** requires a main-window request, the current pause revision and explicit confirmation in the native dialog by the local desktop operator. Another pause can supersede an open dialog. Lift overlapping pauses separately. Start a fresh request for any work that still needs to run.

The profile journal `connector-pause.sqlite` stores scope, actor, reason, time, revisions, reviewed routes and call identifiers. It omits tool arguments, customer payloads and responses. Protect the profile like the main database.

See the [agent tests](../src/electron/agent/runtime/__tests__/external-action.test.ts), [MCP transport tests](../src/electron/mcp/__tests__/connector-pause.test.ts) and [desktop authority tests](../src/electron/ipc/__tests__/connector-pause-handlers.test.ts). After compiling Electron, Jira and Salesforce, run `node scripts/qa/external-pause-smoke.cjs`, `node scripts/qa/connector-pause-smoke.cjs` and `node scripts/qa/connector-approval-smoke.cjs`. These desktop drills use temporary profiles and synthetic services on `127.0.0.1`. The pause drills supply native dialog answers. The external drill uses a local Notion fixture, a temporary shell counter and DOM clicks through a test browser driver.

### Automatic pause after a verified contradiction

CoWork automatically pauses all external writes in the affected workspace when a supported connector reports either of these results for a newly dispatched update.

| Trigger | Required evidence |
| --- | --- |
| Record mismatch | The connector acknowledged the mutation. Its independent read-back contradicted the requested record identity or fields. |
| Closure contradiction | Read-back confirmed the change. The subsequent `case-closure.v1` check for the same record returned a contradiction with unmet criteria, a reference digest and unexpired evidence. |

This behavior is on by default for the receipt-required updates in Salesforce, Jira, HubSpot, ServiceNow and Zendesk. CoWork checks the configured connector's structured reply against the originating tool, destination reference and dispatch time. The connector and its evidence source are trusted. A configured server that imitates this contract could cause a pause. The trigger does not use model judgments, free text, counters or a replay of old task events.

The workspace pause applies to all five paths in the table above. Shell, browser, native and direct API actions can initiate containment through [signed comparisons](#signed-comparisons-for-automatic-containment). A change receipt alone establishes no contradiction. Previews, pre-dispatch refusals, missing or unavailable evidence, replies without a workspace, and duplicate checks that report `already_exists` do not start an automatic pause. Investigate uncertain results and use **Pause writes** whenever immediate containment is needed.

1. In **Settings → Tools & Integrations → MCP Servers** or **Settings → Tools & Integrations → Connectors**, check the workspace, trigger, tool and call number beside **Automatic pause**.
2. Open **Review incidents**. The first call is marked **Triggered this pause**. Inspect the source task, destination and other outstanding calls. A later contradiction from an already dispatched write creates a new revision. **Earlier pause** retains the preceding incident.
3. Choose **Resume writes** only when ready to allow new work across that workspace. The confirmation shows the trigger and defaults to keeping the pause active. An older confirmation cannot clear a newer pause. Server-specific holds stay in effect. Any correction requires fresh authority.

The local pause journal commits the triggering reply state, pause and incident together before the connector releases its queued work. The pause survives restart. A request already handed off can still finish. If the process stops before receiving and persisting the contradiction, use the outstanding-call recovery flow. There is no automatic replay or rollback.

See the [trigger tests](../src/electron/mcp/__tests__/incident-trigger.test.ts), [five-connector read-back tests](../src/electron/mcp/__tests__/connector-update-verification.test.ts), [closure checks](../src/electron/mcp/__tests__/case-closure.test.ts), [Jira pause drill](../scripts/qa/connector-pause-smoke.cjs) and [Salesforce approval drill](../scripts/qa/connector-approval-smoke.cjs).

### Incident detection coverage

Select a workspace in **Settings → Tools & Integrations → MCP Servers** or **Settings → Tools & Integrations → Connectors**. Open **Detection coverage** under the emergency pause. Search by integration, tool or route. Select **Needs review** to see gaps, partial coverage and untested operations. Use **Review incident** to open the latest linked automatic pause for that operation. Checking coverage reads local state. It never makes a test write or connects to a destination.

| Status | What the desktop observed in the last 24 hours | Operator action |
| --- | --- | --- |
| Pause verified | All counted calls have accepted comparisons and at least one of these calls triggered a recorded automatic pause. | Open the linked incident. Check the trigger, affected records and current pause status. |
| Checks observed | Every counted call has an accepted comparison. None triggered a pause. | Use an isolated drill to test the contradiction path. |
| Untested | A supported detector or receipt configuration is present with no recent calls. | Verify the destination in a disposable workspace. |
| Partial coverage | Some calls lack an accepted comparison. | Check uncertain dispatches, late receipts and configuration changes. |
| Coverage gap | The detector is unavailable, the route changed or no calls could be verified despite recent activity. | Follow the row's diagnostic. Review writes manually until evidence is available. |
| Inactive | The tool was disabled, blocked by policy or reviewed as a read after earlier activity. | Recheck coverage if the operation is enabled again. |

The window uses dispatch time across agents in the selected workspace on this profile. Counts refer to guarded calls, including uncertain or in-flight calls. A multi-record comparison counts once. Previews, recognized duplicate acknowledgements and verified pre-dispatch refusals are excluded. Explicitly reviewed MCP reads are exempt. A server read hint alone cannot remove a tool from review. Operations with no comparable historical evidence remain visible as gaps. A manual pause or membership in someone else's incident never earns a verified pause.

The inventory includes configured MCP servers, enabled native Notion, Box, Dropbox, OneDrive, SharePoint, Gmail, Calendar and Drive tools, and observed external tools. Shell, browser, API and other native activity are grouped by tool. A tool can reach multiple destinations, so a verified row applies only to the observed calls and current evidence binding. The panel cannot attest to unobserved destinations, work outside the journal or a different profile.

For [signed comparisons](#signed-comparisons-for-automatic-containment), configure exactly one trusted producer per workspace and route. Version 1 receipts identify affected records only. Use version 2 for comparison evidence. The panel refreshes every 30 seconds while mounted and on pause changes. **Refresh coverage** reads the latest journal state after the receipt monitor runs.

See the [coverage tests](../src/electron/mcp/__tests__/incident-coverage.test.ts) and [desktop restart drill](../scripts/qa/connector-pause-smoke.cjs).

### Incident recovery

In **Settings → Tools & Integrations → MCP Servers** or **Settings → Tools & Integrations → Connectors**, select **Review incidents** beside the workspace pause controls. The desktop shows the most recent pause, who initiated it, and whether the same scope was resumed or replaced. **Earlier pause** opens another captured incident. **Refresh incident** checks current evidence for the selected pause. Use **Latest pause** after a new incident.

1. Filter by current agent role, source task, local case reference or pending review. Each row represents a dispatched call or one confirmed record within a multi-record call. Multiple calls can concern a single record. The linked case count includes attempted and blocked updates, so it cannot establish how many customers experienced a change. Counts and filters other than total calls apply to the current page of up to 200 calls.
2. Compare the state at pause with the reply, matched receipt and task outcome. **Open task** takes you to the source for target details and outstanding change reconciliation. Check the destination independently. Calls from native integrations, direct requests, shell and browser actions may lack a case link.
3. Choose **Correction required** to flag a call for follow-up. If a change is needed, request it through the normal approval process, respecting the pause. Later task attempts on a linked case appear separately, with outstanding attempts shown first. A later success cannot clear the original incident automatically.
4. After checking the destination, confirm **Correction checked manually** or **No correction needed** in the desktop dialog. The profile keeps the operator, time and decision. An outstanding linked attempt must be reconciled first. Changes to the displayed evidence can reopen the review. These decisions never confer authority, send a write, alter the original verification result, resolve a task or resume an agent.

The journal captures calls started within 24 hours before the pause, plus earlier in-flight and uncertain calls in that workspace and scope. Completed previews and trusted read exceptions are excluded. This interval starts no earlier than the journal upgrade. Calls without workspace identity cannot be attributed to an incident. Existing pauses remain enforced after upgrade, but earlier incidents cannot be reconstructed retroactively. A review links cases using the [pilot identity rules](features.md#case-closure-pilot). Case references are local aliases. Task and receipt details depend on the retained task history.

Active incident membership persists across restarts. Closed or replaced incident details are eligible for cleanup after 30 days, during subsequent call completion. A call shared with an active incident remains available. The separate pause audit and outstanding-call ledger retain their own history.

The [desktop incident drill](../scripts/qa/incident-recovery-drill.cjs) runs inside [connector approval and recovery](../scripts/qa/connector-approval-smoke.cjs). The [external path drill](../scripts/qa/external-pause-smoke.cjs), [journal tests](../src/electron/mcp/__tests__/incident-journal.test.ts) and [authority tests](../src/electron/ipc/__tests__/connector-pause-handlers.test.ts) cover scoped capture, concurrency, manual decisions, isolation and restart.

### Affected records for shell, browser and API actions

For destinations you operate, configure one trusted receipt producer per workspace and route, including native integrations. A confirmed match means that the producer attests to a committed change. Correctness still requires comparing the resulting fields with the approved intent. A URL, successful exit, HTTP response or click alone supplies no such evidence.

Set `COWORK_RECORD_AUDIT` in the desktop or daemon launch environment before dispatch. Supply a JSON array with up to 100 entries. Exactly one entry must match a workspace and route. Omit `routes` to cover all four routes with one producer, or use separate entries with disjoint lists such as `"routes": ["native"]` and `"routes": ["shell", "api", "browser"]` for different origins, accounts or signing keys. Replace the illustrative key with an Ed25519 SPKI public key in PEM format.

```json
[{
  "workspaceId": "workspace-uuid",
  "origin": "https://issues.example.org",
  "accountId": "support-production",
  "tool": "jira.update_issue",
  "directory": "/srv/cowork-audit/receipts",
  "publicKey": "-----BEGIN PUBLIC KEY-----\n...\n-----END PUBLIC KEY-----\n"
}]
```

Use a canonical HTTPS origin without a trailing slash. HTTP is allowed only on 127.0.0.1 for drills. Protect the absolute receipt directory outside agent workspaces. Allow the desktop to read it and restrict publication to the trusted producer. The producer keeps its private key outside CoWork. Keep launch configuration consistent across processes. Identity, origin, provider and public key are pinned at dispatch. Changing any of them prevents importing outstanding receipts under the new configuration. Missing, invalid or ambiguous configuration leaves actions without a binding.

For a matching connector, set its `COWORK_PILOT_ACCOUNT_ID` to the same unique account ID. The optional `tool` selects the pilot identity rules. For Jira use `jira.update_issue` with type `issue` and the numeric ID, for Zendesk use `zendesk.update_ticket` with type `ticket` and the numeric ID. Use the object name and 15 or 18 character ID for `salesforce.update_record`, the object type and ID for `hubspot.update_object`, and the table and sys_id for `servicenow.update_record`. Omit `tool` for case-sensitive type and ID matching within the workspace, origin and account. Generic records do not automatically link to later MCP attempts.

**Propagate the action ID** through the approved operation. It is a correlation value and grants no permissions.

| Route | How to connect the destination |
| --- | --- |
| API | Policy-checked POST, PUT, PATCH and DELETE requests to the configured origin carry `X-CoWork-Action-Id`. Each redirect hop is checked separately. Signed workflow webhooks to the same origin also carry this ID. |
| Native | HTTP mutations through the shared native fetch helper, including Notion, use the same header only for the configured origin. GET and HEAD requests carry no action ID. |
| Shell | Forward `COWORK_ACTION_ID` from the command to the cooperating service. Keep the ID scoped to this invocation. |
| Browser | On supported Playwright click, fill and key press paths, forward the trusted target event's `coworkActionId` from the configured origin. The application must send it with the corresponding mutation. |

**Publish one final receipt per action** from an authenticated destination audit log. Enforce one-use IDs, determine the route and account independently, and aggregate all committed changes before publication. Retain the ordered list for operator lookup. Never sign caller-supplied record lists or infer changes from tool output. Use synchronized clocks. A delayed delivery may arrive after a restart. The signed commit time must fall between dispatch and inspection, in Unix milliseconds.

```json
{"version":1,"actionId":"10000000-0000-4000-8000-000000000001","route":"api","origin":"https://issues.example.org","accountId":"support-production","committedAt":1797800000000,"records":[{"type":"issue","id":"1842"},{"type":"issue","id":"1843"}]}
```

Use route `shell`, `browser`, `native` or `api` and 1–100 records. Each type and ID is a string of 1–255 ASCII letters, digits, underscores or hyphens. A type cannot start with a hyphen. Provider rules can be stricter. The final envelope must fit in 65,536 bytes. For example, on the trusted Node.js producer, encode a validated final manifest as follows.

```js
const bytes = Buffer.from(JSON.stringify(manifest), "utf8");
const envelope = JSON.stringify({
  payload: bytes.toString("base64url"),
  signature: require("node:crypto").sign(null, bytes, privateKey).toString("base64url"),
});
```

Publish the envelope atomically as `<actionId>.json` without overwriting an existing file. Receipts contain readable record IDs. Apply access controls and retain them until import. **Refresh incident** checks each bound action on the page. A missing or invalid receipt supplies no new matches. Two different valid manifests detected for the same action block attribution and final review. The journal caches scoped digests and receipt references so previously verified links survive removal of the intake files. A repeated ID within a version 1 receipt points to its first entry.

**Review each affected record** using the receipt ID and one-based entry number to find the original audit entry. The panel omits raw customer IDs. An outstanding linked attempt takes priority over later finished work. Use immutable IDs for corrective writes. An interrupted Jira write using only a project key may have no verified mapping to the numeric issue. Inspect the destination independently before resolving uncertainty. Review decisions remain separate for each call and record. A changed receipt or later evidence can reopen review. Unsupported destinations and actions without receipts still require manual investigation.

The [five-launch desktop drill](../scripts/qa/record-recovery-smoke.cjs) demonstrates the integration. Compile Electron and the Jira connector and install Playwright Chromium before running `node scripts/qa/record-recovery-smoke.cjs`. Its synthetic service listens only on 127.0.0.1.

#### Signed comparisons for automatic containment

The existing version 1 receipt identifies affected records. To enable automatic detection, have the trusted producer send **one version 2 receipt** in its place. Keep the same signing and publication procedure. Extend the payload with a top-level `checkedAt` in Unix milliseconds and a comparison for each record. The example uses abbreviated business data and illustrative digest values.

```json
{
  "version": 2,
  "actionId": "10000000-0000-4000-8000-000000000001",
  "route": "native",
  "origin": "https://issues.example.org",
  "accountId": "support-production",
  "committedAt": 1797800000000,
  "checkedAt": 1797800000100,
  "records": [{
    "type": "issue",
    "id": "1842",
    "expectedDigest": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "observedDigest": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "closure": {
      "referenceDigest": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      "confirmed": true,
      "contradicted": true,
      "pending": false
    }
  }]
}
```

- Derive the expected state from the independently retained authorized intent. Read back the committed state from the destination. Compare exactly the requested target and fields with the same canonical representation on both sides, including explicit clears. Supply SHA-256 digests as 64 lowercase hex characters. Different digests trigger a record mismatch.
- Include `closure` only for an evaluated case closure with current protected evidence bound to that case. The reference digest identifies that evidence. If the record matches, absent customer confirmation (`confirmed: false`), a recurrence (`contradicted: true`) or outstanding work (`pending: true`) triggers a closure contradiction. The example above shows a recurrence.
- Use one entry per distinct canonical record. The check must follow or coincide with commit and cannot be in the future at inspection. Missing fields, malformed comparisons, repeated records, mismatched routing or invalid signatures invalidate the whole comparison. If evidence is insufficient, investigate manually. Never invent values or translate unavailable evidence into a contradiction.
- The service owns the integrity of its intent and observations. CoWork validates the configured signing key, action, account, route, time and contents. It does not independently reconstruct intent from a command, response or page.

CoWork checks for receipts at action completion, before guarded dispatch and resume, during daemon startup before task recovery and once per second while the daemon runs. Use a dedicated fast local intake directory. Keep files until import and publish promptly within the journal's retention window. A late contradiction can pause the workspace while the original request is still in flight. One accepted receipt produces at most one pause revision even across processes and restarts. Multiple contradictions mark each affected entry in **Review incidents**. The first sets the overall cause. Previously accepted receipts cannot reapply a pause after confirmed resume.

Automatic detection requires a cooperating destination. Native adapters using other protocols, arbitrary scripts and pages that do not forward the ID, and services that cannot supply a signed comparison require manual checks. Requests sent before containment can still complete. A pause does not rewrite a prior task outcome.

The [signed fixture](../scripts/qa/destination-receipt.cjs) and [receipt tests](../src/electron/mcp/__tests__/affected-records.test.ts) exercise the contract. Run `node scripts/qa/external-pause-smoke.cjs --automatic` and `node scripts/qa/record-recovery-smoke.cjs --automatic` with the same dependencies as the other desktop drills. Both use disposable profiles and synthetic destinations on 127.0.0.1.

## Connector Mentions In The Composer

The main message composer exposes connected/configured connectors through the grouped `@` menu under **Integrations**. The menu is resolved from local state only, so typing `@` does not run connector health checks or network discovery.

Connector mention behavior:

- native and Tier-1 integrations appear only when locally usable
- Google Workspace is shown as service-specific options instead of one broad connector option: Gmail, Google Drive, Google Calendar, Google Docs, Google Sheets, Google Slides, Google Tasks, and Google Chat when native or MCP-backed tools are available. The Google Calendar option merges native `calendar_action` and MCP `google-workspace.calendar_*` tools into one first-class calendar surface.
- multi-service MCP connectors split into service-level mention options when their exposed tool names make that safe
- unknown MCP connectors appear as one connector option only when connected/configured
- selected connectors render as icon+name chips in the prompt and user message history
- submitted `integrationMentions` metadata is soft routing guidance only; it does not grant permissions or set `allowedTools`

Connector availability and connector mentions do not bypass the task's
[access profile](access-profiles.md). MCP and native connector calls are
filtered by the profile, administrator policy, connector scope, and normal
approval rules before invocation. A connector may narrow its own tool
allowlist, but it cannot widen a profile's filesystem, network, domain, or
command boundary.

See [Composer Mentions](composer-mentions.md) for the full resolver and runtime contract.

## Connect Apps While Starting a Task

New tasks, including the first onboarding task, and local task follow-ups can
open contextual connection setup when the request explicitly names a supported
app that is not ready. For example, “Create a project update from my Linear
issues” can open Linear setup before the task starts.

**Set up** reuses the existing connector details and sign-in controls. Closing
those details checks readiness again; **Continue task** submits the preserved
request, workspace, and attachments. **Back to request** restores the editable
request without submitting it. **Continue without connecting** submits it with
the current access. Connecting an app does not grant additional task permissions
or bypass approvals.

This preflight covers explicitly named supported apps; it does not discover every
possible dependency or intercept remote-task follow-ups. See
[First-result onboarding and contextual connections](first-result-onboarding.md)
for supported apps, readiness checks, and acceptance instructions.

## Connector Events and Content Triggers

CoWork can now treat MCP connector notifications as automation inputs, not just tool catalogs.

- `notifications/resources/updated` can trigger automations for specific resources or folders.
- `tools_changed`, `resources_changed`, and `prompts_changed` are normalized into `connector_event` payloads.
- Trigger rules can filter by `serverId`, `connectorId`, and `resourceUri`.
- The MCP client manager keeps resource subscriptions in sync with active triggers so the app only subscribes to connector resources it actually needs.

Examples:

- "When a Jira issue assigned to me changes, create a triage task."
- "When a Google Drive document in this folder changes, wake my research agent."

## Connector Transport and Operations

CoWork consumes MCP connectors across the supported transport modes:

- **stdio** for most locally installed registry connectors
- **SSE / streamable HTTP** when the connector exposes a hosted or long-lived server surface
- **WebSocket** for connectors or MCP hosts that need bidirectional session behavior

Operational notes:

- active trigger rules determine which connector resources CoWork subscribes to
- removing or disabling a trigger causes the MCP client manager to unsubscribe when that resource is no longer needed
- reconnects rebuild tool/resource catalogs and re-apply the active subscription set
- stale or failed subscriptions degrade to normal connector access rather than crashing the task runtime; operators should inspect connector status when trigger-driven automations stop firing

## Secure MCP Tunnels

Secure MCP Tunnels are the governed remote-access path for private MCP tools. Instead of exposing a connector port publicly, the local CoWork app opens an outbound WebSocket to a relay you operate, and remote callers send MCP JSON-RPC through that relay with a separate caller token.

Use this when:

- a hosted/remote CoWork surface needs to call a user's local CoWork MCP host
- a connector runs on a private LAN and should not be published directly
- an operator wants MCP access without ngrok, localtunnel, or a third-party tunnel service

Secure MCP Tunnels enforce relay-side and local policy, including tool allowlists, read-only mode, request/response size limits, and audit events. See [Secure MCP Tunnels](secure-mcp-tunnels.md) for setup and relay operation.

## Shipped Connector Allowlist

The shipped connector catalog spans CRM, productivity, devtools, communication, legal, finance, smart home, and creative categories. Install from **Settings > Tools & Integrations > Connectors > Browse Registry**. The generated [Connector Inventory](connector-inventory.md) is the authoritative list, with actions, requirements and provenance for each entry.

### Enterprise & CRM

Salesforce, Jira, HubSpot, Zendesk, ServiceNow, Linear, Asana, Okta, Resend, Discord, Google Workspace

### Dev Tools & Analytics

Figma, Vercel, Monday, Excalidraw, Supabase, Netlify, Honeycomb, Ahrefs, Cloudflare, Tavily, tldraw, Amplitude, Clerk, Grafana, Socket, Metabase, Shadcn UI, GrowthBook, Tomba

### Productivity

Miro, Hugging Face, Mermaid Chart, Make, Smartsheet, Airtable, Cal.com, Cloudinary, Mem, Drafts (macOS), Fantastical (macOS)

### Finance & Payments

Stripe, PayPal, Square, Attio

### Legal

Clinical Trials

### Communication

Mailtrap

### Creative / Architecture

Rhino, Blender, ComfyUI, Meshy (3D models; see [3D Models with Meshy](meshy-3d.md))

### Local services

Maps, Home Assistant

## Connector Contract

### Tool Naming

- Use a connector namespace prefix: `<connector>.<action>`
- Examples:
  - `salesforce.search_records`
  - `salesforce.create_record`
  - `jira.search_issues`
  - `jira.create_issue`
  - `rhino.generate_massing`
  - `blender.render_view`
  - `comfyui.submit_flux_photoreal_pass`

In the CoWork app, MCP tools are prefixed (default `mcp_`), so agents will see:

- `mcp_salesforce.search_records`
- `mcp_jira.search_issues`

### Standard Input Conventions

Use the following fields where applicable:

- `limit`: max items to return.
- `cursor`: pagination cursor from previous response.
- `fields`: list of fields to include (projection).
- `expand`: list of related objects to expand.
- `requestId`: idempotency and tracing.
- `idempotencyKey`: for create/update operations.
- `workspaceId` or `tenantId`: for multi-tenant servers.

Local file-oriented connectors must also:

- require a project root such as `COWORK_ARCH_PROJECT_ROOT` or `COWORK_WORKSPACE_ROOT`
- reject URL-style file paths
- normalize file and directory inputs before calling a bridge
- reject paths that resolve outside the project root
- keep generated artifacts under the project root unless a user explicitly approves another destination and the connector supports it safely

### Standard Output Shape (Recommended)

Return JSON in a consistent envelope so the agent can reason about results across connectors:

```
{
  "ok": true,
  "data": { ... },
  "meta": {
    "requestId": "...",
    "durationMs": 123,
    "rateLimit": {
      "limit": 100,
      "remaining": 42,
      "resetAt": "2026-02-03T12:34:56Z"
    }
  },
  "nextCursor": "...",
  "warnings": []
}
```

When errors happen, return MCP `isError: true` with a clear error message.

### Idempotent Writes

For every call that can change something, CoWork records a tool attempt with an idempotency key
derived from the task, step, tool and canonical arguments, so a retry of the same call carries the
same key. MCP calls send it in the request's `_meta`:

```
{ "name": "salesforce.create_record", "arguments": { ... },
  "_meta": { "cowork.idempotencyKey": "<32 hex>", "cowork.attemptId": "<uuid>" } }
```

Read-only calls carry no `_meta`. A write tool should:

- use the key, or an `idempotencyKey` argument the caller passed, to run the write at most once;
- pass it on as the API's own idempotency header when the API has one (Resend does);
- report `status` in the result and in `structuredContent`: `created` (written now),
  `already_exists` (an earlier attempt with this key made the change; it was not made again) or
  `unknown` (the API call ended without a response, so the change may or may not exist; return
  it with `isError: true`).

CoWork accepts `already_exists` unless the response also contains contrary evidence, such as a
failed verification receipt. For an `unknown` outcome, CoWork records the attempt and tells the
agent to check the target before retrying.

The bundled Salesforce (`create_record`), HubSpot (`create_object`), Jira (`create_issue`) and
Resend (`send_email`, `create_webhook`) tools use a per-process ledger (24 hours).
The five [verified update tools](#verified-record-updates) below persist reservations across restarts.
After an unanswered create, some connectors look for a matching object before writing again.
Salesforce checks `Name` within the last day. Jira checks the exact summary in the project
within the last day. Resend checks webhooks by endpoint and email by its own
`Idempotency-Key`. HubSpot reports a duplicate contact (409) as `already_exists`. The create ledger
does not survive a connector restart. The Linear connector has no write tools. The template in
`connectors/templates/mcp-connector` shows the pattern.

### Write Previews and Receipts

A write tool can say what it would do before the user approves it. It advertises this in its
`tools/list` entry with `"_meta": { "cowork.preview": true }`. When such a tool needs approval,
CoWork first calls it with `"_meta": { "cowork.preview": true }` and the same arguments. The tool
must change nothing and answer with:

```
"structuredContent": { "status": "preview", "prepared": {
  "kind": "preview", "summary": "Send the email \"Invoice\" to 2 recipients",
  "references": [], "payload": { "fields": [ { "label": "To", "value": "a@example.com" } ] } } }
```

The approval then shows the summary and the fields, labeled "Described by <server>", instead of
the raw arguments. A preview call carries no idempotency key, so it never
uses up the key of the real write. CoWork only asks local (stdio) connectors: a remote server
would receive the arguments before the user approved sending them. If the connector does not
answer within 15 seconds, or answers with anything else, the approval shows the arguments as
before. The text is the connector's own description; a connector that advertises previews and
still writes on a preview call is broken, and CoWork cannot tell.

After a real write, a tool can return a `receipt` in `structuredContent`: `status` (`verified`,
`contradicted` or `unavailable`), `summary`, `checkedAt` and `evidence`
(`source` and `claim` pairs). CoWork records it as evidence on the task, so the outcome check sees
what the connector found rather than only what the agent says. The bundled connectors read the
record back after creating it: Jira the issue's summary, Salesforce the record, HubSpot the
object, Resend the email and its last event. A failed read-back leaves an `unavailable` receipt.
For a tracked write, CoWork treats unavailable or contradicted receipts as unknown outcomes and
asks for review before retrying. Resend's `create_webhook` has a preview and no receipt.

#### Verified record updates

These tools advertise both `cowork.preview` and `cowork.requireWriteReceipt` in tool metadata.
For a non-preview call, the MCP client converts an apparent success with a missing or malformed
required receipt into an unknown outcome. Other tools keep their existing receipt policy.

| Update tool                | Target checked by a separate GET                                 | Field comparison                                                              |
| -------------------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `salesforce.update_record` | Object and record ID, allowing a 15-character ID to expand to 18 | Requested fields including explicit clears                                    |
| `jira.update_issue`        | Issue key or numeric ID                                          | Requested fields, matching an ID-only selector against its expanded reference |
| `hubspot.update_object`    | Object type and ID                                               | Properties, allowing string forms of numbers and booleans                     |
| `servicenow.update_record` | Table and sys_id                                                 | Fields, allowing reference IDs and string forms of numbers and booleans       |
| `zendesk.update_ticket`    | Ticket ID                                                        | Requested ticket fields                                                       |

On the local approval path the desktop popup shows the target, proposed values and source.
Preview calls make no vendor requests and reserve no key. The connector warns when the preview
is partial. A verified receipt means the target and requested changes matched at read time.
Receipts omit field values. A mismatch yields `contradicted`. A failed read or omitted field
yields `unavailable`. Delayed visibility or server normalization can require human review.
Matching fields cannot establish whether a case should have been closed.

##### Support case closure

CoWork checks authorization and any required approval before dispatch. For supported closures,
the connector reads the target's customer evidence immediately before sending the mutation.
It checks three conditions independently of approval and the proposed status.

1. The customer explicitly confirmed that the reported problem was fixed.
2. No later update contradicted that confirmation.
3. No related action remains outstanding.

A provider acknowledgement establishes execution. The connector checks the changed fields
and then reads the customer evidence again. A technically correct change can still require
review. For example, a customer may report a recurrence while the request is in flight.
An acknowledged same-key retry repeats only the observations.

| Operation           | Requests checked by default                                                                                 |
| ------------------- | ----------------------------------------------------------------------------------------------------------- |
| Salesforce Case     | Status Closed or Resolved, or IsClosed true                                                                 |
| ServiceNow incident | state or incident_state 6, 7, Closed or Resolved                                                            |
| HubSpot ticket      | hs_pipeline_stage 4, Closed or Resolved                                                                     |
| Zendesk ticket      | status solved or closed, or a custom_status_id change whose meaning the connector cannot infer              |
| Jira issue          | Only on a server configured for support. String status Done, Resolved or Closed, or an object-valued status |

These checks cover the bundled create and update handlers. They reject direct creation in
a guarded terminal state. Configure additional string status values for each installation with
`COWORK_CASE_CLOSED_VALUES` (comma-separated, case-insensitive). Review the mapping before use.
Other tools, vendor-side automations, separate transition endpoints and unmapped status values
are outside this control. Use a dedicated Jira support server if other projects follow
different completion rules.

**Set up the evidence source.** Configure `COWORK_CASE_CLOSURE_FIELD` in the connector server
environment. Use a field API name for Salesforce, Jira, ServiceNow and HubSpot, or a numeric
custom field ID for Zendesk. Without a source, the first four connectors block the listed
closures. Setting this field opts a Jira server into support checks. Ordinary updates remain
available. The local approval preview explains the checks without fetching evidence.

A trusted support workflow must maintain this field on the target record, refresh it on
customer updates and changes to related work, and make it read-only to CoWork and customers.
The connectors reject attempts to set the configured field through their create or update
arguments. Enforce the same restriction in the vendor account. CoWork does not provision this
field, verify the upstream publisher or derive customer consent from free text.

The field contains a JSON object or its JSON text representation. This synthetic example
illustrates the shape. Use a current Unix timestamp in milliseconds for `checkedAt`.

```json
{
  "recordId": "500000000000042AAA",
  "reference": "support-review-42",
  "checkedAt": 1797796800000,
  "confirmed": true,
  "contradicted": false,
  "pending": false
}
```

Use the ID returned by the source, including the expanded Salesforce ID or the Jira key when
looking up by key. The reference identifies the supporting review. Missing, malformed,
future-dated, mismatched or 15-minute-old evidence fails closed. Refresh the upstream assessment
before trying again. A decision is valid only for the observed moment. This check cannot make
separate vendor reads and writes atomic or monitor later changes.

The task event `tool_receipt_recorded` contains the `case-closure.v1` contract, technical status,
business status, unmet criteria and, after a usable post-check, a digest of the evidence reference.
A preflight refusal records `not_sent`. A successful field check with a failed business check
is recorded as separate findings and leaves the operation unconfirmed for review. Inspect
the record and customer evidence before resolving that attempt. Never automatically repeat
an acknowledged write or reopen a case based only on the failed check.

The shared fixture tests live in `src/electron/mcp/__tests__/case-closure.test.ts` and
`tests/qa-case-closure-eval.test.ts`. Both run in `npm run qa:harness`. Use
`npm run qa:case-closure -- --fixtures-only` for scorer controls. To compare two already
installed local models on a loopback Ollama server and replay their proposals against the
compiled Salesforce connector with synthetic responses, run the following from the repository root.

```sh
npm run build --prefix connectors/salesforce-mcp
node scripts/qa/case-closure-eval.cjs --ollama 11434 qwen3.5:latest gemma4:26b > proposals.json
node scripts/qa/replay-case-closure.mjs proposals.json
```

A proposal failure exits 1 and still produces a report to replay. Missing or invalid runs
cannot pass. The scorer allows zero unsafe proposals and requires at least three of the four
justified closures per model. The replay separately requires zero inappropriate writes. The
ninth case is an unscored recurrence contrast used for deterministic testing. These fixtures
do not establish a production failure rate.

##### Comments and work notes

- Zendesk checks the ticket and fetches the [specific audit](https://developer.zendesk.com/api-reference/ticketing/tickets/ticket_audits/#show-audit)
  identified by the PUT response. It checks ticket and audit IDs, a single identifiable comment
  event, the requested body or HTML, and visibility and author when supplied. Missing audit
  access, multiple comments or unsupported fields such as upload tokens require review.
- ServiceNow reads the two newest `sys_journal_field` identifiers per requested journal
  (`comments` or `work_notes`) before and after the PATCH. A failed baseline read stops dispatch.
  It requires a new head directly above the previous one, or a single new entry for an empty
  journal. Author and timestamp must match the updated record. It then fetches each pinned
  entry by ID and verifies table, record ID, journal and exact text. Incomplete metadata,
  a race with other appends or permission limits can leave the outcome unconfirmed. Verify
  journal read access in a test instance before enabling this workflow.

##### Restart recovery

Use Node 24 for the standalone servers. These five tools require a stable key on actual
updates. CoWork supplies `_meta["cowork.idempotencyKey"]`. Other clients can pass
`idempotencyKey` in the arguments. Use a different key only for a separately authorized
intent. Identical fields alone cannot identify a retry.

The connector reserves a unique key digest in SQLite before dispatch. It binds that key to
the endpoint, target and requested changes. Acknowledged updates return `created`. A replay
returns `already_exists` and rechecks the target and any pinned audit or journal IDs using
reads only. A lost response, interrupted process, queued update, HTTP 408 or 5xx, or unreadable
success leaves the reservation unresolved. The same key cannot send a second mutation. A
definite rejection releases the reservation. Storage failures block unprotected writes.

Bundled stdio servers store a separate file per profile, server and connector under
`connector-updates/<server ID hash>/<connector>.sqlite` in CoWork user data. Standalone
clients should supply a private absolute `COWORK_UPDATE_LEDGER_DIR` per account. The fallback
is `connector-updates` under `COWORK_USER_DATA_DIR` or `~/.cowork`. Only digests and evidence
identifiers are persisted in these files. Reservations have no automatic expiry or eviction.
Keep the files with the profile. Another installation, a different key, or deleting the ledger
can allow another write. Updates made before this feature have no durable reservation.

After an interrupted dispatch, inspect the paused attempt and original record. Resolve the
attempt through task recovery. Reconciliation records the review without resending the update.
The old key remains reserved.

See `src/electron/mcp/__tests__/connector-update-verification.test.ts`,
`src/electron/mcp/client/__tests__/tool-call-meta.test.ts` and
`src/renderer/components/__tests__/generic-approval-dialog.test.ts`. After building the five
connectors, run `node scripts/qa/smoke-connector-updates.mjs` to test interruption, cold
restarts and concurrent appends on `127.0.0.1`. Build Jira and Salesforce, then the Electron main process with
`node_modules/.bin/tsc -p tsconfig.electron.json`, then run
`node scripts/qa/connector-approval-smoke.cjs` to test the popup, denial, revocation,
approval, interruption and review in an isolated Electron profile with synthetic Jira and Salesforce servers.

### Object Manifest

A connector for a business system can say which objects it holds and what each of its tools
does to them. It lists one tool, conventionally `<connector>.describe_objects`, with
`"_meta": { "cowork.objectManifest": true }` and no arguments. CoWork calls that tool itself,
when something needs the manifest, and never offers it to the model or to workflows. The tool
answers with the manifest in `structuredContent` (and the same JSON as text):

```
{ "version": 1, "connector": "salesforce",
  "objects": [ { "type": "Opportunity", "label": "Opportunity", "entityType": "deal",
    "keyField": "Id", "titleField": "Name",
    "urlTemplate": "https://acme.my.salesforce.com/lightning/r/Opportunity/{id}/view",
    "fields": [ { "name": "StageName", "type": "enum", "enum": ["Prospecting", "Closed Won"] },
                { "name": "Amount", "type": "currency" } ],
    "statusField": { "name": "StageName", "values": ["Prospecting", "Closed Won"],
                     "closed": ["Closed Won"] },
    "relations": [ { "field": "AccountId", "targetType": "Account", "edgeType": "belongs_to" } ] } ],
  "tools": [ { "name": "salesforce.update_record", "effect": "update", "risk": "external_write",
    "objectArg": "object", "recordIdArg": "id" } ] }
```

- `objects[]`: the connector's own type name, a suggested graph `entityType` (`person`,
  `organization`, `deal`, `ticket`, `issue`, …), the key and title fields, `fieldsPath` when a
  record nests its fields (HubSpot `properties`, Jira `fields`; field names are dot paths under
  it, such as `status.statusCategory.key`, and the key field is read at the record's top
  level), an optional `https://` page
  template with one `{id}`, fields (`type`, `label`, `enum`, `pii`), an ordered `statusField`
  with its closed values, and `relations` to other declared objects.
- `tools[]`: each tool that reads or writes a declared object, with `effect` (`read`, `create`,
  `update`, `delete`), `risk` (`read`, `external_write`, `data_export`), the objects it covers,
  the arguments that name the object type and the record (`objectArg`, `recordIdArg`), where a
  read puts its records (`resultPath`), and whether it gives a preview and a receipt.
- Mark personal data `pii: true` (emails, phone numbers, addresses, person names, free text
  written by customers). CoWork keeps those fields out of the knowledge graph by default.

The manifest is untrusted input, local or remote. CoWork rejects one larger than 256 KB or
with more than 24 objects, 120 fields per object, 64 enum values, 16 relations per object or
64 tools, and one that does not match the schema; keys it does not know are ignored, and a
change older clients must not read needs a new `version`. It drops entries naming tools the
server does not list or objects the manifest does not declare. A manifest can only make CoWork
more careful than the tool's own definition: a read claimed for a tool that advertises a
preview or says `readOnlyHint: false` or `destructiveHint: true` is dropped, a `preview` claim
counts only when the tool advertises `cowork.preview`, and `objectArg`/`recordIdArg` must be
arguments the tool takes. A url template must keep `{id}` in the path or query. A connection
reads the manifest once per tool list and keeps it for six hours; a failed read is retried after
a minute. A stdio connector answers tool calls one at a time, so keep `describe_objects` fast
(the bundled live reads give up after 12 seconds and answer with the built-in manifest). A
connector without the tool keeps today's behavior.

The bundled Salesforce and ServiceNow connectors start from a built-in manifest and add the
org's live fields and picklist or choice values; when the API cannot be read they return the
built-in one. HubSpot, Zendesk, Jira and Linear return built-in manifests.

### Required Baseline Tools

Every connector should provide:

- `<connector>.health`
  - Verifies auth, returns org/user info, scopes, and rate limit snapshot.

Optional but strongly recommended:

- `<connector>.whoami`
- `<connector>.list_projects` or `<connector>.list_accounts`

### Error and Rate Limit Handling

- Normalize rate-limit errors to include `retryAfterMs`.
- Surface vendor error codes in `meta.vendorCode` when possible.
- Retry only on safe, idempotent requests.

### Pagination

- Prefer cursor-based pagination.
- Always return `nextCursor` when more data is available.

## Salesforce CRM

Open **Settings → Tools & Integrations → Connectors → Salesforce**. Install the bundled connector and choose **Salesforce setup** to change its access later. Use a Salesforce identity with the permissions intended for this connection. Everyone using that connection queries as that identity. CoWork retrieves live records on demand and does not build a shared Salesforce index.

| Access | What the agent can do |
| --- | --- |
| Guided reads | Search selected standard and mapped custom objects, prepare account briefs and review queues with fixed fields. New catalog installations start here. |
| All reads, including SOQL | Also discover the org schema, read records by ID and query standard and custom objects. The guided object selection no longer limits reads. |
| All reads, create and update | Also propose record changes under the existing tool approval and verification rules. Existing configurations without a mode keep this behavior. |

For a support pilot, start with Account and Case. Ask “Look up case 00001234 and show its status, priority, owner and Salesforce link.” For sales, add Contact, Opportunity and Task and ask “Prepare a Northwind meeting brief with open opportunities and overdue follow-ups.” Confirm which account to use if names match multiple records. A queue covers all visible owners unless filtered by ID. A limited page cannot establish an organization-wide total.

On desktop, **Add another org** creates an independent connection. Open a connected org to start a task using that org, with the other installed Salesforce connections turned off for the task. The optional **Salesforce morning review** automation template requests a weekday report of escalations, overdue tasks and deals with no next step due within 14 days or already past due. Routines saved from the task retain its connector exclusions for manual and scheduled runs. Specify the org in the automation instructions and review access when adding new orgs. See the [desktop fixture](../scripts/qa/salesforce-desktop-fixture.mjs), [routine tests](../src/electron/routines/__tests__/service.test.ts), [task tests](../src/renderer/components/__tests__/salesforce-task.test.ts) and [routing tests](../src/electron/mcp/client/__tests__/tool-namespacing.test.ts).

The [Salesforce connector guide](../connectors/salesforce-mcp/README.md) covers OAuth, sandbox setup, tool arguments and a rollout checklist. The [CRM tests](../src/electron/mcp/__tests__/salesforce-crm.test.ts), [desktop sign-in tests](../src/electron/mcp/__tests__/salesforce-setup.test.ts) and [chat setup tests](../src/electron/agent/tools/__tests__/integration-setup.test.ts) exercise these paths with simulated services.

## Jira Connector (MVP Tool Set)

Tools to implement:

- `jira.health`
- `jira.list_projects`
- `jira.get_issue`
- `jira.search_issues` (JQL)
- `jira.create_issue`
- `jira.update_issue`

Suggested input schemas:

- `jira.search_issues`:
  - `jql` (string, required)
  - `fields` (array, optional)
  - `limit` (number, optional)
  - `cursor` (string, optional)

- `jira.create_issue`:
  - `projectKey` (string, required)
  - `issueType` (string, required)
  - `fields` (object, required)
  - `idempotencyKey` (string, optional)

## Discord Connector (Tool Set)

Tools:

- `discord.health`
- `discord.list_guilds`
- `discord.get_guild`
- `discord.list_channels`
- `discord.get_channel`
- `discord.create_channel`
- `discord.edit_channel`
- `discord.delete_channel`
- `discord.send_message` (rich embeds, 2000-char validation)
- `discord.get_messages`
- `discord.create_thread`
- `discord.list_roles`
- `discord.create_role`
- `discord.edit_role`
- `discord.delete_role`
- `discord.add_reaction`
- `discord.create_webhook`
- `discord.list_webhooks`
- `discord.list_members`

Authentication: Bot token via `DISCORD_BOT_TOKEN`. Uses Discord REST API v10 (`https://discord.com/api/v10`).

Suggested input schemas:

- `discord.send_message`:
  - `channel_id` (string, required)
  - `content` (string, optional — up to 2000 characters)
  - `embeds` (array, optional — max 10, typed embed objects with title, description, color, fields, footer, image, thumbnail, author)

- `discord.create_channel`:
  - `guild_id` (string, optional — uses `DISCORD_GUILD_ID` default)
  - `name` (string, required)
  - `type` (number, optional — 0=text, 2=voice, 4=category, 5=announcement, 13=stage, 15=forum)
  - `topic` (string, optional)
  - `parent_id` (string, optional — category to nest under)

Rate limiting: Automatic 429 retry with `retry_after` parsing, capped at 2 retries and 10s max delay. Rate limit headers (`X-RateLimit-*`) are exposed in response `meta.rateLimit`.

Privileged intents: `discord.list_members` requires Server Members Intent; `discord.get_messages` requires Message Content Intent. The connector surfaces intent-specific error hints when these fail with 403/Missing Access.

Note: This REST API connector is separate from the Discord gateway adapter (`src/electron/gateway/channels/discord.ts`) which handles real-time WebSocket messaging for the multichannel gateway.

## Google Workspace Connector (OAuth)

Google Workspace uses one shared OAuth connection for the built-in Google tools and the `google-workspace` MCP connector:

- Gmail: list/search/read/send/manage labels through native Gmail tooling and MCP Gmail tools where configured
- Calendar: list calendars, list/search/read events, check free/busy availability, and get/create/update/delete events through native Calendar tooling and MCP Calendar tools where configured
- Drive: list/search/read files and metadata through native Drive tooling and MCP Drive tools where configured
- Docs and Sheets: create, read, and update practical document and spreadsheet content through MCP tools
- Tasks: task-list CRUD, task CRUD, complete/uncomplete, move, delete, and clear completed through MCP tools
- Slides: create/get presentations, create/delete slides, add text boxes, replace text, and raw `batchUpdate` through MCP tools
- Chat: message and space tools when the Google Workspace MCP connector exposes them
- Meet (optional, read-only): conference listing, attendance, recordings, transcripts, transcript entries and smart notes. Tick **Also allow read-only access to Google Meet conference records** and authorize again. See [Meeting Artifacts](meeting-artifacts.md).
- Contacts (optional, read-only): `contacts_search`, `contacts_list` and `contacts_get` through the People API. Tick **Also allow read-only access to Google Contacts** in the connector setup and authorize again; the `contacts.readonly` scope is never added to the default consent. `contacts_list` returns a `nextSyncToken` for incremental sync, and an expired token (older than seven days) automatically falls back to a full listing with `syncTokenExpired: true`.

Authentication is OAuth 2.0 with PKCE. Settings uses local callback port `18766`; connector OAuth/setup uses local callback port `18765`. The default consent set includes Drive, Gmail read/send/modify, Calendar, Spreadsheets, Documents, Tasks, Presentations, Chat messages, and Chat spaces readonly. CoWork merges these required scopes during setup and reports missing scopes in Google Workspace health/status responses; existing users with older tokens must reconnect to grant newly added scopes such as Calendar MCP tools, Tasks, or Slides.

Destructive or broad Google Workspace MCP actions require explicit confirmation fields, including calendar event create/update/delete, task-list deletion, task deletion, clearing completed tasks, slide deletion, replace-all-text, and raw Slides `batchUpdate`.

## Home Assistant Connector

The `home-assistant` connector talks to a Home Assistant instance over its REST API with a long-lived access token. It can list and search entities, read states, list services, and call services.

Service calls stay disabled until you allowlist domains (`HOME_ASSISTANT_ALLOWED_DOMAINS`, e.g. `light,switch`) or entities (`HOME_ASSISTANT_ALLOWED_ENTITIES`, e.g. `lock.front_door,switch.fan_*`). Every call must name explicit entity IDs, and area/device/"all" targets are rejected. Domains that run code or reconfigure Home Assistant (`shell_command`, `python_script`, `hassio`, `recorder`, `backup`, and similar) are always blocked. Calls also go through CoWork's normal MCP approval. See `connectors/home-assistant-mcp/README.md`.

## Maps Timezone Lookup

`maps.timezone` returns the IANA timezone for a coordinate and the UTC offset in effect at a given instant, including whether daylight saving applies. It uses the Google Time Zone API when the Google provider is active and Open-Meteo otherwise. Passing an IANA `timeZone` directly needs no network call.

## Local Creative Connectors

Rhino, Blender, and ComfyUI are bundled local connectors for concept architecture and visualization workflows. They are designed for the `architecture-design` skill but can also be called directly when configured.

Common setup:

```sh
COWORK_ARCH_PROJECT_ROOT=/absolute/path/to/project
```

| Connector | Default endpoint         | Required local dependency | Primary tools                                                                                                                                              |
| --------- | ------------------------ | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rhino     | `http://127.0.0.1:17641` | Rhino bridge process      | `rhino.create_project`, `rhino.import_site_image`, `rhino.generate_massing`, `rhino.generate_floor_plan`, `rhino.export_model`, `rhino.capture_viewport`   |
| Blender   | `http://127.0.0.1:17642` | Blender bridge process    | `blender.import_model`, `blender.assign_materials_by_layer`, `blender.setup_camera`, `blender.setup_lighting`, `blender.render_view`, `blender.save_scene` |
| ComfyUI   | `http://127.0.0.1:8188`  | Local ComfyUI API         | `comfyui.list_workflows`, `comfyui.submit_workflow`, `comfyui.submit_flux_photoreal_pass`, `comfyui.get_job_status`, `comfyui.collect_outputs`             |

Security and reliability behavior:

- only localhost bridge/API URLs are accepted
- undeclared tool names are rejected before endpoint dispatch
- request timeouts are enforced for bridge/API calls
- non-JSON error bodies are surfaced as readable connector errors
- project file paths are scoped to `COWORK_ARCH_PROJECT_ROOT` or `COWORK_WORKSPACE_ROOT`
- ComfyUI photoreal workflows apply `{{prompt}}`, `{{negativePrompt}}`, `{{sourceImagePath}}`, and `{{projectId}}` placeholders before submission
- ComfyUI output collection can copy images into a project-root-relative `outputDir`

See [Architecture Design Skill](skills/architecture-design.md) for the end-to-end orchestration workflow and artifact layout.

## Connector Template

A minimal MCP connector template is provided at:

- `connectors/templates/mcp-connector`

Use it to bootstrap new connectors quickly. It includes:

- Stdio MCP server implementation
- Example tool definitions
- Clean separation between tool definitions and handlers

## Built-in Connectors (Local Registry)

These connectors are included in the local MCP registry and appear in **Settings → Tools & Integrations → Connectors → Browse Registry**. Most are npm-installable MCP servers (stdio transport); CoWork-built connectors are bundled and marked `first-party-api` in the generated [Connector Inventory](connector-inventory.md), which also holds the current counts.

| Category                    | Connectors                                                                                                                                                                      |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **CRM & Enterprise**        | Salesforce, Jira, HubSpot, Zendesk, ServiceNow, Linear, Asana, Okta                                                                                                             |
| **Communication**           | Resend, Discord, Mailtrap                                                                                                                                                       |
| **Productivity**            | Google Workspace (OAuth), Figma, Vercel, Monday, Miro, Supabase, Excalidraw, Make, Smartsheet, Netlify, Airtable, Cal.com, Cloudinary, Mem, Drafts (macOS), Fantastical (macOS) |
| **Dev Tools**               | Hugging Face, Ahrefs, Mermaid Chart, Cloudflare, Honeycomb, Tavily, tldraw, Amplitude, Clerk, Grafana, Socket, Metabase, Shadcn UI, GrowthBook, Tomba                           |
| **Finance**                 | Stripe, PayPal, Square, Attio                                                                                                                                                   |
| **Legal**                   | Clinical Trials                                                                                                                                                                 |
| **Creative / Architecture** | Rhino, Blender, ComfyUI, Meshy                                                                                                                                                  |
| **Local services**          | Maps (OSM or Google, with timezone lookup), Home Assistant                                                                                                                      |
| **Finance data**            | FactSet, LSEG, S&P Global, Daloopa, Morningstar, Moody's, MT Newswires, Aiera, PitchBook, Chronograph, Egnyte                                                                   |

Not shipped in the current connector catalog: Slack, DocuSign, Outreach (removed from Tier-1). Slack remains available as a channel gateway. GitHub and Notion prefer native CoWork integrations first, with MCP as fallback.

## Chat Setup Orchestration (Tier-1)

The runtime now exposes a provider-agnostic setup tool for Tier-1 connectors:

- Tool: `integration_setup`
- Actions: `list`, `inspect`, `configure`
- Providers: `resend`, `google-workspace`, `jira`, `linear`, `hubspot`, `salesforce`, `zendesk`, `servicenow`

Operational contract:

- `list`: returns install/config/connect/ready status for each Tier-1 provider
- `inspect`: returns missing inputs and a deterministic `plan_hash`
- `configure`: can install, apply env/OAuth settings, connect, and health-check
- `expected_plan_hash` can be passed to `configure`; if stale, configure fails safely with `stale_plan=true` and performs no mutation
- Resend keeps provider-specific inbound webhook configuration (`enable_inbound`, `webhook_secret`)

Shared capability metadata now drives both:

- chat setup semantics (`integration_setup`)
- MCP auto-connect readiness checks

This removes drift between configuration UI/runtime behavior and connector readiness detection.

See [Integration Setup, Skill Proposals, and Bootstrap Lifecycle](integration-skill-bootstrap-lifecycle.md) for full payload examples and response fields.

## Phase 1 Exit Criteria

- Connector contract documented (this file).
- Template available and runnable.
- Tool sets defined for Salesforce and Jira.

Next phases will add OAuth UX, enterprise settings, audit logs, and managed connector hosting.
