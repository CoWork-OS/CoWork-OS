import { permit, orgDocument, type OrgDocument } from "../../shared/room-organization";
import type { RoomBucket } from "./room-bucket";
import {
  createHash,
  createHmac,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  randomUUID,
  sign,
  verify,
  privateDecrypt,
  publicEncrypt,
  createCipheriv,
  createDecipheriv,
} from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { SecureSettingsRepository } from "../database/SecureSettingsRepository";
import { getUserDataDir } from "../utils/user-data-dir";
import { charter, event, roomId, type Member } from "../../shared/team-room";

const keys = z.object({ signing: z.string(), decrypt: z.string(), storage: z.string() });
type Keys = z.infer<typeof keys>;
const encode = (buf: Buffer) => buf.toString("base64");
const decode = (s: string) => Buffer.from(s, "base64");
const bytes = (s: string) => Buffer.from(s, "utf8");
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
export const roomRecord = z.object({
  charter,
  permit: permit.optional(),
  authorityDevice: z.string().optional(),
  cloud: z
    .object({
      label: z.string(),
      enabled: z.boolean(),
      through: z.number().int().nonnegative(),
      count: z.number(),
      time: z.number().optional(),
    })
    .optional(),
  slot: z.number().int().positive(),
  events: z.array(event),
  scheduled: z.array(
    z.object({
      id: roomId,
      at: z.number(),
      text: z.string(),
      target: z.number().optional(),
      reply: roomId.optional(),
      origin: event.shape.origin,
    }),
  ),
  hook: z.object({ hash: z.string(), through: z.number().int().nonnegative() }).optional(),
  held: z.array(z.object({ id: roomId, text: z.string(), reply: roomId.optional() })).optional(),
  rejected: z.array(roomId).optional(),
  readThrough: z.number().int().nonnegative().optional(),
  subscribed: z.boolean().optional(),
  enabled: z.boolean(),
  links: z.array(z.string()),
});
export type RecordState = z.infer<typeof roomRecord>;

