const fs = require("node:fs");
const assert = require("node:assert/strict");
const deliveryLog = process.env.COWORK_INBOX_SMOKE_DELIVERY_LOG;
assert(deliveryLog, "The inbox smoke runner must provide an isolated delivery log.");
const fetchActual = globalThis.fetch;
const requests = new Set();
globalThis.fetch = async (input, options) => {
  const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
  if (url.hostname === "oauth2.googleapis.com") {
    return Response.json({ access_token: "test-google-access", expires_in: 3600 });
  }
  if (url.hostname === "gmail.googleapis.com") {
    assert.equal(options.headers.Authorization, "Bearer test-google-access");
    if (url.pathname.endsWith("/profile")) {
      return Response.json({ emailAddress: "inbox@example.invalid" });
    }
    if (url.pathname.endsWith("/messages")) {
      assert.deepEqual(url.searchParams.getAll("labelIds"), ["INBOX", "UNREAD"]);
      return Response.json({ messages: [{ id: "fixture123" }] });
    }
    return Response.json({
      snippet: "The launch checklist is due Friday.",
      payload: { headers: [{ name: "Subject", value: "Synthetic launch checklist" }] },
    });
  }
  if (url.hostname === "chat.googleapis.com") {
    const requestId = url.searchParams.get("requestId");
    assert(requestId);
    assert.equal(
      JSON.parse(options.body).text,
      "Synthetic inbox brief. Launch checklist due Friday.",
    );
    const create = !requests.has(requestId);
    requests.add(requestId);
    fs.appendFileSync(deliveryLog, JSON.stringify({ requestId, create }) + "\n");
    if (create) throw new TypeError("Synthetic socket closed after the provider committed");
    return Response.json({ name: "spaces/p0test/messages/only-message" });
  }
  if (url.hostname !== "127.0.0.1") throw new Error("Inbox fixture allows loopback only");
  return fetchActual(input, options);
};
