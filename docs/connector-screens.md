# Interactive screens from connectors

Status: Implemented in the desktop app.

A connector can answer with a small page instead of text alone: a ticket board, a form, a chart you
can filter. CoWork shows the page in the conversation, under the call that made it. The page comes
from the connector and follows the MCP Apps extension (`io.modelcontextprotocol/ui`), so a server
written for that standard needs nothing made for CoWork. It works with every model, because the
model only ever sees the tool's text answer.

## Using one

- Ask for something the connector has a screen for. The page appears in the conversation and stays
  there after the session is finished, after a restart, and while the connector is off.
- Click in the page as on any other. Reading runs at once. A click that changes something follows the
  session's permissions: when they say to ask, the question appears under the page with the exact
  arguments, and **Allow once** runs that one call.
- A page can propose a message to the agent or a link to open. Both wait for your OK.
- The line under the page names the connector and the internet addresses the page can reach.
  **Reload** starts the page again.
- When a tool shows the same page again in one turn, the older one folds to a single line.
- To turn screens off for one connector, open **Settings > Tools & Integrations**, choose **View Tools**
  for the server and switch off **Interactive screens**. Its tools then answer in text.

The agent's next turn is told what you did in a screen, and which calls never got a clear answer, so
it doesn't repeat them. It may be given a
short text that the page reports about itself, marked as untrusted.

## What a page can and can't do

| A page | Rule |
| --- | --- |
| Runs in | A sandboxed frame without an origin. It can't reach the app, the conversation, other pages, cookies or files |
| Internet | Nothing, unless its connector names public `https` or `wss` hosts and the session's network rules allow them. Local and private addresses are always refused, and so is a wildcard that would open an address the rules deny |
| Peer connections, pop-ups, frames, `eval` | Not available |
| Storage | `localStorage` lasts as long as the page. Up to 64 KB of view state is kept with the conversation when the page asks for it |
| Tools | Only its own connector's, except those the connector keeps for the agent. Each call takes the same policy, approval, pause and spending checks as a call by the agent |
| Asking you | Only right after you click in the page. After three refusals it can't ask again until it is reloaded |
| Copies of a conversation | Show the page to look at. It can't call tools there |

Tools that a connector marks for its screens alone (`visibility: ["app"]`) are never offered to the
agent, and a call to one by the agent is refused as unknown.

Limits: a page of 5 MB, a result of 4 MB, 100 screens per conversation, 60 calls a minute and four at
once per screen.

## Not supported

- Full-screen and picture-in-picture modes: a page is up to 720 px high, in the conversation.
- Pages inside a page (`frameDomains`), and access to the camera, microphone, location or clipboard.
- Sessions nobody follows in the app: messaging channels, sub-agents and scheduled runs get the text.
- The browser app, the CLI and the daemon. They don't offer screens to connectors, so tools answer in
  text there. The browser app says where a screen is shown.

## How it works

| Part | Where |
| --- | --- |
| Offering screens to a server, and reading the page | `src/electron/mcp/client/screen-capability.ts`, `src/electron/mcp/client/screen-page.ts` |
| Keeping the page, input and result of a call | `src/electron/connector-screens/keep-screen.ts`, `src/electron/connector-screens/screen-sql.ts` |
| Content policy and the script that runs before the page's own | `src/electron/connector-screens/screen-csp.ts`, `src/electron/connector-screens/screen-document.ts` |
| Calls from a page, through `ToolRegistry` | `src/electron/connector-screens/ConnectorScreenService.ts` |
| The messages between app and page | `src/renderer/utils/connector-screen-bridge.ts` |
| The page in the conversation | `src/renderer/components/MainContent/ConnectorScreenCard.tsx` |

Tests: `src/electron/connector-screens/__tests__/`,
`src/electron/mcp/client/__tests__/connector-screen-connection.test.ts`,
`src/electron/mcp/__tests__/connector-screen-tools.test.ts`,
`src/electron/agent/tools/__tests__/mcp-connector-screens.test.ts`,
`src/electron/ipc/__tests__/connector-screen-handlers.test.ts` and
`src/renderer/utils/__tests__/connector-screen-bridge.test.ts`. The whole flow, including a page that
tries to leave its sandbox, runs in the real app with `scripts/qa/connector-screens-steps.mjs`
(see [live checks](live-checks.md)).
