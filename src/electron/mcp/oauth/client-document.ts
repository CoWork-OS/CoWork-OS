/**
 * OAuth Client ID Metadata Document: for a server that does not register clients itself, the
 * client ID is the address of a public document that describes CoWork OS. The provider reads it
 * there. It holds no secret, and it lives in the website's repository (`public/oauth/client.json`).
 */

/** Providers compare this as text with the `client_id` in the document: never change it. */
export const CLIENT_DOCUMENT_URL = "https://coworkosapp.com/oauth/client.json";

/** The `redirect_uris` in the document. A provider refuses any other address. */
export const CLIENT_DOCUMENT_REDIRECT_URIS: readonly string[] = [
  "http://127.0.0.1:18768/oauth/callback",
];

/** What RFC 9207 lets the app check in the answer that comes back through the browser. */
export interface ExpectedIssuer {
  issuer: string;
  /** The provider said that it always names itself, so an answer without it is refused. */
  required?: boolean;
}

/**
 * A dishonest server could send the person to another provider's sign-in page and then receive
 * that provider's code: with the public document every server sees the same client ID, and a
 * server that registers clients can hand out one from elsewhere. The answer names who gave it.
 */
export function answeredByAnother(
  answer: URLSearchParams,
  expected: ExpectedIssuer | undefined,
): boolean {
  if (!expected) return false;
  const issuer = answer.get("iss");
  return issuer === null ? Boolean(expected.required) : issuer !== expected.issuer;
}

/** The metadata must name the authorization server it was read from (RFC 8414 section 3.3). */
export function isIssuerOf(issuer: string | undefined, authorizationServer: string): boolean {
  const plain = (value: string) => value.replace(/\/$/, "");
  return issuer !== undefined && plain(issuer) === plain(authorizationServer);
}
