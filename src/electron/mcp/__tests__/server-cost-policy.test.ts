import { describe, expect, it } from "vitest";
import { MESHY_COST_POLICY } from "../../meshy/meshy-server";
import {
  AUTOMATIO_COST_POLICY,
  costPolicyForServer,
  RUNPOD_COST_POLICY,
  SHADEFORM_COST_POLICY,
} from "../server-cost-policy";
import { chargeExceedsLimit, chargeLines, pendingCharge } from "../tool-costs";

const asks = (policy: typeof RUNPOD_COST_POLICY, tool: string) => {
  const charge = pendingCharge(policy, "task", "server", tool);
  return charge !== null && chargeExceedsLimit(charge);
};

describe("costPolicyForServer", () => {
  it("knows the servers from the registry, and the same ones added by hand", () => {
    expect(costPolicyForServer({ registryId: "meshy" })).toBe(MESHY_COST_POLICY);
    for (const server of [
      { registryId: "runpod" },
      { url: "https://mcp.runpod.io/" },
      { url: "https://mcp.getrunpod.io/" },
      { args: ["-y", "@runpod/mcp-server@latest"] },
      { args: ["-y", "mcp-remote", "https://mcp.runpod.io/"] },
    ])
      expect(costPolicyForServer(server), JSON.stringify(server)).toBe(RUNPOD_COST_POLICY);
    expect(costPolicyForServer({ registryId: "shadeform" })).toBe(SHADEFORM_COST_POLICY);
    expect(costPolicyForServer({ url: "https://mcp.shadeform.ai" })).toBe(SHADEFORM_COST_POLICY);
    expect(costPolicyForServer({ registryId: "automatio" })).toBe(AUTOMATIO_COST_POLICY);
    expect(costPolicyForServer({ url: "https://automatio.ai/api/v1/mcp" })).toBe(
      AUTOMATIO_COST_POLICY,
    );
  });

  it("has none for other servers", () => {
    expect(costPolicyForServer(undefined)).toBeNull();
    expect(costPolicyForServer({ url: "https://docs.runpod.io/mcp" })).toBeNull();
    expect(costPolicyForServer({ registryId: "sentry", url: "not a url" })).toBeNull();
  });
});

describe("GPU cloud tools", () => {
  it("always asks for a call that rents, changes or deletes", () => {
    for (const tool of [
      "create-pod",
      "pod-action",
      "update-pod",
      "delete-pod",
      "create-cluster",
      "create-endpoint",
      "create-network-volume",
      "deploy-hub-repo",
      "run-endpoint",
      "exec-pod",
    ])
      expect(asks(RUNPOD_COST_POLICY, tool), tool).toBe(true);
    for (const tool of [
      "instances_create",
      "instances_update",
      "instances_restart",
      "instances_delete",
      "volumes_create",
      "volumes_delete",
      "templates_delete",
      "ssh_keys_delete",
    ])
      expect(asks(SHADEFORM_COST_POLICY, tool), tool).toBe(true);
  });

  it("asks for a tool it has never heard of, and not for a read", () => {
    expect(asks(RUNPOD_COST_POLICY, "a-tool-added-later")).toBe(true);
    expect(asks(RUNPOD_COST_POLICY, "list-pods")).toBe(false);
    expect(asks(SHADEFORM_COST_POLICY, "instances_list_types")).toBe(false);
  });

  it("says what the card's question is about, without naming a price", () => {
    const charge = pendingCharge(RUNPOD_COST_POLICY, "task", "server", "create-pod")!;
    expect(chargeLines(charge)).toEqual([RUNPOD_COST_POLICY.unlistedNote]);
  });
});

describe("Automatio tools", () => {
  it("names the published price, and asks for a tool without one", () => {
    const charge = pendingCharge(AUTOMATIO_COST_POLICY, "task", "server", "web_read_url")!;
    expect(chargeLines(charge)).toEqual(["Costs about 1 credit."]);
    expect(asks(AUTOMATIO_COST_POLICY, "web_read_url")).toBe(false);
    expect(asks(AUTOMATIO_COST_POLICY, "image_analyze")).toBe(true);
    const transcript = pendingCharge(
      AUTOMATIO_COST_POLICY,
      "task",
      "server",
      "youtube_transcript",
    )!;
    expect(chargeLines(transcript)).toEqual(["Costs about 15 credits."]);
  });

  it("does not ask about the price of a free tool", () => {
    expect(pendingCharge(AUTOMATIO_COST_POLICY, "task", "server", "browser_batch_status")).toBe(
      null,
    );
  });

  it("asks before starting a job, and not for a look at one", () => {
    for (const tool of ["publish_website", "browse_web", "run_task"])
      expect(asks(AUTOMATIO_COST_POLICY, tool), tool).toBe(true);
    for (const tool of [
      "get_website_job",
      "list_website_jobs",
      "get_browse_job",
      "get_task",
      "list_tasks",
    ])
      expect(pendingCharge(AUTOMATIO_COST_POLICY, "task", "server", tool), tool).toBeNull();
  });
});
