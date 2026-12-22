# Salesforce CRM for CoWork OS

## Connect a Salesforce org

1. Open **Settings → Integrations → Connectors → Salesforce** in the desktop app. Install the connector and choose the records it should read.
2. For OAuth, configure a Salesforce External Client App for the web server flow with PKCE (S256). Set the callback to `http://localhost:18765/oauth/callback` and scopes `api refresh_token`. Enter the client ID. Include the client secret if Salesforce requires it for the web server flow or token refresh. A public desktop client can leave it blank when both flows allow it. CoWork always uses PKCE for sign-in. Use `https://login.salesforce.com` for Developer Edition or production, `https://test.salesforce.com` for a sandbox or your Salesforce My Domain origin.
3. Choose **Authorize Salesforce** and sign in as the intended Salesforce user. Alternatively, select **Manual Token** and enter the instance origin and an access token. A manual token requires replacement when it expires.
4. To change the scope, reopen **Salesforce setup**, select the objects and choose **Save access and reconnect**. Verify the available tools after reconnecting.

Use the exact hostname `localhost` in the callback. Salesforce can reject an HTTP callback with a numeric address. CoWork binds the listener only to `127.0.0.1`. The desktop app saves rotated refresh tokens in encrypted settings before the connector retries a request. Standalone stdio deployments must arrange their own credential persistence across restarts.

The connection uses one Salesforce identity. Give it only the access appropriate for everyone using the connection. For individual sharing rules, use separate user connections in separate CoWork profiles. Connector settings do not grant any additional Salesforce permissions.

## Start work in CoWork

With a workspace selected, open the connected org and choose **Prepare an account brief**, **Triage a case**, **Find CRM records** or **Review items needing attention**. Available choices depend on object access and active tools. The launcher creates a normal task and turns off other installed Salesforce connections for that conversation. It asks for read-only work. Use guided or read access to enforce that restriction at the connector.

For a separate production or sandbox connection, choose **Add another org** in the desktop app. Give it a unique label and sign in separately. The label is for identification. Set the correct login URL and verify the instance after sign-in. Chat setup requires a specific `server_id` when multiple connections exist.

Guided reads register Salesforce record links with CoWork’s source tracker. If an answer includes an unverified record ID for a returned object in the same org, check the suggested Salesforce sources before acting. A name match alone cannot establish that two records belong to the same account. See the [source checks](../../src/electron/agent/citation/__tests__/salesforce-sources.test.ts).

For the built-in CRM reviews and supported Salesforce-only questions about blockers or priorities, the model chooses and orders records. CoWork displays values from the returned fields and labels suggested actions separately. A custom status is shown as recorded. Check its meaning with your Salesforce administrator before using it to infer billing state. This formatting does not cover drafts, mixed-source analysis or arbitrary queries.

An update receipt confirms only the submitted fields. It cannot certify what downstream automation did. For a single update with an explicit object, record ID, field and literal value, CoWork can recheck an ambiguous affirmative verification reply against the current run’s receipt. The recheck has no tools and cannot repeat the write. A missing or contradictory receipt still needs investigation. See the [receipt checks](../../src/electron/agent/__tests__/executor-salesforce-verification.test.ts) and [executor tests](../../src/electron/agent/__tests__/executor-step-failures.test.ts).

For recurring work, choose **Salesforce morning review** when creating a task automation. Review the weekday schedule and specify the desired org in the instructions before enabling it. Routines created from a task inherit the connectors that were off when you saved the routine. Starting from a task launched on the intended org carries those exclusions into manual and scheduled runs. The template alone does not select an org or exclude connections added later. Installing the connector creates no schedule.

## Access modes

| `SALESFORCE_ACCESS_MODE` | Available tools |
| --- | --- |
| `guided` | Health and the CRM reads below. No arbitrary SOQL, generic reads or writes. |
| `read` | Guided reads across all six objects plus `list_objects`, `describe_object`, `get_record` and `search_records` for the connected user's accessible schema. |
| `write` | All reads plus `create_record` and `update_record`. Existing preview, approval, read-back and case closure checks apply. |

