import { useEffect, useState, type RefObject } from "react";
import {
  Archive,
  AudioLines,
  Box,
  File,
  FileCode,
  FileText,
  Folder,
  Globe,
  Image,
  Presentation,
  Sheet,
  Video,
  type LucideIcon,
} from "lucide-react";
import type { LibraryThumbnail, UnifiedFile } from "../../../shared/file-hub";
import { canHaveThumbnail, keptThumbnail, loadThumbnail } from "./library-thumbnails";

type Tone = "picture" | "sheet" | "deck" | "document" | "pdf" | "folder" | "plain";

const KINDS: [RegExp, LucideIcon, Tone][] = [
  [/\.(png|jpe?g|webp|gif|avif|bmp|heic|heif|tiff?|svg|psd|ico)$/i, Image, "picture"],
  [/\.(mp4|mov|m4v|webm|mkv|avi|mpe?g)$/i, Video, "picture"],
  [/\.(mp3|wav|ogg|m4a|flac|aac|opus)$/i, AudioLines, "picture"],
  [/\.(xlsx?|xlsm|ods|numbers|csv|tsv)$/i, Sheet, "sheet"],
  [/\.(pptx?|odp|key)$/i, Presentation, "deck"],
  [/\.pdf$/i, FileText, "pdf"],
  [/\.(docx?|odt|rtf|pages|epub)$/i, FileText, "document"],
  [/\.html?$/i, Globe, "document"],
  [/\.(md|markdown|txt|log)$/i, FileText, "plain"],
  [/\.(glb|gltf|obj|fbx|stl|usdz?|blend)$/i, Box, "plain"],
  [/\.(zip|tar|gz|tgz|7z|rar|dmg)$/i, Archive, "plain"],
  [
    /\.([cm]?[jt]sx?|json|py|rb|go|rs|java|kt|swift|c|cc|cpp|h|cs|php|sh|zsh|css|scss|ya?ml|toml|sql|xml|vue|tex)$/i,
    FileCode,
    "plain",
  ],
];

const MIME_KINDS: [string, LucideIcon, Tone][] = [
  ["image/", Image, "picture"],
  ["video/", Video, "picture"],
  ["audio/", AudioLines, "picture"],
  ["application/pdf", FileText, "pdf"],
  ["application/vnd.google-apps.spreadsheet", Sheet, "sheet"],
  ["application/vnd.google-apps.presentation", Presentation, "deck"],
  ["application/vnd.google-apps.document", FileText, "document"],
  ["text/", FileText, "plain"],
];

export function libraryFileKind(
  file: Pick<UnifiedFile, "name" | "isDirectory"> & { mimeType?: string },
): { Icon: LucideIcon; tone: Tone } {
  if (file.isDirectory) return { Icon: Folder, tone: "folder" };
  const kind =
    KINDS.find(([pattern]) => pattern.test(file.name)) ??
    MIME_KINDS.find(([prefix]) => file.mimeType?.startsWith(prefix));
  return kind ? { Icon: kind[1], tone: kind[2] } : { Icon: File, tone: "plain" };
}

/** Loads what the file looks like once `ref` comes near the screen. */
export function useLibraryThumbnail(file: UnifiedFile, ref: RefObject<HTMLElement | null>) {
  const [thumbnail, setThumbnail] = useState(() => keptThumbnail(file));

  useEffect(() => {
    const element = ref.current;
    if (thumbnail !== undefined || !element || !canHaveThumbnail(file)) return;
    let near: AbortController | undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.at(-1)?.isIntersecting) {
          near?.abort();
          near = undefined;
        } else if (!near) {
          const { signal } = (near = new AbortController());
          void loadThumbnail(file, signal).then((loaded) => {
            if (loaded !== undefined && !signal.aborted) setThumbnail(loaded);
          });
        }
      },
      // The page scrolls inside the window, which only `scrollMargin` reaches past.
      { scrollMargin: "400px 0px" } as IntersectionObserverInit,
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
      near?.abort();
    };
  }, [file, ref, thumbnail]);

  return thumbnail ?? undefined;
}

