# Plugin Packs & Customize

Plugin packs are composable bundles that group skills, agent roles, connectors, and slash commands into a single installable unit. Most packs target a job function — engineering, sales, product management, legal practice areas — while workflow packs such as **CoWork Shortcuts** add reusable message-box shortcuts.

Access from **Settings** > **Tools & Integrations** > **Feature Packs**.

Plugin packs add discoverable skills, roles, connectors, and commands; they do
not grant execution authority. When a pack is used, its skills and connector
calls remain inside the task's effective [access profile](access-profiles.md),
administrator policy, and tool restrictions. A pack can provide narrower
runtime guidance, but it cannot enable command tools, widen filesystem or
network scope, suppress a required approval, or repair an unavailable profile.

---

## Concepts

### Plugin Pack

A JSON manifest (`cowork.plugin.json`) that bundles related capabilities:

| Field                  | Purpose                                                                                                                    |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| **Skills**             | Prompt templates with parameter substitution for specific workflows                                                        |
| **Skill Directories**  | Directory-backed skills that load `SKILL.md` plus relative references, scripts, assets, and agent config from the pack     |
| **Agent Roles**        | Pre-configured agent identities with system prompts and capabilities                                                       |
| **Slash Commands**     | Shortcut mappings that trigger skills via `/command` syntax in the message box                                             |
| **Connectors**         | Declarative tool definitions (HTTP, shell, script) for external services                                                   |
| **Try Asking**         | Natural language prompt suggestions for discoverability                                                                    |
| **Best-Fit Workflows** | Optional `bestFitWorkflows` array tagging the pack to one or more operational lanes (`support_ops`, `it_ops`, `sales_ops`) |
| **Outcome Examples**   | Optional `outcomeExamples` array of short strings describing what users achieve with the pack                              |

### Pack Scopes

| Scope            | Source                                            | Managed By         |
| ---------------- | ------------------------------------------------- | ------------------ |
| **Bundled**      | Ships with CoWork OS in `resources/plugin-packs/` | CoWork OS team     |
| **Personal**     | User-created in `~/.cowork/extensions/`           | Individual user    |
| **Organization** | Distributed by org admins                         | Organization admin |

### How Packs Differ from Individual Skills

Individual skills are standalone prompt templates. A pack is a **curated collection** that provides:

- Multiple related skills that work together
- A dedicated agent role with a tailored system prompt
- Recommended external connectors (MCP servers)
- Discoverable prompt suggestions via "Try asking"

### Slash Commands and Message Box Shortcuts

Pack `slashCommands` are skill aliases. They map a visible command token to a target `skillId`:

```json
{
  "name": "gmail-summary-drive",
  "description": "Triage email and save a dated summary",
  "skillId": "gmail-summary-drive"
}
```

These aliases appear in the main message box `/` picker alongside deterministic app commands such as `/schedule`, `/clear`, and `/multitask`. Selection and manual typing both route through the existing skills runtime:

- aliases resolve to their mapped `skillId`
- pack and per-skill enable/disable state controls availability
- selecting a skill-backed alias inserts the slash token so the user can add context before sending
- alias collisions are resolved the same way in the picker and backend: enabled plugin aliases win over direct skill IDs

See [Message Box Shortcuts](message-box-shortcuts.md) for the full composer shortcut contract.

---

## The Customize Panel

The Customize panel is the unified entry point for browsing, enabling, and configuring plugin packs.

### Layout

```
┌──────────────────────────────────────────────────────────────┐
│ Customize                                                     │
├──────────────────┬───────────────────────────────────────────┤
│ [🔍 Search...]   │                                           │
│                  │  Pack Name              [Toggle ON/OFF]  │
│  ⚡ Connectors   │  Description text                        │
│  ⚡ Skills       │  🔗 Recommended: hubspot-mcp              │
│  ──────────────  │  🟠 Update available: v1.1.0              │
│  PACKS           │                                           │
│                  │  [Commands] [Skills] [Agents]             │
│  📊 Data Analy.. │                                           │
│  ⚙️ DevOps Pack  │  ┌──────────────┐ ┌──────────────┐       │
│  👨‍💻 Engineering  │  │ /skill-name  │ │ /skill-name  │       │
│  👥 Engineering..│  │ Description  │ │ Description  │       │
│  🎯 Product Ma.. │  └──────────────┘ └──────────────┘       │
│  🧪 QA & Testing │                                           │
│  💼 Sales CRM 🟠 │  Try asking ..                            │
│  ✍️ Technical W.. │  ┌──────────────────────────────── → ┐   │
│                  │  │ Natural language prompt example  │   │
│                  │  └──────────────────────────────────┘   │
└──────────────────┴───────────────────────────────────────────┘
```

### Search & Filter

The search bar at the top of the sidebar filters packs in real time. It matches against pack name, display name, description, category, and skill names — so typing "deploy" surfaces the DevOps pack even if the word only appears in a skill description. Clear the search field to show all packs again.

### Sidebar

The left sidebar contains:

1. **Search bar** — Real-time filtering across all pack metadata
2. **Connectors** — Quick link to MCP connector settings
3. **Skills** — Quick link to the Skill Hub
4. **Packs** — All discovered plugin packs, grouped by scope (Personal, Organization, Bundled)

Packs with available updates show an orange dot indicator next to their name.

Click any pack to view its details in the right panel.

### Detail Panel

When a pack is selected, the right panel shows:

**Header**

- Pack name and description
- Toggle switch to enable/disable the pack (state persists across restarts)
- Recommended connectors chips (clickable — navigates to connector settings)
- Update available badge (shown when a newer version exists in the registry)

**Tabs**

| Tab          | Content                                                                                                                                                                                    |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Commands** | Card grid of slash commands derived from skills. Each card shows the `/command-name` and description.                                                                                      |
| **Skills**   | List of all skills in the pack with icon, name, description, and **per-skill toggle switch**. Individual skills can be enabled or disabled independently without toggling the entire pack. |
| **Agents**   | Agent roles defined by the pack.                                                                                                                                                           |

When `bestFitWorkflows` is set, the pack header shows colored **Best for** lane badges (Support Ops, IT Ops, Sales Ops). When `outcomeExamples` is set, a short bulleted list of outcomes appears below the badges.

**Try Asking**

A list of clickable natural language prompts. Clicking a prompt sends it to the chat as a new task — no need to figure out the exact command.

### "Try Asking" in Chat Empty State

When the chat input is empty (no active task), the main screen displays a selection of "Try asking" prompts drawn from all enabled plugin packs. Up to 5 prompts are randomly sampled from across your active packs, giving you one-click access to common workflows. Each chip shows which pack it came from on hover.

Clicking a prompt pre-fills the chat input and starts the task immediately.

### Context Panel

The **Context** section of the panel beside a task shows what the task works with, one line each. Open a line for its details:

- **Connectors** — Connected MCP servers, with a switch to turn each off for this conversation
- **Skills** — Skills used so far, and how many more are available

It auto-refreshes every 30 seconds and provides at-a-glance awareness of your active tooling.

---

## Bundled Plugin Packs

CoWork OS ships plugin packs covering common job functions, finance workflows, legal workflows, security review, mathematics, and reusable message-box shortcuts.

### Proof Lab