export function newKeys(): Keys {
  const format = { type: "pkcs8", format: "pem" } as const;
  return {
    signing: generateKeyPairSync("ed25519").privateKey.export(format).toString(),
    decrypt: generateKeyPairSync("rsa", { modulusLength: 2048 })
      .privateKey.export(format)
      .toString(),
    storage: encode(randomBytes(32)),
  };
}
function loadKeys(): Keys {
  const store = SecureSettingsRepository.getInstance();
  const result = store.loadWithStatus<Keys>("team-room-identity");
  if (result.status === "success") return keys.parse(result.data);
  if (result.status !== "not_found") throw new Error("Cannot open team room identity.");
  const key = newKeys();
  if (!store.save("team-room-identity", key)) throw new Error("Cannot save team room identity.");
  return key;
}
function seal(key: Buffer, text: string | Buffer, context: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(bytes(context));
  return Buffer.concat([
    iv,
    cipher.update(typeof text === "string" ? bytes(text) : text),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
}
function open(key: Buffer, data: Buffer, context: string) {
  return openBytes(key, data, context).toString("utf8");
}
function openBytes(key: Buffer, data: Buffer, context: string) {
  const cipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
  cipher.setAAD(bytes(context));
  cipher.setAuthTag(data.subarray(-16));
  return Buffer.concat([cipher.update(data.subarray(12, -16)), cipher.final()]);
}
const pub = (key: string) => createPublicKey({ key: decode(key), format: "der", type: "spki" });
const publicPart = (key: string) =>
  encode(createPublicKey(key).export({ format: "der", type: "spki" }));
// IPC, JSON and schema parsing can all reorder object keys.
export function signedBytes(value: unknown) {
  return bytes(
    JSON.stringify(value, (_, v: unknown) =>
      v && typeof v === "object" && !Array.isArray(v)
        ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
        : v,
    ),
  );
}
export function verifyRoom(key: string, value: unknown, signature: string) {
  const k = pub(key);
  if (k.asymmetricKeyType !== "ed25519" || !verify(null, signedBytes(value), k, decode(signature)))
    throw new Error("Unverified room identity.");
}

export class RunVault {
  constructor(private readonly storage: Buffer) {}
  wrapFor(box: string, context: string) {
    const recipient = pub(box);
    if (
      recipient.asymmetricKeyType !== "rsa" ||
      recipient.asymmetricKeyDetails?.modulusLength !== 2048 ||
      encode(recipient.export({ format: "der", type: "spki" })) !== box
    )
      throw new Error("Invalid recovery public key.");
    return encode(
      publicEncrypt(
        { key: recipient, oaepHash: "sha256", oaepLabel: bytes(context) },
        this.storage,
      ),
    );
  }
  backup(unlock: Buffer, context: string) {
    return encode(seal(unlock, this.storage, context));
  }
  static recover(unlock: Buffer, ciphertext: string, context: string) {
    const key = openBytes(unlock, decode(ciphertext), context);
    if (key.length !== 32) throw new Error("Invalid recovery key.");
    return new RunVault(key);
  }
  // Object names cannot be derived
  // from a guess at a filename or the plaintext of a common chunk.
  runObjectId(context: string) {
    return createHmac("sha256", this.storage)
      .update("run-object:" + context)
      .digest("hex");
  }
  sealRunObject(id: string, value: Buffer) {
    return seal(this.storage, value, "run-object:" + id);
  }
  openRunObject(id: string, data: Buffer) {
    return openBytes(this.storage, data, "run-object:" + id);
  }
  sealRecovery(context: string, value: unknown) {
    return encode(seal(this.storage, JSON.stringify(value), "device:" + context));
  }
  readRecovery(context: string, value: string): unknown {
    return JSON.parse(open(this.storage, decode(value), "device:" + context));
  }
}

export class RoomStore {
  private cached?: Keys;
  constructor(
    private root = path.join(getUserDataDir(), "team-rooms"),
    private load = loadKeys,
  ) {}
  private get keys() {
    return (this.cached ??= this.load());
  }
  get identity() {
    return { key: publicPart(this.keys.signing), box: publicPart(this.keys.decrypt) };
  }
  private get runVault() {
    return new RunVault(decode(this.keys.storage));
  }
  runObjectId(context: string) {
    return this.runVault.runObjectId(context);
  }
  sealRunObject(id: string, value: Buffer) {
    return this.runVault.sealRunObject(id, value);
  }
  openRunObject(id: string, value: Buffer) {
    return this.runVault.openRunObject(id, value);
  }
  sealRecovery(context: string, value: unknown) {
    return this.runVault.sealRecovery(context, value);
  }
  readRecovery(context: string, value: string) {
    return this.runVault.readRecovery(context, value);
  }
  wrapRunKey(box: string | string[], context: string) {
    const recipients = [this.identity.box, ...[box].flat()];
    if (new Set(recipients).size !== recipients.length)
      throw new Error("Choose distinct recovery profiles.");
    const vault = new RunVault(randomBytes(32));
    return { vault, wrapped: recipients.map((key) => vault.wrapFor(key, context)) };
  }
  unwrapRunSlot(wrapped: string[], context: string) {
    for (const [slot, payload] of wrapped.entries()) {
      try {
        const key = this.decrypt(payload, context);
        if (key.length === 32) return { vault: new RunVault(key), slot };
      } catch {
        // Each profile can open exactly one envelope.
      }
    }
    throw new Error("This profile is not enrolled for recovery.");
  }
  unwrapRunKey(wrapped: string[], context: string) {
    return this.unwrapRunSlot(wrapped, context).vault;
  }
  sign(value: unknown) {
    return encode(sign(null, signedBytes(value), createPrivateKey(this.keys.signing)));
  }
  // Both participants can read a direct message. A forwarding replica sees only ciphertext.
  direct(text: string, target: Member, context: string) {
    const key = randomBytes(32);
    const wrap = (box: string) => encode(publicEncrypt({ key: pub(box), oaepHash: "sha256" }, key));
    return JSON.stringify([
      wrap(this.identity.box),
      wrap(target.box),
      encode(seal(key, text, context)),
    ]);
  }
  reveal(data: string, sent: boolean, context: string) {
    const [a, b, c] = z.tuple([z.string(), z.string(), z.string()]).parse(JSON.parse(data));
    return open(this.decrypt(sent ? a : b), decode(c), context);
  }
  decrypt(cipher: string, label?: string) {
    return privateDecrypt(
      { key: this.keys.decrypt, oaepHash: "sha256", oaepLabel: label ? bytes(label) : undefined },
      decode(cipher),
    );
  }
  private read(key: string) {
    return open(decode(this.keys.storage), fs.readFileSync(path.join(this.root, key)), key);
  }
  private write(key: string, content: string) {
    fs.mkdirSync(this.root, { recursive: true, mode: 0o700 });
    const tmp = path.join(this.root, randomUUID() + ".tmp");
    fs.writeFileSync(tmp, seal(decode(this.keys.storage), content, key), {
      flag: "wx",
      mode: 0o600,
      flush: true,
    });
    try {
      fs.renameSync(tmp, path.join(this.root, key));
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }
  directories() {
    if (!fs.existsSync(this.root)) return [];
    return fs
      .readdirSync(this.root)
      .filter((n) => n.startsWith("org-") && roomId.safeParse(n.slice(4)).success)
      .map((n) => this.directory(n.slice(4)));
  }
  directory(id: string) {
    const value = orgDocument.parse(JSON.parse(this.read("org-" + roomId.parse(id))));
    if (value.id !== id || value.authority !== this.identity.key)
      throw new Error("Organization identity changed.");
    return value;
  }
  saveDirectory(value: OrgDocument) {
    const doc = orgDocument.parse(value);
    this.write("org-" + doc.id, JSON.stringify(doc));
  }
  private objectKey(hash: string) {
    return digest(this.identity.key + ":" + hash);
  }
  async backup(record: RecordState, bucket: RoomBucket, verify: boolean, allowed: () => boolean) {
    const state = record.cloud;
    if (!state || state.label !== bucket.label) throw new Error("Bucket changed.");
    const through = record.events.length;
    const all = new Set<string>(),
      pending = new Set<string>();
    for (const [index, e] of record.events.entries()) {
      if (e.data.kind !== "document" && e.data.kind !== "attachment") continue;
      const hash = digest(e.data.text);
      if (!all.has(hash) && (verify || index >= state.through)) pending.add(hash);
      all.add(hash);
    }
    for (const hash of pending) {
      if (!allowed() || state !== record.cloud) throw new Error("Backup cancelled.");
      const data = await fs.promises.readFile(path.join(this.root, hash));
      if (digest(open(decode(this.keys.storage), data, hash)) !== hash)
        throw new Error("Local file checksum mismatch.");
      const stored = await bucket.ensure(this.objectKey(hash), data);
      if (digest(open(decode(this.keys.storage), stored, hash)) !== hash)
        throw new Error("Cloud file checksum mismatch.");
    }
    if (!allowed() || state !== record.cloud) return;
    const cloud = { ...state, through, count: all.size, time: Date.now() };
    this.save({ ...record, cloud });
    record.cloud = cloud;
  }
  async recoverFiles(id: string, bucket: RoomBucket) {
    const record = roomRecord.parse(JSON.parse(this.read(roomId.parse(id))));
    if (record.charter.id !== id || !record.cloud?.enabled || record.cloud.label !== bucket.label)
      return;
    for (const e of record.events) {
      if (e.data.kind !== "document" && e.data.kind !== "attachment") continue;
      const hash = z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .parse(e.data.text);
      if (fs.existsSync(path.join(this.root, hash))) continue;
      const stored = await bucket.get(this.objectKey(hash));
      if (!stored) throw new Error("Cloud file unavailable.");
      const value = open(decode(this.keys.storage), stored, hash);
      if (digest(value) !== hash) throw new Error("Backup checksum mismatch.");
      if (!fs.existsSync(path.join(this.root, hash))) this.write(hash, value);
    }
  }
  // Mirror immutable shared files only. A backup may never rewind an
  // assignment, a revocation or a worker allocation by replacing a journal.
  private mirrorPath(hash: string) {
    const mount = process.env.COWORK_ROOM_BLOB_DIR;
    if (!mount || !path.isAbsolute(mount)) throw new Error("No room file storage configured.");
    return path.join(mount, this.objectKey(hash) + ".blob");
  }
  async mirror(record: RecordState) {
    const hashes = new Set(
      record.events.flatMap((e) =>
        e.data.kind === "document" || e.data.kind === "attachment" ? [digest(e.data.text)] : [],
      ),
    );
    for (const hash of hashes) {
      const dest = this.mirrorPath(hash);
      const data = await fs.promises.readFile(path.join(this.root, hash));
      if (digest(open(decode(this.keys.storage), data, hash)) !== hash)
        throw new Error("Local file checksum mismatch.");
      try {
        await fs.promises.writeFile(dest, data, { flag: "wx", mode: 0o600, flush: true });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
      const st = await fs.promises.lstat(dest);
      if (
        !st.isFile() ||
        st.size !== data.length ||
        digest(open(decode(this.keys.storage), await fs.promises.readFile(dest), hash)) !== hash
      )
        throw new Error("Backup file mismatch.");
    }
    return hashes.size;
  }
  private readBlob(hash: string) {
    if (fs.existsSync(path.join(this.root, hash)) || !process.env.COWORK_ROOM_BLOB_DIR)
      return this.read(hash);
    const file = this.mirrorPath(hash);
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > 300000) throw new Error("Invalid backup file.");
    const text = open(decode(this.keys.storage), fs.readFileSync(file), hash);
    if (digest(text) !== hash) throw new Error("Backup checksum mismatch.");
    this.write(hash, text);
    return text;
  }
  // Immutable room documents share a content-addressed, encrypted store on this profile.
  save(record: RecordState) {
    const events = record.events.map((e) => {
      if (e.data.kind !== "document" && e.data.kind !== "attachment") return e;
      const hash = digest(e.data.text);
      if (!fs.existsSync(path.join(this.root, hash))) this.write(hash, e.data.text);
      return { ...e, data: { ...e.data, text: hash } };
    });
    this.write(roomId.parse(record.charter.id), JSON.stringify({ ...record, events }));
  }
  list() {
    if (!fs.existsSync(this.root)) return [];
    return fs.readdirSync(this.root).filter((n) => roomId.safeParse(n).success);
  }
  readRoom(id: string) {
    const record = roomRecord.parse(JSON.parse(this.read(roomId.parse(id))));
    if (record.charter.id !== id) throw new Error("Incorrect room.");
    for (const e of record.events)
      if (e.data.kind === "document" || e.data.kind === "attachment") {
        const hash = z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .parse(e.data.text);
        const text = this.readBlob(hash);
        if (digest(text) !== hash) throw new Error("Document checksum mismatch.");
        e.data.text = text;
      }
    return roomRecord.parse(record);
  }
}
