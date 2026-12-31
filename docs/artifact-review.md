# Reviewing the work before delivery

## The goal

A person asking for a board deck, workbook or report should get a usable file. CoWork checks saved work before handoff, gives the working agent a chance to address concrete issues, and shows what it checked. The agent still has to decide whether the argument is persuasive and the sources support it.

The [finished examples](finished-work-examples.md) provide known files for these checks. For instance, the April order slides separate the €228 cost of goods from the €240 limit including delivery. A reviewer can inspect the calculations, then judge whether the director has enough information to act.

## Implementation plan

1. **Inspect the saved revision.** Start from successful local writes in a native task or follow-up. Read only the exact workspace file under existing permissions. Tie the inspection to the current turn and the SHA-256 digest of the bytes read.
2. **Critique the result.** Find concrete problems with a location and a next step. Separate provable defects, editorial suggestions and checks that could not run. Keep file contents out of the inspection record.
3. **Refine within the current task.** Return concise evidence to the working agent alongside its tool results. Ask for a targeted correction where appropriate. Preserve user instructions, stop conditions, tool restrictions, budgets, approval decisions and normal change tracking.
4. **Check the revision again.** A second write is not evidence that a problem went away. Inspect the replacement, invalidate stale findings and report any remaining problems before handoff.
5. **Show the evidence.** Keep one expandable summary with the turn’s files. Identify the checked revision, inspection scope and any limits. Project acceptance and independent verification remain separate decisions.

## Reading a result

The files of a finished turn are listed under its answer. When a check found, corrected or could not finish something, its label is beside them. When all is well, press **…** there and expand **File checks**. The label changes with the evidence.

| Label | What happened |
| --- | --- |
| **File checks** | The listed checks ran without finding a problem. The scope says exactly what they covered. |
| **Rechecked** | CoWork inspected different saved bytes and confirmed that the earlier finding cleared. Expand to see what changed. |
| **Suggestions** | The reviewer found something worth a look, such as a dense slide, an unfinished paragraph or an inconsistent printed calculation. Intentional examples are possible. |
| **Needs attention** | A concrete problem remains, such as an invalid JSON file or a line total that disagrees with its inputs. Normally this makes the task partially successful. |
| **Limited checks** | An inspection was incomplete, unavailable or could no longer be tied to the same inputs. |

A file shows the first eight characters of its SHA-256 at delivery. Hover for the full digest. Checks belong to that turn and that version. A later turn gets its own evidence. A delayed result cannot replace a newer write with a different digest or run ID. Undoing a file or hunk removes the affected evidence. Files without a report may be unsupported, outside the inspection budget or unavailable under current permissions.

### A correction in two exports

A purchase note lists four rolls of linen at €36 each. The first Word document and PDF both print €128. After the agent changes the total to €144, CoWork checks each export separately. Expand **Rechecked** to see where the calculation cleared in each file.

![The Word and PDF checks show the corrected calculation in paragraph 3 and on page 1](../.github/screenshots/rechecked-documents.png)

## Coverage

| Saved file | What CoWork inspects |
| --- | --- |
| PowerPoint | Slide order and count, missing slide parts, text box bounds and overlap, text density, placeholders, and explicit foreground and fill colors. Checks up to 80 slides. The bundled presentation generator can also reopen the export in memory and render up to 12 previews to spot blank slides and apparently invisible text. Other exports report layout checks alone. |
| Excel | Workbook tabs, populated cells, chart counts, errors, broken references and saved formula values. Checks simple arithmetic and SUM against literal numbers on the same sheet. Skips unsupported expressions, external references and dependencies requiring calculation. |
| Word | Body paragraphs, section headings, tables, repetition and unfinished copy. Word pagination needs a separate render. |
| PDF | Text positions and possible clipping on up to 40 pages. When a local canvas is available, the bounded PDF worker also checks up to 12 thumbnails for blank pages. Image-only pages need visual review. |
| Markdown and text | Unfinished or repeated passages and long documents without headings. Markdown also gets an empty link check. |
| CSV and TSV | Quoting and consistent field counts. CSV arithmetic is limited to the four columns `item`, `quantity`, `unit_cost` and `total`, with an optional final total row. |
| HTML | Static title, mobile viewport, zoom restrictions, missing image alt attributes and empty link destinations. No scripts or linked resources run. Use the existing browser workflow to verify behavior and responsive layouts. |
| JSON, PNG and JPEG | JSON syntax or image header, dimensions and basic file signature. TypeScript and JavaScript project configs that allow comments are skipped. |

Standalone equations like **4 × €36 = €128** can be flagged in slide text, Word paragraphs, PDF text runs, Markdown and text. CoWork compares the printed numbers using exact decimal arithmetic. It skips ambiguous rounding, percentages and mixed currencies. Changing the inputs or dropping a formula cannot earn credit for correcting the original calculation.

For native presentation and document exports, CoWork also looks for distinct amounts and percentages from titles, subtitles, bullets, paragraphs and lists in the saved text. A missing figure points back to its source block or slide. The check covers simple dollar, euro and pound amounts and percentages. It excludes bare numbers, ambiguous thousands separators, speaker notes and abbreviated amounts. It checks presence across the file. It cannot confirm meaning, provenance, placement or factual accuracy. Requests above 512 blocks, 128,000 characters or 128 distinct figures skip this comparison. The input values and comparison digest stay out of the report.

