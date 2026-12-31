import type { LibraryArtifactFile } from "../../../shared/file-hub";

/** Three pixels per point of the 56 x 42 tile, so it stays sharp on any screen. */
const WIDTH = 168;
const HEIGHT = 126;
/** A picture is read whole to be made small. Above this it keeps its type icon. */
const MAX_SOURCE_BYTES = 20 * 1024 * 1024;
const MAX_KEPT = 600;
/** Reading runs in the main process, so a long list must not flood it. */
const LANES = 3;

const PICTURE = /\.(png|jpe?g|webp|gif|avif|bmp|heic|heif|tiff?)$/i;

const kept = new Map<string, string>();
const waiting: (() => Promise<void>)[] = [];
let running = 0;

const keyOf = (file: LibraryArtifactFile) => `${file.metadata.artifactId}:${file.size}`;

export function canHaveThumbnail(file: Pick<LibraryArtifactFile, "name" | "size">): boolean {
  return PICTURE.test(file.name) && file.size > 0 && file.size <= MAX_SOURCE_BYTES;
}

export function keptThumbnail(file: LibraryArtifactFile): string | undefined {
  return kept.get(keyOf(file));
}

/** The largest part of the picture with the tile's proportions, taken from its middle. */
export function coverCrop(width: number, height: number) {
  const cropWidth = Math.min(width, (height * WIDTH) / HEIGHT);
  const cropHeight = Math.min(height, (width * HEIGHT) / WIDTH);
  return {
    x: (width - cropWidth) / 2,
    y: (height - cropHeight) / 2,
    width: cropWidth,
    height: cropHeight,
  };
}

async function shrink(source: string): Promise<string | undefined> {
  const image = new Image();
  image.src = source;
  await image.decode();
  if (!image.naturalWidth || !image.naturalHeight) return;
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const crop = coverCrop(image.naturalWidth, image.naturalHeight);
  const context = canvas.getContext("2d");
  if (!context) return;
  context.imageSmoothingQuality = "high";
  context.drawImage(image, crop.x, crop.y, crop.width, crop.height, 0, 0, WIDTH, HEIGHT);
  return canvas.toDataURL("image/webp", 0.86);
}

function next() {
  while (running < LANES) {
    const job = waiting.shift();
    if (!job) return;
    running++;
    void job().finally(() => {
      running--;
      next();
    });
  }
}

/**
 * A small copy of a saved picture, or nothing when it can't be read or drawn. A row that is
 * gone before its turn is skipped, so scrolling fast does not read every picture passed.
 */
export function loadThumbnail(
  file: LibraryArtifactFile,
  signal: AbortSignal,
): Promise<string | undefined> {
  return new Promise((resolve) => {
    waiting.push(async () => {
      try {
        if (signal.aborted) return resolve(undefined);
        const read = await window.electronAPI.readFileForViewer(file.path, undefined, {
          artifactId: file.metadata.artifactId,
          enableImageOcr: false,
          includeImageContent: true,
        });
        const source = read.success ? read.data?.content : undefined;
        const small = source ? await shrink(source) : undefined;
        if (small) {
          kept.set(keyOf(file), small);
          if (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value ?? "");
        }
        resolve(small);
      } catch {
        // Moved, deleted or not a picture after all: the row keeps its type icon.
        resolve(undefined);
      }
    });
    next();
  });
}
