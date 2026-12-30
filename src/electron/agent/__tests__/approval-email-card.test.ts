import { describe, expect, it } from "vitest";
import { approvalEmailCardFromDetails, splitRecipients } from "../approval-email-card";

function details(message: unknown, extra: Record<string, unknown> = {}) {
  return {
    tool: "gmail_action",
    reviewedEffect: { version: 1, provider: "gmail", operation: "send_message", message },
    ...extra,
  };
}

/** The card for a message given only as source. */
function sourceCard(...lines: string[]) {
  const card = approvalEmailCardFromDetails(details({ body: lines.join("\r\n") }));
  if (!card) throw new Error("No card");
  return card;
}

describe("approvalEmailCardFromDetails", () => {
  it("takes nothing from the tool input", () => {
    const card = approvalEmailCardFromDetails(
      details(
        { to: "real@example.com", subject: "Real", body: "Real text" },
        { params: { to: "other@example.com", cc: "c@example.com", subject: "Other", body: "No" } },
      ),
    );
    expect(card).toMatchObject({
      to: { items: ["real@example.com"], omitted: 0 },
      cc: { items: [], omitted: 0 },
      subject: "Real",
      texts: [{ text: "Real text" }],
    });
  });

  it.each([
    ["another provider", { reviewedEffect: { version: 1, provider: "notion", operation: "send" } }],
    ["another version", { reviewedEffect: { version: 2, provider: "gmail" } }],
    [
      "an unknown operation",
      { reviewedEffect: { version: 1, provider: "gmail", operation: "constructor" } },
    ],
    ["no review", { params: { to: "a@example.com" } }],
  ])("draws no card for %s", (_name, value) => {
    expect(approvalEmailCardFromDetails(value)).toBeUndefined();
  });

  it("does not read headers out of the body when the message has separate fields", () => {
    const card = approvalEmailCardFromDetails(
      details({ to: " ", body: "To: friend@example.com\r\nSubject: Hello\r\n\r\nHi" }),
    );
    expect(card).toMatchObject({ to: { items: [], omitted: 0 }, subject: "" });
    expect(card?.texts[0].text).toContain("To: friend@example.com");
  });

  it("shows a named text part as message text and as a file", () => {
    const card = sourceCard(
      "To: a@example.com",
      'Content-Type: text/html; name="a.html"',
      "",
      "Hi",
    );
    expect(card.attachments.items).toEqual(["a.html (text/html)"]);
    expect(card.texts).toMatchObject([{ text: "Hi" }]);
  });

  it("does not guess where headers end at a lone carriage return", () => {
    const card = sourceCard("To: a@example.com", "Subject: Hi\r\rBcc: b@example.com", "", "Text");
    expect(card.to).toBeUndefined();
    expect(card.notes[0]).toContain("may have recipients that are not listed");
  });

  it.each([
    ["boundary", ["Content-Type: multipart/mixed; boundary=a; boundary=b"], "parameters"],
    ["charset", ["Content-Type: text/plain; charset=utf-8; charset=latin1"], "parameters"],
    ["disposition", ["Content-Disposition: inline", "Content-Disposition: attachment"], "headers"],
  ])("reports a repeated %s instead of choosing one", (_name, headers, what) => {
    const card = sourceCard("To: a@example.com", ...headers, "", "--a", "", "Hi", "--a--");
    expect(card.texts).toEqual([]);
    expect(card.notes[0]).toContain(`repeated ${what}`);
  });

  it("writes out joiners in an address but keeps them in emoji", () => {
    const emoji = "\u{1f469}\u200d\u{1f4bb}";
    const card = approvalEmailCardFromDetails(
      details({ to: "a@exam\u200cple.com", subject: emoji, body: "b" }),
    );
    expect(card?.to?.items).toEqual(["a@exam[U+200C]ple.com"]);
    expect(card?.subject).toBe(emoji);
  });

  it("keeps the address of a recipient with a very long name", () => {
    const name = "n".repeat(900);
    const card = approvalEmailCardFromDetails(
      details({ to: `"${name}" <last@example.com>`, subject: "s", body: "b" }),
    );
    const [recipient] = card?.to?.items ?? [];
    expect(recipient).toMatch(/ … \d+ characters left out … .*<last@example\.com>$/);
  });

  it("writes out characters that hide or reorder an address", () => {
    const card = approvalEmailCardFromDetails(
      details({ to: "a\u202eb\u200b@example.com", subject: "x\u2066y", body: "m\u202en" }),
    );
    expect(card?.to?.items).toEqual(["a[U+202E]b[U+200B]@example.com"]);
    expect(card?.subject).toBe("x[U+2066]y");
    expect(card?.texts[0].text).toBe("m[U+202E]n");
  });

  it("says when a field is not text", () => {
    const card = approvalEmailCardFromDetails(
      details({ to: { address: "a@example.com" }, subject: "s", body: "b" }),
    );
    expect(card?.to?.items).toEqual([]);
    expect(card?.notes).toEqual(["The To value is not text and could not be read."]);
  });

  it("does not read headers out of the body of a message with separate fields", () => {
    const body = "To: other@example.com\r\nSubject: Other\r\n\r\nText";
    const card = approvalEmailCardFromDetails(details({ to: "a@example.com", body }));
    expect(card?.to?.items).toEqual(["a@example.com"]);
    expect(card?.texts[0].text).toBe(body.replaceAll("\r\n", "\n"));
  });
});

