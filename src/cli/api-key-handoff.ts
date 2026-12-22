import type { ChildProcess } from "node:child_process";

/**
 * Tells the direct runner that the provider API key arrives on stdin. Every local account can
 * read a running process's arguments, so the key never goes there. Stdin also keeps it out of
 * the runner's environment, which processes started by the runner would inherit.
 */
export const API_KEY_STDIN_FLAG = "--api-key-stdin";

/** Writes the key to a runner started with {@link API_KEY_STDIN_FLAG} and a piped stdin. */
export function sendApiKey(child: Pick<ChildProcess, "stdin">, apiKey: string): void {
  // A runner that stops before it reads the key breaks the pipe; its exit code reports that.
  child.stdin?.on("error", () => {});
  child.stdin?.end(apiKey);
}

/** Reads the key sent by {@link sendApiKey}. No key is an error, not "keep the saved key". */
export async function receiveApiKey(input: AsyncIterable<string | Uint8Array>): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of input) chunks.push(Buffer.from(chunk));
  const apiKey = Buffer.concat(chunks).toString("utf8").trim();
  if (!apiKey) throw new Error("The API key did not reach the local runner. Nothing was saved.");
  return apiKey;
}
