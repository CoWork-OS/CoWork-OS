import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { afterEach, expect, it, vi } from "vitest";
import { RoomBucket, configuredBucket } from "../room-bucket";
import { RoomStore, newKeys } from "../room-store";
import { RoomCloud } from "../room-cloud";
import { RoomLog } from "../room-log";

const hash = "a".repeat(64);
const args = { bucket: "my-test-bucket", prefix: "cowork/rooms" };
const testAuth = async (_url: URL, _method: string, headers: Record<string, string>) => headers;
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("signs a conditional AWS write and checks a concurrent creator's returned data", async () => {
  vi.stubEnv("AWS_PROFILE", undefined);
  vi.stubEnv("AWS_ACCESS_KEY_ID", randomBytes(12).toString("hex"));
  vi.stubEnv("AWS_SECRET_ACCESS_KEY", randomBytes(22).toString("hex"));
  vi.stubEnv("AWS_EC2_METADATA_DISABLED", "true");
  const methods: string[] = [];
  const send = vi.fn(
    async (
      url: string,
      init: RequestInit,
      pin?: boolean,
      options?: { allowLoopback?: boolean },
    ) => {
      expect(url).toBe(
        "https://my-test-bucket.s3.eu-west-1.amazonaws.com/cowork/rooms/" + hash + ".blob",
      );
      expect(pin).toBe(true);
      expect(options?.allowLoopback).toBe(false);
      expect(init.redirect).toEqual("manual");
      const headers = new Headers(init.headers);
      expect(headers.get("authorization")?.startsWith("AWS4-HMAC-SHA256 ")).toBe(true);
      methods.push(init.method!);
      if (init.method === "PUT") {
        expect(headers.get("if-none-match")).toBe("*");
        return new Response(null, { status: 412 });
      }
      return methods.length === 1 ? new Response(null, { status: 404 }) : new Response("verified");
    },
  );
  const bucket = new RoomBucket({ ...args, provider: "s3", region: "eu-west-1" }, send);
  expect((await bucket.ensure(hash, Buffer.from("data"))).toString()).toBe("verified");
  expect(methods).toEqual(["GET", "PUT", "GET"]);
});
it("uses Google application credentials, conditional media uploads and encoded object paths", async () => {
  const { GoogleAuth } = await import("google-auth-library");
  const token = randomBytes(16).toString("hex");
  vi.spyOn(GoogleAuth.prototype, "getAccessToken").mockResolvedValue(token);
  let saved = false;
  const send = vi.fn(async (url: string, init: RequestInit) => {
    expect(new Headers(init.headers).get("authorization") === "Bearer " + token).toBe(true);
    const endpoint = new URL(url);
    expect(endpoint.origin).toBe("https://storage.googleapis.com");
    if (init.method === "POST") {
      expect(endpoint.pathname).toBe("/upload/storage/v1/b/my-test-bucket/o");
      expect(endpoint.searchParams.get("ifGenerationMatch")).toBe("0");
      expect(endpoint.searchParams.get("name")).toBe("cowork/rooms/" + hash + ".blob");
      saved = true;
      return new Response("{}");
    }
    expect(endpoint.pathname).toBe(
      "/storage/v1/b/my-test-bucket/o/cowork%2Frooms%2F" + hash + ".blob",
    );
    expect(endpoint.searchParams.get("alt")).toBe("media");
    return saved ? new Response("data") : new Response(null, { status: 404 });
  });
  const bucket = new RoomBucket({ ...args, provider: "gs" }, send);
  await bucket.ensure(hash, Buffer.from("data"));
  await bucket.ensure(hash, Buffer.from("data"));
  expect(send).toHaveBeenCalledTimes(4);
});
it("rejects unexpected destinations, failed reads, redirects and oversize objects", async () => {
  for (const raw of [
    "http://bucket/path",
    "s3://bucket/../bad",
    "gs://account@bucket",
    "gs://bucket/p?token=x",
  ]) {
    vi.stubEnv("COWORK_ROOM_BUCKET", raw);
    expect(() => configuredBucket()).toThrow();
  }
  for (const response of [
    new Response(null, { status: 403 }),
    new Response(null, { status: 302 }),
    new Response(new Uint8Array(300001)),
  ]) {
    const send = vi.fn().mockResolvedValue(response);
    const bucket = new RoomBucket({ ...args, provider: "gs" }, send, testAuth);
    await expect(bucket.ensure(hash, Buffer.from("data"))).rejects.toThrow();
    expect(send).toHaveBeenCalledTimes(1);
  }
});
it("mirrors only new encrypted content, verifies retries and restores files without rolling back state", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "room-bucket-"));
  try {
    const keys = newKeys();
    const store = new RoomStore(root, () => keys);
    const id = randomUUID();
    const member = {
      name: "Host",
      role: "owner" as const,
      org: "Studio",
      workspaceId: randomUUID(),
      ...store.identity,
      skills: [],
      gpu: false,
      slot: 1,
    };
    const room = new RoomLog(
      {
        charter: {
          id,
          name: "Project",
          external: false,
          delegate: false,
          expires: Date.now() + 60000,
          members: [
            member,
            { ...member, role: "worker", slot: 2, ...new RoomStore(root, newKeys).identity },
          ],
        },
        slot: 1,
        events: [],
        scheduled: [],
        enabled: true,
        links: [],
      },
      store,
    );
    const objects = new Map<string, Buffer>();
    const send = vi.fn(async (url: string, init: RequestInit) => {
      const name = new URL(url).pathname;
      if (init.body) objects.set(name, Buffer.from(init.body as Uint8Array));
      const data = objects.get(name);
      return data ? new Response(new Uint8Array(data)) : new Response(null, { status: 404 });
    });
    const bucket = new RoomBucket({ ...args, provider: "s3", region: "eu-west-1" }, send, testAuth);
    const cloud = new RoomCloud(bucket);
    const doc = { kind: "document", name: "draft.md", text: "private draft", parents: [] };
    room.apply(doc, "person");
    room.apply({ kind: "message", text: "internal" }, "person");
    await cloud.command(room, "enable");
    await vi.waitFor(() =>
      expect(cloud.status(room)).toMatchObject({ busy: false, count: 1, failed: false }),
    );
    const [key, data] = [...objects][0];
    expect(data.includes(doc.text)).toBe(false);
    expect(key).not.toContain("draft");
    send.mockClear();
    room.apply({ ...doc, name: "copy.md" }, "person");
    await cloud.sync(room);
    expect(send).not.toHaveBeenCalled();
    room.apply({ ...doc, name: "new.md", text: "new draft" }, "person");
    await cloud.sync(room);
    expect(send).toHaveBeenCalledTimes(3);
    expect(cloud.status(room)?.count).toBe(2);
    objects.set(key, randomBytes(data.length));
    await cloud.sync(room, true);
    expect(cloud.status(room)?.failed).toBe(true);
    objects.set(key, data);
    await cloud.sync(room, true);
    expect(cloud.status(room)?.failed).toBe(false);
    room.apply({ kind: "pause", paused: true }, "person");
    for (const name of fs.readdirSync(root))
      if (name.length === 64) fs.unlinkSync(path.join(root, name));
    await store.recoverFiles(id, bucket);
    const restored = store.readRoom(id);
    expect(restored.events[0].data).toMatchObject(doc);
    expect(restored.events.at(-1)?.data).toMatchObject({ kind: "pause", paused: true });
    const other = new RoomCloud(new RoomBucket({ ...args, provider: "gs" }, send, testAuth));
    expect(other.status(room)?.enabled).toBe(false);
    await cloud.command(room, "disable");
    expect(store.readRoom(id).cloud?.enabled).toBe(false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
