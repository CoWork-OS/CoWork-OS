/**
 * Recall refs of linked memory sections: `linked:<sourceId>:<file>#S<index>`, where `file` is
 * the note's path inside the source (`/` separators) and `index` its section number.
 */

const REF = /^linked:([A-Za-z0-9-]{1,64}):(.+)#S(\d{1,4})$/;

export function linkedMemoryRef(sourceId: string, file: string, index: number): string {
  return `linked:${sourceId}:${file}#S${index}`;
}

export function parseLinkedMemoryRef(
  raw: string,
): { sourceId: string; file: string; index: number } | null {
  const match = REF.exec(String(raw || "").trim());
  if (!match) return null;
  const file = match[2];
  // A ref names a file inside the source; never an absolute path or a parent segment.
  if (file.startsWith("/") || file.split("/").some((part) => part === ".." || part === "")) {
    return null;
  }
  return { sourceId: match[1], file, index: Number(match[3]) };
}
