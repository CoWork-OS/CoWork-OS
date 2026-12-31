# monday.com MCP Connector (MVP)

This connector exposes the monday.com GraphQL API to CoWork OS through MCP tools. It is read-only for now: it can check the connection and look up boards, nothing more.

## Requirements

- `MONDAY_API_TOKEN` (required): a personal monday.com API token.

To get one, open monday.com, click your profile picture, then **Developers**. In the Developer Center, go to **API token** > **Show** and copy the token. Account admins can also find it under **Administration** > **Connections** > **Personal API token**. monday's own walkthrough is here: https://developer.monday.com/api-reference/docs/authentication

The token carries the same permissions as your monday.com account, so treat it like a password.

## Build & Run

From the repository root:

```bash
cd connectors/monday-mcp
npm install
npm run build
MONDAY_API_TOKEN=your-token npm start
```

The server speaks MCP over stdio, so it waits for a client on stdin rather than printing anything.

## Tools

- `monday.health` — check the token works; returns the name of the user it belongs to.
- `monday.list_boards` — list boards (`id`, `name`, `state`, `board_kind`). Optional `limit` argument, defaults to 50.
- `monday.get_board` — get one board by its `boardId`, with the same fields as above.