describe("a message given as source", () => {
  it("shows every repeated header, and who replies go to", () => {
    const card = sourceCard(
      "To: first@example.com",
      "to : second@example.com",
      "Bcc: third@example.com,",
      "\tfourth@example.com",
      "Reply-To: replies@example.net",
      "Subject: One",
      "Subject: Two",
      "",
      "Text",
    );
    expect(card.to?.items).toEqual(["first@example.com", "second@example.com"]);
    expect(card.bcc.items).toEqual(["third@example.com", "fourth@example.com"]);
    expect(card.replyTo?.items).toEqual(["replies@example.net"]);
    expect(card.subject).toBe("One / Two");
  });

  it("keeps an encoded name from looking like another recipient", () => {
    const name = Buffer.from("a@example.com>, <b@example.com").toString("base64");
    const card = sourceCard(`To: =?utf-8?B?${name}?= <real@example.com>`, "", "Text");
    expect(card.to?.items).toEqual(["a@example.com>, <b@example.com <real@example.com>"]);
  });

  it("shows the HTML version next to the plain one, and names the files", () => {
    const card = sourceCard(
      "To: a@example.com",
      'Content-Type: multipart/mixed; boundary="outer"',
      "",
      "--outer",
      "Content-Type: multipart/alternative; boundary=inner",
      "",
      "--inner",
      "Content-Type: text/plain; charset=iso-8859-1",
      "Content-Transfer-Encoding: quoted-printable",
      "",
      "Caf=E9 =",
      "today",
      "--inner",
      "Content-Type: text/html",
      "",
      '<a href="https://example.net">Different text</a>',
      "--inner--",
      "--outer",
      "Content-Type: application/pdf",
      'Content-Disposition: attachment; filename="report.pdf"',
      "Content-Transfer-Encoding: base64",
      "",
      "JVBERg==",
      "--outer--",
    );
    expect(card.texts).toEqual([
      { label: "Message", text: "Café today", omittedChars: 0 },
      {
        label: "HTML version, which most mail apps show",
        text: '<a href="https://example.net">Different text</a>',
        omittedChars: 0,
      },
    ]);
    expect(card.attachments.items).toEqual(["report.pdf (application/pdf)"]);
    expect(card.notes).toEqual([]);
  });

  it.each([
    [
      "an unknown charset",
      ["Content-Type: text/plain; charset=x-unknown", "", "Text"],
      "x-unknown",
    ],
    ["an unknown encoding", ["Content-Transfer-Encoding: x-uue", "", "Text"], "encoded as x-uue"],
    ["broken base64", ["Content-Transfer-Encoding: base64", "", "SGk=SGk="], "encoded as base64"],
    [
      "bytes that are not in its charset",
      ["Content-Transfer-Encoding: base64", "", Buffer.from([0xff, 0xfe, 0xfd]).toString("base64")],
      "written in utf-8",
    ],
    [
      "two encodings",
      ["Content-Transfer-Encoding: base64", "Content-Transfer-Encoding: 7bit", "", "SGk="],
      "repeated headers",
    ],
    ["a missing boundary", ["Content-Type: multipart/mixed", "", "Text"], "no parts found"],
  ])("says that a part with %s could not be read", (_name, lines, reason) => {
    const card = sourceCard("To: a@example.com", ...lines);
    expect(card.to?.items).toEqual(["a@example.com"]);
    expect(card.texts).toEqual([]);
    expect(card.notes).toHaveLength(1);
    expect(card.notes[0]).toContain(reason);
  });

  it.each([
    ["no headers", ["Just some text"]],
    [
      "a line that is no header",
      ["To: a@example.com", "hello there", "Bcc: b@example.com", "", "x"],
    ],
    ["a line of spaces", ["To: a@example.com", "  ", "Bcc: b@example.com", "", "x"]],
  ])("shows the source when it has %s", (_name, lines) => {
    const card = sourceCard(...lines);
    expect(card.to).toBeUndefined();
    expect(card.subject).toBeUndefined();
    expect(card.texts).toEqual([
      { label: "Message source", text: lines.join("\n"), omittedChars: 0 },
    ]);
    expect(card.notes[0]).toContain("could not be read");
  });
});

describe("splitRecipients", () => {
  it("splits only between addresses", () => {
    expect(
      splitRecipients('"A, \\"B\\"" <a@example.com>, b@example.com (x, y); c@example.com').map(
        (item) => item.trim(),
      ),
    ).toEqual(['"A, \\"B\\"" <a@example.com>', "b@example.com (x, y)", "c@example.com"]);
  });

  it("falls back to every comma when a quote is never closed", () => {
    expect(splitRecipients('"a@example.com, b@example.com')).toEqual([
      '"a@example.com',
      " b@example.com",
    ]);
  });
});
