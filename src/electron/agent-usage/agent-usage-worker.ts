import { parentPort } from "node:worker_threads";
import { AgentUsageReader, type AgentUsageReadOptions } from "./AgentUsageReader";

const reader = new AgentUsageReader();

parentPort!.on("message", (options: AgentUsageReadOptions) => {
  void reader.read(options).then(
    (report) => parentPort!.postMessage({ report }),
    (error: unknown) =>
      parentPort!.postMessage({ error: error instanceof Error ? error.message : String(error) }),
  );
});
