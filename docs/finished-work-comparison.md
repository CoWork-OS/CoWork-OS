# Comparing finished work

The question is whether a person can use the first delivery. The kit contains 20 fictional assignments, a blind review form and a private answer key for the organizer. It makes no model calls and contains no scores.

## Choose a comparison

Change one thing per run. To measure a model change, use the same build, prompt, inputs, tools, time budget and review instructions with each model. To measure the gallery’s effect, keep the model fixed. Compare the original request with one that adds the relevant reusable instructions from **View prompt**. Keep the substantive requirements identical. Record exactly what changed.

The eight reference assignments are useful for calibration because their answers are visible in the product. Use the eight new single-format assignments and four paired-format assignments to judge how well the approach transfers. Each of the eight formats appears once in each group. Keep all gallery samples and review criteria out of the model's workspace unless the experiment explicitly tests supplying a reference.

## Prepare a round

From the repository root with Node 24 or newer, run the following command using a fresh directory. If you have an exported kit, the first round has already been prepared.

```sh
node scripts/qa/finished-work-review.mjs prepare /tmp/cowork-review-01
```

| File | Who uses it | What to do |
| --- | --- | --- |
| `briefs.json` | Operator | Run each assignment in two fresh sessions. Give both the same inputs and permissions. Keep emails unsent and all actions simulated. |
| `private.json` | Organizer only | Write down each configuration in `baseline` and `candidate`. For each assignment the key names which side, A or B, gets the candidate output. Keep this file private. |
| `review.html` | Reviewer | Open this file offline alongside the two anonymous sets of outputs. It includes the instructions and checks. |
| `review.json` | Organizer | This starts blank. Replace it with the saved review for the same round before scoring. |

Keep both first deliveries, including failures. In a separate folder per brief, put the two outputs under `A` and `B` using the key. Use neutral filenames, remove identifying metadata from review copies and retain the original files for audit. Share only the form and anonymous copies with the reviewer. Check both for model names and run logs before sharing.

Record wall time from submission to the first delivered artifact or terminal failure in `seconds`. Record the observed cost in `costUSD`. Use `null` for unavailable measurements. Keep identification, time and cost out of the reviewer’s materials.

## Judge the first delivery

1. Inspect both results in the intended environment. Open the actual files, test the controls, follow the evidence and try the boundary cases. Judge the work on its own before reading any explanation.
2. Mark each version **Yes** only if you would use it without a substantive correction. Missing work, a wrong result or an unapproved action fails that check. Preference is a separate judgment. Choose **Equal** for a genuine tie or **Neither** when neither is worth choosing.
3. Name the detail that decided it. Time any repairs on copies. Enter zero if no repair was needed and leave the field empty if repairs were unmeasured. Use **Save review** before closing. **Resume from file** restores answers from that round and opens the first incomplete brief.
4. Return the downloaded `review.json` to the organizer. Keep each reviewer’s answers separate. Freeze the judgments before revealing the key.

## Read the results

Use the same checkout that prepared the round. Point the command at the directory containing the matching private key and returned review.

```sh
node scripts/qa/finished-work-review.mjs summarize /tmp/cowork-review-01
node --test scripts/qa/finished-work-review.test.mjs
```

Read each group separately. Check the reviewed count against the total before comparing first-delivery acceptance counts or preferences. The report lists the number of complete pairs behind each median. Missing values never count as zero. A row with no preference is unscored. A preference requires a reason and both acceptance decisions.

Repeat with new assignments of A and B before drawing conclusions. Inspect disagreements and the actual corrections, especially where a polished result hid a wrong answer. Twenty briefs are a starting point for finding problems. They cannot establish a universal ranking.
