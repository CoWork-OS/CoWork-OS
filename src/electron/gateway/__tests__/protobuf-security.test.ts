import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { proto } from "baileys";
import { installWhatsAppProtobufDepthLimit } from "../channels/whatsapp-protobuf-limits";

const require = createRequire(import.meta.url);
const baileysRequire = createRequire(require.resolve("baileys"));
const signal = baileysRequire("libsignal") as typeof import("libsignal");
const protobuf = require("protobufjs");
const boltRequire = createRequire(require.resolve("@slack/bolt"));
const expressRequire = createRequire(boltRequire.resolve("express"));
const proxyaddr = expressRequire("proxy-addr");

function varint(value: number): Buffer {
  const bytes = [];
  do {
    bytes.push((value & 127) | (value > 127 ? 128 : 0));
    value >>>= 7;
  } while (value);
  return Buffer.from(bytes);
}

function field(number: number, bytes: Uint8Array): Buffer {
  return Buffer.concat([varint((number << 3) | 2), varint(bytes.length), bytes]);
}

function recursiveMessage(number: number, depth: number): Buffer {
  let bytes: Uint8Array = proto.Message.encode({ conversation: "ordinary message" }).finish();
  for (let i = 0; i < depth; i++) bytes = field(number, field(1, bytes));
  return Buffer.from(bytes);
}

describe("real protobuf dependency security boundaries", () => {
  it("sanitizes schema names before generated JavaScript while keeping ordinary fields", () => {
    const type = new protobuf.Type("Invalid;Name").add(new protobuf.Field("text", 1, "string"));
    expect(type.name).toBe("InvalidName");
    expect(type.decode(type.encode({ text: "ordinary" }).finish()).text).toBe("ordinary");
    expect(type.ctor.name).toBe("InvalidName");
  });

  it("bounds known recursive fields in the actual generated WhatsApp schema and recovers after rejection", () => {
    installWhatsAppProtobufDepthLimit(proto);
    // Both representations recurse Message -> FutureProofMessage -> Message.
    for (const number of [37, 40]) {
      expect(() => proto.Message.decode(recursiveMessage(number, 5_000))).toThrow(
        "WhatsApp protobuf message nesting depth exceeded",
      );
      const normal = proto.Message.decode(recursiveMessage(number, 8));
      expect(Buffer.from(proto.Message.encode(normal).finish())).toEqual(
        recursiveMessage(number, 8),
      );
    }
    expect(
      proto.Message.decode(proto.Message.encode({ conversation: "after rejection" }).finish())
        .conversation,
    ).toBe("after rejection");
  });

  it("preserves Reader inputs and uint64 fields after repeated installation", () => {
    installWhatsAppProtobufDepthLimit(proto);
    const decode = proto.Message.decode;
    installWhatsAppProtobufDepthLimit(proto);
    expect(proto.Message.decode).toBe(decode);
    const minimal = require("protobufjs/minimal");
    const value = proto.WebMessageInfo.fromObject({
      key: { remoteJid: "audit@s.whatsapp.net", id: "synthetic" },
      messageTimestamp: "9007199254740993",
      message: { ephemeralMessage: { message: { conversation: "control" } } },
    });
    const wire = proto.WebMessageInfo.encode(value).finish();
    const decoded = proto.WebMessageInfo.decode(minimal.Reader.create(wire));
    expect(decoded.messageTimestamp?.toString()).toBe("9007199254740993");
    expect(decoded.message?.ephemeralMessage?.message?.conversation).toBe("control");
  });
});

