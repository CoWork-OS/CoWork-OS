# Figma MCP Connector (MVP)

This connector exposes read-only Figma REST API calls (files, nodes, components, and styles) to CoWork OS through MCP tools.

## Requirements

- `FIGMA_ACCESS_TOKEN` (required): a Figma personal access token, sent in the `X-Figma-Token` header.

To create one, open Figma, click your profile menu, go to **Settings** > **Security**, and generate a new token under **Personal access tokens**. See Figma's guide for details: [Manage personal access tokens](https://help.figma.com/hc/en-us/articles/808570377115-Manage-personal-access-tokens).

## Build & Run

From the repository root:

```bash
cd connectors/figma-mcp
npm install
npm run build
FIGMA_ACCESS_TOKEN=your-token npm start
```

The server speaks MCP over stdio and waits for JSON-RPC messages on stdin.

## Tools

- `figma.health`: checks the token by calling `GET /v1/me` and returns the authenticated user handle (or ID).
- `figma.get_file`: fetches a Figma file by `fileKey` (from the file URL). Optional `ids` (comma-separated node IDs) and `depth` (node tree depth).
- `figma.get_file_nodes`: fetches specific nodes from a file by `fileKey` and required `ids` (comma-separated node IDs).
- `figma.get_file_components`: lists components in a file by `fileKey`.
- `figma.get_file_styles`: lists styles in a file by `fileKey`.
