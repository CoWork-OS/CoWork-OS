/** The WebRouter release the search provider runs, pinned with its dependencies. */
export const WEBROUTER_VERSION = "0.19.0";

/**
 * The keyless services WebRouter tries for a search, in its order, with the host each one
 * calls. Settings shows this list before the provider can be turned on, and every search
 * checks that `webrouter providers` still reports the same order.
 */
export const WEBROUTER_SEARCH_SERVICES: ReadonlyArray<{ id: string; name: string; host: string }> =
  [
    { id: "nimble", name: "Nimble", host: "sdk.nimbleway.com" },
    { id: "tavily", name: "Tavily", host: "api.tavily.com" },
    { id: "you-mcp", name: "You.com", host: "api.you.com" },
    { id: "exa-mcp", name: "Exa", host: "mcp.exa.ai" },
    { id: "parallel-mcp", name: "Parallel", host: "search.parallel.ai" },
    { id: "keenable", name: "Keenable", host: "api.keenable.ai" },
  ];
