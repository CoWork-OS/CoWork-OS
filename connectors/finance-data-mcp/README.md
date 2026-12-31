# Finance Data MCP Connector

Run one read-only provider per process. An MCP client such as CoWork OS starts
the connector over standard input and output. The connector sends HTTP GET
requests to a service you configure.

## Requirements

- Node.js 24 and npm.
- To call tools, including `health`, supply the service URL and a credential
  in the environment of the connector process. You can build the connector
  and list its tools without an account.

The service must implement the connector's `/cowork/...` routes and return JSON.
A provider's public API address alone may not work. Check which routes and
query parameters your service accepts before configuring it.

## Build & Run

From the repository root, run

```sh
cd connectors/finance-data-mcp
npm install --ignore-scripts --no-audit --no-fund --package-lock=false
npm run build
node dist/index.js --provider factset
```

The last command waits for MCP messages. For a client that starts in another
directory, use `node` as the command and pass the absolute path to the built
`dist/index.js`, followed by `--provider` and the provider ID, as separate arguments.
The flag takes precedence over `COWORK_FINANCE_PROVIDER`. Set one of them.
The connector lowercases the ID and exits if it is unknown.

### Configure the service

For each setting the connector checks the provider prefix first, then
`FINANCE_DATA_`. Use shared credentials only when the configured services
are meant to receive the same credential. Keep values out of version control.

| FactSet example | Shared fallback | Purpose |
| --- | --- | --- |
| `FACTSET_BASE_URL` | `FINANCE_DATA_BASE_URL` | Base address of the service, including any path prefix |
| `FACTSET_API_KEY` | `FINANCE_DATA_API_KEY` | First credential choice |
| `FACTSET_ACCESS_TOKEN` | `FINANCE_DATA_ACCESS_TOKEN` | Second choice |
| `FACTSET_TOKEN` | `FINANCE_DATA_TOKEN` | Third choice |
| `FACTSET_API_KEY_HEADER` | `FINANCE_DATA_API_KEY_HEADER` | Defaults to `Authorization` with a Bearer token. Another header such as `X-API-Key` receives the raw value. |
| `FACTSET_GET_NEWS_PATH` | `FINANCE_DATA_GET_NEWS_PATH` | Override the path for `factset.get_news` |

Credential order applies across prefixes. For example, a shared API key
takes precedence over a provider-specific access token.

### Change a path

The default path drops the provider ID and any leading `get_`, then adds
`/cowork/`. For example, `factset.health` uses `/cowork/health` and
`factset.get_news` uses `/cowork/news`. For an override, use the full uppercase
tool suffix, including `GET_` when present, followed by `_PATH`.

```sh
export FACTSET_BASE_URL=https://gateway.example.com/finance
export FACTSET_GET_NEWS_PATH=/v2/news
```

With these settings, `factset.get_news` uses
`https://gateway.example.com/finance/v2/news`. Supply the credential separately
through your client's environment settings.

## Tools

Every provider offers `health` and `search`. Prefix each tool with the ID and
a dot, for example `daloopa.search` or `egnyte.get_documents`.

| Provider | ID | Environment prefix | Additional tools |
| --- | --- | --- | --- |
| Daloopa | `daloopa` | `DALOOPA` | `get_financials`, `get_documents` |
| Morningstar | `morningstar` | `MORNINGSTAR` | `get_company_profile`, `get_market_data`, `get_financials` |
| S&P Global | `spglobal` | `SPGLOBAL` | `get_company_profile`, `get_financials`, `get_market_data` |
| FactSet | `factset` | `FACTSET` | `get_company_profile`, `get_financials`, `get_market_data`, `get_news` |
| Moody's | `moodys` | `MOODYS` | `get_company_profile`, `get_market_data`, `get_documents` |
| MT Newswires | `mtnewswires` | `MTNEWSWIRES` | `get_news` |
| Aiera | `aiera` | `AIERA` | `get_documents`, `get_news` |
| LSEG | `lseg` | `LSEG` | `get_company_profile`, `get_financials`, `get_market_data`, `get_news` |
| PitchBook | `pitchbook` | `PITCHBOOK` | `get_company_profile`, `get_financials` |
| Chronograph | `chronograph` | `CHRONOGRAPH` | `get_company_profile`, `get_financials`, `get_documents` |
| Egnyte | `egnyte` | `EGNYTE` | `get_documents` |

`health` takes no arguments. Other tools accept optional `query`, `companyId`,
`ticker`, `period`, `limit` and `filters`. Arguments become query parameters.
The connector serializes the `filters` object as JSON.
