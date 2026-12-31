/**
 * A small D-Bus client: method calls with text or number arguments over the desktop's own local
 * socket, and their answers. The desktop's accessibility service speaks nothing else.
 */

import * as net from "net";

const METHOD_CALL = 1;
const METHOD_RETURN = 2;
const ERROR = 3;
/** Far more than a list of controls needs. */
const MAX_MESSAGE_BYTES = 16 * 1024 * 1024;

const align = (offset: number, size: number) => Math.ceil(offset / size) * size;

class Writer {
  private readonly bytes: number[] = [];

  pad(size: number): this {
    while (this.bytes.length % size !== 0) this.bytes.push(0);
    return this;
  }

  byte(value: number): this {
    this.bytes.push(value);
    return this;
  }

  uint32(value: number): this {
    this.pad(4);
    for (const shift of [0, 8, 16, 24]) this.bytes.push((value >>> shift) & 0xff);
    return this;
  }

  text(value: string): this {
    const encoded = Buffer.from(value, "utf8");
    this.uint32(encoded.length);
    this.bytes.push(...encoded, 0);
    return this;
  }

  signature(value: string): this {
    this.bytes.push(value.length, ...Buffer.from(value, "ascii"), 0);
    return this;
  }

  done(): Buffer {
    return Buffer.from(this.bytes);
  }
}

const NUMBER_SIZE: Record<string, number> = { n: 2, q: 2, b: 4, i: 4, u: 4, x: 8, t: 8, d: 8 };

class Reader {
  private offset = 0;

  constructor(
    private readonly data: Buffer,
    private readonly little: boolean,
  ) {}

  pad(size: number): void {
    this.offset = align(this.offset, size);
  }

  private take(length: number): Buffer {
    const end = this.offset + length;
    if (length < 0 || end > this.data.length) throw new Error("A D-Bus message ends too early.");
    const part = this.data.subarray(this.offset, end);
    this.offset = end;
    return part;
  }

  private number(type: string): number {
    const size = NUMBER_SIZE[type];
    this.pad(size);
    const at = this.take(size);
    const view = new DataView(at.buffer, at.byteOffset, size);
    if (type === "d") return view.getFloat64(0, this.little);
    if (type === "x") return Number(view.getBigInt64(0, this.little));
    if (type === "t") return Number(view.getBigUint64(0, this.little));
    if (type === "n") return view.getInt16(0, this.little);
    if (type === "q") return view.getUint16(0, this.little);
    return type === "i" ? view.getInt32(0, this.little) : view.getUint32(0, this.little);
  }

  private text(length: number): string {
    return this.take(length + 1)
      .subarray(0, length)
      .toString("utf8");
  }

  /** The first type in a signature: one letter, or a whole array or struct. */
  private static first(signature: string): string {
    if (signature[0] === "a") return `a${Reader.first(signature.slice(1))}`;
    if (signature[0] !== "(" && signature[0] !== "{") return signature[0];
    let open = 0;
    for (let at = 0; at < signature.length; at += 1) {
      if ("({".includes(signature[at])) open += 1;
      else if (")}".includes(signature[at])) open -= 1;
      if (open === 0) return signature.slice(0, at + 1);
    }
    throw new Error("A D-Bus message has a broken signature.");
  }

  private value(type: string): unknown {
    if (NUMBER_SIZE[type]) return this.number(type);
    if (type === "y") return this.take(1)[0];
    if (type === "s" || type === "o") return this.text(this.number("u"));
    if (type === "g") return this.text(this.take(1)[0]);
    if (type === "v") return this.value(this.text(this.take(1)[0]));
    if (type[0] === "(" || type[0] === "{") {
      this.pad(8);
      return this.read(type.slice(1, -1));
    }
    if (type[0] !== "a") throw new Error("A D-Bus message has an unknown type.");
    const item = type.slice(1);
    const length = this.number("u");
    this.pad("({".includes(item[0]) ? 8 : "ygv".includes(item[0]) ? 1 : (NUMBER_SIZE[item] ?? 4));
    const end = this.offset + length;
    if (end > this.data.length) throw new Error("A D-Bus message ends too early.");
    const items: unknown[] = [];
    while (this.offset < end) items.push(this.value(item));
    return items;
  }

  read(signature: string): unknown[] {
    const values: unknown[] = [];
    for (let rest = signature; rest;) {
      const type = Reader.first(rest);
      values.push(this.value(type));
      rest = rest.slice(type.length);
    }
    return values;
  }
}

export interface BusCall {
  destination: string;
  path: string;
  interface: string;
  member: string;
  args?: Array<string | number>;
}

export function encodeCall(serial: number, call: BusCall): Buffer {
  const args = call.args ?? [];
  const body = new Writer();
  for (const arg of args) {
    if (typeof arg === "number") body.uint32(arg);
    else body.text(arg);
  }
  const content = body.done();
  const fields = new Writer();
  const field = (code: number, type: string, value: string) => {
    fields.pad(8).byte(code).signature(type);
    if (type === "g") fields.signature(value);
    else fields.text(value);
  };
  field(1, "o", call.path);
  field(2, "s", call.interface);
  field(3, "s", call.member);
  field(6, "s", call.destination);
  const types = args.map((arg) => (typeof arg === "number" ? "u" : "s")).join("");
  if (types) field(8, "g", types);
  const listed = fields.done();
  const start = new Writer().byte("l".charCodeAt(0)).byte(METHOD_CALL).byte(0).byte(1);
  const header = start.uint32(content.length).uint32(serial).uint32(listed.length).done();
  const gap = Buffer.alloc(align(listed.length, 8) - listed.length);
  return Buffer.concat([header, listed, gap, content]);
}

