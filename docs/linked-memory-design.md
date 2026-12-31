# Linked memory (bring your own memory) — design

**Status.** Delivery step 1 is implemented (2026-12-19): the `linked` recall lane, Markdown
file, folder and Obsidian vault sources, the prompt section and the settings card. Proven by
`src/electron/memory/linked/__tests__/linked-memory.test.ts` and
`src/electron/ipc/__tests__/linked-memory-handlers.test.ts`. Delivery step 2 (Git repository
sources) is implemented (2026-12-19), proven by
`src/electron/memory/linked/__tests__/linked-git.test.ts` (URL and branch rules, clone, pull
and branch against a local fixture remote, checkout paths, remove), the Git cases in
`src/electron/ipc/__tests__/linked-memory-handlers.test.ts` and
`src/renderer/components/memory/__tests__/LinkedMemoryCard.test.tsx`. Delivery step 3 (remote
sources: the MCP bridge and Notion) is implemented (2026-12-19), proven by
`src/electron/memory/linked/__tests__/linked-remote.test.ts` (ref round-trip and refusals, tool
argument mapping, write-like and disabled tool refusal, result normalisation and redaction,
timeout, LRU reuse, Notion search and read through a fake request, the gateway-channel and
secret rules in the recall lane), the remote cases in
`src/electron/ipc/__tests__/linked-memory-handlers.test.ts` (zod refuses extra fields, the
server list carries no config or secrets), the remote case in
`src/electron/agent/tools/__tests__/memory-tools.test.ts` (remote hits recorded as untrusted)
and `src/renderer/components/memory/__tests__/LinkedMemoryCard.test.tsx`. Delivery step 4
(hosted memory presets: Supermemory, Letta, GBrain) is implemented (2026-12-19), proven by
`src/electron/memory/linked/__tests__/linked-hosted.test.ts` (Letta URL and agent id rules,
namespace and key rules, settings that never hold a key, the encrypted key store round-trip,
request method, URL, headers and body of both adapters through a fake fetch, timeout with
abort, refused redirects, result normalisation and redaction, cache-only reads, a key echoed
in an error body never surfacing, `hasSecret` in statuses, and the recall lane's channel,
secret and provenance rules for these kinds), the hosted cases in
`src/electron/ipc/__tests__/linked-memory-handlers.test.ts` (zod refuses extra fields and
long, short or whitespace keys; the key is stored apart, never in add, list or update
responses; Replace key; Remove deletes the key; GBrain preset) and the hosted cases in
`src/renderer/components/memory/__tests__/LinkedMemoryCard.test.tsx` (the three forms and the
rows). The owner's sign-off is recorded in
[supermemory-discontinuation.md](supermemory-discontinuation.md). Delivery step 5 (outbound:
read-only CoWork memory for other agents) is implemented (2026-12-19), proven by
`src/electron/mcp/host/__tests__/MemoryHostProvider.test.ts` (exactly the listed tools, all
`readOnlyHint`; the owner-safe recall request; conversations, knowledge and unscoped archive
refused; refs of excluded lanes refused by `memory_read`; redaction; `history_search` only with
both switches; audit entries without the query; resources; initialize and tools/list over
stdio; oversized stdio lines dropped whole or split),
`src/electron/memory/__tests__/outbound-memory.test.ts` (real `memory_items` SQL: private,
task, contact, commitment and other-workspace items never returned; swarm, bot, inbox and other
workspace files left out of the memory folder, also by case-changed refs; team files read only
by their exact listed name; remote linked sources never asked;
private and other-workspace archive rows dropped; Context awareness rule),
`src/electron/memory/__tests__/outbound-memory-audit.test.ts`,
`src/electron/mcp/host/__tests__/MemoryHostHttpServer.test.ts` (hash stored, secret returned
once, lists without hash or secret, timing-safe compare of every stored hash, right token
accepted, wrong, missing and revoked refused, per-token scope, loopback Host and Origin, port in
use, 429 over the per-token rate limit, request and header timeouts; the server binds
127.0.0.1), `src/electron/ipc/__tests__/memory-host-handlers.test.ts`
(zod refuses extra fields; create, list, revoke; endpoint started and stopped),
`src/cli/__tests__/memory-outbound-command.test.ts` (argument parsing, `--json` shape, stdio
round trip, stdout reserved for protocol lines) and
`src/renderer/components/memory/__tests__/MemoryForAgentsCard.test.tsx`. Step 6 is a proposal.

