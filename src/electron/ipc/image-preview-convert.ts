import * as path from "path";
import type { VersionFacts } from "../utils/file-version";
import { cachedPreviewCopy } from "./preview-copy";
import { runPreviewCommand, type PreviewCommand } from "./preview-command";

const CONVERT_TIMEOUT_MS = 60_000;
// Scans can be far larger than a screen, or than the viewer can hold.
const MAX_COPY_EDGE = 8192;

/** Photo formats the app cannot show itself. */
export const CONVERTED_IMAGE_EXTENSIONS = new Set([".heic", ".heif", ".tif", ".tiff"]);

async function convertWithSharp(filePath: string, outputPath: string): Promise<void> {
  const { default: sharp } = await import("sharp");
  await sharp(filePath, { limitInputPixels: 1_000_000_000 })
    .autoOrient()
    .resize({
      width: MAX_COPY_EDGE,
      height: MAX_COPY_EDGE,
      fit: "inside",
      withoutEnlargement: true,
    })
    .keepIccProfile()
    .webp({ quality: 92 })
    .toFile(outputPath);
}

/** A copy of a HEIC or TIFF picture that the app can show. Throws when none could be made. */
export async function prepareImagePreviewCopy(
  filePath: string,
  stats: VersionFacts,
  {
    run = runPreviewCommand,
    platform = process.platform,
    cacheDir,
  }: { run?: PreviewCommand; platform?: NodeJS.Platform; cacheDir?: string } = {},
): Promise<{ path: string; mimeType: string }> {
  if (/^\.tiff?$/i.test(path.extname(filePath))) {
    const copy = await cachedPreviewCopy({
      filePath,
      stats,
      cacheDir,
      extension: ".webp",
      attempts: [(output) => convertWithSharp(filePath, output)],
    });
    return { path: copy, mimeType: "image/webp" };
  }
  // sharp's build leaves out HEVC, the codec inside HEIC. macOS can read it, and heif-convert
  // comes with libheif on Linux.
  const attempt = (output: string) =>
    platform === "darwin"
      ? run(
          "/usr/bin/sips",
          ["-s", "format", "jpeg", "-s", "formatOptions", "92", filePath, "--out", output],
          CONVERT_TIMEOUT_MS,
        )
      : run("heif-convert", ["-q", "92", filePath, output], CONVERT_TIMEOUT_MS);
  const copy = await cachedPreviewCopy({
    filePath,
    stats,
    cacheDir,
    extension: ".jpg",
    attempts: [attempt],
  });
  return { path: copy, mimeType: "image/jpeg" };
}
