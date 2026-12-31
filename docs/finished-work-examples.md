# Finished work in the examples gallery

## What this should solve

A prompt tells you what you could ask for. A finished example lets you judge whether the answer would be worth using. On Home, open the message box's **…** menu, select **Browse examples** and choose **Finished work**. Pick a format, inspect the result and use **Start a draft** to adapt the approach to your inputs.

The examples are fictional. Nothing in the gallery reads a workspace, calls a model, sends a message or schedules work. The draft stays editable. Using an example carries over the method and quality criteria. The names, figures and conclusions stay in the example.

![The offline event page in the Finished work gallery in Calm dark mode](../.github/screenshots/finished-work.png)

## Try it

- **Compare two readings of the same data.** Open **Spreadsheet**. April sales rose 11.0% overall. Clear **Include linen** and they fell 3.5%. Download the workbook to change the source numbers and check the chart.
- **Test a real decision.** In **Presentation**, advance to the cost table. An €18 delivery quote would put the order €6 over budget. In **Email**, check exactly what the supplier is asked to do before charging anyone.
- **Try the limits.** In **Website**, change the night and watch the entrance instructions. In **Research**, open the sign-in sheets and the survey. Try the handover’s **Text view**. In **Software**, split €0.02 among three people. In **Automation**, replay a night and then try a conflicting count.
- **Inspect the request.** Choose **View prompt** to see reusable instructions, then expand **Original example brief** to compare them with the fictional inputs. Going back restores the current preview. Expand a preview for more room. Escape returns to the gallery, then closes it.

The file button saves the original example. The two **Logic · TS** downloads contain the functions used by the calculator and simulation. The workbook contains both comparisons regardless of which one is visible. Changes made in a preview are temporary.

## Implementation plan

1. **Make the standard visible.** Show the actual result for each of the eight formats below. Give the reader a brief and point out one choice worth borrowing. Keep the existing Tasks, Build and Bots prompts available.
2. **Make the evidence inspectable.** Include editable Office originals, a responsive page, source records, working software and a local simulation. Reuse the studio figures from the [desktop journey](core-desktop-experience.md) and the replenishment decision from [artifact review](artifact-review.md).
3. **Make reuse deliberate.** Put a short, self-contained request in the existing composer. Keep draft replacement, model choice, workspace permissions and submission under the user's control. Do not silently add examples to unrelated prompts or personal memory.
4. **Test both the artifact and the interaction.** Inspect the exported files, change inputs, check failure cases and exercise the built desktop. Keep the evidence for factual correctness separate from human judgments about craft.

## Acceptance criteria

| Output | What the example must demonstrate | What would disqualify it |
| --- | --- | --- |
| Presentation | The decision, cost breakdown and action if a quote is late are legible at presentation size. | Approving the order without knowing freight. |
| Spreadsheet | A reader can trace the movement back to source rows, change an input and get a new result. | A typed total or a percentage without a meaningful denominator. |
| Website | Someone can choose an evening and find an event on a small screen or with a keyboard. | Dead links, hidden access information or external dependencies. |
| Research | A specific claim leads to the relevant records, the strongest competing explanation and a test. | Substituting bookings or survey responses for attendance. |
| Document | A new team member can tell where to go, what to do, when and whom to contact if the plan fails. | A gap in ownership or an instruction that only makes sense with the chat open. |
| Email | The recipient can answer the request in one reply and knows what remains unconfirmed. | An implied order, invented promise or accidental send. |
| Software | A working utility demonstrates an invariant, a boundary and a recoverable invalid input. | Rounding away a cent or leaving a stale result on screen after invalid input. |
| Automation | A dry run shows how an ordinary event, replay, missing evidence and recovery change the outcome. | Duplicate action, silent omission or activating a live schedule. |

### Why the gallery

We considered a separate library, adding examples to every model request and using the existing gallery. The gallery keeps Home focused on current work, lets people inspect examples before taking action and adds no ongoing prompt cost. Personal examples saved for a bot remain separate.

## Maintaining the examples

The format list, original briefs and reusable drafts live in [examples.ts](../src/renderer/components/finished-work/examples.ts). Each example has one decision a reader can test. Keep that decision aligned with its file, preview and acceptance check. The gallery loads on demand. A feature-specific import failure leaves the prompt tabs available.

- Keep sample files such as the [listening night page](../src/renderer/components/finished-work/samples/ondas.html) self-contained and use fictional inputs. The website preview is a fixed, bundled document with scripting disabled. Never interpolate workspace HTML into that frame.
- For Office edits, open the saved files again. Render each presentation slide and the one-page handover from the edited originals, replace their WebP previews and check the slide descriptions and handover transcript. Verify that the table, notes and text remain editable. The cover uses a generated still life of the fictional order.
- In the workbook, update the numeric inputs on **Source**. Confirm that formulas, saved values, chart references and the gallery preview agree. Try blanks, a zero baseline and a reversal of the result. Inspect the printed pages and check both sheets for overflow.
- Keep the text downloads assembled from the same material as their previews. Run the TypeScript logic in isolation before using it as a reference. A simulated action must never call a service.

### Local verification

From the repository root with Node 24 or newer and desktop dependencies installed, run the focused checks and build the clients.

```sh
npx vitest run src/renderer/components/finished-work src/electron/agent/artifact-review/__tests__/finished-work.test.ts src/host/web/__tests__/WebApplication.test.ts src/renderer/host/browser-host-bridge.test.ts
npm run build:electron
npm run build:react
npm run build:web
COWORK_QA_FINISHED_WORK=1 node scripts/qa/desktop-journey-smoke.mjs warm light empty
COWORK_QA_FINISHED_WORK=1 node scripts/qa/desktop-journey-smoke.mjs calm dark empty
COWORK_QA_FINISHED_WORK=1 node scripts/qa/desktop-journey-smoke.mjs terminal dark empty
```

The desktop harness uses a disposable profile with the control plane restricted to `127.0.0.1`. It exercises all eight downloads, keyboard navigation, the compact layout at 130% zoom, preview state, draft replacement and the absence of a submitted task. Use `COWORK_QA_SCREENSHOTS` for captures or set `COWORK_QA_DESKTOP_ARCHIVE` to a local test build of `app.asar` to exercise archive downloads. Testing an archive does not establish that a signed installer works.

For the paired browser, use a fresh local workspace on `127.0.0.1`. Check that example files are requested only after opening the gallery. Interrupt the first presentation download and verify **Retry file**. Save each example and compare the file with its source. Open the saved website offline and change nights using the arrow keys at a width of 320 pixels.

## Measuring whether this helps

Use the [20-brief comparison kit](finished-work-comparison.md) to compare first deliveries, repair time, preferences, elapsed time and cost. The checks above verify the files and the product flow. A blind comparison of new outputs is still needed to measure any improvement in quality.