describe("real libsignal session compatibility", () => {
  // libsignal 7 decodes Signal messages in its Rust/WebAssembly core, so these tests go through
  // the public session API instead of generated JavaScript protobuf bindings.
  function party(name: string) {
    const identityKeyPair = signal.generateIdentityKeyPair();
    const registrationId = signal.generateRegistrationId();
    const signedPreKey = signal.generateSignedPreKey(identityKeyPair, 1);
    const preKey = signal.generatePreKey(1);
    const sessions = new Map<string, import("libsignal").StoredSession>();
    let preKeyUsed = false;
    const store: import("libsignal").SessionStore = {
      getLocalIdentity: () => ({ identityKeyPair, registrationId }),
      loadSession: (address) => sessions.get(address),
      loadIdentity: () => undefined,
      loadPreKey: () => (preKeyUsed ? undefined : preKey.keyPair),
      loadSignedPreKey: () => signedPreKey,
      commit: (writes) => {
        for (const [address, record] of Object.entries(writes.sessions ?? {})) {
          if (record === null) sessions.delete(address);
          // Round-trip through JSON, as Baileys' auth state persists session rows.
          else sessions.set(address, JSON.parse(JSON.stringify(record)));
        }
        if (writes.preKeys) preKeyUsed = true;
      },
    };
    return {
      store,
      address: signal.createAddress(name, 1),
      bundle: {
        registrationId,
        identityKey: identityKeyPair.public,
        signedPreKey: {
          keyId: 1,
          publicKey: signedPreKey.keyPair.public,
          signature: signedPreKey.signature,
        },
        preKey: { keyId: 1, publicKey: preKey.keyPair.public },
      },
    };
  }

  async function connected() {
    const alice = party("alice-audit");
    const bob = party("bob-audit");
    await signal.processPreKeyBundle(alice.store, bob.address, bob.bundle);
    return { alice, bob };
  }

  it("preserves prekey exchange, reply ratchets and persisted sessions while rejecting tampering", async () => {
    const { alice, bob } = await connected();
    const first = await signal.encrypt(alice.store, bob.address, Buffer.from("prekey control"));
    expect(first.type).toBe("pkmsg");
    expect(Buffer.from(await signal.decrypt(bob.store, alice.address, first)).toString()).toBe(
      "prekey control",
    );
    const reply = await signal.encrypt(bob.store, alice.address, Buffer.from("reply ratchet"));
    expect(reply.type).toBe("msg");
    expect(Buffer.from(await signal.decrypt(alice.store, bob.address, reply)).toString()).toBe(
      "reply ratchet",
    );
    const next = await signal.encrypt(alice.store, bob.address, Buffer.from("after persistence"));
    const tampered = Buffer.from(next.ciphertext);
    tampered[tampered.length - 1] ^= 1;
    await expect(
      signal.decrypt(bob.store, alice.address, { type: next.type, ciphertext: tampered }),
    ).rejects.toMatchObject({ code: "INVALID_MESSAGE" });
    expect(Buffer.from(await signal.decrypt(bob.store, alice.address, next)).toString()).toBe(
      "after persistence",
    );
    await expect(signal.decrypt(bob.store, alice.address, next)).rejects.toMatchObject({
      code: "DUPLICATE_MESSAGE",
    });
  });

  it.each(["msg", "pkmsg"] as const)(
    "rejects a %s of deeply nested unknown groups as an invalid message",
    async (type) => {
      const { alice, bob } = await connected();
      const ciphertext = Buffer.concat([
        Buffer.from([0x33]),
        Buffer.alloc(30_000, varint((127 << 3) | 3)),
        Buffer.alloc(30_000, varint((127 << 3) | 4)),
      ]);
      await expect(
        signal.decrypt(bob.store, alice.address, { type, ciphertext }),
      ).rejects.toMatchObject({ code: "INVALID_MESSAGE" });
      const ordinary = await signal.encrypt(alice.store, bob.address, Buffer.from("still works"));
      expect(Buffer.from(await signal.decrypt(bob.store, alice.address, ordinary)).toString()).toBe(
        "still works",
      );
    },
  );
});

describe("real Express proxy dependency", () => {
  it.each(["::ffff:10.0.0.0/8", "::/1"])(
    "does not trust an unrelated IPv4 peer for %s",
    (subnet) => {
      const request = {
        socket: { remoteAddress: "203.0.113.9" },
        headers: { "x-forwarded-for": "127.0.0.1" },
      };
      expect(proxyaddr(request, proxyaddr.compile([subnet]))).toBe("203.0.113.9");
    },
  );

  it.each(["10.0.0.0/8", "::ffff:10.0.0.0/104", "uniquelocal"])(
    "preserves legitimate trusted proxy chains for %s",
    (subnet) => {
      const request = {
        socket: { remoteAddress: "10.2.3.4" },
        headers: { "x-forwarded-for": "198.51.100.20" },
      };
      expect(proxyaddr(request, proxyaddr.compile([subnet]))).toBe("198.51.100.20");
    },
  );
});
