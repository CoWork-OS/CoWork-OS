// A process that starts a server like CoWork does and is then killed by the test.
import { startServer } from "../../server-process.ts";

const child = startServer(process.execPath, process.argv.slice(2), {});
console.log(child.pid);
setInterval(() => undefined, 60_000);
