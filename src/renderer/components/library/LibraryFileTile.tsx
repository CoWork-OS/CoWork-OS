import { useEffect, useRef, useState } from "react";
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
import type { LibraryArtifactFile, UnifiedFile } from "../../../shared/file-hub";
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

/** What a file is, at a glance: its type icon. */
export function LibraryFileTile({
  file,
}: {
  file: Pick<UnifiedFile, "name" | "isDirectory"> & { mimeType?: string };
}) {
  const { Icon, tone } = libraryFileKind(file);
  return (
    <span className="library-tile" data-tone={tone} aria-hidden="true">
      <Icon size={18} strokeWidth={1.75} />
    </span>
  );
}

/** A saved picture shows itself once its row comes near; anything else shows its type icon. */
export function LibraryArtifactTile({ file }: { file: LibraryArtifactFile }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [picture, setPicture] = useState(() => keptThumbnail(file));
  const { Icon, tone } = libraryFileKind(file);

  useEffect(() => {
    const tile = ref.current;
    if (picture || !tile || !canHaveThumbnail(file)) return;
    const gone = new AbortController();
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        void loadThumbnail(file, gone.signal).then((small) => {
          if (small && !gone.signal.aborted) setPicture(small);
        });
      },
      { rootMargin: "300px 0px" },
    );
    observer.observe(tile);
    return () => {
      observer.disconnect();
      gone.abort();
    };
  }, [file, picture]);

  return (
    <span ref={ref} className="library-tile" data-tone={tone} aria-hidden="true">
      {picture ? <img src={picture} alt="" /> : <Icon size={18} strokeWidth={1.75} />}
    </span>
  );
}