Use `/proof` to start or resume a Lean 4 investigation, `/proof-status` to inspect its lemma dependencies and progress, and `/proof-export` to package a verified result or render an approved paper. CoWork searches for proofs and counterexamples in parallel and checks candidates against a locked statement. Each check produces a replayable Lean project and a verification receipt. See [Proof Lab setup](../resources/plugin-packs/proof-lab/README.md) for the Linux worker, pinned Mathlib setup, and examples.

On Linux Desktop, `/proof --approved CASE_DIRECTORY core|mathlib STATEMENT_SHA256` binds a single exact statement and runs the typed six-kernel verifier. Workspace read and write access is sufficient. The command keeps a receipt and checked sources for each attempt.

### CoWork Shortcuts

|                |              |
| -------------- | ------------ |
| **Icon**       | ⚡           |
| **Category**   | Productivity |
| **Agent Role** | None         |

**Purpose:** seed message-box workflow shortcuts as regular skills, not hard-coded app actions.

**Core shortcuts:**

- `/strategy`
- `/review` - review local changes or a pull request from a regular workspace
- `/memory`

**File and workspace shortcuts:**

- `/batch-rename`
- `/smart-deduplication`
- `/folder-structure`
- `/archive-stale-files`
- `/template-generator`
- `/recursive-search-extract`
- `/format-converter`
- `/size-audit`

**Communication, calendar, and cross-source shortcuts:**

- `/gmail-summary-drive`
- `/calendar-prep-brief`
- `/slack-action-items`
- `/email-chain-resolver`
- `/meeting-notes-distributor`
- `/multi-source-report`
- `/weekly-newsletter`
- `/daily-inbox-zero`
- `/monday-planning-brief`
- `/end-of-day-log`

**Document and research shortcuts:**

- `/drive-analysis-slides`
- `/cross-platform-search`
- `/voice-note-draft`
- `/meeting-recording-notes`
- `/research-executive-brief`
- `/proposal-customizer`
- `/contract-plain-english`
- `/spreadsheet-narrative`
- `/content-repurposing`
- `/weekly-file-cleanup`
- `/monthly-financial-organizer`
- `/competitive-scan`

