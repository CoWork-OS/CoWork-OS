/** What the Library can be narrowed to. A file's kind goes by its name alone, on both sides. */
export const LIBRARY_KINDS = ["video", "picture", "audio", "document", "other"] as const;

export type LibraryKind = (typeof LIBRARY_KINDS)[number];

const EXTENSIONS: [LibraryKind, string[]][] = [
  ["video", ["mp4", "mov", "m4v", "webm", "mkv", "avi", "mpg", "mpeg"]],
  [
    "picture",
    [
      "png",
      "jpg",
      "jpeg",
      "webp",
      "gif",
      "avif",
      "bmp",
      "heic",
      "heif",
      "tif",
      "tiff",
      "svg",
      "psd",
      "ico",
    ],
  ],
  ["audio", ["mp3", "wav", "ogg", "m4a", "flac", "aac", "opus"]],
  [
    "document",
    [
      "pdf",
      "doc",
      "docx",
      "odt",
      "rtf",
      "pages",
      "epub",
      "html",
      "htm",
      "md",
      "markdown",
      "txt",
      "xls",
      "xlsx",
      "xlsm",
      "ods",
      "numbers",
      "csv",
      "tsv",
      "ppt",
      "pptx",
      "odp",
      "key",
    ],
  ],
];

const KIND_BY_EXTENSION = new Map(
  EXTENSIONS.flatMap(([kind, extensions]) =>
    extensions.map((extension): [string, LibraryKind] => [extension, kind]),
  ),
);

/** Lower case and without its dot; empty for a name that has none. */
export function libraryExtension(name: string): string {
  return /[^/\\]\.([^./\\]+)$/.exec(name)?.[1].toLowerCase() ?? "";
}

export function libraryKindOf(name: string): LibraryKind {
  return KIND_BY_EXTENSION.get(libraryExtension(name)) ?? "other";
}
