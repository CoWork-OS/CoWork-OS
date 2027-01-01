import * as fs from "node:fs/promises";
import * as path from "node:path";
import type { NativeImage } from "electron";
import type { LibraryThumbnail } from "../../shared/file-hub";
import { libraryExtension, libraryKindOf } from "../../shared/library-kinds";
import { runPreviewCommand, type PreviewCommand } from "../ipc/preview-command";
import { cachedPreviewCopy } from "../ipc/preview-copy";
import { decodeText, looksLikeText } from "../ipc/text-preview";
import { buildDocumentPreviewFromFile } from "../utils/document-preview";
import { createLogger } from "../utils/logger";
import { renderPdfPageToPng } from "../utils/pdf-page-image";
import {
  buildDelimitedSpreadsheetPreview,
  buildSpreadsheetPreviewFromFile,
} from "../utils/spreadsheet-preview";

const logger = createLogger("LibraryThumbnail");

/** Two pixels per point of the widest card. */
const WIDTH = 560;
const SOUND_LEVELS = 56;
const SOUND_RATE = 8_000;
const COMMAND_TIMEOUT_MS = 20_000;
/** Opening lines are read, not the whole file. */
const TEXT_BYTES = 6 * 1024;
const TEXT_LENGTH = 900;
const TABLE_ROWS = 9;
const TABLE_COLUMNS = 5;
/** Documents and spreadsheets are read whole to show their start. */
const MAX_READ_WHOLE = 5 * 1024 * 1024;

const SPREADSHEETS = new Set(["xlsx", "xls", "xlsm"]);
const DOCUMENTS = new Set(["docx", "doc", "odt", "rtf"]);
/** macOS draws the first page of these. */
const MAC_PAGES = new Set([
  "pdf",
  "docx",
  "doc",
  "odt",
  "rtf",
  "pages",
  "epub",
  "pptx",
  "ppt",
  "key",
  "xlsx",
  "xls",
  "numbers",
]);
/** Their transparent parts stay transparent. */
const SEE_THROUGH = new Set(["png", "webp", "gif", "avif", "heic", "heif", "tif", "tiff"]);

export interface LibraryThumbnailDeps {
  run?: PreviewCommand;
  /** The system's own small picture of a file, as a data URL; null when it has none. */
  systemPicture?: (file: string, asPng: boolean) => Promise<string | null>;
  cacheDir?: string;
}

type SystemImage = Pick<NativeImage, "isEmpty" | "getSize" | "toPNG" | "toJPEG" | "toBitmap"> & {
  resize(options: { width: number; quality: "good" }): SystemImage;
};

/**
 * The system's picture as a data URL, or null when it is only an icon. macOS answers for a file it
 * can't read too, with the icon of its app. That icon has empty corners, which a page or a frame of
 * a video never has; a picture can have them, so there they say nothing.
 */
export function systemPictureUrl(
  made: Pick<NativeImage, "isEmpty" | "toPNG">,
  isPicture: boolean,
  asPng: boolean,
  fromBuffer: (bytes: Buffer) => SystemImage,
): string | null {
  if (made.isEmpty()) return null;
  // `made` claims the square that was asked for, and everything but the plain `toPNG` stretches the
  // picture to it. What `toPNG` wrote has the true shape, at up to twice the size.
  let image = fromBuffer(made.toPNG());
  const { width, height } = image.getSize();
  if (!width || !height) return null;
  const longest = Math.max(width, height);
  if (longest > WIDTH) {
    image = image.resize({ width: Math.round((width * WIDTH) / longest), quality: "good" });
  }
  // Four bytes a pixel, the last one how solid it is.
  if (!isPicture && image.toBitmap()[3] === 0) return null;
  return asPng
    ? `data:image/png;base64,${image.toPNG().toString("base64")}`
    : `data:image/jpeg;base64,${image.toJPEG(82).toString("base64")}`;
}

/** Only on macOS: Linux has no such service, and Windows gives the icon of the file's app. */
async function macPicture(file: string, asPng: boolean): Promise<string | null> {
  if (process.platform !== "darwin") return null;
  const { nativeImage } = await import("electron");
  if (typeof nativeImage?.createThumbnailFromPath !== "function") return null;
  let timer: NodeJS.Timeout | undefined;
  const made = await Promise.race([
    nativeImage.createThumbnailFromPath(file, { width: WIDTH, height: WIDTH }),
    new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), COMMAND_TIMEOUT_MS);
    }),
  ]).finally(() => clearTimeout(timer));
  return (
    made &&
    systemPictureUrl(made, libraryKindOf(file) === "picture", asPng, (bytes) =>
      nativeImage.createFromBuffer(bytes),
    )
  );
}

/** Only files on this computer: ffmpeg would follow a playlist or a reference to the network. */
const INPUT = ["-protocol_whitelist", "file"];

