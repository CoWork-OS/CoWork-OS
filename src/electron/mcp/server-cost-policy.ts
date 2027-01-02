/**
 * Which MCP servers have a cost policy (see tool-costs.ts): Meshy with its published price
 * list, Automatio, where some tools have no fixed price, and the GPU clouds, where a call can
 * rent a machine or erase one.
 *
 * A GPU cloud's server acts on the person's own account, outside the app's rental flow with
 * its price, estimate and budget. So every tool that is not a known read asks each time, also
 * when it was "always allowed" before. The reads are listed by name instead of trusting the
 * server's hints: a tool the vendor adds later asks until it is reviewed here.
 */
import { isMeshyServerConfig, MESHY_COST_POLICY } from "../meshy/meshy-server";
import type { ToolCostPolicy } from "./tool-costs";
import type { MCPServerConfig } from "./types";

type ServerIdentity = Pick<MCPServerConfig, "registryId" | "args" | "url">;

function gpuCloudPolicy(vendor: string, reads: string[]): ToolCostPolicy {
  return {
    vendor,
    unit: "dollars",
    limit: 0,
    costs: {},
    freeTools: new Set(reads),
    askEveryTime: true,
    unlistedNote: `This changes your ${vendor} account. It may start a charge that runs until you end it, or delete something for good. CoWork OS does not know the price and sets no budget here, so every such call asks.`,
  };
}

/** Tools marked read-only in the vendor's reviewed list (runpod-mcp tests/specgen-annotations.test.ts). */
export const RUNPOD_COST_POLICY = gpuCloudPolicy("Runpod", [
  "describe-tool",
  "endpoint-health",
  "get-account",
  "get-account-limits",
  "get-balance",
  "get-capacity",
  "get-catalog-repo",
  "get-catalog-repo-readme",
  "get-catalog-template",
  "get-cluster",
  "get-cost-center",
  "get-cpu-type",
  "get-data-center",
  "get-endpoint",
  "get-endpoint-build",
  "get-endpoint-cold-start-metrics",
  "get-endpoint-request-metrics",
  "get-endpoint-worker-metrics",
  "get-external-volume",
  "get-global-volume",
  "get-gpu-type",
  "get-job-status",
  "get-network-volume",
  "get-organization",
  "get-organization-group",
  "get-organization-invite",
  "get-organization-role",
  "get-organization-role-capabilities",
  "get-organization-user",
  "get-pod",
  "get-public-template-readme",
  "get-queued-pod",
  "get-registry",
  "get-secret",
  "get-ssh-keys",
  "get-tag",
  "get-template",
  "get-template-readme",
  "list-audit-logs",
  "list-billing",
  "list-catalog-repos",
  "list-cluster-billing",
  "list-cluster-pods",
  "list-clusters",
  "list-cost-center-resources",
  "list-cost-centers",
  "list-cpu-types",
  "list-data-centers",
  "list-delegations",
  "list-endpoint-billing",
  "list-endpoint-builds",
  "list-endpoint-releases",
  "list-endpoint-workers",
  "list-endpoints",
  "list-external-volumes",
  "list-global-volumes",
  "list-gpu-types",
  "list-guides",
  "list-hub-repos",
  "list-network-volume-billing",
  "list-network-volumes",
  "list-organization-group-members",
  "list-organization-groups",
  "list-organization-invites",
  "list-organization-roles",
  "list-organization-users",
  "list-pod-billing",
  "list-pods",
  "list-public-endpoints",
  "list-public-templates",
  "list-queued-pods",
  "list-registries",
  "list-secrets",
  "list-serverless-billing",
  "list-tag-resources",
  "list-tags",
  "list-templates",
  "lookup-concept",
  "read-guide",
  "read_journal",
  "search-concepts",
  "search-docs",
  "stream-pod-logs",
  "stream-worker-logs",
]);

/** The "Read" column of https://docs.shadeform.ai/interfaces/mcp. */
export const SHADEFORM_COST_POLICY = gpuCloudPolicy("Shadeform", [
  "instances_get",
  "instances_list",
  "instances_list_types",
  "ssh_keys_get",
  "ssh_keys_list",
  "templates_get",
  "templates_list",
  "templates_list_featured",
  "volumes_get",
  "volumes_list",
  "volumes_list_types",
]);

/**
 * Fixed prices from https://automatio.ai/api/v1/catalog. Tools not listed here, such as the
 * metered ones, ask each time.
 */
export const AUTOMATIO_COST_POLICY: ToolCostPolicy = {
  vendor: "Automatio",
  unit: "credits",
  limit: 0,
  costs: {
    web_search: { low: 1, high: 1 },
    web_read_url: { low: 1, high: 1 },
    web_screenshot: { low: 2, high: 2 },
    crypto_get_prices: { low: 3, high: 3 },
    crypto_get_market_data: { low: 5, high: 5 },
    reddit_domain_posts: { low: 5, high: 5 },
    reddit_user: { low: 5, high: 5 },
    youtube_video_info: { low: 15, high: 15 },
    youtube_comments: { low: 15, high: 15 },
    youtube_transcript: { low: 15, high: 15 },
    youtube_search: { low: 15, high: 15 },
    twitter_user: { low: 15, high: 15 },
    twitter_user_tweets: { low: 15, high: 15 },
    twitter_tweet_comments: { low: 15, high: 15 },
    twitter_tweet: { low: 15, high: 15 },
    twitter_followers: { low: 15, high: 15 },
    twitter_verified_followers: { low: 15, high: 15 },
    twitter_users: { low: 15, high: 15 },
    email_send: { low: 3, high: 3 },
  },
  freeTools: new Set([
    "browser_scripts",
    "browser_batch_status",
    "browser_batch_rows",
    "browser_batch_cancel",
    // Not in the catalog. They only look up a job; starting one spends the credits.
    "get_website_job",
    "list_website_jobs",
    "get_browse_job",
    "get_task",
    "list_tasks",
  ]),
  askEveryTime: true,
  unlistedNote:
    "This uses your Automatio credits. CoWork OS does not know the price of this tool, so it asks. Your daily limit from the Automatio sign-in still applies.",
};

const SERVERS = [
  {
    registryId: "automatio",
    hosts: ["automatio.ai"],
    packageName: null,
    policy: AUTOMATIO_COST_POLICY,
  },
  {
    registryId: "runpod",
    hosts: ["mcp.runpod.io", "mcp.getrunpod.io"],
    packageName: "@runpod/mcp-server",
    policy: RUNPOD_COST_POLICY,
  },
  {
    registryId: "shadeform",
    hosts: ["mcp.shadeform.ai"],
    packageName: null,
    policy: SHADEFORM_COST_POLICY,
  },
];

function hostOf(url: string | undefined): string | null {
  try {
    return url ? new URL(url).hostname : null;
  } catch {
    return null;
  }
}

/**
 * Found by registry entry, and by address or package too, so a server the person added by
 * hand (the vendor's npm package, or a bridge to the hosted address) asks as well.
 */
export function costPolicyForServer(server: ServerIdentity | undefined): ToolCostPolicy | null {
  if (!server) return null;
  if (isMeshyServerConfig(server)) return MESHY_COST_POLICY;
  const args = (server.args ?? []).filter((arg) => typeof arg === "string");
  const hosts = [server.url, ...args].map(hostOf);
  const match = SERVERS.find(
    ({ registryId, hosts: known, packageName }) =>
      server.registryId === registryId ||
      hosts.some((host) => host !== null && known.includes(host)) ||
      (packageName !== null &&
        args.some((arg) => arg === packageName || arg.startsWith(`${packageName}@`))),
  );
  return match?.policy ?? null;
}
