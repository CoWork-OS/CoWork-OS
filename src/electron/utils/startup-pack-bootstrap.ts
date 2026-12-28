import path from "node:path";
import { STARTUP_PACK_NAME, installStartupPack } from "./startup-pack";

// Imported first by the app and its database worker, so every later module can come from the pack.
installStartupPack(path.join(__dirname, "..", "..", STARTUP_PACK_NAME));
