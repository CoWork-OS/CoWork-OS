import { createRequire } from "node:module";
import { randomUUID } from "crypto";
import * as fs from "fs";
import * as path from "path";
import { MEDIA_URL_TTL_MS } from "../../shared/media-url";
import { isPathInside } from "../utils/path-containment";
import { Readable } from "stream";

const MEDIA_SCHEME = "media";
const ALLOWED_MIME_TYPES = new Set([
  "video/mp4",
  "video/webm",
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/ogg",
  "audio/mp4",
  "audio/flac",
  "audio/x-flac",
  "audio/aac",
  "image/png",
]);
const ALLOWED_EXTENSIONS = new Set([
  ".mp4",
  ".mov",
  ".m4v",
  ".webm",
  ".mp3",
  ".wav",
  ".ogg",
  ".m4a",
  ".flac",
  ".aac",
  ".png",
]);

type MediaTokenRecord = {
  resolvedPath: string;
  workspaceRoot: string;
  mimeType: string;
  expiresAt: number;
};

const mediaTokenStore = new Map<string, MediaTokenRecord>();

function getElectronProtocol(): typeof import("electron").protocol {
  return createRequire(__filename)("electron").protocol as typeof import("electron").protocol;
}

function purgeExpiredTokens(now = Date.now()): void {
  for (const [token, record] of mediaTokenStore.entries()) {
    if (record.expiresAt <= now) {
      mediaTokenStore.delete(token);
    }
  }
}

function isPathWithinWorkspace(resolvedPath: string, workspaceRoot: string): boolean {
  const normalizedWorkspace = path.resolve(workspaceRoot);
  const normalizedFile = path.resolve(resolvedPath);
  return isPathInside(normalizedWorkspace, normalizedFile);
}

function isSupportedMediaFile(resolvedPath: string, mimeType: string): boolean {
  const ext = path.extname(resolvedPath).toLowerCase();
  return ALLOWED_EXTENSIONS.has(ext) && ALLOWED_MIME_TYPES.has(mimeType.toLowerCase());
}

export function mediaErrorResponse(statusCode: number, message: string): Response {
  return new Response(message, {
    status: statusCode,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "private, no-store",
    },
  });
}

function parseRangeHeader(
  rangeHeader: string,
  size: number,
): { start: number; end: number } | null {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match) return null;

  const startRaw = match[1];
  const endRaw = match[2];
  let start = startRaw ? Number.parseInt(startRaw, 10) : Number.NaN;
  let end = endRaw ? Number.parseInt(endRaw, 10) : Number.NaN;

  if (Number.isNaN(start) && Number.isNaN(end)) return null;

  if (Number.isNaN(start)) {
    const suffixLength = end;
    if (!Number.isFinite(suffixLength) || suffixLength <= 0) return null;
    start = Math.max(0, size - suffixLength);
    end = size - 1;
  } else if (Number.isNaN(end)) {
    end = size - 1;
  }

  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    end < start ||
    start >= size
  ) {
    return null;
  }

  return {
    start,
    end: Math.min(end, size - 1),
  };
}

/** A file's bytes, or the part a player asked for. The caller has checked that it may be read. */
export function mediaFileResponse(
  resolvedPath: string,
  size: number,
  mimeType: string,
  rangeHeader: string | null,
  extraHeaders: Record<string, string> = {},
): Response {
  const baseHeaders = {
    ...extraHeaders,
    "Content-Type": mimeType,
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, no-store",
  };

  if (!rangeHeader) {
    const stream = fs.createReadStream(resolvedPath);
    return new Response(Readable.toWeb(stream) as RequestInit["body"], {
      status: 200,
      headers: { ...baseHeaders, "Content-Length": String(size) },
    });
  }

  const range = parseRangeHeader(rangeHeader, size);
  if (!range) {
    return new Response(null, {
      status: 416,
      headers: { ...baseHeaders, "Content-Range": `bytes */${size}` },
    });
  }

  const stream = fs.createReadStream(resolvedPath, { start: range.start, end: range.end });
  return new Response(Readable.toWeb(stream) as RequestInit["body"], {
    status: 206,
    headers: {
      ...baseHeaders,
      "Content-Length": String(range.end - range.start + 1),
      "Content-Range": `bytes ${range.start}-${range.end}/${size}`,
    },
  });
}

export function registerMediaScheme(): void {
  getElectronProtocol().registerSchemesAsPrivileged([
    {
      scheme: MEDIA_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        stream: true,
      },
    },
  ]);
}

export function createMediaPlaybackUrl(params: {
  resolvedPath: string;
  workspaceRoot: string;
  mimeType: string;
}): string {
  return createTokenizedMediaUrl({
    resolvedPath: params.resolvedPath,
    workspaceRoot: params.workspaceRoot,
    mimeType: params.mimeType,
  });
}

export function createLocalPreviewFileUrl(params: {
  resolvedPath: string;
  rootPath: string;
  mimeType: string;
}): string {
  return createTokenizedMediaUrl({
    resolvedPath: params.resolvedPath,
    workspaceRoot: params.rootPath,
    mimeType: params.mimeType,
  });
}

function createTokenizedMediaUrl(params: {
  resolvedPath: string;
  workspaceRoot: string;
  mimeType: string;
}): string {
  purgeExpiredTokens();

  const resolvedPath = path.resolve(params.resolvedPath);
  const workspaceRoot = path.resolve(params.workspaceRoot);
  const mimeType = String(params.mimeType || "").toLowerCase();

  if (!isPathWithinWorkspace(resolvedPath, workspaceRoot)) {
    throw new Error("Access denied: media path is outside the allowed root");
  }
  if (!isSupportedMediaFile(resolvedPath, mimeType)) {
    throw new Error("Unsupported media type");
  }

  const token = randomUUID();
  mediaTokenStore.set(token, {
    resolvedPath,
    workspaceRoot,
    mimeType,
    expiresAt: Date.now() + MEDIA_URL_TTL_MS,
  });

  return `${MEDIA_SCHEME}://local/${token}`;
}

export function registerMediaProtocol(): void {
  getElectronProtocol().handle(MEDIA_SCHEME, async (request) => {
    purgeExpiredTokens();

    let token = "";
    try {
      const url = new URL(request.url);
      token = decodeURIComponent(url.pathname).replace(/^\/+/, "");
    } catch {
      return mediaErrorResponse(400, "Invalid media URL");
    }

    if (!token) {
      return mediaErrorResponse(400, "Missing media token");
    }

    const record = mediaTokenStore.get(token);
    if (!record) {
      return mediaErrorResponse(404, "Media token not found");
    }

    if (record.expiresAt <= Date.now()) {
      mediaTokenStore.delete(token);
      return mediaErrorResponse(403, "Media token expired");
    }

    const resolvedPath = path.resolve(record.resolvedPath);
    const workspaceRoot = path.resolve(record.workspaceRoot);
    if (
      !isPathWithinWorkspace(resolvedPath, workspaceRoot) ||
      !isSupportedMediaFile(resolvedPath, record.mimeType)
    ) {
      mediaTokenStore.delete(token);
      return mediaErrorResponse(403, "Forbidden");
    }

    if (!fs.existsSync(resolvedPath)) {
      mediaTokenStore.delete(token);
      return mediaErrorResponse(404, "Media file not found");
    }

    const stats = await fs.promises.stat(resolvedPath);
    if (!stats.isFile()) {
      return mediaErrorResponse(404, "Media file not found");
    }

    return mediaFileResponse(
      resolvedPath,
      stats.size,
      record.mimeType,
      request.headers.get("range"),
    );
  });
}
