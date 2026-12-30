/**
 * Reads the source of an outgoing email so a person can check it before it is sent.
 *
 * This is stricter than the reader for incoming mail (`gateway/channels/email-client.ts`), which
 * repairs and guesses to get some text out of anything. Here a guess could show a message other
 * than the one that is sent, so every repeated header is kept, nothing is repaired, and a part that
 * cannot be read with certainty is reported instead of shown.
 */

const MAX_DEPTH = 8;
const MAX_PARTS = 100;

export type EmailSourceText = { kind: "plain" | "html"; text: string };

export type EmailSource = {
  /** Header values on one line each, still encoded, in order. A repeated header adds a value. */
  header(name: string): string[];
  texts: EmailSourceText[];
  /** Parts that are files or not text, named for the person. */
  attachments: string[];
  /** Parts that could not be read, described for the person. */
  unreadable: string[];
};

type Entity = { headers: Array<{ name: string; value: string }>; body: string };

/** Splits headers from the body, or undefined when a mail program could split them elsewhere. */
function readEntity(source: string): Entity | undefined {
  const headers: Entity["headers"] = [];
  const line = /([^\r\n]*)(\r\n|\n|\r|$)/y;
  while (line.lastIndex < source.length) {
    const [, text, end] = line.exec(source) ?? ["", "", ""];
    // Some programs end a line at a lone carriage return and others do not.
    if (end === "\r") return undefined;
    if (!text) return { headers, body: source.slice(line.lastIndex) };
    if (/^[ \t]/.test(text)) {
      const previous = headers.at(-1);
      if (!previous || !text.trim()) return undefined;
      previous.value = `${previous.value} ${text.trim()}`.trim();
    } else {
      const field = /^([!-9;-~]+)[ \t]*:(.*)$/.exec(text);
      if (!field) return undefined;
      headers.push({ name: field[1].toLowerCase(), value: field[2].trim() });
    }
    if (!end) break;
  }
  return { headers, body: "" };
}

function valuesOf(entity: Entity, name: string): string[] {
  return entity.headers.filter((header) => header.name === name).map((header) => header.value);
}

function parameters(header: string, name: string): string[] {
  const pattern = /;\s*([^\s=;]+)\s*=\s*("(?:[^"\\]|\\.)*"|[^;]*)/g;
  return [...header.matchAll(pattern)]
    .filter(([, key]) => key.toLowerCase() === name)
    .map(([, , value]) => {
      const text = value.trim();
      return text.startsWith('"') ? text.slice(1, -1).replace(/\\(.)/g, "$1") : text;
    });
}

function parameter(header: string, name: string): string | undefined {
  return parameters(header, name)[0];
}