- **Memory folder refs read by exact name (fixed 2026-12-19, in app and outbound).** A ref
  expanded by id was checked only against the swarm, bot, inbox and workspace path rules, which
  compare names case-sensitively, then opened with a plain path join. On a case-insensitive
  file system (the macOS and Windows defaults) a ref such as `repo:BOTS/<other>.md#L3` or
  `repo:Swarms/<other>/notes.md#L2` passed the rules and opened the real lower-case file, so a
  task could read another bot's or swarm's file. `memoryRepoRecallSource` in
  `src/electron/memory/MemoryRecall.ts` now serves a ref only when its path is an exact member
  of the filtered listing (canonical directory names), for the personal folder and team repos.
  Proven by `src/electron/memory/__tests__/memory-repo-recall-source.test.ts`.

### What step 1 does differently from the sections below

- **Index.** Local sources are indexed in memory (`LocalNotesSource`: files listed up to 5,000,
  parsed into heading sections once per change, matched by term coverage like the memory
  folder's own lane), not in the markdown FTS tables. No schema change. Move to FTS only if
  vault sizes or recall evals call for it.
- **Gate.** The lane and the prompt section use the memory folder's privacy layer (the
  `memoryRepo` layer of `MemoryInjectionPolicy` and the task's memory-repo access scope), so
  linked memory is searched only in private owner tasks while the memory folder is on (the
  default). There is no separate `linked` layer or lane switch yet.
- **Trust.** Hits are labelled `[linked <name>]`, have source `import` and provenance store
  `linked_memory`. A vault often holds clipped pages, pasted mail or files others sync, so a
  recalled linked hit or a pinned linked file records a `linked-memory://<name>/<file>`
  untrusted source on the task: a memory write after it goes to the unreviewed inbox. The
  prompt header says the notes may include text copied from elsewhere.
- **Scan limits.** At most 5,000 notes, 20,000 folders walked and 50 MB of text per source;
  past any of them the source shows as truncated. A file is read through its real path and
  skipped when that path leaves the source (a folder swapped for a link). Open checks the
  location again and never opens an app bundle.
- **Settings.** Sources live in their own encrypted `linked-memory` settings row, not in the
  memory feature settings, and are changed only through the `linkedMemory:*` channels.
- **Watching.** chokidar marks a source dirty; a search after a change, or five minutes after
  the last scan, rescans first and re-parses only changed files.

### What step 2 does differently

- **Where.** Checkouts live in `<userData>/linked-memory/<sourceId>` (beside
  `<userData>/memory-repo`), derived from the source id, never stored as a path. The setting
  keeps `remoteUrl` and `branch`; `path` is empty. Team repos have no URL (they are folders the
  user already has), so the URL rules are the memory folder's sync-remote rules
  (`memoryRepoRemoteUrlProblem`), wrapped by `linkedGitRemoteProblem`, which also requires a URL
  and refuses a password in an `ssh://` URL. The IPC add payload is zod-checked (a strict
  union: picked kinds take no URL, `git` takes no path) and then checked with those rules; the
  stored settings are checked again on load.
- **Git.** `runMemoryRepoGit` (hooks off, `GIT_*` scrubbed, no prompts, timeouts; `clone` added
  to its network commands with a 120 s timeout). The clone is shallow and single-branch with
  `protocol.allow=never` except https and ssh (kept in the checkout's config for later fetches),
  `core.symlinks=false`, no submodules or tags. A pull is `fetch --depth 1` then
  `reset --hard @{upstream}`; nothing is committed or pushed.
- **When.** Clone when the source starts; pull when it starts again, on Refresh, and in the
  background when a search finds the last pull older than 30 minutes (no timer, and a search
  never waits on the network). A search during the first clone fails into `laneErrors`.
- **Status.** `cloning`, `ready` or `error` (the git message with URL user info removed), plus
  `lastPulledAt`. A failed pull keeps the old checkout searchable and shows `syncError`.
- **Paths.** The checkout is checked by `linkedCheckoutPathProblem` (strictly inside the
  linked-memory folder as real paths, a real folder with a `.git` folder) instead of
  `linkedSourcePathProblem`, which keeps refusing `git` and stays strict for picked paths.
- **Remove** stops the source (waiting for a clone or pull in flight), then
  `removeLinkedGitCheckout` deletes only `<root>/<sourceId>` after checking it is strictly
  inside the root. Open is not offered for a Git source.
- **§9.2** is out of scope: a repository with `MEMORY.md` at the top is indexed as notes.

### What step 3 does differently

- **Settings.** `mcp` keeps `mcpServerId`, `searchTool` and optional `readTool` (tool names
  matched against a strict pattern; names that suggest a write, such as create, update,
  delete, write, append, send or post, are refused on save and on load). `notion` keeps only its
  name. Both may set `allowInChannels`. There is no `remote.secretRef`: Notion uses the Notion
  integration's own key (Settings > Tools & Integrations > Connectors), an MCP server its own MCP settings. One
  Notion source per profile.
- **Adapter.** `McpLinkedSource` and `NotionLinkedSource` implement the step 1
  `LinkedNotesSource` interface (search, readSection, snapshot) instead of the §2.2 contract.
  A result is one section with ref `linked:<sourceId>:<item>#S0`, where `<item>` is the remote
  id when it is plain (letters, digits, `.`, `_`, `-`, at most 200 characters, no `..`) and
  otherwise `~` plus the id in base64url; the parser accepts only the canonical spelling.
- **Arguments.** The search text goes into the first string property named `query`, `q`,
  `text`, `search`, `search_query` or `searchQuery`; a `limit`-like number is filled when
  present. The read tool takes `id`, `page_id`, `document_id`, `item_id`, `url` or `uri`. A tool
  that has none of these, needs other required arguments, or is annotated `readOnlyHint: false`
  or `destructiveHint: true` cannot be mapped. Tools whose names suggest fetching a URL,
  browsing, paying or controlling the computer (`x402_fetch`, `browser_navigate`, ...) are
  refused outright, and the write-word filter also covers navigate, draft, sql, call, invoke,
  click, open, start, stop, approve, merge, pay, book and similar. The add form lists tools
  that cannot be used, with the reason, instead of offering them.
- **Read-only required.** Both mapped tools must be read-only under the MCP tool policy
  (`resolveMcpToolPolicy(...).readOnly`: the server annotates `readOnlyHint: true`, or the user
  listed the tool under "Reviewed tools for Plan and Analyze" in Settings > Tools & Integrations > MCP Servers, kept
  only while the reviewed launch route is the connected one). This is checked when the source
  is added and from the live tool list before every call, so a tool that disappears or loses
  the mark is refused. A connector with the person's own rules counts as asking first unless
  the tool was reviewed read-only.
- **Reads follow searches.** The read tool is called only for an item an earlier search of
  that source returned and that is still in its in-memory cache, with the id or link the
  search gave; an id or URL the agent writes into `memory_recall` is never sent (an unknown or
  expired ref reads as missing). Recall also refuses a remote ref whose id holds a secret
  value. Notion reads take only a validated Notion page id to the Notion API.
- **Policy.** Recall runs inside `memory_recall`, so `evaluateToolPolicyPipeline` applies to
  it. The MCP tool behind a source is not an agent tool call, so `linked-mcp-bridge.ts` applies
  the same saved state instead: server switch and connection, the admin connector block,
  tools turned off in Settings, the tool's approval mode (a tool that asks before each
  call, or before writes and is not known to be read-only, is not called) and the read-only
  mark above. Calls go through
  `MCPClientManager.callServerTool`, which checks the block and turned-off tools again.
- **Results.** JSON lists of `{ id, title, url, snippet }`-like records, structured content,
  plain text or embedded resources; at most 20 per search, 2,000 characters per snippet and
  20,000 per read, control characters removed, secrets redacted. Each part is cut to four times
  the cap before parsing, cleaning or redaction, and text over 1 MB is not parsed as JSON.
  Server errors are redacted and capped before they are kept as `lastError`, logged, shown in
  Settings or returned in `laneErrors`. Notion results are titles and
  links; reading one fetches one page of its top-level blocks. Without a read tool, reading an
  MCP result returns the cached hit.
- **Privacy.** Remote sources run only where the lane runs (the memory-repo access scope), are
  skipped when the task came from a gateway channel (`fromGatewayChannel`, set by
  `memory_recall` from the task's `originChannel`, or a `channel_private` surface) unless
  `allowInChannels` is on, and are skipped when the recall text holds a secret value
  (`containsSecret`; mentioning a topic such as passwords does not count). A timeout or error
  fails only that source; the lane fails, into `laneErrors`, only when every source does.
  Hits keep provenance `remoteService` and are recorded as untrusted `linked-memory://`
  sources like local hits.
- **Status.** `ready`, `not_connected` (Notion off, or the server off, blocked or
  disconnected) or `error` (tool gone, turned off or refused), plus `lastError` from the last
  failed call. Refresh clears the cache and the error. Rows have no Open button; Test search
  works as for local sources.

### What step 4 does differently

- **APIs, as verified.** Supermemory's v3 and v4 routes shut down on 2026-12-31, so the adapter
  uses API v5: `POST https://api.supermemory.ai/ns/{namespace}/search` with
  `{ query, searchMode: "memories", limit }` and a bearer key. A namespace (formerly container
  tag) is required in the path, so a Supermemory source keeps one; there is no optional
  filter. Letta search is `GET {baseUrl}/v1/agents/{agent_id}/archival-memory/search` with
  `query` and `top_k`, returning `{ results: [{ id, content, timestamp, tags }] }`. GBrain is
  reached only through its MCP server (`gbrain serve` over stdio, or `https://gbrain.io/mcp`
  with its own sign-in).
- **Native adapters, not MCP.** Supermemory's hosted MCP server also writes, and Letta has no
  official one, so both are small native adapters (`SupermemoryLinkedSource`,
  `LettaLinkedSource` on `HostedLinkedSource`) that call only that one search request. A read
  returns the item from the in-memory cache of an earlier search; no second endpoint is
  called. Requests use `redirect: "error"` and fail on any 3xx or other-origin answer, so the
  key never follows a redirect. One 4 s timer (an AbortController) covers headers and body;
  the body is read in chunks counted in bytes, refused up front when its declared length is
  over 2 MB and cancelled as soon as it passes 2 MB or the timer fires. The step 3 LRU, caps
  and redaction apply. A failure keeps the server's message (scrubbed, redacted, capped) as
  the row's `lastError`; what reaches the agent in `laneErrors` holds only the service name
  and the HTTP status or CoWork's own words, never text the server wrote.
- **GBrain as a preset.** No `gbrain` kind: an `mcp` source with `preset: "gbrain"` (a label).
  The add form explains how to add the server in Settings > Tools & Integrations > MCP Servers, offers only servers
  whose id or name contains "gbrain", and pre-selects `query` or `search` when the server
  offers it as a usable read-only tool. Every step 3 MCP rule applies unchanged.
- **Secrets.** Not `remote.secretRef` in the settings row: the key (or a vault reference such
  as `op://...`, read through the secret reference resolver at call time) is kept encrypted in
  its own `linked-memory-secrets` row of `SecureSettingsRepository`, keyed by source id
  (`src/electron/settings/linked-memory-secrets.ts`). It travels from the renderer only on add
  and on "Replace key" (zod: 8 to 500 printable characters, no whitespace; a vault reference
  must parse), is never returned (statuses carry `hasSecret`), never logged, and is scrubbed
  from error text before the step 3 redaction. An update is fully checked before a
  replacement key is stored. After every successful save of the settings, keys of sources no
  longer in them (removed, or dropped by the normaliser as invalid) are pruned; a failed prune
  is logged and retried at the next save. Keys are not pruned on load, so a settings row that
  fails to load can never wipe them. The settings row keeps only the namespace, or the Letta
  server URL and agent id; key-like fields there are dropped on load.
- **Letta servers.** https, or http only for localhost, 127.0.0.1 and ::1; no credentials,
  query or fragment in the URL; a path prefix is kept. The agent id must match
  `agent-<uuid>` before it goes into the path, checked on save, on load and before each
  request. Letta Cloud needs a key; a self-hosted server may run without one. A key is only
  ever sent over https: a loopback server on plain http is linked without a key (add, Replace
  key and the adapter all refuse one), since any local process could be listening on that
  port.
- **Privacy.** Unchanged from step 3: the new kinds are remote kinds, so they are skipped in
  gateway-channel tasks unless the source opts in, and for recall text holding a secret value,
  and their hits are untrusted `linked-memory://` input with provenance `remoteService`.

### What step 5 does differently

- **A separate endpoint.** The memory endpoint is its own loopback server
  (`MemoryHostHttpServer`, `http://127.0.0.1:7313/mcp`), not a route on `MCPHostServer`: that
  host exposes CoWork's tools behind one shared token, and a memory token must never reach them.
  It runs only while at least one token exists and listens on 127.0.0.1 only; Host and Origin
  must be loopback. A port in use is shown in Settings instead of failing startup. Each token
  may make 60 requests a minute (429 with `retry-after` beyond that), bodies are capped at
  256 KB, and a request must arrive within 5 seconds.
- **Tokens.** Created in Settings > Memory > Memory for other agents with a name, an optional
  workspace (the one open in Settings) and "Include browsing history" (off by default). The token
  (`cwm_` + 32 random bytes) is returned once by `memoryHost:createToken` and kept only as a
  sha256 hash in the encrypted `memory-host-tokens` row (`memory-host-tokens.ts`). Every request
  hashes the bearer value and compares it with every stored hash using `timingSafeEqual`, so a
  revoked token fails on its next request. Lists carry name, scope, created and last used (written
  at most once a minute), never the hash.
- **Scope.** A token's workspace, or `--workspace <id|name>` for stdio; without one, global
  memory only (global items, the memory folder outside `workspaces/`, team repos and linked
  sources not limited to workspaces). That is the least an unnamed client should see.
- **Owner-safe subset** (`outbound-memory.ts`). Memory items: `surface: "tool"`,
  `includePrivate: false` (also what strict privacy saved as private), global and workspace
  scopes only (no task or contact items), every kind but `commitment`, nothing when the scoped
  workspace has memory off. Memory folder: no `swarms/`, `bots/`, unreviewed `inbox.md` or other
  workspaces' files; team repos without `workspaces/`. Archive: only for a workspace-scoped
  client, only that workspace's rows that are neither private nor hidden (the briefing search),
  never imports. `conversations` and `knowledge` are never searched; their backends refuse here
  as a second line. Reads are not uses: nothing is marked used or reinforced. All text is
  redacted again before it leaves, and a failed lane is named without its message.
- **Remote linked sources are excluded.** Notion, MCP-server and hosted sources are never asked
  for an outbound call (search or read), so another agent cannot make CoWork send queries to
  third parties. `memory_sources` lists them with `searchedForOtherAgents: false`.
- **History.** "Context awareness is on" means the Awareness browser source is enabled and
  awareness private mode is off. `history_search` is listed and callable only while that holds
  and the client opted in; it searches the scoped workspace's in-app browser profile (the default
  profile for global clients) and filters `since` on the last visit.
- **CLI.** `cowork mcp serve --memory` and `cowork memory search` go through the direct runner
  (`--memory-mcp-serve`, `--memory-search`): it opens the database and memory store, starts the
  memory folder read-only (no export, no sync timer) and does not start the agent runtime or MCP
  clients. For stdio, `direct-run-stdio.ts` keeps the real stdout for protocol lines and sends
  every other write to stderr before anything is imported.
- **Audit.** Each tool call or resource read writes one activity entry ("Another agent read
  memory", `<client> used <tool>`, metadata client, transport and tool), like the feed's "Tool
  used" entries; never the query or results. A workspace-scoped client logs to that workspace;
  a global one to the temporary workspace when it exists, otherwise to the app log. Clients are
  named by token, `stdio: cowork mcp serve` or `cli: cowork memory search`.
- **Quitting.** The endpoint is a quit step: it stops listening and cuts open connections before
  the database closes, so a stalled client cannot hold up the app.
- **Installed check.** `scripts/qa/release-cli-surface-smoke.mjs` runs `cowork memory search` and
  `cowork mcp serve --memory` from an installed package. An install loads two compiled copies of
  `direct-run-stdio.ts`; the reserved stdout is shared between them.
- **Not yet.** No sidebar notice, Hub row or per-token audit view; the stdio server has no
  token of its own (whoever can run `cowork` as this user already has the profile).

**Goal.** Let people use the memory they already keep elsewhere, and let other agents use
CoWork's memory:

1. **In:** link a Markdown file, a folder of notes, an Obsidian vault, a Git repository, Notion,
   or a hosted memory service (Supermemory, Letta, GBrain) as a *linked memory source*. The agent
   searches and reads it next to the memory folder, with citations back to the source.
2. **Out:** give another agent read-only access to CoWork's memory over MCP
   (`cowork mcp serve --memory`), or search it from the CLI (`cowork memory search`). With
   Context awareness on, that access can also cover browsing history.

**Non-goals (first release).** Writing to linked sources, mirroring CoWork memory into any
remote store, feeding linked notes into Dreaming, real embeddings (memory-engine.md §8.9).

## 0. Why this does not reopen the Supermemory decision

[supermemory-discontinuation.md](supermemory-discontinuation.md) removed a lane that *copied
CoWork memories out* to a remote API and kept remote ids in sync. Linked memory reverses the
direction and keeps the guarantees:

| Supermemory lane (removed) | Linked memory |
| --- | --- |
| Mirrored archive memories to a remote API | Never writes CoWork memory anywhere; read-only |
| Remote-copy tracking and orphan sweeps | No remote state to keep in sync |
| `external` scope in write tools and write gate | No write path; `memory_remember` is unchanged |
| One opaque provider | Local sources first; remote sources go through MCP or a small adapter |

The only data that leaves the device is the **search query** sent to a remote source. The add
dialog says so, and remote sources are off for channel surfaces (§4). The decision doc gets a
paragraph pointing here; the removed `external` lane name is not reused (the lane is `linked`).

## 1. What already exists and is reused

| Need | Existing piece |
| --- | --- |
| Read-only extra memory searched by recall | Team memory repos: `src/electron/memory/repo/memory-repo-team.ts`, `TeamMemoryRecallSource` in `MemoryRecall.ts` |
| Lane fusion, weights, refs, lane toggles | `MemoryRecall` (`runLane`, `parseRecallRef`, `laneEnabled`) |
| Lexical index over Markdown | `MarkdownMemoryIndexService`, `markdown-index-sql.ts` |
| Git pull with hardening | `memory-repo-git.ts`, team-repo pulls |
| Path rules | `memoryRepoPathProblem`, `evaluateWorkspaceFilesystemAccess` |
| One-shot import of notes | `memory-repo-import.ts` (`importMemoryNotesFromFolder`) |
| Notion access | `notion-api.ts`, `notion-tools.ts`, hosted Notion MCP entry |
| MCP client and OAuth | `src/electron/mcp/client/`, `src/electron/mcp/oauth/` |
| CoWork as MCP server | `src/electron/mcp/host/MCPHostServer.ts`, `CoWorkHostProvider.ts` |
| Browsing history | `BrowserHistoryRepository.search` |
| Secrets | `SecureSettingsRepository`, vault references (`op://`, `bws://`, `bw://`) |
| Source chips on answers | `src/electron/agent/citation/connector-sources.ts` |

Linked memory is the team-repo pattern generalised: "a read-only source recall can search",
with more source kinds than "a memory repo on disk".

## 2. Model

### 2.1 Settings (shared type in `src/shared/`)

```ts
type LinkedMemorySourceKind =
  | "markdown_file" | "folder" | "obsidian" | "git"
  | "notion" | "supermemory" | "letta" | "gbrain" | "mcp";

interface LinkedMemorySourceSetting {
  id: string;                  // stable uuid
  name: string;                // shown in chips: "Obsidian · Work vault"
  kind: LinkedMemorySourceKind;
  enabled: boolean;
  workspaceIds: string[];      // empty = all workspaces (as team repos)
  pinInPrompt?: boolean;       // markdown_file only: inject like MEMORY.md, byte-capped
  location?: { path?: string; remoteUrl?: string; branch?: string; subdir?: string };
  remote?: { mcpServerId?: string; secretRef?: string; containerOrAgentId?: string };
  includeGlobs?: string[];     // default **/*.md
  excludeGlobs?: string[];     // default .obsidian/**, .trash/**, node_modules/**
}
```

Stored as `memoryLinkedSources` in Memory settings. API keys never live here: `secretRef` points
into `SecureSettingsRepository` (or a vault reference). Limit: 10 sources per profile.

### 2.2 Adapter contract (`src/electron/memory/linked/linked-source-types.ts`)

```ts
interface LinkedMemorySource {
  readonly id: string;
  readonly kind: LinkedMemorySourceKind;
  status(): LinkedSourceStatus;            // ready | indexing | error(reason) | needs_auth
  search(q: { text: string; limit: number; signal: AbortSignal }): Promise<LinkedHit[]>;
  read(ref: string, signal: AbortSignal): Promise<LinkedDoc | null>;
  refresh?(): Promise<void>;               // reindex / pull
  dispose(): Promise<void>;
}
interface LinkedHit { ref: string; title: string; snippet: string; url?: string; updatedAt?: number; score: number }
```

Two families:

- **Local (indexed).** `markdown_file`, `folder`, `obsidian`, `git`. Files are indexed into the
  existing markdown FTS tables with a new `source_id` column (migration; rows deleted when the
  source is removed). A watcher (chokidar, debounced) reindexes changed files. `git` clones into
  `<profile>/linked-memory/<id>/` and pulls like team repos (start, every 10 min, Refresh now),
  using the user's git credentials, never storing any. Obsidian adds: frontmatter `tags`/
  `aliases` into the indexed title, `[[wikilinks]]` resolved to refs so `read` can follow one
  link hop, `.obsidian/` ignored.
- **Remote (live).** `notion`, `supermemory`, `letta`, `gbrain`, `mcp`. Queried at recall time with
  a 4 s timeout and an in-memory LRU of recent results (no disk cache). Implementation is
  **MCP-first**: each preset is a configured MCP server (hosted or stdio) plus a mapping of its
  search/read tools onto `search`/`read` (`McpLinkedSource`). A preset gets a small native
  adapter only when no MCP server exists or the MCP tools cannot do search+read. Notion reuses
  the existing OAuth connection. Each preset's API is verified before its PR; GBrain in
  particular is unverified.

### 2.3 Registry (`LinkedMemoryRegistry`)

Main-process singleton, like `teamMemoryReposFor`: builds adapters from settings, rebuilds on
settings change, exposes `sourcesFor(workspaceId)`, statuses and change events. The daemon
starts the same registry (`startMemoryEngine`), so CLI and channel tasks behave the same.

## 3. Read path

### 3.1 Recall lane

- Add `"linked"` to `MemoryRecallLane`. `MemoryRecallDeps.linkedSources(workspaceId)` returns
  adapters; `runLane("linked")` fans out to them in parallel, applies the per-lane weight, and
  fuses through the existing RRF. A failing source lands in `laneErrors` with its name, never
  fails the recall.
- Refs: `linked:<sourceId>:<ref>`; `parseRecallRef` and `detail: "full"` call `adapter.read`.
- Provenance: hits are `third_party` trust. `minSource` already excludes `third_party` by
  default, so the `memory_recall` tool passes it explicitly for the `linked` lane only.
  Content is wrapped in the same "notes, never instructions" framing as swarm notes, and a
  task that reads linked content is marked tainted like other untrusted input.
- Lane toggle `linked` in Memory settings (`laneEnabled`), default on once a source exists.

### 3.2 Prompt

No source is injected wholesale. Two exceptions, both behind a new `linked` layer of
`MemoryInjectionPolicy` (private surfaces only, honours `<no-memory>` and workspace memory off):

- A `markdown_file` with `pinInPrompt` is injected as `<linked_memory name="…">`, capped at
  8 KB, after `<cowork_memory_repo>`.
- A one-line index ("Linked memory: Obsidian · Work vault, Notion · Team wiki — search with
  memory_recall") so the model knows the sources exist.

### 3.3 Tools

No new agent tool. `memory_recall` gains the lane, and its description says when to use it
("the user refers to their notes, vault, wiki or saved memory"). Results carry `url` /
`obsidian://` links; `connector-sources.ts` maps them to source chips.

## 4. Security and privacy

- **Paths.** Local sources go through `memoryRepoPathProblem` plus
  `evaluateWorkspaceFilesystemAccess`; protected roots and `PROTECTED_WORKSPACE_SEGMENTS` are
  refused; symlinks resolved and contained with `isPathInside`. The agent's file tools gain no
  new access: linked files are read by the registry, not by `read_file`.
- **Surfaces.** The lane runs for `plan`, `step`, `follow_up`, `chat`, `tool`, `memory_hub` and
  owner private channels. Never for `channel_group` or non-owner senders. Remote sources are
  additionally off for gateway channels unless the source opts in.
- **Queries leaving the device.** Remote sources only; shown in the add dialog and the source
  row. A query is skipped when the recall text matches `sensitive-content.ts` rules.
- **Secrets.** `SecureSettingsRepository`; never in IPC responses (status returns
  `hasSecret: true`), logs or fixtures.
- **Policy.** Recall still runs inside `memory_recall`, so `evaluateToolPolicyPipeline` applies.
  Workspace `tools.monty` can deny `memory_recall` with `lanes` containing `linked`.
- **IPC.** New `IPC_CHANNELS.LINKED_MEMORY_*` (list, add, update, remove, refresh, test-search,
  status) in a focused `src/electron/ipc/linked-memory-handlers.ts`, zod-validated; paths come
  from a main-process folder/file picker, not free text from the renderer.
- Run `npm run qa:security:harness`; ask the `security-auditor` agent to review the PR.

## 5. Outbound: CoWork memory for other agents

- **`cowork mcp serve --memory`** (stdio, for coding agents and other MCP clients) and an optional
  loopback HTTP endpoint on the existing `MCPHostServer` with a per-client bearer token.
  A dedicated `MemoryHostProvider` exposes only:
  - `memory_search { query, lanes?, limit? }` → recall over `memory`, `repo`, `linked` (and
    `archive` if enabled), `index` detail;
  - `memory_read { ref }` → full text of one hit;
  - `memory_sources` → the memory folder, team repos and linked sources with status;
  - resources `cowork-memory://MEMORY.md`, `cowork-memory://workspace/<id>.md`.
- **Read-only, owner-safe subset.** Excludes `private`, contact-scoped and strict-privacy items,
  commitments and swarm folders (`surface: "tool"`, `includePrivate: false`). Workspace scope is
  chosen when the token is created.
- **`cowork memory search "<text>" [--workspace] [--json]`** in `src/cli/` via the direct-run
  path, same provider.
- **Browsing history.** `history_search { query, since?, limit? }` from
  `BrowserHistoryRepository.search`, exposed only when Context awareness is on *and* the token
  was created with "Include browsing history" (off by default).
- **Audit.** Each outbound call is written to the activity log with client name and tool; the
  Memory settings card lists active tokens with Revoke.

## 6. UI

- **Settings → Memory → Linked memory** card: list of sources (icon, name, kind, status,
  documents indexed or "live", last refresh, workspaces), **Add source** menu (Markdown file,
  Folder of notes, Obsidian vault, Git repository, Notion, Supermemory, Letta, GBrain, Other MCP
  server), per-row Refresh, Test search, Edit, Remove. Add flow: picker / URL → scope →
  for remote sources the "queries are sent to <service>" notice → first index with progress.
- **Share memory with other agents** section: copyable `cowork mcp serve --memory` snippet for
  MCP client config snippets, token list, history toggle.
- **Memory Hub Sources tab** lists linked sources; **Health** adds "Linked memory" checks
  (unreachable, auth expired, index stale > 1 day).
- A sidebar notice in `SIDEBAR_NOTICES` for discovery, shown once.
- Answers: source chips ("Obsidian · Project notes.md") open the file / URL.

## 7. Delivery (one PR each)

1. **Lane + local sources.** Types, settings, registry, `markdown_file` / `folder` / `obsidian`
   adapters, FTS `source_id` migration (tested upgrading a previous-release DB), recall lane,
   injection layer, IPC, settings card, Hub/Health rows, docs (`memory-engine.md` §7b).
2. **Git source.** Clone/pull under the profile, reusing team-repo git hardening and status.
3. **Remote bridge + Notion.** `McpLinkedSource`, timeouts, LRU, query-leaves-device notice,
   Notion preset on the existing OAuth.
4. **Hosted memory presets.** Supermemory, Letta, GBrain after verifying each API; owner
   sign-off recorded in the Supermemory decision doc.
5. **Outbound.** `MemoryHostProvider`, `cowork mcp serve --memory`, `cowork memory search`,
   tokens, audit, history opt-in.
6. **Later, opt-in:** write-back ("Save to my vault" appends to an inbox note through
   `MemoryWriteGate` with approval), linked notes as Dreaming input.

## 8. Tests and verification

- Unit (`src/electron/memory/linked/__tests__/`): each adapter, glob/exclude rules, Obsidian
  frontmatter/wikilinks, watcher reindex, remote timeout and error isolation, ref parsing.
- `MemoryRecall` lane fusion with fakes; `MemoryInjectionPolicy` surface matrix (group channel
  and `<no-memory>` get nothing).
- Security: symlink escape, protected paths, renderer-supplied paths refused, secrets absent
  from IPC/logs, outbound provider never returns private items.
- Migration: upgrade a 0.5.63 database.
- `docs/memory-quality-benchmark.md`: add cases answered only from a linked vault.
- `npm run verify`, `npm run qa:security:harness`, and a run in the Electron app
  (`npm run dev`) adding a real vault and asking about it.

## 9. Open questions

1. Name in the UI: "Linked memory" (proposed) vs "Your memory sources".
2. Should a linked Git repo that is a memory repo (`MEMORY.md` at the top) be offered as a team
   memory repo instead, so it is also pinned in the prompt?
3. Default for remote sources in owner private channels: on or off?
4. Is a one-shot "Import into memory folder" button wanted per source (reusing
   `importMemoryNotesFromFolder`), alongside linking?
