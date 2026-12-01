# Personal apps in CoWork OS

Proposed product and implementation plan · December 1, 2026

The desktop implementation now covers prompt-to-app generation, local records, receipt extraction, revision previews, rollback, and template sharing. Apps can create reviewed Gmail drafts, import records from a folder, schedule one-time record reminders, and refresh a record from a user-selected source after a field-by-field review. Richer apps can use related collections, boards, calendars, grouped charts, numeric formulas, and local record attachments. Installed apps can apply a template update after reviewing saved record impact and authorizing changed Gmail draft behavior. [Desktop user guide](personal-apps.md)

## What users should be able to do

Describe a tool for your own work, try it with examples, install it, and use it again tomorrow. Tell CoWork to change how it works while keeping the records you have entered. Give the app to someone else so they can use it with their own data.

The first release targets a broad, useful family of apps: a collection of records, multiple views of those records, simple rules, and user-initiated actions. A returns tracker, a candidate shortlist, and an equipment lending desk should all be possible from the same implementation. A candidate moving from “interview” to “offer” should require an ordinary field edit. Everyday use needs no model call. Authoring, interpretation of unstructured input, and optional AI actions can use the configured model.

## First-run experience

1. In Build, enter “Make me a returns tracker. I want to see what I can still return, add a receipt, and draft a return request.” The normal composer can also start this flow when the user explicitly asks for a personal app. Preserve the existing website and prototype build path.
2. CoWork generates an editable draft with a preview. The tracker shows merchant, item, purchase date, return deadline, source, and status. The user can try it with visibly labelled example records. A missing return policy produces “Deadline unknown.” Dates use day precision and the user's local calendar. A purchase date alone cannot establish the return deadline.
3. **Install app** states where records will live and what each action can do. The user names the app and chooses a workspace. The installed app starts empty. It is available in **My apps**, through command search, and optionally from a sidebar pin. Provide a launcher in both desktop themes before general release.
4. Open it tomorrow without finding the original chat. Add or edit a record directly. For receipt import, select specific files, see extracted candidate fields and their supporting text, correct them, and confirm the rows. A failed parse stays available for correction. Reimporting the same receipt identifies the existing record. Keep source files in place and distinguish a missing source from a deleted record.
5. On one row, choose **Draft return request**. Start with a local, editable draft using that row's approved fields. A later Gmail integration shows the bound account and creates a mailbox draft after review. Local drafting works for users without an email connector. Sending remains a separate mailbox action.
6. Ask “Add a refund amount and show me the pending total.” CoWork opens a proposed revision with a field/view/action diff and previews it on a disposable snapshot of the records. The user activates it or keeps the current version. A failed update leaves the working app available.
7. **Share template** shows exactly which definition will be exported. A recipient previews the app, installs it under a new identity, and gets an empty tracker. Actual records have their own explicit data export. For v1, keep sharing file-based.

## The architectural choice

**Generate a typed app definition and let CoWork render and execute it.** Build already generates HTML/React prototypes, and its preview is isolated and ephemeral. A bookmark to that preview cannot provide persistent records, upgrades or revocation. A small supported vocabulary lets the model invent combinations while CoWork gives every generated app keyboard support, theming, validation, and predictable behavior. Ordinary web previews retain their current isolation. An existing prototype can later be used as input to generate a personal app definition, with a conversion preview.

Start with one collection per app. Support stable field IDs, text, number, currency with explicit currency code, date, boolean, and enum. Render a table, record form, detail view, saved filters and sorts, and a summary count or sum. Use a short list of typed comparisons and aggregates for computed views. A comparison involving an unknown date must preserve the unknown state. A currency total must group by currency. Treat record text, action inputs and labels as data throughout.

The authoring path calls the configured provider through the existing task/model route. Supply the supported vocabulary and a small set of examples. Validate the returned definition on the host. Return field-specific errors for one bounded repair pass. If a request needs an unsupported capability, show what the preview can do and let the user revise it. Never silently replace a requested operation with an inert button. For edits, send the active definition and the requested change. Actual user records go to the model only when the user chooses a feature that needs that data and existing provider rules allow it.

### Four implementation contracts

