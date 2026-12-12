/** Match the existing video reference limit and bound both downloads and output checks. */
export const MAX_VIDEO_BYTES = 500 * 1024 * 1024;

/** Container signature only. Playback and visual quality require a separate check. */
export function hasMp4Header(header: Buffer, fileSize = header.length): boolean {
  if (header.length < 12 || fileSize > MAX_VIDEO_BYTES) return false;
  const firstBoxSize = header.readUInt32BE(0);
  return (
    firstBoxSize >= 12 &&
    firstBoxSize <= fileSize &&
    header.toString("latin1", 4, 8) === "ftyp" &&
    !/^(?:avif|avis|heic|heix|heif|mif1|msf1)$/.test(header.toString("latin1", 8, 12))
  );
}
