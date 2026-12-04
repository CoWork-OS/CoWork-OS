export const PERSONAL_APP_SOURCE_CHARACTER_LIMIT = 24_000;
export const PERSONAL_APP_PDF_PAGE_LIMIT = 30;

/** Match the desktop source reader before opening a file or allocating its contents. */
export function personalAppSourceByteLimit(name: string): number | null {
  if (/\.pdf$/i.test(name)) return 8 * 1024 * 1024;
  if (/\.(?:txt|md|markdown|csv)$/i.test(name)) return PERSONAL_APP_SOURCE_CHARACTER_LIMIT * 4;
  return null;
}
