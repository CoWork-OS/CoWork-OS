// Reads the journal from another thread for a moment, the way another process would.
import { DatabaseSync } from "node:sqlite";
import { parentPort, workerData } from "node:worker_threads";

const db = new DatabaseSync(workerData.file);
db.exec("BEGIN");
db.prepare("SELECT count(*) FROM changes").get();
parentPort.postMessage("reading");
setTimeout(() => {
  db.exec("ROLLBACK");
  db.close();
}, 300);
