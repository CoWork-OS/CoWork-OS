import { z } from "zod";
import { pinnedFetch } from "../security/pinned-fetch";

// Only the operator can select the bucket and prefix. Room content never
// supplies an endpoint, credential, account, path segment or request header.
// Allow room for all 12 workers’ encrypted revision indexes, receipts and checkpoints.
const maxCheckpointBytes = 16 * 1024 ** 2;
const destination = z
  .object({
    provider: z.enum(["s3", "gs"]),
    bucket: z.string().regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/),
    prefix: z
      .string()
      .max(512)
      .regex(/^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/),
    region: z
      .string()
      .regex(/^[a-z]{2}(?:-[a-z]+)+-\d+$/)
      .optional(),
  })
  .strict();
type Destination = z.infer<typeof destination>;
type Authorize = (
  url: URL,
  method: string,
  headers: Record<string, string>,
  body?: Buffer,
) => Promise<Record<string, string>>;
async function credentials(d: Destination): Promise<Authorize> {
  if (d.provider === "gs") {
    const { GoogleAuth } = await import("google-auth-library");
    const google = new GoogleAuth({
      scopes: ["https://www.googleapis.com/auth/devstorage.read_write"],
    });
    return async (_url, _method, headers) => {
      const token = await google.getAccessToken();
      if (!token) throw new Error("Missing Google credentials.");
      return { ...headers, authorization: "Bearer " + token };
    };
  }
  const [{ SignatureV4 }, { Sha256Node }, { HttpRequest }, { defaultProvider }] = await Promise.all(
    [
      import("@smithy/signature-v4"),
      import("@smithy/core/checksum"),
      import("@smithy/core/transport"),
      import("@aws-sdk/credential-provider-node"),
    ],
  );
  const signer = new SignatureV4({
    region: d.region!,
    service: "s3",
    sha256: Sha256Node,
    credentials: defaultProvider(),
  });
  return async (url, method, headers, body) =>
    (
      await signer.sign(
        new HttpRequest({
          hostname: url.hostname,
          protocol: "https:",
          method,
          path: url.pathname,
          headers: { ...headers, host: url.hostname },
          body,
        }),
      )
    ).headers;
}
export class RoomBucket {
  private auth?: Promise<Authorize>;
  readonly label: string;
  constructor(
    private readonly d: Destination,
    private send = pinnedFetch,
    authorize?: Authorize,
  ) {
    destination.parse(d);
    if (d.provider === "s3" && !d.region) throw new Error("Configure an AWS region.");
    this.label =
      d.provider + "://" + d.bucket + "/" + d.prefix + (d.region ? " (" + d.region + ")" : "");
    if (authorize) this.auth = Promise.resolve(authorize);
  }
  private async request(hash: string, body?: Buffer, version?: string, leaseRead = false) {
    const { provider, bucket, prefix, region } = this.d;
    const name =
      prefix +
      "/" +
      z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .parse(hash) +
      ".blob";
    const google = provider === "gs";
    const url = new URL(
      !google
        ? `https://${bucket}.s3.${region}.amazonaws.com/${name}`
        : body
          ? `https://storage.googleapis.com/upload/storage/v1/b/${bucket}/o?uploadType=media&ifGenerationMatch=${version ?? "0"}&name=${encodeURIComponent(name)}`
          : leaseRead
            ? `https://storage.googleapis.com/${bucket}/${name}`
            : `https://storage.googleapis.com/storage/v1/b/${bucket}/o/${encodeURIComponent(name)}?alt=media`,
    );
    const method = body ? (google ? "POST" : "PUT") : "GET";
    const headers: Record<string, string> = {};
    if (body) {
      headers["content-type"] = "application/octet-stream";
      if (!google) {
        if (version) headers["if-match"] = version;
        else headers["if-none-match"] = "*";
      }
    }
    if (leaseRead) headers["cache-control"] = "no-cache";
    const sign = await (this.auth ??= credentials(this.d));
    return this.send(
      url.href,
      {
        method,
        headers: await sign(url, method, headers, body),
        body: body ? new Uint8Array(body) : undefined,
        signal: AbortSignal.timeout(20000),
        redirect: "manual",
      },
      true,
      { allowLoopback: false },
    );
  }
  async get(hash: string, limit = 300000) {
    return this.read(await this.request(hash), limit);
  }

  // Mutable coordinator checkpoints require a provider precondition. Ordinary
  // room and run objects continue to use create-only writes.
  async checkpoint(hash: string) {
    const response = await this.request(hash, undefined, undefined, true);
    const data = await this.read(response, maxCheckpointBytes);
    if (!data) return;
    const version = response.headers.get(this.d.provider === "gs" ? "x-goog-generation" : "etag");
    if (!version || !this.validVersion(version)) throw new Error("Missing bucket version.");
    return { data, version };
  }
  private validVersion(version: string) {
    return this.d.provider === "gs"
      ? /^[1-9][0-9]{0,30}$/.test(version)
      : /^"[a-zA-Z0-9._-]{1,128}"$/.test(version);
  }
  async replaceCheckpoint(hash: string, data: Buffer, version?: string) {
    if (data.length > maxCheckpointBytes || (version !== undefined && !this.validVersion(version)))
      throw new Error("Invalid checkpoint.");
    const response = await this.request(hash, data, version);
    await response.body?.cancel();
    if (!response.ok) throw new Error("Checkpoint write declined.");
    const saved = await this.checkpoint(hash);
    if (!saved || !saved.data.equals(data) || saved.version === version)
      throw new Error("Unconfirmed checkpoint.");
    return saved.version;
  }
  private async read(response: Response, limit: number) {
    if (response.status !== 200 || !response.body) {
      await response.body?.cancel();
      if (response.status === 404) return;
      throw new Error("Bucket read failed.");
    }
    const reader = response.body.getReader();
    const parts: Buffer[] = [];
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > limit) throw new Error("Bucket object too large.");
        parts.push(Buffer.from(value));
      }
      return Buffer.concat(parts);
    } finally {
      await reader.cancel();
    }
  }
  async ensure(hash: string, bytes: Buffer | (() => Promise<Buffer>), limit = 300000) {
    const prior = await this.get(hash, limit);
    if (prior) return prior;
    const payload = typeof bytes === "function" ? await bytes() : bytes;
    if (payload.length > limit) throw new Error("Bucket object too large.");
    const response = await this.request(hash, payload);
    await response.body?.cancel();
    if (!response.ok && response.status !== 412) throw new Error("Bucket write failed.");
    // Verify even a successful write, including a concurrent creator's bytes.
    const stored = await this.get(hash, limit);
    if (!stored) throw new Error("Missing uploaded object.");
    return stored;
  }
}
export function configuredBucket() {
  const raw = process.env.COWORK_ROOM_BUCKET;
  if (!raw) return;
  const match = /^(s3|gs):\/\/([^/]+)(?:\/(.+))?$/.exec(raw);
  if (!match) throw new Error("Invalid room bucket.");
  return new RoomBucket(
    destination.parse({
      provider: match[1],
      bucket: match[2],
      prefix: match[3] ?? "cowork/rooms",
      region:
        match[1] === "s3"
          ? (process.env.COWORK_ROOM_BUCKET_REGION ?? process.env.AWS_REGION)
          : undefined,
    }),
  );
}
