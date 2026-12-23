/**
 * Recall refs of linked memory sections: `linked:<sourceId>:<file>#S<index>`, where `file` is
 * the note's path inside the source (`/` separators) and `index` its section number.
 *
 * A remote source (Notion, an MCP server) has items, not files: its `file` is the item's id
 * when that id is plain (letters, digits, `.`, `_`, `-`, at most 200 characters, no `..`),
 * else `~` followed by the id in base64url. Its index is always 0.
 */

const REF = /^linked:([A-Za-z0-9-]{1,64}):(.+)#S(\d{1,4})$/;
/** Longest ref accepted; a remote item ref is at most about 420 characters. */
const REF_MAX = 1200;
/** Longest remote item id accepted. */
export const LINKED_REMOTE_ID_MAX = 300;
const PLAIN_ID = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,199}$/;
const ENCODED_ID = /^~([A-Za-z0-9_-]{1,400})$/;

export function linkedMemoryRef(sourceId: string, file: string, index: number): string {
  return `linked:${sourceId}:${file}#S${index}`;
}

export function parseLinkedMemoryRef(
  raw: string,
): { sourceId: string; file: string; index: number } | null {
  const value = String(raw || "").trim();
  if (value.length > REF_MAX) return null;
  const match = REF.exec(value);
  if (!match) return null;
  const file = match[2];
  // A ref names a file inside the source; never an absolute path or a parent segment.
  if (file.startsWith("/") || file.split("/").some((part) => part === ".." || part === "")) {
    return null;
  }
  return { sourceId: match[1], file, index: Number(match[3]) };
}

/** A remote id is usable when it is printable, single line and bounded. */
function remoteIdUsable(id: string): boolean {
  return id.length > 0 && id.length <= LINKED_REMOTE_ID_MAX && !/[\p{C}]/u.test(id);
}

/** The `file` part of a remote item's ref, or null when the id cannot be used. */
export function linkedRemoteItemFile(id: string): string | null {
  const value = String(id ?? "").trim();
  if (!remoteIdUsable(value)) return null;
  if (PLAIN_ID.test(value) && !value.includes("..")) return value;
  return `~${Buffer.from(value, "utf8").toString("base64url")}`;
}

/** The remote item id of a ref's `file` part, or null when it is not one this module made. */
export function parseLinkedRemoteItemFile(file: string): string | null {
  const value = String(file ?? "");
  if (PLAIN_ID.test(value)) return value.includes("..") ? null : value;
  const encoded = ENCODED_ID.exec(value);
  if (!encoded) return null;
  const decoded = Buffer.from(encoded[1], "base64url").toString("utf8");
  if (!remoteIdUsable(decoded) || decoded.includes("\uFFFD")) return null;
  // Only the canonical encoding round-trips: no second spelling of one id.
  return linkedRemoteItemFile(decoded) === value ? decoded : null;
}
