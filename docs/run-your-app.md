# Run your project's app

**Run**, beside the session's title, starts your project's app and opens its page beside the
conversation. It is there when the project's `package.json` has a `dev` or a `start` script.

- **Which copy runs**: the session's own checkout. In a session with its own branch you see that
  branch, and two sessions can run theirs at the same time.
- **How it starts**: with the package manager your project uses (npm, pnpm, Yarn or Bun) and the
  `PATH` of your terminal. `dev` comes before `start`.
- **Missing packages**: CoWork OS says so first. **Install and run** installs them in that
  checkout, and nothing is installed without that click.
- **While it runs**: the button says **Running**. Click it for the output, **Open**, **Restart** and
  **Stop**. The app also stops when you quit CoWork OS.
- **When it doesn't start**: you see the end of its output. **Run again** tries once more, and **Ask
  the agent to fix it** sends the command and the output to the session.

If the top folder has no app, CoWork OS looks one folder below it and in `apps/`. With several apps
you choose one. A session runs one app at a time. When one fails, the panel also lists the others.

## What it can't do

- It starts only Node.js projects, and only apps with a page. Electron and Expo projects have no
  button. For other commands, use the [terminal](terminal-tabs.md).
- The app gets a free port in `PORT`, and as an option where its program takes one, such as Vite or
  Next.js. On macOS and Linux an app with a fixed port is found there too. On Windows, or on Linux
  without `lsof`, the app has to use `PORT`.
- The app gets only a few variables of your computer, such as `PATH` and `HOME`. Put the others in
  the project's own `.env` file.
- It has to answer within 90 seconds, or it is stopped.

## Who can use it

Only you, in the desktop app, and not guests of a shared session. The app is your project's own code
and runs as if you had started it in your terminal, outside the agent's sandbox. So **Run** needs an
[access profile](access-profiles.md) that allows commands, like the terminal. The agent can't
press it.

The [app check](live-checks.md) `scripts/qa/run-app.mjs` covers this in the real app.
