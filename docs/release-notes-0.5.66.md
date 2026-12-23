# Release Notes 0.5.66

**Let one long step run to the end.** `cowork run --no-step-limit` is for work that doesn't split into short steps, such as a long build, a large migration or a big batch of files.

## Long steps on the command line

CoWork works through a plan step by step. By default a step gets 15 minutes and 32 model turns, and work that needs more was cut off there. With `--no-step-limit`, one step may take as long as the task:

```bash
cowork run "convert every report in ./reports to Markdown and check the result" --no-step-limit
```

- The limits of the whole task still apply: turns, tokens, cost and `--timeout-ms`.
- CoWork still stops a step that repeats itself without getting anywhere.
- Sub-agents keep the standard step limits.

See [Task results and exit codes](cli.md#task-results-and-exit-codes).

## Upgrade notes

- Nothing changes unless you use the flag.
- With `--remote`, the machine that runs the task needs 0.5.66 too.
- Coming from 0.5.64 or earlier? Read the [upgrade notes for 0.5.65](release-notes-0.5.65.md#upgrade-notes) first.
