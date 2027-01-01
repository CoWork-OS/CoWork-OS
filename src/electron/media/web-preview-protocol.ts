import { createRequire } from "node:module";
import { createHash, randomUUID } from "crypto";
import type { WebPageMedia } from "./web-page-media";

/**
 * Serves in-app web page previews (the HTML artifact viewer) from their own
 * origin so their scripts can run.
 *
 * The viewer used to render previews with `srcdoc`, and a srcdoc document
 * inherits the app's Content Security Policy (`script-src 'self'`), so every
 * inline script in a generated page was blocked. Documents served here get the
 * policy below instead, and the renderer frames them with
 * `sandbox="allow-scripts …"` (no `allow-same-origin`), so they run in an
 * opaque origin with no access to the app, its storage or the preload API.
 *
 * Four kinds of page are registered, each behind an unguessable one-hour token:
 * HTML artifacts the viewer handler resolved inside the workspace (each on an origin of its own,
 * with the pictures, sound and video beside it; see web-page-media.ts), model-written
 * inline answer surfaces (answer-surfaces/html-surface-document.ts), the static
 * runner page that executes surface logic in workers (shared/answer-surfaces/logic.ts),
 * and connector screens, which bring a content policy of their own
 * (connector-screens/screen-csp.ts). All are untrusted content as far as this origin is
 * concerned.
 */
const WEB_PREVIEW_SCHEME = "cowork-preview";
const TOKEN_TTL_MS = 60 * 60 * 1000;
/** Bounds memory: previews are re-registered whenever the viewer reloads. */
const MAX_ENTRIES = 64;
const EXPIRED_MESSAGE = "This preview has expired. Reopen the page.";

/**
 * Inline scripts and styles plus data/blob assets are allowed; every network
 * fetch, navigation target and form submission is not, so a preview cannot
 * load remote code or send data anywhere.
 */
export const WEB_PREVIEW_CSP =
  "default-src 'none'; " +
  "script-src 'unsafe-inline' blob:; " +
  "style-src 'unsafe-inline'; " +
  "img-src data: blob:; " +
  "font-src data:; " +
  "media-src data: blob:; " +
  "worker-src blob:; " +
  "connect-src 'none'; " +
  "frame-src 'none'; " +
  "form-action 'none'; " +
  "base-uri 'none'";

/** The policy of a page that may also show the media served from its own preview origin. */
export function webPageCsp(origin: string): string {
  return WEB_PREVIEW_CSP.replace("img-src ", `img-src ${origin} `).replace(
    "media-src ",
    `media-src ${origin} `,
  );
}

/** Previews never need device, payment or clipboard access. */
export const WEB_PREVIEW_PERMISSIONS_POLICY = [
  "camera=()",
  "microphone=()",
  "geolocation=()",
  "payment=()",
  "usb=()",
  "serial=()",
  "hid=()",
  "bluetooth=()",
  "clipboard-read=()",
  "clipboard-write=()",
  "display-capture=()",
  "screen-wake-lock=()",
  "publickey-credentials-get=()",
].join(", ");

type PreviewRecord = { html: string; expiresAt: number; csp: string; media?: WebPageMedia };

const previewStore = new Map<string, PreviewRecord>();
/** Content hash → live token, so reopening the same page reuses its URL. */
const tokenByContent = new Map<string, string>();

function getElectronProtocol(): typeof import("electron").protocol {
  return createRequire(__filename)("electron").protocol as typeof import("electron").protocol;
}

function dropToken(token: string): void {
  previewStore.delete(token);
  for (const [hash, mapped] of tokenByContent) {
    if (mapped === token) tokenByContent.delete(hash);
  }
}

function purgeExpired(now = Date.now()): void {
  for (const [token, record] of previewStore) {
    if (record.expiresAt <= now) dropToken(token);
  }
}