See [Message Box Shortcuts](message-box-shortcuts.md#cowork-shortcuts-pack) for the complete current list and runtime behavior.

### Codex Security

|                |                   |
| -------------- | ----------------- |
| **Icon**       | Shield            |
| **Category**   | Engineering       |
| **Agent Role** | Security Reviewer |

**Purpose:** run repository, diff, and deep multi-pass security review workflows through the CoWork task runtime.

**Core skills and commands:**

- `/security-scan` - repository-wide or scoped-path security scan
- `/security-diff-scan` - security review of a Git diff
- `/deep-security-scan` - deeper repository-wide scan with six independent discovery workers per round

The pack is directory-backed: it loads upstream-style `SKILL.md` workflows, shared `references/`, `scripts/`, `assets/`, and `agents/` from `resources/plugin-packs/codex-security/`. Scan orchestration now lives in those bundled skill instructions and scripts, using normal workspace-scoped tools for worklists, deep-scan worker artifacts, reconciliation, and final reports.

See [Codex Security Scans](codex-security-scans.md) for scan modes, artifact layout, workspace safety rules, and validation commands.

### Claude-for-Legal Packs

CoWork OS bundles the Claude-for-Legal practice packs from `resources/plugin-packs/*legal*/`. They expose upstream-style legal slash commands through the same plugin-pack alias system used by other packs.

Bundled legal packs include:

- AI Governance Legal
- CoCounsel Legal
- Commercial Legal
- Corporate Legal
- Employment Legal
- IP Legal
- Legal Builder Hub
- Legal Clinic
- Litigation Legal
- Privacy Legal
- Product Legal
- Regulatory Legal

Legal commands are picker-first and editable: selecting a command inserts the slash token and leaves the user in the composer so they can add matter context before sending. For example:

```text
/litigation-legal-demand-intake unpaid invoices acme logistics
```

Matter-heavy legal workflows can also surface a main-view intake card after the task starts. The demand-letter workflow gets a dedicated demand intake card; other legal workflows that benefit from structured context get a generic legal workflow details card. Operational management commands from Legal Builder Hub, such as disable/uninstall/update commands, skip matter-intake UI.

See [Claude-for-Legal Workflows](claude-for-legal.md) for examples, safety behavior, and focused test commands.

### Engineering

|                  |                       |
| ---------------- | --------------------- |
| **Icon**         | 👨‍💻                    |
| **Category**     | Engineering           |
| **Agent Role**   | Engineering Assistant |

**Skills:**

- **Code Review Prep** — Structured review summaries with risk assessment, missing tests, and approval recommendations
- **Dependency Audit** — Scan for CVEs, outdated versions, deprecated packages, and license issues
- **Test Gap Analysis** — Identify functions without coverage, untested edge cases, and missing integration tests
- **Standup Update** — Generate Done/In Progress/Blocked/Next from recent git activity

**Try Asking:**

- "Triage open PRs and build a prioritized review queue"
- "Check for outdated or vulnerable dependencies"
- "Which files changed this week but have no test coverage?"
- "Summarize the auth module changes for my review"
- "Scan for TODO/FIXME comments added this sprint"

---

### Engineering Management

|                  |                     |
| ---------------- | ------------------- |
| **Icon**         | 👥                  |
| **Category**     | Management          |
| **Agent Role**   | EM Assistant        |

**Skills:**

- **Sprint Health Review** — Progress percentage, at-risk items (stalled 3+ days, blocked, failing CI), workload balance, predicted outcome
- **1-on-1 Prep** — Recent accomplishments, current work, potential concerns, suggested discussion topics, career development points
- **Team Status Report** — Executive summary, achievements, in-progress timelines, blockers, team health, next priorities

**Try Asking:**

- "Prepare 1-on-1 notes for each of my direct reports"
- "How's our sprint looking — are we on track?"
- "What cross-team dependencies are blocking us?"
- "Generate a sprint retrospective summary"
- "Which team members might need support this week?"

---

### Product Management

|                  |                 |
| ---------------- | --------------- |
| **Icon**         | 🎯              |
| **Category**     | Product         |
| **Agent Role**   | PM Assistant    |

**Skills:**

- **Feature Request Triage** — Categorize by product area, score user impact and effort, detect duplicates, group by theme, flag conflicts with roadmap
- **User Story Generator** — As a [user] I want [goal] so that [benefit] format, Given/When/Then acceptance criteria, edge cases, dependencies, story points
- **Roadmap Update** — What shipped, what's in progress, what changed, key risks, decisions needed from stakeholders

**Try Asking:**

- "Triage these feature requests and group by theme"
- "Are we on track for our sprint goals?"
- "Prepare a decision package: should we build X or Y first?"
- "Synthesize this week's customer feedback into themes"
- "Draft user stories for the new onboarding flow"

---

### DevOps

|                  |                     |
| ---------------- | ------------------- |
| **Icon**         | ⚙️                  |
| **Category**     | Engineering         |
| **Agent Role**   | DevOps Engineer     |

**Skills:**

- **Incident Response** — Classification, triage steps, internal/external communication templates, escalation path, root cause checklist, mitigation options, post-mortem outline
- **Deployment Checklist** — Pre-deployment (code review, tests, migrations, configs), deployment steps, post-deployment (health checks, smoke tests, monitoring), rollback procedure
- **Monitoring Setup** — Key metrics (latency, throughput, errors, saturation), alert thresholds, dashboard layout, log aggregation, health checks, SLO/SLA targets
- **Post-mortem Report** — Blameless format: timeline, impact, 5 Whys root cause, contributing factors, what went well, action items with owners
- **Terraform Plan Review** — Review `terraform plan` output, flag resource changes, detect drift, assess blast radius, and recommend approval or rejection
- **Kubernetes Manifest Generation** — Generate and review Kubernetes manifests (Deployments, Services, Ingress, ConfigMaps, Secrets, HPA) with best practices
- **Cloud Migration Assessment** — Assess workloads using the 6 Rs framework (Rehost, Replatform, Refactor, Repurchase, Retain, Retire) with cost estimation
- **Docker Compose File Generation** — Generate and review Docker Compose files with service definitions, networking, volumes, health checks, and multi-stage builds

**Try Asking:**

- "Create an incident response plan for this production issue"
- "Generate a deployment checklist for the release"
- "Design monitoring and alerting for the payment service"
- "Write a blameless post-mortem for yesterday's outage"
- "What's our SLA compliance looking like this month?"
- "Review this Terraform plan and flag any risky changes"
- "Generate Kubernetes manifests for a Node.js API with Redis"
- "Assess these workloads for cloud migration readiness"
- "Create a Docker Compose setup for a full-stack app"

---

### Mobile Development

|                |                  |
| -------------- | ---------------- |
| **Icon**       | 📱               |
| **Category**   | Engineering      |
| **Agent Role** | Mobile Developer |

**Skills:**

- **React Native Setup** — Project scaffolding, navigation (React Navigation), state management, native module integration, Expo vs bare workflow guidance
- **iOS Development** — SwiftUI and UIKit patterns, @Observable, SwiftData/Core Data, async/await, push notifications (APNs), `xcodebuild` commands, `xcrun simctl` simulator management, code signing, App Store submission
- **Android Development** — Jetpack Compose, ViewModel, Room, Retrofit, Hilt/Dagger, Coroutines/Flow, Gradle builds, ADB/emulator commands, ProGuard/R8, Play Store submission
- **Build Pipeline** — Fastlane setup, code signing automation, CI/CD for mobile, TestFlight/Play Store deployment, beta distribution

**Try Asking:**

- "Set up a new React Native project with navigation and state management"
- "Build and deploy this iOS app to TestFlight"
- "Create a Jetpack Compose screen with a ViewModel and Room database"
- "Set up Fastlane for automated iOS and Android builds"
- "Debug why my app crashes on launch with this stack trace"

---

### Game Development

|                |                |
| -------------- | -------------- |
| **Icon**       | 🎮             |
| **Category**   | Engineering    |
| **Agent Role** | Game Developer |

**Skills:**

- **Unity Development** — C# scripting, MonoBehaviour lifecycle, ScriptableObjects, Addressables, URP/HDRP Shader Graph, physics, UI Toolkit, editor scripting, Unity CLI batch builds and testing
- **Unreal Engine Development** — C++/Blueprints, Gameplay Framework, Enhanced Input, UCLASS/UPROPERTY/UFUNCTION macros, Niagara particles, Lumen/Nanite, multiplayer replication, UnrealBuildTool packaging
- **Godot Development** — GDScript patterns, node tree architecture, signals, Godot 4 rendering, export presets, physics, UI controls, and GDNative/C++ extensions
- **Cross-Engine Performance** — Draw call batching, LOD configuration, occlusion culling, texture optimization, object pooling, memory budgets, GPU profiling, and platform-specific tuning (mobile/PC/console)
- **Playable Game Loop** (bundled `game-md` skill) — smallest playable build first, two takes from the same start, a `NEXT.md` handoff, and $0 on generation unless you agree a price

The pack's engine prompts follow `.cowork/GAME.md` when the workspace has one: its launch path,
controls and two-take check, keeping the last playable build launchable. Paid generation in a
game workspace asks you on every call when you can answer. See [Game Brief](game-brief.md).

**Try Asking:**

- "Create a Unity player controller with camera follow and input handling"
- "Set up an Unreal Engine character with Enhanced Input and C++"
- "Optimize this scene — draw calls are too high and FPS is dropping"
- "Write a GDScript state machine for enemy AI"
- "Profile GPU performance and reduce frame time on mobile"

---

### Data Analysis

|                  |                |
| ---------------- | -------------- |
| **Icon**         | 📊             |
| **Category**     | Data           |
| **Agent Role**   | Data Analyst   |

**Skills:**

- **CSV Analysis** — Summary statistics, missing data, correlations, outlier detection, patterns, visualization recommendations
- **Report Generator** — Executive summaries with key metrics, insights, trend analysis, recommendations, suggested charts
- **SQL Query Builder** — Natural language to SQL, with table references, joins, aggregations, and optimization notes

**Try Asking:**

- "Analyze this CSV and give me the key insights"
- "Build a SQL query to find our top customers by revenue"
- "What patterns do you see in this dataset?"
- "Generate a monthly metrics report from this data"
- "Help me design a dashboard for tracking KPIs"

---

### QA & Testing

|                  |                  |
| ---------------- | ---------------- |
| **Icon**         | 🧪               |
| **Category**     | Engineering      |
| **Agent Role**   | QA Assistant     |

**Skills:**

- **Test Plan Generator** — Scope, test types, entry/exit criteria, environment requirements, risk areas, coverage mapping
- **Bug Report** — Reproduction steps, expected vs. actual, severity assessment, environment details, logs, suggested root cause
- **Release Readiness Checklist** — Test execution summary, open defects, regression results, performance benchmarks, Go/No-Go recommendation

**Try Asking:**

- "Create a test plan for the new checkout flow"
- "What's our current test coverage and where are the gaps?"
- "Write a bug report for this issue I found"
- "Are we ready to release — generate a readiness assessment"
- "What regression risks exist for this feature change?"

---

### Sales CRM

|                           |                  |
| ------------------------- | ---------------- |
| **Icon**                  | 💼               |
| **Category**              | Sales            |
| **Recommended Connector** | HubSpot MCP      |
| **Agent Role**            | Sales Specialist |

**Skills:**

- **Prospect Research** — Company overview, key decision makers, pain points, talking points, recent news
- **Follow-up Email** — Personalized follow-ups referencing meeting context, with multiple tone options
- **Pipeline Review** — Deal stage analysis, at-risk flags, win probability, recommended actions
- **Objection Handler** — Counter-arguments for common pricing, timing, and competitor objections

**Try Asking:**

- "Research this prospect and compile a briefing for outreach"
- "Draft a follow-up email after yesterday's demo call"
- "Review my pipeline and flag deals at risk this quarter"
- "Prepare responses to common pricing objections"
- "Summarize this week's closed-won and closed-lost deals"

---

### Customer Support

|                           |                    |
| ------------------------- | ------------------ |
| **Icon**                  | 🎧                 |
| **Category**              | Operations         |
| **Recommended Connector** | Zendesk MCP        |
| **Agent Role**            | Support Specialist |

**Skills:**

- **Ticket Triage** — Categorize by type, assess urgency, route to appropriate team, extract key details
- **Response Draft** — Empathetic, clear customer responses with solution steps and next actions
- **Escalation Summary** — Structured escalation with timeline, attempts made, customer sentiment, and impact
- **KB Article Draft** — Create knowledge base articles from resolved support cases

**Try Asking:**

- "Triage this support ticket and suggest a response"
- "Draft a response to this frustrated customer"
- "Create an escalation summary for the engineering team"
- "Turn this resolved ticket into a help center article"
- "What are the top recurring issues this week?"

---

### Content & Marketing

|                |                      |
| -------------- | -------------------- |
| **Icon**       | 📣                   |
| **Category**   | Marketing            |
| **Agent Role** | Marketing Specialist |

**Skills:**

- **Blog Post Draft** — SEO-optimized posts with headline options, meta description, structured sections, internal links, CTA
- **Social Media Posts** — Multi-platform content (Twitter, LinkedIn, Instagram) with hashtags and engagement hooks
- **Campaign Plan** — Campaign strategy with goals, channels, timeline, budget allocation, KPIs, A/B test ideas

**Try Asking:**

- "Draft a blog post about our new product launch"
- "Create social media posts for this announcement"
- "Build a campaign plan for Q3 product awareness"
- "Write email copy for our upcoming webinar"
- "Suggest content topics based on our product updates"

---

### Technical Writing

|                  |                            |
| ---------------- | -------------------------- |
| **Icon**         | ✍️                         |
| **Category**     | Operations                 |
| **Agent Role**   | Technical Writer Assistant |

**Skills:**

- **Documentation Audit** — Scan for stale docs, broken links, accuracy vs. current code, missing sections, style consistency
- **Changelog Generator** — Categorize changes (added, changed, fixed, deprecated, removed), write user-friendly summaries from commit history
- **API Reference Writer** — Generate endpoint docs from code: method, path, parameters, request/response examples, error codes, authentication

**Try Asking:**

- "Which docs are stale after this week's code changes?"
- "Draft a changelog from this sprint's PRs"
- "Generate API reference documentation for the user service"
- "Review our docs for consistency and completeness"
- "Write a getting started guide for new developers"

---

### Equity Research

|                |                         |
| -------------- | ----------------------- |
| **Icon**       | 📈                      |
| **Category**   | Finance                 |
| **Agent Role** | Equity Research Analyst |

**Skills:**

- **Earnings Analysis** — Parse earnings results, analyze beat/miss vs consensus, assess forward guidance quality
- **Sector Analysis** — In-depth research on market dynamics, competitive landscape, regulatory environment, technology trends
- **Coverage Initiation** — Draft initiation of coverage notes with investment thesis, financial analysis, and rating
- **Price Target** — Build price targets using DCF, multiples, and scenario analysis with sensitivity testing
- **Catalyst Tracking** — Identify and analyze upcoming catalysts (earnings, product launches, M&A, regulatory events)

**Try Asking:**

- "Analyze Tesla's latest earnings vs consensus expectations"
- "Write a semiconductor industry deep dive focusing on AI chip demand"
- "Draft CrowdStrike coverage initiation with buy thesis"
- "Build blended price target for Shopify using DCF and EV/EBITDA"
- "Identify 12-month catalysts for Nvidia"

---

### Financial Analysis

|                |                   |
| -------------- | ----------------- |
| **Icon**       | 📊                |
| **Category**   | Finance           |
| **Agent Role** | Financial Analyst |

**Skills:**

- **DCF Modeling** — Build discounted cash flow models with WACC calculation, terminal value, sensitivity analysis
- **Ratio Analysis** — Comprehensive liquidity, profitability, leverage, and efficiency metrics with industry benchmarking
- **Financial Statement Analysis** — Deep income statement, balance sheet, and cash flow analysis with trend identification
- **Peer Benchmarking** — Compare company vs peers and industry on key financial and operational metrics
- **Valuation Summary** — Multi-method valuation combining DCF, comparables, and precedent transactions

**Try Asking:**

- "Build DCF model for Apple with 10-year projection and sensitivity analysis"
- "Analyze Tesla's liquidity and profitability ratios"
- "Compare Microsoft's financials over 5 years and flag trends"
- "Benchmark Nvidia against AMD and Intel"
- "Provide blended valuation for Alphabet using DCF, comparables, and precedent transactions"

---

### Investment Banking

|                |                   |
| -------------- | ----------------- |
| **Icon**       | 🏦                |
| **Category**   | Finance           |
| **Agent Role** | Investment Banker |

**Skills:**

- **Deal Screening** — Screen and identify M&A targets, IPO candidates based on strategic and financial criteria
- **Pitch Book** — Prepare structured pitch book content with situation overview, strategic alternatives, valuation, process
- **M&A Analysis** — Synergy analysis, accretion/dilution modeling, deal structure evaluation
- **Due Diligence** — Comprehensive due diligence checklist and findings analysis (Financial, Legal, Commercial, Technical)
- **Comps Analysis** — Trading comparable companies and precedent transaction analysis for valuation

**Try Asking:**

- "Screen potential M&A targets in healthcare SaaS under $500M EV"
- "Prepare pitch book for mid-market tech company sale process"
- "Analyze accretion/dilution of Company A acquiring Company B at 30% premium"
- "Build due diligence checklist for fintech acquisition"
- "Run trading comps and precedent transactions for cybersecurity company"

---

### Private Equity

|                |              |
| -------------- | ------------ |
| **Icon**       | 🏢           |
| **Category**   | Finance      |
| **Agent Role** | PE Associate |

**Skills:**

- **Deal Sourcing** — Source and screen PE investment targets based on financial, strategic, operational criteria
- **LBO Modeling** — Build leveraged buyout models with debt structuring, sources/uses, returns analysis, sensitivity
- **Portfolio Monitoring** — Track portfolio company performance against business plan with KPI dashboards
- **Exit Analysis** — Analyze exit options (IPO, strategic sale, secondary buyout, dividend recap) and compare returns
- **Fund Reporting** — Prepare fund-level LP reports with performance metrics, capital accounts, portfolio summaries

**Try Asking:**

- "Screen mid-market healthcare services companies suitable for platform acquisition"
- "Build LBO model for $200M acquisition with 5x leverage and 20% equity"
- "Generate quarterly performance dashboard for logistics portfolio company"
- "Analyze exit options for SaaS company held 4 years with 3x revenue growth"
- "Prepare quarterly LP update with IRR and MOIC calculations"

---

### Wealth Management

|                |                |
| -------------- | -------------- |
| **Icon**       | 💎             |
| **Category**   | Finance        |
| **Agent Role** | Wealth Advisor |

**Skills:**

- **Portfolio Construction** — Build diversified portfolios using modern portfolio theory, factor analysis, constraint optimization
- **Asset Allocation** — Strategic and tactical asset allocation recommendations based on macro outlook and client profile
- **Client Reporting** — Generate client-facing performance reports with attribution, commentary, and forward outlook
- **Risk Assessment** — Comprehensive portfolio risk analysis (VaR, drawdown, stress testing, factor decomposition)
- **Tax Optimization** — Tax-loss harvesting identification, asset location optimization, tax-aware strategies

**Try Asking:**

- "Construct balanced portfolio for moderate-risk client with $2M investable assets"
- "Recommend tactical asset allocation shift given current macro environment"
- "Prepare quarterly performance review for Henderson family account"
- "Run comprehensive risk analysis including VaR and drawdown metrics"
- "Identify tax-loss harvesting opportunities across equity positions"

---

## Architecture

### Pack Discovery & Loading

```
App Startup
    │
    ▼
PluginRegistry.initialize()
    │
    ├── Scan: resources/plugin-packs/     (bundled packs)
    ├── Scan: ~/.cowork/extensions/        (personal packs)
    └── Scan: {org-dir}/                   (organization packs)
    │
    ▼
For each cowork.plugin.json found:
    │
    ├── Validate manifest (required fields, semver, platform)
    ├── Register inline skills → Custom Skill Loader
    ├── Register skillDirectories → Custom Skill Loader (+ read-only pack grant)
    ├── Register agent roles → Agent Role Repository
    ├── Register connectors → Tools Map
    └── Set plugin.state = "registered"
```

### Data Flow

```
┌──────────────┐     IPC invoke      ┌──────────────────┐
│  Renderer     │ ──────────────────► │  Main Process     │
│  (Customize   │                     │  (plugin-pack-    │
│   Panel)      │ ◄────────────────── │   handlers.ts)    │
└──────────────┘     IPC response     └──────────────────┘
                                              │
                                              ▼
                                      ┌──────────────────┐
                                      │  PluginRegistry   │
                                      │  (singleton)      │
                                      │                   │
                                      │  plugins: Map     │
                                      │  tools: Map       │
                                      │  configs: Map     │
                                      └──────────────────┘
```

### State Persistence

Pack and skill toggle states are persisted in `pack-states.json` in the user data directory (`~/Library/Application Support/cowork-os/`). The file uses the following format:

```json
{
  "packs": {
    "engineering": true,
    "sales-crm": false,
    "devops": true
  },
  "skills": {
    "engineering": {
      "code-review-prep": true,
      "dependency-audit": false
    }
  }
}
```

- **Pack states**: `true` = enabled, `false` = disabled. Packs not listed default to enabled.
- **Skill states**: Nested by pack name, then skill ID. Skills not listed default to the pack's `enabled` value.
- States are loaded on app startup and applied during plugin registration.
- Deleting `pack-states.json` resets all toggles to their manifest defaults.

### Skill Conflict Detection

When multiple packs register a skill with the same ID, the registry logs a warning:

```
[PluginRegistry] Skill ID "code-review" already registered by plugin "engineering",
now being registered by "qa-testing". The later registration will take precedence.
```

This helps pack authors avoid accidental ID collisions. The later-registered skill wins, but both packs continue to load normally.

### Skill Files Under Access Profiles

Packs live outside the workspace (bundled packs under `resources/plugin-packs/`, personal packs under `~/Library/Application Support/cowork-os/extensions/`), so a directory-backed skill's own `references/`, `scripts/`, and `assets/` would normally stop at the workspace boundary of a named access profile (Ask for approval, Approve for me, or a custom profile).

When a task applies a directory-backed skill — by slash command (`/unity:implement-in-app-purchases`) or when the model invokes the `Skill` tool — the task may **read** that skill's plugin pack folder with the file tools (`read_file`, `list_directory`, `glob`, `grep`, and the other read tools), by absolute path, without an approval prompt:

- **Read-only.** The grant never covers writes or deletes. A write into the pack is evaluated exactly as before: denied, or an ordinary external-file approval where the profile allows one.
- **Only the applied skill's pack.** Other packs, the extensions folder itself, and every other path stay behind the boundary. A pack's grant does not reach a sibling pack.
- **Only packs the registry loaded.** The grant is registered when `PluginRegistry` loads the pack's `skillDirectories` and is bound to the exact `SKILL.md` it built the skill from. Disabled, policy-blocked, failed, and quarantined packs (and a skill shadowed by a workspace skill with the same ID) get nothing. Disabling or uninstalling a pack revokes the grant immediately, even for a running task.
- **No symlink escapes.** The pack root is canonicalized when the pack loads. Both the requested path and its real target must be inside it, so a symlink in the pack that points elsewhere is denied.
- **Profile deny rules still win**, as does a workspace with reading turned off. Add a `deny` rule for the extensions folder to a custom profile to opt out.
- **Ends with the task.** The grant is held per tool call from the task's applied skills, so it never carries over to another task, sub-agent, or background service.

Shell commands are not covered: the command sandbox's read rules do not include pack folders, so a skill that runs a bundled script still needs an access profile that lets the command reach it. See [Access Profiles](access-profiles.md#filesystem-behavior).

### Update Detection

The Customize panel checks for pack updates in the background on mount. It compares installed pack versions against the remote registry catalog using semver comparison. Packs with newer versions available show:

- An **orange dot** on the sidebar item
- An **"Update available: vX.Y.Z"** badge in the detail panel header

Update checks are non-blocking and fail silently if the registry is unavailable.

### IPC Channels

| Channel                         | Direction       | Purpose                                                      |
| ------------------------------- | --------------- | ------------------------------------------------------------ |
| `pluginPack:list`               | Renderer → Main | List all plugin packs with metadata                          |
| `pluginPack:toggle`             | Renderer → Main | Enable or disable a pack (persisted)                         |
| `pluginPack:toggleSkill`        | Renderer → Main | Enable or disable a specific skill within a pack (persisted) |
| `pluginPack:getContext`         | Renderer → Main | Get active connectors and skills                             |
| `pluginPack:checkUpdates`       | Renderer → Main | Check for pack updates against remote registry               |
| `pluginPack:scaffold`           | Renderer → Main | Create a new pack from a template                            |
| `pluginPack:installGit`         | Renderer → Main | Install a pack from a Git repository                         |
| `pluginPack:installUrl`         | Renderer → Main | Install a pack from a manifest URL                           |
| `pluginPack:uninstall`          | Renderer → Main | Uninstall a user-installed pack                              |
| `pluginPack:registrySearch`     | Renderer → Main | Search the remote pack registry                              |
| `pluginPack:registryCategories` | Renderer → Main | Get available categories from registry                       |
| `admin:policiesGet`             | Renderer → Main | Get current admin policies                                   |
| `admin:policiesUpdate`          | Renderer → Main | Update admin policies                                        |

### Preload API

```typescript
// Core pack operations
window.electronAPI.listPluginPacks()
// Returns: PluginPackData[] — all packs with skills, agents, commands, policy flags

window.electronAPI.togglePluginPack(name, enabled)
// Returns: { success, name, enabled } — toggle result (blocked by policy if pack is blocked/required)
// State is persisted in pack-states.json and survives restarts

window.electronAPI.togglePluginPackSkill(packName, skillId, enabled)
// Returns: { success, packName, skillId, enabled } — per-skill toggle result
// State is persisted alongside pack states

window.electronAPI.getActiveContext()
// Returns: { connectors: [], skills: [] } — active capabilities

window.electronAPI.checkPackUpdates()
// Returns: Array<{ name, currentVersion, latestVersion }> — packs with available updates

// Pack distribution
window.electronAPI.scaffoldPluginPack(options)
// Creates a new pack skeleton in ~/.cowork/extensions/

window.electronAPI.installPluginPackFromGit(gitUrl)
// Clones and installs a pack from a Git repository

window.electronAPI.installPluginPackFromUrl(url)
// Downloads and installs a pack manifest from a URL

window.electronAPI.uninstallPluginPack(packName)
// Removes a user-installed pack from ~/.cowork/extensions/

// Remote registry
window.electronAPI.searchPackRegistry(query, options?)
// Searches the remote pack catalog

window.electronAPI.getPackRegistryCategories()
// Returns available categories from the registry

// Admin policies
window.electronAPI.getAdminPolicies()
// Returns the current admin policy configuration

window.electronAPI.updateAdminPolicies(updates)
// Updates admin policies (partial merge)
```

---

## Plugin Store

The Plugin Store is an in-app modal for discovering, installing, and creating plugin packs.

### Accessing the Store

Click the **"+"** button in the Customize panel sidebar header to open the Plugin Store.

### Features

**Browse Registry**

- Search packs by name or description with debounced filtering
- Filter by category using clickable chips
- Paginated results grid with pack cards showing icon, name, description, and category
- Click "Install" to install from the remote registry (via git URL or manifest download)
- Install results surface whether the pack was installed cleanly, installed with a warning, or quarantined

**Install from URL/Git**

- Enter any Git URL (`github:owner/repo`, `https://github.com/...`, `git@github.com:...`)
- Or enter a direct URL to a `cowork.plugin.json` manifest
- Progress feedback during installation
- Imported packs are scanned before activation and can be quarantined with a stored report instead of being loaded immediately

**Create New Pack**

- Fill in pack name, display name, category, and icon
- Scaffolds a new pack directory in `~/.cowork/extensions/`
- Includes example skill and agent role to get started
- Opens in the Customize panel immediately after creation

### How Installation Works

**From Git:**

1. Shallow clone the repository to a temp directory
2. Validate the `cowork.plugin.json` manifest
3. Run install-time bundle security scanning against the manifest, declarative connectors, bundled scripts, and any detected package references
4. Remove the `.git` directory
5. Move to `~/.cowork/extensions/{pack-name}/` only if the scan verdict allows activation
6. Trigger plugin discovery to register the new pack

**From URL:**

1. Fetch the manifest JSON from the URL
2. Validate required fields and structure
3. Stage the manifest and run install-time security scanning
4. Write to `~/.cowork/extensions/{pack-name}/cowork.plugin.json` only if the scan verdict allows activation
5. Trigger plugin discovery to register the new pack

If a pack is blocked, CoWork stores it in quarantine outside the normal discovery path and exposes:

- a short install result summary
- a detailed report view in the Customize panel
- retry scan and removal actions

**From Scaffold:**

1. Validate pack name (kebab-case, max 64 chars, no path traversal)
2. Create directory in `~/.cowork/extensions/`
3. Generate `cowork.plugin.json` with all fields populated
4. Optionally include example skill and agent role
5. Trigger plugin discovery to register the new pack

### Uninstallation

Only user-installed packs (in `~/.cowork/extensions/`) can be uninstalled. Bundled packs and organization packs cannot be removed.

The app has no uninstall control yet. The preload API removes a personal pack:

```typescript
window.electronAPI.uninstallPluginPack("my-custom-pack");
```

## Imported Pack Security

Imported packs are treated as a trust boundary.

CoWork now applies the following behavior to packs installed from Git or URL sources:

- installs are staged before activation
- declarative connectors, manifest fields, bundled text/script content, and inferred package references are scanned before the pack is registered
- high-confidence malicious findings move the pack into quarantine instead of loading it
- warning-only findings still allow install, but the Customize panel shows a visible **Security Warning** badge and summary
- managed packs keep a persisted security report and bundle digest so CoWork can detect post-install changes and quarantine tampered imports on the next discovery pass
- unmanaged local pack folders are not auto-quarantined, but warning findings can still be surfaced in the Customize panel

---

## Remote Pack Registry

The remote pack registry enables discovering and installing community-contributed packs.

### How It Works

The registry follows the same architecture as the Skill Registry:

1. **Static catalog mode**: Fetches a `pack-catalog.json` file from a GitHub-hosted registry
2. **REST API fallback**: For non-GitHub registries, queries standard REST endpoints
3. **5-minute cache TTL**: Catalog responses are cached locally to reduce network requests

### Default Registry URL

```
https://raw.githubusercontent.com/CoWork-OS/CoWork-OS/main/registry
```

Override with the `PLUGIN_PACK_REGISTRY` environment variable.

### Catalog Format

```json
{
  "version": 1,
  "updatedAt": "2025-01-15T00:00:00Z",
  "packs": [
    {
      "id": "my-pack",
      "name": "my-pack",
      "displayName": "My Pack",
      "description": "A community pack",
      "version": "1.0.0",
      "author": "Author Name",
      "icon": "🔧",
      "category": "Engineering",
      "tags": ["engineering", "devops"],
      "gitUrl": "https://github.com/author/my-pack",
      "downloadUrl": "https://example.com/my-pack.json",
      "skillCount": 3,
      "agentCount": 1
    }
  ]
}
```

---

## Admin Policies & Organization Scope

Enterprise administrators can control plugin pack availability across the organization. See [Admin Policies](admin-policies.md) for the full guide.

### Organization Plugin Packs

Packs placed in the organization directory are loaded with `scope: "organization"` and shown in a separate "Organization" section in the Customize sidebar.

**Default org directory:** `~/.cowork/org-plugins/`
**Custom org directory:** Set via Admin Policies > Organization > Organization Plugin Directory

### Policy Enforcement

| Policy                    | Effect                                                |
| ------------------------- | ----------------------------------------------------- |
| **Blocked packs**         | Pack shows as disabled, cannot be toggled on          |
| **Required packs**        | Pack cannot be toggled off, auto-activated            |
| **Allowed packs**         | If set, only listed packs are permitted (whitelist)   |
| **Blocked connectors**    | Specific connectors cannot be used                    |
| **Installation controls** | Toggle custom pack creation, git install, URL install |

Policies are enforced at the IPC handler level — the UI reflects policy state with visual indicators (lock icons, disabled toggles).

---

## Creating a Custom Pack

There are three ways to create a custom pack:

### 1. Via Plugin Store (Recommended)

1. Open the Customize panel
2. Click the **"+"** button to open the Plugin Store
3. Switch to the "Create New" tab
4. Fill in pack name, display name, category, and icon
5. Click "Create Pack"

### 2. Manual Creation

Create a directory in `~/.cowork/extensions/` with a `cowork.plugin.json` manifest:

```
~/.cowork/extensions/my-custom-pack/
└── cowork.plugin.json
```

### 3. Via CLI API

```typescript
window.electronAPI.scaffoldPluginPack({
  name: "my-custom-pack",
  displayName: "My Custom Pack",
  category: "Engineering",
  icon: "🔧",
  author: "Your Name",
});
```

### Minimal Manifest

```json
{
  "name": "my-custom-pack",
  "displayName": "My Custom Pack",
  "version": "1.0.0",
  "description": "A custom plugin pack for my workflows",
  "type": "pack",
  "author": "Your Name",
  "icon": "🔧",
  "category": "Custom",
  "skills": [
    {
      "id": "my-skill",
      "name": "My Skill",
      "description": "Does something useful",
      "icon": "⚡",
      "prompt": "Perform the following task:\n\nInput: {{input}}\n\nPlease provide:\n1. Analysis\n2. Recommendations\n3. Next steps",
      "parameters": [
        {
          "name": "input",
          "type": "string",
          "description": "The input to process",
          "required": true
        }
      ],
      "enabled": true
    }
  ],
  "skillDirectories": [
    {
      "id": "codex-security:security-scan",
      "path": "skills/security-scan",
      "name": "Security Scan",
      "description": "Run a repository-wide or scoped-path security scan",
      "icon": "shield",
      "category": "Security",
      "enabled": true
    }
  ],
  "agentRoles": [
    {
      "name": "my-assistant",
      "displayName": "My Assistant",
      "description": "A custom assistant for my workflows",
      "icon": "🔧",
      "color": "#6366f1",
      "capabilities": ["analyze", "write", "research"],
      "systemPrompt": "You are a custom assistant. Be helpful and precise."
    }
  ],
  "tryAsking": ["Analyze this input and give recommendations", "Help me with my custom workflow"]
}
```

### Full Manifest Reference

```json
{
  "name": "pack-name",
  "displayName": "Human-Readable Name",
  "version": "1.0.0",
  "description": "What this pack does",
  "type": "pack",
  "author": "Author Name",
  "keywords": ["tag1", "tag2"],
  "icon": "🔧",
  "category": "Engineering",
  "recommendedConnectors": ["hubspot-mcp"],
  "bestFitWorkflows": ["sales_ops"],
  "outcomeExamples": [
    "Draft personalized follow-up emails for 20 prospects in one session",
    "Review pipeline health and flag at-risk deals automatically"
  ],
  "tryAsking": ["Natural language prompt 1", "Natural language prompt 2"],
  "skills": [
    {
      "id": "skill-id",
      "name": "Skill Name",
      "description": "What this skill does",
      "icon": "⚡",
      "category": "Engineering",
      "prompt": "Template with {{parameter}} placeholders",
      "parameters": [
        {
          "name": "parameter",
          "type": "string",
          "description": "What this parameter is",
          "required": true
        }
      ],
      "enabled": true
    }
  ],
  "agentRoles": [
    {
      "name": "role-name",
      "displayName": "Display Name",
      "description": "What this agent does",
      "icon": "🤖",
      "color": "#hex-color",
      "capabilities": ["code", "analyze", "write", "research"],
      "systemPrompt": "Full system prompt for the agent."
    }
  ],
  "slashCommands": [
    {
      "name": "command-name",
      "description": "What the command does",
      "skillId": "skill-id"
    }
  ],
  "connectors": [
    {
      "name": "connector-name",
      "description": "External service integration",
      "type": "http",
      "inputSchema": {
        "type": "object",
        "properties": {
          "query": { "type": "string" }
        }
      },
      "http": {
        "url": "https://api.example.com/{{query}}",
        "method": "GET",
        "headers": {
          "Authorization": "Bearer {{env.API_KEY}}"
        }
      }
    }
  ]
}
```

### Skill Prompt Tips

- Use `{{parameterName}}` for parameter substitution
- Structure prompts with numbered lists for consistent output format
- Include "Please provide:" sections to guide the LLM
- Keep prompts focused on one task per skill
- Add context fields for optional additional information

### Directory-Backed Skill Tips

- Use `skillDirectories` when a skill needs a full folder, such as `SKILL.md`, `references/`, `scripts/`, `assets/`, or `agents/`.
- `path` must be relative to the plugin pack root. Absolute paths and parent traversal are rejected.
- Each directory must contain `SKILL.md`.
- Tell the agent which files to read relative to `SKILL.md`; while the skill is applied the whole pack folder is readable (read-only) under every access profile. See [Skill Files Under Access Profiles](#skill-files-under-access-profiles).
- Display metadata resolves in this order: manifest field, `SKILL.md` frontmatter, generated title from skill ID.
- Per-skill enable/disable state is persisted for both inline `skills` and directory-backed `skillDirectories`.
- Packaged builds include `resources/plugin-packs/**`, so future non-reference files under a bundled pack are preserved.

#### Routing Hints for Directory-Backed Skills

Without routing hints, the skill router only sees a directory skill's ID, name, and description, so plain-language requests that use different words can rank another skill first (for example "make enemies chase the player" losing to `spotify-player` on the word "player"). Add an optional `routing` object to the `skillDirectories` entry, or a `routing:` block to the `SKILL.md` frontmatter:

```json
{
  "id": "unity:initialize-ai-navigation",
  "path": "skills/initialize-ai-navigation",
  "routing": {
    "useWhen": "Characters need to find paths, patrol, or avoid obstacles in a 3D level.",
    "dontUseWhen": "The request is about 2D tile maps or physics collisions.",
    "examples": {
      "positive": [
        "bake a navmesh so my NPCs can walk around the level",
        "make guards patrol between waypoints and avoid walls"
      ],
      "negative": ["paint a level with rule tiles"]
    }
  }
}
```

```yaml
---
name: initialize-ai-navigation
description: Sets up NavMesh surfaces, agents, obstacles, and links.
routing:
  useWhen: Characters need to find paths, patrol, or avoid obstacles in a 3D level.
  examples:
    positive:
      - bake a navmesh so my NPCs can walk around the level
---
```

| Field                | Effect                                                                                                                         |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `useWhen`            | Replaces the description as the "Use when" hint shown to the model and used for ranking. Defaults to the description.         |
| `dontUseWhen`        | "Don't use when" hint; requests that resemble it are penalized.                                                               |
| `examples.positive`  | Example requests the skill handles. Raises the skill's ranking for similar requests; a close paraphrase also admits it.        |
| `examples.negative`  | Example requests the skill must not handle. An exact match excludes the skill; similar requests are penalized.                 |
| `keywords`           | **Hard gate.** When set, the skill is hidden from plain-language requests that mention none of the keywords (and don't closely match a positive example). Explicit invocation (`/command`, "use the X skill") still works. |

- Prefer `examples` over `keywords`: examples raise ranking without hiding the skill, while keywords hide it from every request that phrases the task differently. Use `keywords` only for skills that should stay out of the way unless named.
- The manifest wins field by field over `SKILL.md`; `"keywords": []` in the manifest clears frontmatter keywords. `examples.positive` and `examples.negative` are merged separately.
- Only the `routing:` block is read from frontmatter. Top-level `keywords:` or `tags:` in upstream `SKILL.md` files are ignored, so they never gate a skill by accident.
- The `routing:` block needs valid YAML frontmatter; files that only parse with the lenient line parser get no routing hints from frontmatter.

---

## Use Cases

### Individual Contributor — Software Engineer

1. Enable the **Engineering** pack
2. Use "Triage open PRs and build a prioritized review queue" to manage code reviews
3. Run **Dependency Audit** before each release to catch vulnerabilities
4. Generate **Standup Updates** from your git history each morning

### Team Lead — Engineering Manager

1. Enable **Engineering Management** pack
2. Before each 1-on-1, use **1-on-1 Prep** to gather context on your report's recent work
3. Check **Sprint Health Review** mid-sprint to catch at-risk items early
4. Generate **Team Status Reports** for leadership with one click

### Product Manager

1. Enable **Product Management** pack
2. Paste a batch of feature requests into **Feature Request Triage** to categorize and prioritize
3. Use **User Story Generator** to create well-structured stories with acceptance criteria
4. Generate **Roadmap Updates** for stakeholder communication

### Sales Team

1. Enable **Sales CRM** pack and connect the **HubSpot MCP** connector
2. Before outreach, run **Prospect Research** on target companies
3. After calls, use **Follow-up Email** to draft personalized follow-ups
4. Weekly, run **Pipeline Review** to flag at-risk deals
5. Use **Objection Handler** to prepare for common pushback

### DevOps / SRE

1. Enable **DevOps** pack
2. During incidents, use **Incident Response** for structured triage and communication templates
3. Before releases, generate a **Deployment Checklist** tailored to your environment
4. After incidents, write **Post-mortem Reports** in blameless format

### Mobile Developer

1. Enable **Mobile Development** pack
2. Use **React Native Setup** to scaffold a new cross-platform project with navigation and state management
3. Use **iOS Development** skills for SwiftUI patterns, simulator management, and code signing
4. Use **Android Development** skills for Jetpack Compose, Gradle builds, and Play Store submission
5. Set up **Build Pipeline** with Fastlane for automated iOS and Android deployment

### Game Developer

1. Enable **Game Development** pack
2. Use **Unity Development** for C# scripting, ScriptableObjects, and Unity CLI builds
3. Use **Unreal Engine Development** for C++/Blueprint patterns, Niagara, and packaging
4. Use **Godot Development** for GDScript, signals, and export presets
5. Run **Cross-Engine Performance** analysis to optimize draw calls, LOD, and memory usage

### Cross-Functional Team

Enable multiple packs simultaneously. A team of 5 might have:

- 2 engineers with the **Engineering** pack
- 1 PM with **Product Management** pack
- 1 EM with **Engineering Management** pack
- 1 QA with **QA & Testing** pack

Each person gets role-specific skills, agent roles, and slash commands for their job function.

---

## Competitive Advantages

CoWork OS plugin packs offer capabilities beyond typical AI assistant plugins:

| Feature                      | CoWork OS                                                                                                                  | Typical AI Plugins                     |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| **Multi-model**              | Skills work across supported account, API, gateway, cloud, local-model, and Mixture of Agents routes                       | Commonly tied to one provider          |
| **Local-first**              | Pack definitions and runtime state stay local by default; invoked providers and integrations receive required request data | Commonly cloud-dependent               |
| **MCP standard**             | Connectors use open Model Context Protocol                                                                                 | Proprietary integrations               |
| **Heartbeat tasks**          | Heartbeat-enabled agents proactively surface insights on a schedule                                                        | No background processing               |
| **Agent Teams**              | Packs include team configurations for multi-agent orchestration                                                            | Single agent only                      |
| **Declarative**              | Create packs with JSON only — no code required                                                                             | Often requires code                    |

---

## Troubleshooting

### Pack not appearing in Customize panel

- Verify `cowork.plugin.json` exists in the pack directory
- Check that `"type": "pack"` is set in the manifest
- Ensure the `name` field is unique across all packs
- Restart the app to trigger pack discovery
- Check if the pack is blocked by admin policy (Settings > Admin Policies)

### Skills not executing

- Check that the pack is toggled ON (enabled)
- Verify skill parameters match the `{{placeholder}}` names in the prompt
- Check the `"enabled": true` flag on each skill

### Plain-language requests don't pick a pack skill

Before planning, CoWork ranks every model-invocable skill against the request and adds a skill hint to the planning prompt only when one skill clearly leads (`selectSkillPlanningHints` in `src/shared/skill-routing/index.ts`):

- The top skill must score at least 0.5, and no other skill may come within 0.1 of it. Close runners-up from the same pack count too: below 0.7 they made off-domain requests that only share the pack's vocabulary look like a lead.
- A clear lead below 0.7 gets a **tentative** hint ("Possibly relevant skills… may not apply"): the planner adds a Skill step only if the request is really about that skill. Lexical scores in this range can't tell a right lead from an off-domain one that shares a rare word, such as "voice chat app for remote teams" and a game voice-chat skill.
- A top skill at 0.7 or more gets a **strong** hint ("Relevant skills for this task" with an example Skill step), listing its close runners-up (up to three) whatever pack they come from.
- When a skill was hinted (strong or tentative), any plan step that mentions a skill can use the `Skill` tool, even if the step paraphrases the skill ("Apply the Unity in-app purchases skill") instead of naming its ID.

Each task logs `[skill-routing] planning hints: <reason>` with the hint strength and the top three scores. `clear_lead` and `strong_lead` mean a hint was added. `below_floor` and `contested` mean no hint was added, and the model picks skills from the shortlist on its own. To get a pack skill over the bar, add routing examples that use the words people actually type. `npm run skills:eval-routing` reports hint coverage for the bundled skills against `resources/skills/_evals/hint-cases.jsonl`.

### Toggle doesn't persist after restart

- Pack enable/disable states are persisted in `pack-states.json` in the user data directory
- Per-skill toggle states are also persisted (individual skills within a pack can be toggled on/off)
- If states appear to reset, check that the user data directory is writable
- Delete `pack-states.json` to reset all toggles to defaults

### Pack toggle is locked / cannot be disabled

- The pack may be marked as **required** by admin policy
- Check Settings > Admin Policies > Required Packs
- Required packs show a lock indicator and cannot be toggled off

### Pack is blocked by policy

- The pack is in the admin policy blocked list
- Contact your organization admin to unblock it
- Blocked packs appear grayed out with a "Blocked" indicator

### Git install fails

- Verify the Git URL is accessible (try cloning manually)
- Check that the repo contains a valid `cowork.plugin.json` at the root
- Git-based installation may be disabled by admin policy

### Skill ID conflict between packs

- Two packs may define skills with the same ID
- The registry logs a warning at startup: check the console for `[PluginRegistry] Skill ID "..." already registered by`
- The later-loaded pack's skill takes precedence
- Fix by renaming the conflicting skill ID in one of the packs

### Update indicator not showing

- Update checks require the remote pack registry to be reachable
- Checks run in the background on panel mount and fail silently on network errors
- Only packs in the remote registry catalog can have update indicators
- Bundled packs are updated with app releases, not via the registry

### Search not finding a pack

- The search bar matches against: display name, name, description, category, and skill names
- Search is case-insensitive
- Try a broader term or clear the search to show all packs

### Plugin Store shows "Installation disabled"

- Admin policies may restrict custom pack creation or remote installation
- Check Settings > Admin Policies > Installation Permissions

### Pack installed but is not visible

- The import may have been quarantined during install or on the next discovery pass
- Open the Customize panel and check the **Quarantined Imports** section
- Use **View Report** to inspect the finding, then retry the scan or remove the pack

---

## Further Reading

- [Admin Policies](admin-policies.md) — Enterprise admin policy configuration
- [Features](features.md) — Complete feature reference
