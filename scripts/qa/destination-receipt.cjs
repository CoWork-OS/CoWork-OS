// Synthetic destination only. Derive a signed result from the frozen intent and
// independent read-back in this fixture. CoWork only receives the public key.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const digest = (value) => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");

exports.publish = (directory, privateKey, actionId, origin, route, changes) => {
  const committedAt = Date.now();
  const records = changes.map(({ id, type, expected, observed, closure }) => ({
    type,
    id,
    expectedDigest: digest(expected),
    observedDigest: digest(observed),
    ...(closure
      ? { closure: { ...closure, referenceDigest: digest(["reference", id, actionId]) } }
      : {}),
  }));
  const payload = Buffer.from(
    JSON.stringify({
      version: 2,
      origin,
      actionId,
      accountId: "qa",
      route,
      committedAt,
      checkedAt: Date.now(),
      records,
    }),
  );
  const file = path.join(directory, actionId + ".json");
  fs.writeFileSync(
    file + ".tmp",
    JSON.stringify({
      payload: payload.toString("base64url"),
      signature: crypto.sign(null, payload, privateKey).toString("base64url"),
    }),
    { flag: "wx", mode: 0o600 },
  );
  fs.renameSync(file + ".tmp", file);
};