async function lengthOf(file: string, run: PreviewCommand): Promise<number> {
  const printed = await run(
    "ffprobe",
    ["-v", "error", ...INPUT, "-show_entries", "format=duration", "-of", "csv=p=0", file],
    COMMAND_TIMEOUT_MS,
  );
  const seconds = Number.parseFloat(printed);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
}

/** A frame from a little way in, since many videos open on black or a fade. */
export function videoFrameArgs(file: string, seconds: number, output: string): string[] {
  return [
    "-v",
    "error",
    "-nostdin",
    "-y",
    "-threads",
    "2",
    "-ss",
    (seconds * 0.2).toFixed(2),
    ...INPUT,
    "-i",
    file,
    "-map",
    "0:v:0",
    "-frames:v",
    "1",
    // Of the next few frames, the one most like the others: not a flash or a cut.
    "-vf",
    `thumbnail=12,scale=w='min(${WIDTH},iw)':h=-2`,
    "-c:v",
    "mjpeg",
    "-q:v",
    "4",
    "-f",
    "image2",
    "-update",
    "1",
    output,
  ];
}

export function soundLevelArgs(file: string, seconds: number): string[] {
  const samples = Math.max(1, Math.ceil((seconds * SOUND_RATE) / SOUND_LEVELS));
  return [
    "-v",
    "error",
    "-nostdin",
    "-threads",
    "2",
    ...INPUT,
    "-i",
    file,
    "-map",
    "0:a:0",
    "-af",
    [
      `aresample=${SOUND_RATE}`,
      "aformat=channel_layouts=mono",
      `asetnsamples=n=${samples}:p=1`,
      "astats=metadata=1:reset=1:measure_perchannel=none:measure_overall=RMS_level",
      "ametadata=mode=print:key=lavfi.astats.Overall.RMS_level:file=-",
    ].join(","),
    "-f",
    "null",
    "-",
  ];
}

/** From ffmpeg's decibels to 0..1 of the loudest part, so a quiet recording still has a shape. */
export function parseSoundLevels(printed: string): number[] {
  const levels = Array.from(printed.matchAll(/RMS_level=(\S+)/g), ([, decibels]) => {
    const value = 10 ** (Number.parseFloat(decibels) / 20);
    return Number.isFinite(value) ? value : 0;
  }).slice(0, SOUND_LEVELS);
  const loudest = Math.max(0, ...levels);
  return levels.map((level) => (loudest ? Math.round((level / loudest) * 100) / 100 : 0));
}

async function videoThumbnail(
  file: string,
  run: PreviewCommand,
  output: string,
): Promise<LibraryThumbnail> {
  const seconds = await lengthOf(file, run);
  const frame = `${output}.jpg`;
  try {
    await run("ffmpeg", videoFrameArgs(file, seconds, frame), COMMAND_TIMEOUT_MS);
    // A video of one frame, or one that says it is longer than it is, has nothing that far in.
    const picture = await fs.readFile(frame).catch(async () => {
      await run("ffmpeg", videoFrameArgs(file, 0, frame), COMMAND_TIMEOUT_MS);
      return fs.readFile(frame);
    });
    return {
      type: "picture",
      dataUrl: `data:image/jpeg;base64,${picture.toString("base64")}`,
      seconds,
    };
  } finally {
    await fs.rm(frame, { force: true });
  }
}

async function soundThumbnail(file: string, run: PreviewCommand): Promise<LibraryThumbnail> {
  const seconds = await lengthOf(file, run);
  const levels = parseSoundLevels(
    await run("ffmpeg", soundLevelArgs(file, seconds), COMMAND_TIMEOUT_MS),
  );
  if (!levels.length) throw new Error("No sound in this file");
  return { type: "sound", levels, seconds };
}

async function picture(dataUrl: string | null | undefined): Promise<LibraryThumbnail> {
  if (!dataUrl) throw new Error("No picture of this file");
  return { type: "picture", dataUrl };
}

/** The start of a text file, cut between lines so that no character is split. */
async function openingText(file: string, size: number): Promise<string | null> {
  const handle = await fs.open(file, "r");
  try {
    const head = Buffer.alloc(Math.min(TEXT_BYTES, size));
    const { bytesRead } = await handle.read(head, 0, head.length, 0);
    let bytes = head.subarray(0, bytesRead);
    if (!looksLikeText(bytes)) return null;
    if (bytesRead < size) {
      const lastLine = bytes.lastIndexOf(0x0a);
      if (lastLine > 0) bytes = bytes.subarray(0, lastLine);
      else {
        // One long line: give up its last character, which may be half there.
        let end = bytes.length;
        while (end > 0 && (bytes[end - 1] & 0xc0) === 0x80) end -= 1;
        if (end > 0 && bytes[end - 1] >= 0xc0) end -= 1;
        bytes = bytes.subarray(0, end);
      }
    }
    return decodeText(bytes);
  } finally {
    await handle.close();
  }
}

