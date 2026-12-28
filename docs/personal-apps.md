# Personal apps

On the desktop, open **More → My apps** and choose a saved workspace. In the Calm theme you can also open **Build → Build a personal app**. Choose **Create app**, or type `/app Make a tracker for equipment loans and draft overdue reminders` in the desktop composer.

Describe the information you want to keep, the views you need, and the actions you want to take on a record. Select **Generate preview**. Your configured model creates a definition with fields, views, and actions. Try the app with example data, then select **Install app**. The app starts with empty records in the chosen workspace. You can also install a starter template without a model.

## Use and change an app

Open an installed app from **My apps**, search for its name with **Cmd/Ctrl+K**, or pin it to the sidebar. Add records, filter and search them, edit individual fields, and open a row to prepare a draft. Record operations work locally, including when a model is unavailable. The returns tracker and equipment lending desk include local drafts you can review and copy.

To fill a record from a receipt or note, use the source-text option in the new record form. Paste text or select a text-based PDF, TXT, Markdown, or CSV file. CoWork reads the file locally and shows its text for review. PDF import supports up to 8 MB, 30 pages and 24,000 characters of selectable text. **Extract with configured model** sends the selected text and field definitions to your configured provider. Review the extracted values and their supporting quotes before saving. A second import of the same normalized source in that app returns the existing record. A missing date stays unknown. For image-only receipts, paste the text from an OCR tool or enter the fields directly.

Use **Change app** to describe a revision. The model receives the request and current definition. **View and action changes** shows which items will be added, changed, or removed. Expand an item to compare settings such as filters, sorts, and layout, or a draft's recipient, message, and record fields. **History** shows the same comparison before you restore an older version. When the proposal is compatible with existing records, the interactive preview lets you try it with a disposable copy of up to 25 records per collection. Record values stay local.

## Review a schema migration

After generating a proposal that adds, changes, or removes fields, select **Review record changes**. CoWork checks every saved record in the affected app. The preview shows the number of records affected, counts for each field, and examples of values before and after the change. To try it, ask to turn a text field containing scores into a number field and remove an obsolete notes field.

- Supported conversions include decimal text to number, yes/no or true/false text to a checkbox, ISO date text to a date, and ordinary values to text. Values without a valid conversion and choice values removed from a field become blank if the field is optional. A required field needs a valid value or a proposed default. A missing required value blocks applying the changes.
- Removed fields disappear from the active app. Their saved values stay in the profile and can reappear when you restore a version that includes them. For new migrations, CoWork saves the original values locally when a conversion, replacement, or clearing overwrites them.
- Keep existing collections when proposing an app revision. To change a currency unit or relation target, or switch between a formula and a stored field, add a new field.

Select **Apply migration** to save the reviewed change. An edit, addition, or deletion of a record while you review can invalidate the preview. Review the current records again before applying. **Manage app → History** offers the same review when restoring a version with field changes. Select the version from before a migration to preview recovery of its original values. Recovery works while the migrated field schema is active, including after view or action edits. It preserves unrelated record edits and blocks a restore when a value to be recovered has changed since the migration. **Review schema only** instead previews how the older schema would use today's values. Older migrations made before recovery was added have no saved originals. Deleting a record also deletes its recovery data.

## Link records and switch views

Install the **Project tracker** starter to try **Projects** and **Tasks**. Add a project, switch to Tasks, and select the project in the task’s **Project** field. You can open the linked project from the task and open its tasks from the project’s **Linked records** section. Remove a record’s incoming links before deleting it. If an earlier layout hides a linked collection, restore the layout that shows it to edit those links.

- **All tasks** shows a table of the collection. Search for a task or for the name of its linked project.
- **Task board** groups the same tasks by status. Use a card’s **Move** selector to change its saved status.
- **Due dates** shows a month of tasks. Use a day’s add button to prefill the date on a new task. Choose **Undated** to find tasks with a blank due date.

To build a similar app, ask for the collections, how they link, and which choice or date field each board or calendar should use. Existing apps can add collections or layouts through **Change app**. One relation field links to one record within the same installation. Exported templates carry the collection and view definitions. The separate data export includes the records and their links.

## Calculate values and chart records