New catalog installs use `guided`. Older or standalone configurations without a mode keep `write` for compatibility. In guided mode, `SALESFORCE_GUIDED_OBJECTS` is a comma-separated selection from `Account,Contact,Lead,Opportunity,Case,Task`. Omitting the variable selects all six. This controls which records can be queried. A selected record may still contain reference IDs such as its account or owner. Broader modes ignore the selection.

### Search custom objects

In guided setup, expand **Custom objects for search**. Enter one object per line, for example `Subscription__c: Status__c, RenewalDate__c`. The standalone equivalent is `SALESFORCE_CUSTOM_OBJECTS`. Choose up to four searchable custom objects with up to four direct custom fields each, within 500 characters total. ID and name are included automatically. Use API names and check that the user can read every field. Relationship expressions are unsupported. This selection applies to name search only.

If a new record opens in Salesforce but a name search returns no matches, allow time for indexing and repeat the same search. Check **Allow Search** on the custom object and confirm that the connected user can read the mapped fields. To isolate a field issue, save just the object API name, reconnect and search again. An empty search alone does not establish that the record is missing.

If Salesforce rejects a mapped field with HTTP 400 and `INVALID_FIELD`, CoWork retries the same search once with only ID and name for custom objects. The standard object selection and fields stay unchanged. Affected sections include `status: "partial"` and `omittedFields`. Treat omitted values as unknown. Each new search tries the configured fields again, so restoring read access needs no reconnect. The regression tests are in [salesforce-crm.test.ts](../../src/electron/mcp/__tests__/salesforce-crm.test.ts).

## Guided tools

