import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChecksumError, downloadPinnedFile, partOf, type DownloadFetch } from "../download";

const content = Buffer.from("the weights of a small model".repeat(100));
const file = {
  url: "https://example.com/model.gguf",
  sizeBytes: content.length,
  sha256: createHash("sha256").update(content).digest("hex"),
};
const wait = vi.fn(async () => undefined);

/** A server that knows ranges. `cutAt` breaks the connection there, once. */
function server(body: Buffer = content, cutAt?: number) {
  let cut = cutAt;
  return vi.fn<DownloadFetch>(async (_url, { headers }) => {
    const from = Number(/^bytes=(\d+)-$/.exec(headers.Range ?? "")?.[1] ?? 0);
    const until = cut;
    cut = undefined;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(body.subarray(from, until)));
        if (until === undefined) controller.close();
      },
      // Runs once the bytes above were read. An earlier error would throw them away.
      pull(controller) {
        controller.error(new Error("connection lost"));
      },
    });
    return new Response(stream, {
      status: from > 0 ? 206 : 200,
      headers:
        from > 0 ? { "content-range": `bytes ${from}-${body.length - 1}/${body.length}` } : {},
    });
  });
}

describe("downloading a pinned file", () => {
  let folder: string;
  let target: string;
  const download = (fetch: DownloadFetch, signal = new AbortController().signal, more = {}) =>
    downloadPinnedFile(file, target, { signal, fetch, wait, ...more });

  beforeEach(() => {
    wait.mockClear();
    folder = fs.mkdtempSync(path.join(os.tmpdir(), "local-models-download-"));
    target = path.join(folder, "models", "model.gguf");
  });
  afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

  it("gives the file its name once size and checksum are right", async () => {
    const progress: number[] = [];
    const onChecking = vi.fn(() => expect(fs.existsSync(target)).toBe(false));
    await download(server(), undefined, {
      onProgress: (n: number) => progress.push(n),
      onChecking,
    });
    expect(fs.readFileSync(target)).toEqual(content);
    expect(fs.existsSync(partOf(target))).toBe(false);
    expect(onChecking).toHaveBeenCalledOnce();
    expect(progress.at(-1)).toBe(content.length);
  });

  it("goes on where the connection broke", async () => {
    const fetch = server(content, 1_000);
    await download(fetch);
    expect(fs.readFileSync(target)).toEqual(content);
    expect(fetch.mock.calls.map(([, init]) => init.headers)).toEqual([
      {},
      { Range: "bytes=1000-" },
    ]);
  });

  it("goes on after a pause, also with a new CoWork", async () => {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(partOf(target), content.subarray(0, 700));
    const fetch = server();
    await download(fetch);
    expect(fetch.mock.calls[0][1].headers).toEqual({ Range: "bytes=700-" });
    expect(fs.readFileSync(target)).toEqual(content);
  });

  it("starts over when the server ignores the range", async () => {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(partOf(target), "x".repeat(700));
    await download(async () => new Response(new Uint8Array(content)));
    expect(fs.readFileSync(target)).toEqual(content);
  });

  it("keeps what has arrived when it is paused", async () => {
    const pause = new AbortController();
    const stuck: DownloadFetch = async (_url, { signal }) =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array(content.subarray(0, 500)));
            signal.addEventListener("abort", () => controller.error(signal.reason));
          },
        }),
      );
    const running = download(stuck, pause.signal, {
      onProgress: (n: number) => n === 500 && pause.abort(new Error("Paused")),
    });
    await expect(running).rejects.toThrow("Paused");
    expect(fs.statSync(partOf(target)).size).toBe(500);
    expect(fs.existsSync(target)).toBe(false);
  });

  it("deletes a file with another checksum", async () => {
    const other = Buffer.from(content);
    other[10] ^= 1;
    await expect(download(server(other))).rejects.toThrow(ChecksumError);
    expect(fs.existsSync(target)).toBe(false);
    expect(fs.existsSync(partOf(target))).toBe(false);
  });

  it("stops at once when the server sends more than the known size", async () => {
    await expect(download(server(Buffer.concat([content, content])))).rejects.toThrow(
      ChecksumError,
    );
    expect(fs.existsSync(partOf(target))).toBe(false);
  });

  it("gives up after five tries without progress", async () => {
    const fetch = vi.fn<DownloadFetch>(async () => new Response("no", { status: 503 }));
    await expect(download(fetch)).rejects.toThrow("Resume to go on from here");
    expect(fetch).toHaveBeenCalledTimes(5);
  });

  it("refuses an address without encryption", async () => {
    const fetch = server();
    await expect(
      downloadPinnedFile({ ...file, url: "http://example.com/model.gguf" }, target, {
        signal: new AbortController().signal,
        fetch,
      }),
    ).rejects.toThrow("https");
    expect(fetch).not.toHaveBeenCalled();
  });
});