/** "0:42", "12:05" or "1:02:03". */
export function formatLength(seconds: number): string {
  const whole = Math.max(1, Math.round(seconds));
  const pad = (value: number) => String(value).padStart(2, "0");
  const minutes = Math.floor(whole / 60);
  return minutes < 60
    ? `${minutes}:${pad(whole % 60)}`
    : `${Math.floor(minutes / 60)}:${pad(minutes % 60)}:${pad(whole % 60)}`;
}

/** The first lines of a note without its marks, and which of them are headings. */
export function openingLines(text: string, count: number): { text: string; heading: boolean }[] {
  return text
    .replace(/^---\n[\s\S]*?\n---(\n|$)/, "")
    .split("\n")
    .map((line) => ({
      heading: /^\s*#{1,6}\s/.test(line),
      text: line
        .replace(/^\s*(#{1,6}|>|[-*+])\s+/, "")
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/[*`]+/g, "")
        .trim(),
    }))
    .filter((line) => /[\p{L}\p{N}]/u.test(line.text))
    .slice(0, count);
}

function SoundShape({ levels, bars }: { levels: readonly number[]; bars: number }) {
  const step = Math.max(1, levels.length / bars);
  return (
    <span className="library-sound">
      {Array.from({ length: Math.min(bars, levels.length) }, (_, bar) => {
        const part = levels.slice(Math.floor(bar * step), Math.floor((bar + 1) * step));
        return (
          <i
            key={bar}
            style={{
              height: `${Math.max(4, Math.round((part.reduce((sum, level) => sum + level, 0) / part.length) * 100))}%`,
            }}
          />
        );
      })}
    </span>
  );
}

const PROSE = /\.(md|markdown|txt|docx?|odt|rtf|html?)$/i;
/** Shown as a sheet of paper from its top; a tall picture of anything else is shown whole. */
const PAGES = /\.(pdf|docx?|odt|rtf|pages|epub|xlsx?|numbers)$/i;

function SmallView({
  name,
  thumbnail,
  small,
}: {
  name: string;
  thumbnail: LibraryThumbnail;
  small: boolean;
}) {
  switch (thumbnail.type) {
    case "picture":
      return PAGES.test(name) && !small ? (
        <span className="library-paper">
          <img src={thumbnail.dataUrl} alt="" draggable={false} />
        </span>
      ) : (
        <img
          className="library-picture"
          src={thumbnail.dataUrl}
          alt=""
          draggable={false}
          onLoad={({ currentTarget: image }) => {
            const shape = image.naturalWidth / image.naturalHeight;
            if (shape > 1.3 && shape < 2.4) image.dataset.fill = "";
          }}
        />
      );
    case "sound":
      return <SoundShape levels={thumbnail.levels} bars={small ? 11 : 56} />;
    case "table":
      return (
        <span className="library-paper library-table">
          {thumbnail.rows.map((row, index) => (
            <span key={index}>
              {row.map((cell, column) => (
                <span key={column}>{cell}</span>
              ))}
            </span>
          ))}
        </span>
      );
    case "text":
      return PROSE.test(name) ? (
        <span className="library-paper library-prose">
          {openingLines(thumbnail.text, 12).map((line, index) => (
            <span key={index} data-heading={line.heading || undefined}>
              {line.text}
            </span>
          ))}
        </span>
      ) : (
        <span className="library-paper library-code">{thumbnail.text}</span>
      );
  }
}

/** What a file looks like: a frame, its sound, its first lines, or the icon of its type. */
export function LibraryThumb({
  file,
  thumbnail,
  small = false,
}: {
  file: Pick<UnifiedFile, "name" | "isDirectory"> & { mimeType?: string };
  thumbnail?: LibraryThumbnail;
  /** Beside the name instead of above it, where a few lines of text can't be read. */
  small?: boolean;
}) {
  const { Icon, tone } = libraryFileKind(file);
  const shown =
    small && (thumbnail?.type === "text" || thumbnail?.type === "table") ? undefined : thumbnail;
  const seconds =
    !small && (shown?.type === "picture" || shown?.type === "sound") ? shown.seconds : undefined;
  return (
    <span className="library-thumb" data-tone={tone} aria-hidden="true">
      {shown ? (
        <SmallView name={file.name} thumbnail={shown} small={small} />
      ) : (
        <Icon size={small ? 15 : 26} strokeWidth={small ? 1.75 : 1.5} />
      )}
      {seconds ? <span className="library-length">{formatLength(seconds)}</span> : null}
    </span>
  );
}