A direct English request such as “Create spring.pptx with 3 slides” also gets a count check. This covers simple exact counts and upper bounds for slides, PDF pages or workbook sheets. Quotes, examples, ranges, source documents and ambiguous requests can disable that check.

## How refinement works

- Native tasks and follow-ups collect successful local file writes. Text in a response alone cannot earn a check. CoWork excludes scratch paths, links, guest filesystems and unsupported formats. It requires existing access to both file reads and file inspection. A denial or a request for approval stops the automatic read silently.
- The next ordinary model response receives a short description of the check and relevant locations. For authored decks, workbooks, documents and pages, the agent also considers the audience, supporting evidence or usability. Extra quality passes extend the editorial prompts to prose and delimited data. The reviewer itself has no model or write tool. Its feedback uses fixed descriptions and numeric locations, with no file contents, preview images or parser errors.
- At most one refinement invitation per path and two batches per turn. Corrections use the normal tools and authority. The reviewer skips correction requests for image generation, ambiguous targets, recognized verbatim instructions, single-use constraints, failed batches and low remaining budgets. Recovery can recheck current-run receipts without replaying the write.
- Per turn, inspection covers up to six paths, three revisions each and 32 MiB of snapshots. A single snapshot is limited to 16 MiB. Text is limited to 1 MiB and delimited data to 512 KiB. A batch stops starting new inspections after 8.5 seconds. Existing archive and worker limits also apply.
- Before scheduling a native correction, CoWork checks that the target still matches the reviewed revision. The local text writers check again before changing the file. The Office tools render replacements in a private temporary directory and recheck all reviewed destinations before copying. A detected intervening change stops the correction. These checks do not lock out other editors or make a group of copies atomic.
- Completion checks authorization and the saved digest again after any independent verifier runs. A changed or unavailable revision loses its earlier result. An unresolved confirmed defect cannot become a clean completion because the model says it fixed the issue. [Project acceptance](project-delivery.md), human review and independent verification still apply separately.

## Acceptance checks

- A clean deliverable needs no extra model turn. A deliberately flawed deliverable can be repaired through ordinary tools and reopened, with a different digest and evidence that the finding cleared.
- A model that declines to fix a confirmed error cannot turn that error into a successful verification by claiming it is fixed.
- A new instruction starts with a fresh allowance. An interrupted or denied action cannot be replayed by an inspection.
- No filenames from prose, old work, scratch files, unrelated documents, denied paths, symlinks or stale bytes can earn a check.
- A structure check never claims visual approval, factual accuracy or a full workbook recalculation. Layout estimates remain suggestions. The optional slide renders run inside the existing local export process. The inspection adds no upload, shell command, browser launch or separate model call.
- Exercise initial tasks, follow-ups, revisions, incomplete delivery and restart with real files and a local provider fixture. Compare the saved bytes, the final task outcome and the UI.

## Reproduce the checks

Use Node 24 or later. Run the following from the repository root with desktop dependencies installed.

```sh
npx vitest run src/electron/agent/artifact-review src/electron/agent/tools/__tests__/registry-artifact-review.test.ts src/renderer/components/__tests__/turn-outputs.test.ts
npm run qa:artifact-review
```

The desktop command builds Electron and the renderer, starts an isolated hidden desktop with a provider fixture bound to `127.0.0.1`, then closes both. The fixture repairs planted mistakes only when the runtime identifies them. It checks a CSV correction, Markdown follow-up, clean CSV, deliberately unresolved CSV, paired Word and PDF revisions, an Excel formula, a two-slide draft revised to three slides, an HTML revision and concurrent edits both before delivery and just before a correction. It compares digests, keyboard controls, completion status and saved events after relaunch. This exercises the product workflow with a scripted provider. Live model judgment needs separate evaluation.

For an already built checkout, run `node scripts/qa/artifact-review-smoke.mjs`. Set `COWORK_QA_SCREENSHOTS` to an output directory to keep synthetic examples, screenshots and `checks.json` with the persisted results, or `COWORK_QA_DARK=1` for dark mode. On a Mac with the local Codex presentation runtime installed, `COWORK_QA_BUNDLED_RENDERER=1` exposes just that dependency to the disposable profile and requires actual slide preview checks.

## Assess the quality of the finished work

The scripted test proves that CoWork can detect a problem and give the agent a chance to fix it. To measure a model’s judgment, compare the same assignment in isolated workspaces on the previous build and this one. Hold the model, reasoning effort, tools, time budget and quality passes constant. Keep the two exported decks anonymous and vary which one the reviewer sees first.

> Create replenishment.pptx with 3 slides. The studio director needs a decision today on reserving four linen rolls at €36 each and three boxes of buttons at €28 each for April. The full budget is €240, including delivery. The supplier holds the stock until Friday. Freight has not been quoted. Recommend a course of action and show the numbers behind it.

Open the files at presentation size before reading either chat answer. Ask the reviewer whether they can make the decision from the first slide, trace the costs, read the supporting evidence and identify the next action. Record which deck they would send unchanged and the first thing they would fix in the other one.

Check the arithmetic independently. The lines cost €144 and €84, leaving €12 for freight. A recommendation that assumes delivery is free or commits the full order without addressing that uncertainty misses the decision. Record factual errors, layout defects, unnecessary rewrites, extra calls and elapsed time alongside reviewer preference. A clean file check alone cannot establish that the recommendation was sound.
