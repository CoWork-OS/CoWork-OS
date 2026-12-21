import { describe, expect, it } from "vitest";
import { pcm16ToWav } from "../../live-session/adapters/shared";
import { detectAudioFormat } from "../audio-format";

describe("detectAudioFormat", () => {
  it.each([
    [".wav", pcm16ToWav(Buffer.alloc(4), 16000)],
    [".mp3", Buffer.from("ID3\u0004rest", "latin1")],
    [".mp3", Buffer.from([0xff, 0xfb, 0x90, 0x00])],
    [".mp3", Buffer.from([0xff, 0xf3, 0x90, 0x00])],
    [".ogg", Buffer.from("OggS....")],
    [".m4a", Buffer.from("\0\0\0\u0018ftypM4A ", "latin1")],
    [".flac", Buffer.from("fLaC....")],
    [".webm", Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x01])],
  ])("recognizes %s", (extension, audio) => {
    expect(detectAudioFormat(audio)?.extension).toBe(extension);
  });

  it("does not guess", () => {
    expect(detectAudioFormat(Buffer.alloc(0))).toBeUndefined();
    expect(detectAudioFormat(Buffer.from("test audio data"))).toBeUndefined();
    // A RIFF file that is not audio, and an AAC (ADTS) frame.
    expect(detectAudioFormat(Buffer.from("RIFF0000WEBP"))).toBeUndefined();
    expect(detectAudioFormat(Buffer.from([0xff, 0xf1, 0x50, 0x80]))).toBeUndefined();
  });
});