function decodeText(bytes: Uint8Array, charset: string): string | undefined {
  try {
    return new TextDecoder(charset, { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

function base64Bytes(text: string): Uint8Array | undefined {
  const compact = text.replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(compact)) return undefined;
  if (compact.replace(/=+$/, "").length % 4 === 1) return undefined;
  return Buffer.from(compact, "base64");
}

function quotedPrintableBytes(text: string): Uint8Array {
  const chunks = text
    .replace(/=[ \t]*(?:\r\n|\n|\r)/g, "")
    .split(/((?:=[0-9A-Fa-f]{2})+)/)
    .map((chunk, index) =>
      index % 2 === 1 ? Buffer.from(chunk.replaceAll("=", ""), "hex") : Buffer.from(chunk, "utf8"),
    );
  return Buffer.concat(chunks);
}

/** Decodes `=?charset?B?…?=` words. A word that cannot be decoded stays as it is written. */
export function decodeEmailHeader(value: string): string {
  return value
    .replace(/(\?=)[ \t]+(?==\?)/g, "$1")
    .replace(
      /=\?([^?\s*]+)(?:\*[^?\s]*)?\?([bq])\?([^?\s]*)\?=/gi,
      (word, charset, encoding, text) => {
        const bytes =
          encoding.toLowerCase() === "b"
            ? base64Bytes(text)
            : quotedPrintableBytes(text.replaceAll("_", " "));
        return (bytes && decodeText(bytes, charset)) ?? word;
      },
    );
}

function fileName(type: string, disposition: string): string | undefined {
  const name = parameter(disposition, "filename") ?? parameter(type, "name");
  if (name !== undefined) return decodeEmailHeader(name);
  const extended = parameter(disposition, "filename*") ?? parameter(type, "name*");
  if (extended === undefined) return undefined;
  try {
    return decodeURIComponent(extended.replace(/^[^']*'[^']*'/, ""));
  } catch {
    return extended;
  }
}

/** The parts between the boundary lines, or undefined when there are none. */
function splitParts(body: string, boundary: string): string[] | undefined {
  const parts: string[] = [];
  const line = /([^\r\n]*)(\r\n|\n|\r|$)/y;
  let start = -1;
  let previousEnd = 0;
  while (line.lastIndex < body.length) {
    const at = line.lastIndex;
    const [, text, end] = line.exec(body) ?? ["", "", ""];
    const marker = text.trimEnd();
    if (marker === `--${boundary}` || marker === `--${boundary}--`) {
      // The line break before a boundary belongs to the boundary.
      if (start >= 0) parts.push(body.slice(start, Math.max(start, previousEnd)));
      start = line.lastIndex;
      if (marker.endsWith("--") && marker !== `--${boundary}`) return parts;
    }
    previousEnd = at + text.length;
    if (!end) break;
  }
  if (start < 0) return undefined;
  parts.push(body.slice(start));
  return parts;
}

function readPart(entity: Entity, result: EmailSource, budget: { parts: number }, depth: number) {
  const [type = "text/plain", ...moreTypes] = valuesOf(entity, "content-type");
  const [encodingValue = "7bit", ...moreEncodings] = valuesOf(entity, "content-transfer-encoding");
  const [disposition = "", ...moreDispositions] = valuesOf(entity, "content-disposition");
  const mimeType = /^[^\s;/]+\/[^\s;]+/.exec(type)?.[0].toLowerCase();
  const unreadable = (why: string) => {
    result.unreadable.push(`${mimeType ?? "unknown type"}, ${why}`);
  };
  if (budget.parts <= 0) return;
  budget.parts -= 1;
  if (budget.parts === 0) return unreadable("too many parts");
  // Mail programs disagree on which of two headers or parameters counts.
  if (moreTypes.length + moreEncodings.length + moreDispositions.length > 0) {
    return unreadable("repeated headers");
  }
  if (["boundary", "charset"].some((name) => parameters(type, name).length > 1)) {
    return unreadable("repeated parameters");
  }
  if (!mimeType) return unreadable("no valid type");

  if (mimeType.startsWith("multipart/")) {
    if (depth >= MAX_DEPTH) return unreadable("too many nested parts");
    const boundary = parameter(type, "boundary");
    const parts = boundary ? splitParts(entity.body, boundary) : undefined;
    if (!parts) return unreadable("no parts found");
    for (const part of parts) {
      const child = readEntity(part);
      if (child) readPart(child, result, budget, depth + 1);
      else result.unreadable.push("a part with invalid headers");
    }
    return;
  }

  const name = fileName(type, disposition);
  const isMessageText = mimeType === "text/plain" || mimeType === "text/html";
  const isFile = !isMessageText || /^attachment\b/i.test(disposition);
  if (isFile || name) result.attachments.push(name ? `${name} (${mimeType})` : mimeType);
  // A text part can have a name and still be shown as part of the message.
  if (isFile) return;

  const encoding = encodingValue.toLowerCase();
  const charset = parameter(type, "charset") || "utf-8";
  // The source was read as UTF-8, so a replacement character stands for bytes that are lost.
  if (entity.body.includes("\uFFFD")) return unreadable("damaged text");
  const bytes =
    encoding === "base64"
      ? base64Bytes(entity.body)
      : encoding === "quoted-printable"
        ? quotedPrintableBytes(entity.body)
        : ["7bit", "8bit", "binary"].includes(encoding)
          ? Buffer.from(entity.body, "utf8")
          : undefined;
  if (!bytes) return unreadable(`encoded as ${encoding.slice(0, 40)}`);
  const text = decodeText(bytes, charset);
  if (text === undefined) return unreadable(`written in ${charset.slice(0, 40)}`);
  if (text.trim()) result.texts.push({ kind: mimeType === "text/html" ? "html" : "plain", text });
}

/** Reads a message source, or undefined when its headers are not clear. */
export function readEmailSource(source: string): EmailSource | undefined {
  const entity = readEntity(source);
  if (!entity || entity.headers.length === 0) return undefined;
  const result: EmailSource = {
    header: (name) => valuesOf(entity, name.toLowerCase()),
    texts: [],
    attachments: [],
    unreadable: [],
  };
  readPart(entity, result, { parts: MAX_PARTS }, 0);
  return result;
}
