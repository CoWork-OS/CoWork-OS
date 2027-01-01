# Adding an Integration

How to add a model provider, a hosted MCP server, a connector or a skill to CoWork OS. Each section lists every file to change and the test that checks it.

First check whether you need a change at all. People can already use a service without one:

- An API that speaks the OpenAI or Anthropic format works through **OpenAI-Compatible (Custom)** or **Anthropic-Compatible (Custom)** in **Settings > AI & Models > Model Access**.
- Any MCP server can be added by its address or command in **Settings > Tools & Integrations**.

A built-in entry saves people that setup, and it is something we then keep working.

## Which one to add

| You have | Add |
| --- | --- |
| An API that serves models | [A model provider](#a-model-provider) |
| An MCP server at a public `https` address | [A hosted MCP server](#a-hosted-mcp-server) |
| A service with an API but no MCP server | [A connector](#a-connector) |
| Know-how or a workflow that existing tools can carry out | [A skill](#a-skill) |

## What to say in the pull request

Adding your own service is welcome. Please say that it is yours, and include:

- **Who runs it.** The legal entity, with a link to a page that names it.
- **For a model provider, where the models come from.** If you resell another company's models, say whether you are allowed to. The models and prices must be on a public page.
- **What happens to people's data.** Keep claims out of the app's text; link to the page that explains them.
- **How you tested it.** One real chat or sign-in with the running app (`npm run dev`), and a screenshot of the new entry. If you couldn't, say so.

Reasons we have said no before: no named operator, no explanation of discounted access to other companies' models, and services whose purpose is to sit between people and their provider as a privacy proxy. In each case the custom entry above still works.

## A model provider

For an API in the OpenAI or Anthropic format. [#1121](https://github.com/CoWork-OS/CoWork-OS/pull/1121) is a good example of everything except the icon.

1. `src/shared/types.ts`: add the id to `CUSTOM_LLM_PROVIDER_TYPES`.
2. `src/shared/llm-provider-catalog.ts`: add the entry to `CUSTOM_PROVIDER_CATALOG`. Choose a standard model as the default. Uncensored models can be listed, but not as the default. Keep the description to what the service is.
3. `src/renderer/components/llm-provider-icons.tsx`: add the id to `PROVIDER_LOGOS`. Use `null` for a neutral icon, or put the logo in `src/renderer/assets/provider-icons/` and list its source in the README there.
4. `docs/providers.md`: add a row to both provider tables.
5. `src/electron/agent/llm/__tests__/provider-factory-custom-config.test.ts`: test the address, the key and the default model, as the tests for other presets do.
6. `src/electron/agent/llm/__tests__/pricing-coverage.test.ts`: list each model without a known price in `KNOWN_UNPRICED`, with the reason. Its cost then shows as unknown instead of $0.

```bash
npx vitest run src/electron/agent/llm/__tests__/provider-factory-custom-config.test.ts \
  src/electron/agent/llm/__tests__/pricing-coverage.test.ts
npm run type-check
```

A provider that needs its own sign-in, request format or background service is a larger change. Open an issue first.

## A hosted MCP server

For a server you or the vendor runs. Nothing is installed on the person's computer. [#1315](https://github.com/CoWork-OS/CoWork-OS/pull/1315) is a complete example.

The server must use streamable HTTP. If it needs a sign-in, use MCP OAuth with dynamic client registration, because the app has no client id or key for your service. A server that only takes the person's own API key in a header uses `remoteAuth: "api-key"` with `apiKeyHeader`. It is installed turned off, and the key is entered under **Configure**.

If its tools can rent machines or spend the person's money in another way without a published price, add it to `src/electron/mcp/server-cost-policy.ts` too, so each such call asks.

1. `src/electron/mcp/registry/hosted-mcp-servers.ts`: add the entry in alphabetical order. `homepage` is the page that documents the server. Leave `tools` empty: the server reports its tools once connected.
2. `src/electron/mcp/__tests__/MCPRegistryManager.test.ts`: raise the counts of hosted servers, and of those with OAuth if yours uses it.
3. Run `npm run connectors:inventory`. It updates `docs/connector-inventory.md`; don't edit that file by hand.

```bash
npx vitest run src/electron/mcp/__tests__/MCPRegistryManager.test.ts \
  src/electron/mcp/__tests__/connector-inventory.test.ts
```

Two open pull requests that each add a server change the same counts. The second one to be merged needs an update from `main`.

## A connector

For a service without an MCP server of its own. A connector is a small MCP server in this repository that runs on the person's computer. Open an issue first, so we can agree on the tools.

1. Copy `connectors/templates/mcp-connector/` to `connectors/<service>-mcp/` and write the tools in `src/index.ts`. The [connector contract](enterprise-connectors.md#connector-contract) covers names, results, safe retries and errors.
2. Read credentials from environment variables, and never log them.
3. `package.json`: add the connector to the `build:connectors` script. Nothing else compiles it.
4. Add a `README.md` with setup steps. `connectors/linear-mcp/README.md` shows the layout.
5. Run `npm run connectors:inventory`.

```bash
cd connectors/<service>-mcp && npm install && npm run build
```

## A skill

For work the agent can already do with its tools, when it needs instructions, a workflow or a template. No app code changes.

1. `resources/skills/<name>.json`: the manifest, with the prompt and its routing: when to use the skill, when not to, and at least three examples of each.
2. `resources/skills/<name>/SKILL.md`: the guide. Longer material goes in `references/`, scripts in `scripts/`.
3. `resources/skills/_evals/routing-contracts.json`: raise `positiveExamples` and `negativeExamples` by the number of examples you added.
4. Run `npm run connectors:inventory`.

```bash
npm run skills:check
```

The full rules are in the [Skills Quality Spec](skills-quality-spec.md).

## Before you open the pull request

Run `npm run verify` once, then follow [Making a pull request](contributing.md#making-a-pull-request). Ask in [Discussions](https://github.com/CoWork-OS/CoWork-OS/discussions) or in #contributors on [Discord](https://discord.gg/UjykKwjhRC) if you get stuck.
