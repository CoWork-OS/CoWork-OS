/**
 * Validation for a pinned SSH host key ("<keytype> <base64>").
 *
 * The value ends up as one line of a known_hosts file that ssh trusts, so it is
 * checked as a whole string and rejected rather than cleaned up: exactly one
 * allowed key type, one space, and a base64 body. No other whitespace, no
 * newlines, no markers such as "@cert-authority" or "@revoked", no host
 * patterns. The decoded key blob must also name the same key type.
 */

export const SSH_HOST_KEY_TYPES = [
  "ssh-ed25519",
  "ecdsa-sha2-nistp256",
  "ecdsa-sha2-nistp384",
  "ecdsa-sha2-nistp521",
  "ssh-rsa",
] as const;

export type SshHostKeyType = (typeof SSH_HOST_KEY_TYPES)[number];

/** Upper bound for the base64 body; a 16384-bit RSA key is about 2.8k characters. */
const MAX_HOST_KEY_BASE64_LENGTH = 4096;

const HOST_KEY_PATTERN =
  /^(ssh-ed25519|ecdsa-sha2-nistp256|ecdsa-sha2-nistp384|ecdsa-sha2-nistp521|ssh-rsa) ([A-Za-z0-9+/]+={0,2})$/;

export interface ParsedSshHostKey {
  keyType: SshHostKeyType;
  base64: string;
}

function decodeBase64(base64: string): Uint8Array | null {
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

/** Returns the key type named inside an SSH public key blob, or null if malformed. */
function blobKeyType(blob: Uint8Array): string | null {
  if (blob.length < 4) return null;
  const length = ((blob[0] << 24) | (blob[1] << 16) | (blob[2] << 8) | blob[3]) >>> 0;
  if (length < 1 || length > 64 || blob.length < 4 + length) return null;
  let type = "";
  for (let i = 4; i < 4 + length; i++) type += String.fromCharCode(blob[i]);
  return type;
}

/** Parses a pinned host key, returning null for anything that is not exactly one valid key. */
export function parseSshHostKey(value: unknown): ParsedSshHostKey | null {
  if (typeof value !== "string") return null;
  const match = HOST_KEY_PATTERN.exec(value);
  if (!match) return null;
  const keyType = match[1] as SshHostKeyType;
  const base64 = match[2];
  if (base64.length > MAX_HOST_KEY_BASE64_LENGTH || base64.length % 4 !== 0) return null;
  const blob = decodeBase64(base64);
  if (!blob || blobKeyType(blob) !== keyType) return null;
  // The blob must carry key material after the type name (ed25519 is exactly 51 bytes).
  if (keyType === "ssh-ed25519" ? blob.length !== 51 : blob.length < 4 + keyType.length + 32) {
    return null;
  }
  return { keyType, base64 };
}

export function isValidSshHostKey(value: unknown): value is string {
  return parseSshHostKey(value) !== null;
}