The **Work estimates** starter multiplies **Hours** by **Hourly rate** to calculate the **Labor estimate** for each record. Formula results are read-only and recalculate as you edit the inputs. You can ask CoWork to add formulas that add, subtract, multiply, or divide numbers within a record, including the results of other formulas. Keep units consistent. Missing inputs and division by zero show a blank result.

Choose **Cost by status** to total labor estimates or **Work by status** to count records. Charts group by a choice or yes/no field. They use all records matching the view’s filters and search, including records beyond the current table page.

## Attach supporting files

Open a saved record and choose **Attach a file**. CoWork stores a copy in the local profile, with up to 10 files per record and 2 MiB per file. Use **Download** to save a copy or **Remove** to remove the attachment from the record. The original source file stays where it was.

Profile backups include the stored copies. Template exports and the JSON export of records omit attachment files. Download any attachments you need to share separately.

## Set a reminder on a record

Open a saved record and choose **Add reminder**. Enter a date, time, and message, then choose **Schedule reminder**. The equipment lending desk also offers **Remind me about this loan**, which fills in the loan’s due date and suggests a message. Open the record to edit or cancel any scheduled reminder.

CoWork shows the reminder in its notification inbox and uses your desktop alert preference. Click the notification to open the record. If CoWork was closed or the computer was asleep at the scheduled time, overdue reminders appear when CoWork is running again.

Each reminder is one-time and keeps the date, time, and message you confirmed. Archiving an app pauses delivery until the app is restored. Deleting a record removes its scheduled reminders. Sharing a template includes any reminder action the app defines. Each recipient schedules their own reminders.

## Refresh an imported record

Open an imported record and choose **Refresh from source**. Select one updated file or paste its text, then choose **Check source**. The app recognizes the current source even if the filename changes. If the contents belong to another record in the same app, open that record to make your edits.

For a changed source, enter updates manually or choose **Extract with configured model**. The model receives the displayed source text and field definitions. Review the current values, suggestions, and source excerpts. Select the fields you want to change, adjust their values if needed, then choose **Apply selected changes**. The record keeps its identity and every field you leave unselected. Both the old and new sources still identify that record during future imports.

Refresh is initiated from a saved record. CoWork reads the file you choose for that refresh using the same limits as an import. The existing filename is shown for reference.

## Import a folder of receipts or notes

Open an installed app and choose **Import folder** from its records view. Pick a local folder, select the documents you want, and choose **Review selected files**. Each file can become one record. For example, five separate receipts can become five purchases in a returns tracker. The importer accepts text-based PDF, TXT, Markdown and CSV files directly inside the folder. A CSV is treated as one source document.

Review the source text locally. You can fill in the fields yourself or choose **Extract selected with model**. The model receives the displayed text of each selected file and the field definitions. Check the proposed values and supporting quotes, then correct any mistakes. Choose **Save record** for one file, or **Mark reviewed** on several files and then **Save reviewed records**. If one file is unreadable or extraction fails, you can continue with the others.

The app recognizes previously saved source text even if the filename changes. Choose **View saved record** on a duplicate to check the original entry. A record keeps its source filename. The original files stay in place, and the folder choice lasts for the import session. To import newly added files, choose the folder again.

The picker lists up to 100 supported files and inspects up to 1,000 entries. Hidden files, links and subfolders are skipped. The single-file size and text limits also apply to folder imports.

## Create a Gmail draft from a record

1. In **My apps**, choose the **Client follow-ups** template. Try the action on the example record to see the message it would produce. Install the app and add a client, their contact email, and your next step together.
2. Open the saved record and choose **Draft follow-up in Gmail**. Select the connected Gmail account where you want the draft to appear. You can edit the recipient, subject, and message. To connect an account, open **Settings → Tools & Integrations → Connectors → Google Workspace** and authorize Gmail access.
3. Choose **Review Gmail draft**. Check the account and the exact message on the review screen, then choose **Create Gmail draft**. The receipt identifies the draft in that account. Open Gmail’s **Drafts** folder to finish editing or send it yourself.

To add the same capability to an existing app, choose **Change app** and ask, for example, “Add a merchant email field and a Gmail draft action for a return request using the item and purchase date.” Previewing, installing, and sharing the definition all work without connecting an account.