/** What a page says, without its code. Only shown as text, never as a page. */
export function textOfPage(html: string): string {
  const said = pageText(html.replace(/<head\b[\s\S]*?<\/head\s*>/i, " "));
  return said || pageText(html);
}

/** Headings keep a mark, as in a note. */
function pageText(html: string): string {
  return html
    .replace(/<(script|style|svg|template|noscript)\b[\s\S]*?(<\/\1\s*>|$)/gi, " ")
    .replace(/<!--[\s\S]*?(-->|$)/g, " ")
    .replace(/<h[1-3]\b[^>]*>/gi, "\n# ")
    .replace(/<\/(title|h[1-6]|p|li|div|tr|section|header)\s*>|<br\b[^>]*>/gi, "\n")
    .replace(/<[^>]*(>|$)/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/[^\S\n]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
}

const textThumbnail = (text: string | null | undefined): LibraryThumbnail | null =>
  text?.trim() ? { type: "text", text: text.trim().slice(0, TEXT_LENGTH) } : null;

function tableThumbnail(
  preview: ReturnType<typeof buildDelimitedSpreadsheetPreview>,
): LibraryThumbnail | null {
  const sheet = preview.sheets.find(({ rows }) => rows.length > 0);
  const rows = (sheet?.rows ?? [])
    .slice(0, TABLE_ROWS)
    .map((row) =>
      row.slice(0, TABLE_COLUMNS).map((cell) => (cell.displayValue ?? cell.value).slice(0, 40)),
    );
  return rows.some((row) => row.some(Boolean)) ? { type: "table", rows } : null;
}

async function readStart(
  file: string,
  extension: string,
  size: number,
): Promise<LibraryThumbnail | null> {
  if (extension === "csv" || extension === "tsv") {
    const text = await openingText(file, size);
    if (!text) return null;
    return tableThumbnail(
      buildDelimitedSpreadsheetPreview(text, { delimiter: extension === "tsv" ? "\t" : "," }),
    );
  }
  if (SPREADSHEETS.has(extension)) {
    return size <= MAX_READ_WHOLE
      ? tableThumbnail(await buildSpreadsheetPreviewFromFile(file))
      : null;
  }
  if (DOCUMENTS.has(extension)) {
    return size <= MAX_READ_WHOLE
      ? textThumbnail((await buildDocumentPreviewFromFile(file)).text)
      : null;
  }
  const text = await openingText(file, size);
  return textThumbnail(
    text && (extension === "html" || extension === "htm") ? textOfPage(text) : text,
  );
}

/**
 * What a file looks like when it is small, or null. Pictures and sounds are made once for each
 * version of a file and kept with the other preview copies. `file` was checked by the caller.
 */
export async function makeLibraryThumbnail(
  file: string,
  { run = runPreviewCommand, systemPicture = macPicture, cacheDir }: LibraryThumbnailDeps = {},
): Promise<LibraryThumbnail | null> {
  const extension = libraryExtension(path.basename(file));
  const kind = libraryKindOf(path.basename(file));
  try {
    const stats = await fs.stat(file);
    // Reading a file that is only in iCloud or OneDrive would fetch all of it.
    if (!stats.isFile() || !stats.size || (stats.blocks === 0 && stats.size > 64 * 1024)) {
      return null;
    }
    const attempts: ((output: string) => Promise<LibraryThumbnail>)[] = [];
    if (kind === "video") {
      attempts.push((output) => videoThumbnail(file, run, output));
      attempts.push(async () => picture(await systemPicture(file, false)));
    } else if (kind === "audio") {
      attempts.push(() => soundThumbnail(file, run));
    } else if (kind === "picture" && extension !== "svg") {
      attempts.push(async () => picture(await systemPicture(file, SEE_THROUGH.has(extension))));
    } else if (MAC_PAGES.has(extension)) {
      attempts.push(async () => picture(await systemPicture(file, false)));
      if (extension === "pdf") {
        attempts.push(async () => {
          const page = await renderPdfPageToPng(file, 1);
          return picture(page && `data:image/png;base64,${page.toString("base64")}`);
        });
      }
    }
    if (attempts.length > 0) {
      try {
        const kept = await cachedPreviewCopy({
          filePath: file,
          stats,
          extension: ".thumbnail.json",
          attempts: attempts.map((make) => async (output: string) => {
            await fs.writeFile(output, JSON.stringify(await make(output)));
          }),
          cacheDir,
        });
        return JSON.parse(await fs.readFile(kept, "utf8")) as LibraryThumbnail;
      } catch (error) {
        logger.debug(`No small picture of ${file}:`, error);
      }
    }
    if (kind === "video" || kind === "audio" || kind === "picture") return null;
    return await readStart(file, extension, stats.size);
  } catch (error) {
    logger.debug(`Nothing to show of ${file}:`, error);
    return null;
  }
}