function textResponse(status: number, message: string): Response {
  return new Response(message, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}

export function registerWebPreviewScheme(): void {
  getElectronProtocol().registerSchemesAsPrivileged([
    // No fetch/CORS privileges: the page must not be able to read anything. Streaming only
    // lets a page's own video and sound play.
    { scheme: WEB_PREVIEW_SCHEME, privileges: { standard: true, secure: true, stream: true } },
  ]);
}

/** Registers preview HTML and returns the URL the viewer frames. */
export function createWebPreviewUrl(html: string): string {
  return registerPage(html, WEB_PREVIEW_CSP);
}

/** Registers a connector screen, served with the content policy worked out for it. */
export function createConnectorScreenUrl(html: string, csp: string): string {
  return registerPage(html, csp);
}

/**
 * Registers a workspace page that can show its own pictures, sound and video. Each page is an
 * origin of its own, so its policy reaches its files and no other page's. The same page keeps
 * its address until its HTML or one of the files it showed changes.
 */
export async function createWebPageUrl(html: string, media: WebPageMedia): Promise<string> {
  const hash = createHash("sha256")
    .update(["page", media.rootPath, media.pagePath, html].join("\0"))
    .digest("hex");
  purgeExpired();
  const existing = tokenByContent.get(hash);
  const existingRecord = existing ? previewStore.get(existing) : undefined;
  const unchanged = existingRecord?.media ? await media.continues(existingRecord.media) : false;
  const token = existing && unchanged ? existing : randomUUID();
  const origin = `${WEB_PREVIEW_SCHEME}://${token}`;
  storePage(token, hash, { html, csp: webPageCsp(origin), media });
  return `${origin}${media.address}`;
}

/**
 * The same content under the same policy keeps one live token (its expiry is extended) rather
 * than minting a new one on every viewer reload.
 */
function registerPage(html: string, csp: string): string {
  purgeExpired();
  const hash = createHash("sha256").update(csp).update("\0").update(html).digest("hex");
  const existing = tokenByContent.get(hash);
  const existingRecord = existing ? previewStore.get(existing) : undefined;
  if (existing && existingRecord) {
    keepInUse(existing, existingRecord);
    return `${WEB_PREVIEW_SCHEME}://local/${existing}`;
  }
  const token = randomUUID();
  storePage(token, hash, { html, csp });
  return `${WEB_PREVIEW_SCHEME}://local/${token}`;
}

/**
 * Extends a page's hour. Least recently used goes first: re-inserting moves a reopened page to
 * the back, so a surface still on screen is not evicted ahead of ones scrolled away long ago.
 */
function keepInUse(token: string, record: PreviewRecord): void {
  record.expiresAt = Date.now() + TOKEN_TTL_MS;
  previewStore.delete(token);
  previewStore.set(token, record);
}

function storePage(token: string, hash: string, page: Omit<PreviewRecord, "expiresAt">): void {
  previewStore.delete(token);
  while (previewStore.size >= MAX_ENTRIES) {
    const oldest = previewStore.keys().next().value;
    if (oldest === undefined) break;
    dropToken(oldest);
  }
  previewStore.set(token, { ...page, expiresAt: Date.now() + TOKEN_TTL_MS });
  tokenByContent.set(hash, token);
}

export function resolveWebPreviewRequest(rawUrl: string): Response {
  purgeExpired();
  let token = "";
  try {
    token = new URL(rawUrl).pathname.replace(/^\/+/, "");
  } catch {
    return textResponse(400, "Invalid preview URL");
  }
  const record = token ? previewStore.get(token) : undefined;
  // A page with media is only served on its own origin, which is what its policy names.
  if (!record || record.media) return textResponse(404, EXPIRED_MESSAGE);
  return pageResponse(record);
}

/** A page on an origin of its own, or one of the files it shows. */
async function resolveWebPageRequest(url: URL, rangeHeader: string | null): Promise<Response> {
  purgeExpired();
  const record = previewStore.get(url.hostname);
  if (!record?.media) return textResponse(404, EXPIRED_MESSAGE);
  if (sameAddress(url.pathname, record.media.address)) return pageResponse(record);
  // A page left open keeps playing: its files stay reachable while it asks for them.
  keepInUse(url.hostname, record);
  return record.media.serve(url.pathname, rangeHeader);
}

function sameAddress(left: string, right: string): boolean {
  try {
    return decodeURIComponent(left) === decodeURIComponent(right);
  } catch {
    return false;
  }
}

export async function handleWebPreviewRequest(
  request: Pick<Request, "url" | "headers">,
): Promise<Response> {
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return textResponse(400, "Invalid preview URL");
  }
  return url.hostname === "local"
    ? resolveWebPreviewRequest(request.url)
    : resolveWebPageRequest(url, request.headers.get("range"));
}

function pageResponse(record: PreviewRecord): Response {
  return new Response(record.html, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": record.csp,
      "Permissions-Policy": WEB_PREVIEW_PERMISSIONS_POLICY,
      "Referrer-Policy": "no-referrer",
      // Resource hints are outside the CSP; this keeps the page from resolving hostnames.
      "X-DNS-Prefetch-Control": "off",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export function isWebPreviewUrl(url: string | undefined | null): boolean {
  return typeof url === "string" && url.startsWith(`${WEB_PREVIEW_SCHEME}://`);
}

/**
 * Whether a frame's navigation must be stopped: a preview page may reload itself, but not
 * go anywhere else on its own (another preview's URL, about:blank, a data: page), where
 * the app would hand it the bridge's nonce and saved inputs on load. The app itself may
 * still point the frame at a new preview.
 */
export function shouldBlockPreviewFrameNavigation(details: {
  isMainFrame: boolean;
  currentUrl: string | undefined;
  targetUrl: string;
  initiatedByApp: boolean;
}): boolean {
  if (details.isMainFrame || details.initiatedByApp) return false;
  if (!isWebPreviewUrl(details.currentUrl)) return false;
  return details.targetUrl !== details.currentUrl;
}

/**
 * Registered on the default session only, on purpose: the in-app browser and
 * Canvas partitions cannot resolve cowork-preview:// URLs, so pages there
 * cannot read preview content even with a token. Do not add this handler to
 * other sessions.
 */
export function registerWebPreviewProtocol(): void {
  getElectronProtocol().handle(WEB_PREVIEW_SCHEME, handleWebPreviewRequest);
}