If the connection drops during creation, choose **Check draft status**. You can reopen the same record after restarting CoWork to see the reviewed account and message, even if you have since disconnected that account. If the result is uncertain, check **Drafts** in the reviewed account and choose **Record what I found in Gmail**. Recording that you found no matching draft lets you start a fresh review. Each new creation requires confirmation.

## Share or archive

**Export template** lets you review and download the definition. Field labels, default values, filter literals and draft templates are part of it; review any personal text in these before sharing. A recipient uses **Import template** to install an independent app in their workspace. The template contains no record rows or connector credentials.

### Update an installed app from a template

1. Open the installed app and choose **Manage app → Update from template**. Select the newer `.cowork-app.json` file from the template author. The review shows the target app and the incoming definition, including changes to views and actions.
2. Select **Review record changes** to check every saved record. CoWork shows changed fields, defaults, conversions and any values that would be hidden. If an update would clear or replace a saved value, correct the affected records or choose a compatible template. Removed fields keep their values in History.
3. If the template adds or changes Gmail draft behavior, approve those changes after reviewing the diff. Each draft still requires its own mailbox and message review.
4. Choose **Apply template update**. The update creates a new revision of the same installed app, keeping its name, record identities and attachments. A change to the app or its records invalidates the preview. Open **History** to review and restore an earlier version.

Template updates apply the file's definition, including changes to locally customized views and actions. CoWork recognizes identical and previously installed definitions. Choose update files from the author you expect.

**Manage app → Export with records** creates a separate JSON data file that includes records. Treat this as a data export. Template import accepts definition-only files. **Manage app → Archive app** removes the app from active lists while retaining its records. Use **View archived** to restore it.

Definitions, versions, pins and records live in the active profile database and are scoped by workspace and installation. Copying a workspace folder alone does not move its apps. Keep a profile backup to preserve installations and revision history. The settings-oriented CLI backup has a narrower scope.

## Supported apps

An app can define up to eight collections with text, number, fixed-currency, date, boolean, choice and relation fields. It can provide tables, boards, calendars, filters, sorts, counts and numeric totals, a record editor, local text drafts, Gmail draft actions, and one-time reminders. Message templates support literal text and substitutions from ordinary fields. Building custom websites and interactive prototypes remains available in the existing Build view. [Build view](live-canvas.md#build-view-calm)

## Desktop acceptance

From a built checkout, run `node scripts/qa/personal-apps-smoke.mjs`. Build the renderer and Electron first with `npm run build:react` and `npm run build:electron`. The runner creates a disposable profile and two workspaces. Its default provider is a scripted loopback endpoint. It writes a JSON report and screenshots into the temporary directory it prints.

For a real local authoring check, run the same script with `--live-local` and set `COWORK_QA_LOCAL_MODEL` to an installed Ollama model and `COWORK_QA_LOCAL_URL` to the loopback endpoint. The live check generates and installs apps, including a gallery loan tracker with a Gmail action. The scripted check exercises PDF extraction, revisions, restart and sharing. It uses synthetic Google accounts and an intercepted Gmail endpoint to check the selected mailbox, message, receipt, and duplicate handling.

Add `--folder-import` to exercise the native folder picker flow with temporary receipt files. Combine it with `--live-local` to check extraction of a receipt through the configured local model.

Add `--record-reminders` to exercise reminder scheduling, rescheduling, cancellation, and notification navigation after restart in a temporary profile.

Add `--source-refresh` to exercise unchanged and duplicate sources, updated PDF extraction, selective field updates, cancellation, and restart.

Add `--rich-views` to check links between collections, board moves and the calendar. Combine it with `--live-local` to test generation of these views with a local model.

Add `--charts-formulas-attachments` to check formula recalculation, filtered charts and a byte-for-byte attachment download after restart. Combine it with `--live-local` to check generation of a formula and a chart.

Run the desktop smoke with `--schema-migration` to check a generated field revision against saved records, stale previews, restart persistence, and recovery of removed fields through History.
Run `node scripts/qa/personal-apps-smoke.mjs --revision-diff` for the before-and-after view and Gmail action comparison, History, and offline record editing. Add `--theme=calm` to exercise Calm navigation. Set `COWORK_QA_DESKTOP_EXECUTABLE` to a packaged CoWork executable to run against that build.
Run `node scripts/qa/personal-apps-smoke.mjs --template-update` to check a file-based update, record preservation, explicit Gmail action approval and revision history after restart.
