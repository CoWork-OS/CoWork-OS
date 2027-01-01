/** Runs the real Codex (CODEX_REAL) and answers only for the account and its plan limits, which a
 * check can't have without a real sign-in. PLAN_LIMITS is the file with the limits. */
import { spawn } from "node:child_process";
import fs from "node:fs";
import readline from "node:readline";

const args = process.argv.slice(2);
const serves = args.includes("app-server");
const child = spawn(process.env.CODEX_REAL, args, {
  stdio: serves ? ["pipe", "pipe", "inherit"] : "inherit",
});
child.on("exit", (code) => process.exit(code ?? 1));
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => child.kill(signal));

if (serves) {
  const limits = () => JSON.parse(fs.readFileSync(process.env.PLAN_LIMITS, "utf8"));
  const tell = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
  const accounts = new Set();
  readline
    .createInterface({ input: process.stdin })
    .on("line", (line) => {
      const { id, method } = JSON.parse(line);
      if (method === "account/rateLimits/read") {
        tell({ id, result: { rateLimits: limits() } });
        return;
      }
      if (method === "account/read") accounts.add(id);
      child.stdin.write(`${line}\n`);
    })
    .on("close", () => child.stdin.end());
  readline.createInterface({ input: child.stdout }).on("line", (line) => {
    const message = JSON.parse(line);
    if (message.method === "account/rateLimits/updated") {
      tell({ ...message, params: { rateLimits: limits() } });
    } else if (accounts.delete(message.id)) {
      const account = { type: "chatgpt", email: "someone@example.com", planType: "plus" };
      tell({ ...message, result: { ...message.result, account } });
    } else {
      process.stdout.write(`${line}\n`);
    }
  });
}