| Contract | Owns | Important behavior |
| --- | --- | --- |
| App definition | Format version, stable collection/field/action IDs, labels, fields, views, validation and declared action types | A rename preserves the field ID. Unknown operations, undeclared bindings, invalid types, unbounded expressions and unsupported format versions produce useful errors. Definitions contain no code, credentials or account configuration. |
| Installed app | Host-generated app ID, profile/workspace identity, revision history, active revision and pin | Two installs of the same template are independent. Distinguish a missing workspace from an empty app. Resolve the active revision on open, including after the originating chat is archived. |
| App records | One profile-local store scoped by workspace and installation, host-issued record IDs, typed values, row revisions, optional source references | Use the established database service and worker patterns. Update rows with an expected revision so concurrent edits surface a conflict. Apply field validation on the host. Index app scope and paginate records. Keep example data in preview state. |
| App actions | Fixed operation ID, typed input mapping, allowed output, current binding and run receipt | The host resolves the calling app, workspace, active revision and row. It checks declared capability and current permissions on every run. Only explicitly mapped fields leave the record. A template cannot grant itself access. |

Use the existing application surface, task approval mechanisms and connector implementations where they fit. In v1, a host-owned form button can produce the local draft deterministically. For a provider-backed action, present the actual account, recipient and payload through the normal review path. Record action status, row, revision and result ID. A duplicate click reuses the same in-flight invocation. An interrupted external write with unknown outcome needs reconciliation before retry. Actions generated by an app retain their generated provenance throughout task admission.

### Persistence, upgrades and removal

Use immutable definition revisions with a pointer to the active one. Keep records in a separate store keyed by installation and field ID. For the first release, allow additions of optional fields, changes to labels, sorts, views and actions. Adding a required field needs a valid default for existing rows. Defer ambiguous transformations such as text-to-date, merging fields, and destructive data removal until there is migration preview and recovery.

Activation validates the definition and its compatibility with current stored rows, then switches the revision transactionally using the expected previous revision. Recheck approval if the revision adds an action or expands the data it uses. Editing during preview must survive activation. Reverting an additive revision restores the old layout and behavior and retains values in fields that temporarily become hidden. Treat unpinning, archiving an app, exporting data, and permanently deleting records as separate user actions. Document exactly which data is included in profile backup before public release.

For sharing, serialize a validated definition with an allowlist of portable fields. Use synthetic example records generated on preview. Exclude real rows, attachments, chat history, run receipts, file paths, grants, connector identities and sample values copied from the user's workspace. Labels and template text are user-authored material, so show the actual export for review. Import validates format, supported capabilities and size, creates a fresh installation, and requests any bindings locally. Two recipients can make independent changes.

## Repository integration points

