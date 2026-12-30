import { describe, expect, it } from "vitest";
import { buildRawEmail } from "../gmail-compose";

const MIME_HEADERS = [
  "MIME-Version: 1.0",
  'Content-Type: text/plain; charset="UTF-8"',
  "Content-Transfer-Encoding: base64",
];

function decode(raw: string) {
  const message = Buffer.from(raw, "base64url").toString("utf8");
  const split = message.indexOf("\r\n\r\n");
  return {
    // Any line break counts here, because mail servers may accept a bare CR or LF.
    headers: message.slice(0, split).split(/\r\n|\r|\n/),
    body: Buffer.from(message.slice(split + 4), "base64").toString("utf8"),
  };
}

describe("buildRawEmail", () => {
  it("writes normal input unchanged", () => {
    const { headers, body } = decode(
      buildRawEmail({
        to: ["Reader <reader@example.com>", "second@example.com"],
        cc: "copy@example.com",
        bcc: "hidden@example.com",
        subject: "Weekly report: 3 items",
        body: "First line\nBcc: this is body text",
      }),
    );

    expect(headers).toEqual([
      "To: Reader <reader@example.com>, second@example.com",
      "Cc: copy@example.com",
      "Bcc: hidden@example.com",
      "Subject: Weekly report: 3 items",
      ...MIME_HEADERS,
    ]);
    expect(body).toBe("First line\nBcc: this is body text");
  });

  describe.each(["\r\n", "\n", "\r"])("with %j in a header value", (lineBreak) => {
    const extra = `${lineBreak}Bcc: someone@example.com`;

    it.each([
      ["to", { to: `reader@example.com${extra}` }],
      ["to list", { to: [`reader@example.com${extra}`] }],
      ["cc", { cc: `reader@example.com${extra}` }],
      ["bcc", { bcc: `reader@example.com${extra}` }],
      ["subject", { subject: `Hello${extra}` }],
    ])("adds no header line from %s", (_field, input) => {
      const { headers, body } = decode(buildRawEmail({ ...input, body: "Text" }));

      expect(headers).toHaveLength(1 + MIME_HEADERS.length);
      expect(headers.slice(1)).toEqual(MIME_HEADERS);
      expect(headers).not.toContain("Bcc: someone@example.com");
      expect(body).toBe("Text");
    });
  });

  it("does not let a blank line in a subject end the headers", () => {
    const { headers, body } = decode(
      buildRawEmail({ to: "reader@example.com", subject: "Hello\r\n\r\nInserted", body: "Text" }),
    );

    expect(headers).toEqual(["To: reader@example.com", "Subject: Hello Inserted", ...MIME_HEADERS]);
    expect(body).toBe("Text");
  });
});
