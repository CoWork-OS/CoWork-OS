import type {
  LibraryThumbnail,
  LibraryThumbnailRequest,
  UnifiedFile,
} from "../../../shared/file-hub";

/** Two pixels per point of the widest card. */
const MAX_SIDE = 560;
/** A picture is read whole when the system can't make it small. Above this it keeps its icon. */
const MAX_SOURCE_BYTES = 20 * 1024 * 1024;
const MAX_KEPT = 600;
/** Files are read in the main process, so a long list must not flood it. */
const LANES = 3;

const PICTURE = /\.(png|jpe?g|webp|gif|avif|bmp|heic|heif|tiff?|svg)$/i;
/** Nothing can be shown of these, so nobody is asked. */
const NOTHING_TO_SHOW =
  /\.(zip|tar|gz|tgz|7z|rar|dmg|exe|pkg|bin|so|dylib|dll|wasm|sqlite|db|psd|glb|fbx|stl|usdz?|blend)$/i;

/** Null for a file that was looked at and has nothing to show. */
const kept = new Map<string, LibraryThumbnail | null>();
const waiting: (() => Promise<void>)[] = [];
let running = 0;

type ThumbnailFile = Pick<
  UnifiedFile,
  "name" | "path" | "size" | "modifiedAt" | "source" | "isDirectory" | "metadata"
>;

const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);

const keyOf = ({ path, size, modifiedAt, metadata }: ThumbnailFile) =>
  `${text(metadata?.artifactId) ?? `${path}:${modifiedAt}`}:${size}`;

function requestFor({ path, source, metadata }: ThumbnailFile): LibraryThumbnailRequest {
  const artifactId = source === "artifacts" ? text(metadata?.artifactId) : undefined;
  return artifactId ? { path, artifactId } : { path, workspacePath: text(metadata?.workspacePath) };
}

export function canHaveThumbnail(file: ThumbnailFile): boolean {
  if (file.isDirectory || file.size <= 0 || NOTHING_TO_SHOW.test(file.name)) return false;
  const { artifactId, workspacePath } = requestFor(file);
  return Boolean(artifactId || workspacePath);
}

/** Undefined until the file was looked at. */
export function keptThumbnail(file: ThumbnailFile): LibraryThumbnail | null | undefined {
  return kept.get(keyOf(file));
}

function keep(key: string, thumbnail: LibraryThumbnail | null) {
  kept.set(key, thumbnail);
  if (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value ?? "");
}

/** The size that fits a card, never larger than the picture itself. */
export function fitInside(width: number, height: number) {
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

async function shrink(source: string): Promise<LibraryThumbnail | null> {
  const image = new Image();
  image.src = source;
  await image.decode();
  // A drawing without a size of its own gets one from the card.
  const size = fitInside(image.naturalWidth || MAX_SIDE, image.naturalHeight || MAX_SIDE);
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, size.width, size.height);
  return { type: "picture", dataUrl: canvas.toDataURL("image/webp", 0.86) };
}

async function readPicture(file: ThumbnailFile): Promise<LibraryThumbnail | null> {
  if (!PICTURE.test(file.name) || file.size > MAX_SOURCE_BYTES) return null;
  const { path, artifactId, workspacePath } = requestFor(file);
  const read = await window.electronAPI.readFileForViewer(path, workspacePath, {
    artifactId,
    enableImageOcr: false,
    includeImageContent: true,
  });
  const source = read.success ? read.data?.content : undefined;
  return source ? shrink(source) : null;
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
 * What the file looks like when it is small, or null. A card that left the screen before its turn
 * is skipped, so scrolling fast does not read every file passed.
 */
export function loadThumbnail(
  file: ThumbnailFile,
  signal: AbortSignal,
): Promise<LibraryThumbnail | null | undefined> {
  return new Promise((resolve) => {
    waiting.push(async () => {
      if (signal.aborted) return resolve(undefined);
      const key = keyOf(file);
      let thumbnail = kept.get(key);
      if (thumbnail === undefined) {
        try {
          thumbnail =
            (await window.electronAPI.getLibraryThumbnail(requestFor(file))) ??
            (await readPicture(file));
        } catch {
          // Moved, deleted or not what its name says: the card keeps its icon.
          thumbnail = null;
        }
        keep(key, thumbnail);
      }
      resolve(thumbnail);
    });
    next();
  });
}
