# Vercel MCP Connector (MVP)

This connector exposes read-only Vercel REST API calls (projects and deployments) to CoWork OS through MCP tools.

## Requirements

- `VERCEL_TOKEN` (required): a Vercel access token. Create one in your Vercel [account settings](https://vercel.com/account/tokens); see Vercel's [REST API docs](https://vercel.com/docs/rest-api) for how tokens and team access work.

## Build & Run

```bash
npm install
npm run build
npm start
```

## Tools

- `vercel.health`: checks the token by reading the authenticated user and returns the username.
- `vercel.list_projects`: lists projects. Optional `limit` and `teamId`.
- `vercel.get_project`: gets one project by ID or name (`projectId`, required). Optional `teamId`.
- `vercel.list_deployments`: lists deployments, optionally filtered by `projectId`. Optional `limit` and `teamId`.
- `vercel.get_deployment`: gets one deployment by ID (`deploymentId`, required). Optional `teamId`.

## Team ID

Without `teamId`, Vercel answers for the token's default team. Pass `teamId` when the project or deployment belongs to a different team; otherwise Vercel will not find it. `vercel.health` does not take a `teamId`.