export interface BusMessage {
  type: number;
  serial: number;
  /** D-Bus's own numbers: 1 is the path, 3 the member, 5 the call this answers, 8 the types. */
  fields: Map<number, unknown>;
  body: unknown[];
}

/** The next whole message in what has arrived, or null when more has to come. */
export function decodeMessage(data: Buffer): { message: BusMessage; length: number } | null {
  if (data.length < 16) return null;
  const little = data[0] === "l".charCodeAt(0);
  const start = new Reader(data, little).read("yyyyuuu") as number[];
  const [, type, , , bodyLength, serial, fieldsLength] = start;
  const bodyStart = align(16 + fieldsLength, 8);
  const length = bodyStart + bodyLength;
  if (length > MAX_MESSAGE_BYTES) throw new Error("A D-Bus message is too large.");
  if (data.length < length) return null;
  const header = new Reader(data.subarray(0, bodyStart), little).read("yyyyuua(yv)");
  const fields = new Map(header[6] as Array<[number, unknown]>);
  const types = fields.get(8);
  const body = new Reader(data.subarray(bodyStart, length), little);
  return {
    length,
    message: { type, serial, fields, body: typeof types === "string" ? body.read(types) : [] },
  };
}

/** Local sockets only: a bus address can also name a network host, which nothing here uses. */
export function socketPath(address: string): string {
  for (const option of address.split(";")) {
    if (!option.startsWith("unix:")) continue;
    for (const pair of option.slice("unix:".length).split(",")) {
      const [key, value = ""] = pair.split("=", 2);
      if (key === "path" && value) return decodeURIComponent(value);
      if (key === "abstract" && value) return `\0${decodeURIComponent(value)}`;
    }
  }
  throw new Error("The desktop's message bus has no local socket.");
}

export class MessageBus {
  private received: Buffer = Buffer.alloc(0);
  private greeted = false;
  private serial = 0;
  private readonly waiting = new Map<
    number,
    { resolve: (body: unknown[]) => void; reject: (error: Error) => void }
  >();
  private failure: Error | null = null;

  private constructor(private readonly socket: net.Socket) {}

  static async connect(address: string): Promise<MessageBus> {
    const socket = net.createConnection(socketPath(address));
    const bus = new MessageBus(socket);
    socket.on("error", (error) => bus.fail(error));
    socket.on("close", () => bus.fail(new Error("The desktop's message bus closed.")));
    const uid = Buffer.from(String(process.getuid?.() ?? 0)).toString("hex");
    await new Promise<void>((resolve, reject) => {
      bus.waiting.set(0, { resolve: () => resolve(), reject });
      socket.on("data", (data) => bus.receive(typeof data === "string" ? Buffer.from(data) : data));
      socket.write(`\0AUTH EXTERNAL ${uid}\r\n`);
    });
    await bus.call({
      destination: "org.freedesktop.DBus",
      path: "/org/freedesktop/DBus",
      interface: "org.freedesktop.DBus",
      member: "Hello",
    });
    return bus;
  }

  async call(call: BusCall): Promise<unknown[]> {
    if (this.failure) throw this.failure;
    const serial = ++this.serial;
    return await new Promise((resolve, reject) => {
      this.waiting.set(serial, { resolve, reject });
      this.socket.write(encodeCall(serial, call));
    });
  }

  close(): void {
    this.fail(new Error("The connection was closed."));
  }

  private fail(error: Error): void {
    this.failure ??= error;
    this.socket.destroy();
    for (const { reject } of this.waiting.values()) reject(this.failure);
    this.waiting.clear();
  }

  private settle(serial: number, body: unknown[], refused = false): void {
    const waiting = this.waiting.get(serial);
    if (!waiting) return;
    this.waiting.delete(serial);
    if (refused) waiting.reject(new Error(String(body[0] ?? "refused")));
    else waiting.resolve(body);
  }

  private receive(data: Buffer): void {
    this.received = this.received.length > 0 ? Buffer.concat([this.received, data]) : data;
    try {
      if (!this.greeted) {
        const end = this.received.indexOf("\r\n");
        if (end < 0) return;
        if (!this.received.toString("ascii", 0, end).startsWith("OK ")) {
          throw new Error("The desktop's message bus refused the connection.");
        }
        this.received = this.received.subarray(end + 2);
        this.greeted = true;
        this.socket.write("BEGIN\r\n");
        this.settle(0, []);
      }
      for (let next = decodeMessage(this.received); next; next = decodeMessage(this.received)) {
        this.received = this.received.subarray(next.length);
        const { type, fields, body } = next.message;
        const call = fields.get(5);
        if ((type === METHOD_RETURN || type === ERROR) && typeof call === "number") {
          this.settle(call, body, type === ERROR);
        }
      }
    } catch (error) {
      this.fail(error instanceof Error ? error : new Error(String(error)));
    }
  }
}
