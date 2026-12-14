import { parentPort, workerData } from "node:worker_threads";
import type { DiscoveryRequest } from "./file-discovery-client";
import { runWithDiscoveryContext } from "./file-discovery-context";
import { discoverGlob } from "./glob-discovery";
import { GrepDiscovery } from "./grep-discovery";

async function discover(request: DiscoveryRequest) {
  return runWithDiscoveryContext(request.context, async () => {
    if (request.kind === "glob") return discoverGlob(request.workspace, request.input).results;
    return new GrepDiscovery(request.workspace).findFilesToSearch(
      request.input.basePath,
      request.input.globPattern,
      request.input.agentRoleId,
      new Map(),
    );
  });
}
const port = parentPort;
if (port) {
  void discover(workerData as DiscoveryRequest).then(
    (result) => port.postMessage({ result }),
    (error: unknown) =>
      port.postMessage({ error: error instanceof Error ? error.message : String(error) }),
  );
}