| Tool | Example arguments | Result |
| --- | --- | --- |
| `salesforce.search_crm` | `{"term":"Northwind","objects":["Account","Opportunity"]}` | [Salesforce name search](https://developer.salesforce.com/docs/platform/api-rest/guide/resources-search-parameterized-get.html) grouped by object. Defaults to three matches per selected object. Narrow the selection if an object cannot be searched. |
| `salesforce.attention` | `{"limit":5}` | Open escalations, overdue tasks and open opportunities with no next step due today, earlier or in the next 14 days. Up to three queries. Optional `ownerId`. |
| `salesforce.find_records` | `{"object":"Case","term":"00001234"}` | Exact case number, including leading zeros. Other objects match a name prefix or a task subject prefix. |
| `salesforce.account_brief` | `{"accountId":"001000000000001","limit":5}` | One account with contacts and open opportunities, cases and tasks. Use an ID returned by lookup. |
| `salesforce.work_queue` | `{"queue":"pipeline","limit":10}` | Open opportunities closing this calendar quarter, earliest first. Other queues are `escalations` for open escalated cases, `overdue` for unfinished tasks due before today and `leads` for recently created unconverted leads. Pass `ownerId` to narrow the results. |

Queries run live. Lists accept a limit from 1 to 25 and default to 10 for lookups and queues, 5 per brief or attention section and 3 per search section. Follow the returned HTTPS record links to inspect details. When `hasMore` is true the rows are a sample. An account brief makes one account query plus up to four related queries. An empty successful section means no matching visible records. An `excluded` section was disabled locally. An `unavailable` section failed, for example because a required field is inaccessible. Check permissions and retry before drawing conclusions.

## Desktop test with synthetic records

Build the app and connector from the repository root with Node 24, then run the [desktop fixture](../../scripts/qa/salesforce-desktop-fixture.mjs).

```sh
npm run build:electron
npm run build:react
npx tsc -p connectors/salesforce-mcp
node scripts/qa/salesforce-desktop-fixture.mjs --verify
```

The fixture starts the built desktop app with a disposable profile. A scripted model and two simulated Salesforce APIs listen on random ports on `127.0.0.1`. Only enter the synthetic data below. The profile already contains the test connections. Do not enter real credentials.

1. Open the **CRM sandbox** session. In **Settings → Integrations → Connectors**, connect **Salesforce · Sales** and **Salesforce · Training**. Sales has guided reads. Training permits writes that require approval.
2. On Sales, start the four tasks individually. Use `Northwind` for the account brief and record search, and `00001234` for case triage. Check that the search returns the trial subscription and that Training is off in the task panel.
3. On the completed attention review, select **Task actions → Create routine**. Keep the existing instructions and the manual trigger. Save and run it once from **Automations**. Confirm that Training remains off in the new task.
4. In separate new sessions, submit `QA health` and `QA queues`. The latter runs all four work queues.
5. In a new session submit `QA create. Salesforce Training Account named QA temporary account.` Check the org and name, then choose **Allow once**. For `QA update. Salesforce Training Case 500000000000001 priority Medium.`, choose **Deny**. Repeat the update in a fresh session and choose **Allow once**.
6. Quit the app after the tasks finish. The fixture checks the tool results, persisted routine exclusions, denied request, write counts and read-backs. A successful run prints `QA PASS desktop Salesforce checks`.

This exercise leaves Salesforce-hosted OAuth, sharing rules, API compatibility, and live Lightning links for a sandbox rollout. The scripted model checks tool responses and does not evaluate answer quality.

## Sandbox rollout check

Use the desktop app with your intended model. Compare its final answer and links with the actual Salesforce records and inspect the tool calls in the session. For an independent check, start a fresh chat and ask which customer issues need attention, giving a case number and a customer name without naming any tools. Verify that the assistant fetched current data, kept leading zeros and distinguished confirmed relationships from name matches.

- Start with Account and Case only. Confirm an exact case number and a similarly named account against the Salesforce UI. Repeat with a restricted user and verify sharing and field permissions.
- Confirm that unselected objects, raw SOQL and record changes are unavailable. Check `salesforce.health` for authentication and API limits. A connected process alone does not establish access to a record.
- Enable additional objects as needed. Check an empty queue, a limited queue and a partially accessible account brief.
- In a dedicated test org, give a synthetic Account and a searchable custom record the same unique keyword. Map a text field with a recognizable test value. In **Find CRM records**, verify both links and the value. Remove the field from the mapping, save and reconnect. Verify the record still appears without the value.
- Restore the mapping and repeat with a user who can see the record but cannot read the test field. Check for a partial section when Salesforce reports an invalid field. Verify that the field value stays out of the result. Repeat with the original permissions and check that the value returns.
- Use **Review items needing attention** with a known escalation, overdue task and deal missing a next step. From the completed task, choose **Create routine**, select a future time and leave the app running. Verify a separate scheduled run in **Automations**, open its task and compare record IDs. Turn off the test triggers afterward.
- Before enabling writes, check the approval preview and read-back on a designated sandbox record. Verify separate create, update and case closure permissions. Never retry an unconfirmed change without checking the source record.

## Standalone server

From the repository root, use Node 24, run `npm run setup`, then `npx tsc -p connectors/salesforce-mcp`. Start the stdio process with `node connectors/salesforce-mcp/dist/index.js`. Provide `SALESFORCE_INSTANCE_URL` and either `SALESFORCE_ACCESS_TOKEN` or `SALESFORCE_CLIENT_ID` and `SALESFORCE_REFRESH_TOKEN`. Include `SALESFORCE_CLIENT_SECRET` for confidential clients. Set `SALESFORCE_LOGIN_URL` for a sandbox. The default `SALESFORCE_API_VERSION` is `60.0`.

## Object manifest

`salesforce.describe_objects` lists Account, Contact, Lead, Opportunity, Case and Task with their fields, status values and relations, and which tools read or write them. CoWork calls it itself; the model does not see it.
Guided mode returns only selected objects and projected fields without describing the org. In broader modes, when the org is configured it reads each object's describe (GET only) for labels, active picklist values and custom fields; without credentials, or for an object whose describe fails, the built-in definitions are returned.
The whole live read gets 12 seconds; past that the built-in definitions are returned, so a slow org does not hold up the connector's other calls. Long and rich text areas are marked as personal data on every object.
Record links use `SALESFORCE_INSTANCE_URL` and are left out unless it is `https://`.

See `docs/enterprise-connectors.md` for the contract.
