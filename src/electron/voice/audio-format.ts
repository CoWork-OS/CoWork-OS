/** Container of encoded audio, read from its first bytes. */
export interface AudioFormat {
  extension: ".wav" | ".mp3" | ".ogg" | ".m4a" | ".webm" | ".flac";
  mimeType: string;
}

export function detectAudioFormat(audio: Buffer): AudioFormat | undefined {
  const ascii = (start: number, length: number) => audio.toString("latin1", start, start + length);
  if (ascii(0, 4) === "RIFF" && ascii(8, 4) === "WAVE")
    return { extension: ".wav", mimeType: "audio/wav" };
  if (ascii(0, 4) === "OggS") return { extension: ".ogg", mimeType: "audio/ogg" };
  if (ascii(0, 4) === "fLaC") return { extension: ".flac", mimeType: "audio/flac" };
  if (ascii(4, 4) === "ftyp") return { extension: ".m4a", mimeType: "audio/mp4" };
  if (audio.length >= 4 && audio.readUInt32BE(0) === 0x1a45dfa3)
    return { extension: ".webm", mimeType: "audio/webm" };
  // An ID3 tag, or an MPEG layer III frame header.
  if (
    ascii(0, 3) === "ID3" ||
    (audio.length >= 2 && audio[0] === 0xff && (audio[1] & 0xe6) === 0xe2)
  )
    return { extension: ".mp3", mimeType: "audio/mpeg" };
  return undefined;
}
