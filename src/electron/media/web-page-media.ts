import * as fs from "fs/promises";
import * as path from "path";
import { isPathInside } from "../utils/path-containment";
import { mediaFileResponse, mediaErrorResponse } from "./media-protocol";

/**
 * The pictures, sound and video a previewed page refers to. The page is served at its place
 * in the workspace (`cowork-preview://<token>/site/index.html`), so its relative addresses work
 * as they do in a browser, including ones its scripts make up.
 *
 * Only media is served, never text a page could learn from, and the page cannot read what it
 * shows: the scheme has no fetch or CORS privileges and the content policy blocks connections.
 * Fonts need CORS, so `html-preview-assets.ts` puts them in the page instead.
 */
const MEDIA_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".apng": "image/apng",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
  ".bmp": "image/bmp",
  ".ico": "image/x-icon",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".oga": "audio/ogg",
  ".opus": "audio/ogg",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".flac": "audio/flac",
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mov": "video/mp4",
  ".webm": "video/webm",
  ".ogv": "video/ogg",
};

/** How many of a page's files are remembered to notice that one changed. */
const MAX_REMEMBERED_FILES = 500;
const MISSING = "missing";

type MediaFile = { path: string; size: number; mimeType: string; version: string };

export interface WebPageMediaOptions {
  pagePath: string;
  /** Nothing outside this folder is served. Without one, only the page's own folder is. */
  workspacePath?: string;
  /** Checks each read and returns the file's real path, as for the page itself. */
  authorizeReadPath?: (filePath: string) => Promise<string>;
}

export class WebPageMedia {
  /** Address → what was served there, so a picture made or changed later reloads the page. */
  private served = new Map<string, string>();

  private constructor(
    readonly pagePath: string,
    readonly rootPath: string,
    private readonly authorizeReadPath?: (filePath: string) => Promise<string>,
  ) {}

  static async open(options: WebPageMediaOptions): Promise<WebPageMedia> {
    const pagePath = await fs.realpath(options.pagePath);
    const workspace = options.workspacePath?.trim()
      ? await fs.realpath(options.workspacePath)
      : undefined;
    const rootPath =
      workspace && isPathInside(workspace, pagePath) ? workspace : path.dirname(pagePath);
    return new WebPageMedia(pagePath, rootPath, options.authorizeReadPath);
  }

  /** The page's own address below its origin. */
  get address(): string {
    const relative = path.relative(this.rootPath, this.pagePath).split(path.sep);
    return `/${relative.map(encodeURIComponent).join("/")}`;
  }

  async serve(address: string, rangeHeader: string | null): Promise<Response> {
    const file = await this.find(address);
    if (this.served.size < MAX_REMEMBERED_FILES || this.served.has(address)) {
      this.served.set(address, file?.version ?? MISSING);
    }
    if (!file) return mediaErrorResponse(404, "Not found");
    return mediaFileResponse(file.path, file.size, file.mimeType, rangeHeader, {
      // An SVG is a document of its own when it is opened as one.
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      "X-Content-Type-Options": "nosniff",
    });
  }

  /** Addresses the page used that led to no file it can show. */
  get missing(): string[] {
    return [...this.served].filter(([, version]) => version === MISSING).map(([name]) => name);
  }

  /** Whether everything `previous` served is still the same; then this one carries on from it. */
  async continues(previous: WebPageMedia): Promise<boolean> {
    for (const [address, version] of previous.served) {
      if (((await this.find(address))?.version ?? MISSING) !== version) return false;
    }
    this.served = previous.served;
    return true;
  }

  private async find(address: string): Promise<MediaFile | null> {
    let relative: string;
    try {
      relative = decodeURIComponent(address).replace(/^\/+/, "");
    } catch {
      return null;
    }
    const mimeType = MEDIA_TYPES[path.extname(relative).toLowerCase()];
    if (!mimeType || relative.includes("\0")) return null;
    const pageFolder = path.dirname(this.pagePath);
    const fromRoot = path.resolve(this.rootPath, relative);
    // A built page writes `/assets/a.png` and means its own folder.
    const fromPage = path.resolve(pageFolder, relative);
    const candidates = isPathInside(pageFolder, fromRoot)
      ? [fromRoot, fromPage]
      : [fromPage, fromRoot];
    for (const candidate of new Set(candidates)) {
      if (!isPathInside(this.rootPath, candidate)) continue;
      try {
        const real = this.authorizeReadPath
          ? await this.authorizeReadPath(candidate)
          : await fs.realpath(candidate);
        if (!isPathInside(this.rootPath, real)) continue;
        const stats = await fs.stat(real);
        if (!stats.isFile()) continue;
        return {
          path: real,
          size: stats.size,
          mimeType,
          version: `${real}:${stats.size}:${stats.mtimeMs}`,
        };
      } catch {
        // Missing, or not allowed to be read: the page shows it as a missing picture.
      }
    }
    return null;
  }
}