| Area | Starting point | Proposed work |
| --- | --- | --- |
| Build and discovery | [BuildPanel](../src/renderer/components/calm/BuildPanel.tsx), [current Build behavior](live-canvas.md#build-view-calm) | Add personal app creation, candidate preview and My apps. Reuse workspace selection and existing navigation patterns. Surface installed apps outside Calm as well. |
| App display | [WebArtifactViewer](../src/renderer/components/WebArtifactViewer.tsx), [preview protocol](../src/electron/media/web-preview-protocol.ts) | Keep previews available for general generated websites. Add a dedicated CoWork-rendered personal app surface for schema-backed apps. |
| Shared contract and database | [routine types](../src/shared/routine-workflow.ts), [revision repository](../src/electron/routines/workflow/repository.ts), [database services](../src/electron/database/service-units.ts) | Add a dedicated shared definition/validator and app repository. Reuse the version lifecycle and database conventions without creating fake routines or task-owned rows. |
| Actions and receipts | [operation catalog](../src/electron/routines/workflow/catalog.ts), [execution backend](application-execution-backend.md), [task admission](../src/electron/control-plane/task-admission-service.ts) | Start with a narrowly typed local action. Adapt an existing connector operation when adding connected drafts. Check the actual implementation, scopes and retry behavior before exposing it. |
| Verification | [renderer audit](../scripts/qa/renderer_ui_audit.mjs), [running-app onboarding smoke](../scripts/qa/first-result-onboarding-smoke.cjs) | Reuse disposable-profile and real-preload patterns. Verify installed app state through the UI and repository; run a separate live authoring check through one configured model. |

## Build sequence for the credit window

These are timeboxes and proposed cut lines for December 1, Lisbon time. Staffing assumption: three parallel implementation workstreams and one integration owner. Start all lanes from the same contracts; integrate in small increments.

| Time | Deliverable | Ownership and dependencies |
| --- | --- | --- |
| 15:30–16:00 | Freeze the v1 definition, example tracker and second app, repository operations, action payload and UI states. Agree on the restart and update acceptance cases. | Integration owner plus all lanes. Commit two example definitions early so every lane can run independently. |
| 16:00–18:00 | **A. Runtime and data:** validate/install/open/list, durable row create/edit, workspace isolation, active revision, basic export/import. **B. Product surface:** Build entry, installed-app screen, table, form, filters, My apps and local draft review. **C. Authoring:** prompt-to-definition, validation/repair, follow-up revision, receipts fixture and optional import preview. | A owns persistence and shared schema. B builds against fixtures using the agreed API. C owns generation and proves two different briefs can render without app-specific code. Integration owner supplies the desktop host wiring and merges the first running slice. |
| 18:00–19:30 | Generate the tracker from a prompt, install it, enter records, reopen it after a full quit, and draft a request from a selected row. | All lanes integrate. Prioritize a real generated definition, persistence, and one working action. If attachment parsing slips, use manual entry or explicit CSV import and label the demo accordingly. |
| 19:30–20:30 | Ask for a new optional field and view, preview, activate and check old rows. Export the definition, install in a second workspace and verify it starts empty. | A handles transactional switching and import isolation. B owns diff and activation UX. C tests free-form edits and a second app prompt. |
| 20:30–22:00 | Verify the two app builds on the latest integrated revision, record a clean-profile demo, fix the highest-impact defect and prepare a reviewable PR. | Integration owner runs the flow personally. Keep live connector actions, additional layout types and packaging polish for the next milestone if they compete with core acceptance. |

**Tonight's minimum useful result** is a desktop prototype that generates two different record-based apps from plain language, installs and reopens them, edits real rows and supports one scoped local action. The stretch result adds a data-preserving revision and a definition-only handoff. If only a hard-coded returns tracker works, the platform milestone is still open.

## Acceptance before a user-facing release

| Scenario | Observable success |
| --- | --- |
| Generality | From distinct prompts, build a returns tracker with deadline filters and a lending desk with borrower/check-out/status fields. Both use the same schema, renderer and runtime. A third, previously unseen prompt tests whether generation generalizes. |
| Daily use | With the model disconnected after installation, open the app, filter, edit, save and reopen the same rows. The user can reach the app in either desktop theme. |
| Revision safety | Add a field while a user edits a record. Activation retains the latest record. Reject an incompatible revision, keep the old revision active, and show why. Roll back an additive revision and recover its field values on reactivation. |
| Action boundaries | Draft from the selected row. Confirm the rendered draft uses the intended fields; repeat a double click; revoke a binding and reopen an old view. Check exactly one expected action or an explicit blocked state. |
| Scope and sharing | Create two installations from one file. Give both the same record IDs in the test. Verify independent reads and writes across installations, workspaces and profiles. Inspect the exported payload against its allowlist and test a fresh import. |
| Failure recovery | Interrupt installation and upgrade, submit two edits using the same row revision, and import an unsupported definition. Each results in a consistent prior or committed state and an actionable UI. |
| Receipt import | Where supported, review five receipts including a duplicate and one missing a deadline. Confirm reviewed fields, no duplicate record, and a visibly unknown date. Record whether extraction used fixtures or a live configured provider. |

## Expansion after the first release

1. **Connected apps.** Start with Gmail drafts and user-selected folder imports. Then add reminders, bounded source refresh and further reviewed actions as individual catalog entries. Make missing accounts, revocation and partial failures visible on the affected action.
2. **Richer applications.** Add related collections, board and calendar views, charts, formulas and attachments based on the first apps people try to build. Introduce data migration preview before destructive schema edits. Use the existing workflow engine for schedules when apps need to run in the background.
3. **Portable apps.** Validate local template updates through the record migration and view/action previews, with explicit approval for affected Gmail actions. Consider a template library once installation, upgrades and independent data ownership are reliable.
4. **Custom interfaces.** When declarative components demonstrably block useful apps, qualify an isolated custom view with a narrow, instance-bound host protocol. Continue to route data and actions through the same contracts. Port the app service to the browser host with explicit capability checks.

Measure whether apps become useful by watching a small opt-in pilot build an app without developer help, reopen it on a different day, and change it with real records present. Record time to first useful action, unsupported requests, edits that preserve data, and how often the author needs to return to chat for ordinary use. Use consensual sessions or local diagnostics consistent with CoWork's local-first model.
