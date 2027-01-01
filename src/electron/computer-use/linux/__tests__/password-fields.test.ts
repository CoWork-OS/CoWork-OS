import { mkdtemp, rm } from "fs/promises";
import * as net from "net";
import { tmpdir } from "os";
import * as path from "path";
import { afterEach, describe, expect, it } from "vitest";
import { decodeMessage, socketPath, type BusMessage } from "../message-bus";
import {
  markPasswordFields,
  readTextFields,
  saysPassword,
  type AppTextField,
} from "../password-fields";

/** Writes the few D-Bus types that the accessibility service answers with. */
class Bytes {
  readonly out: number[] = [];

  pad(size: number): this {
    while (this.out.length % size !== 0) this.out.push(0);
    return this;
  }

  u(value: number): this {
    this.pad(4);
    for (const shift of [0, 8, 16, 24]) this.out.push((value >>> shift) & 0xff);
    return this;
  }

  s(value: string): this {
    this.u(value.length).out.push(...Buffer.from(value), 0);
    return this;
  }

  g(value: string): this {
    this.out.push(value.length, ...Buffer.from(value), 0);
    return this;
  }

  list(size: number, items: Array<() => void>): this {
    const at = this.u(0).out.length - 4;
    const from = this.pad(size).out.length;
    for (const item of items) item();
    this.out.splice(at, 4, ...new Bytes().u(this.out.length - from).out);
    return this;
  }
}

function answer(call: number, types: string, write: (body: Bytes) => void, kind = 2): Buffer {
  const body = new Bytes();
  write(body);
  const head = new Bytes();
  head.out.push("l".charCodeAt(0), kind, 0, 1);
  head.u(body.out.length).u(1_000 + call);
  head.list(8, [
    () => head.pad(8).out.push(5) && head.g("u").u(call),
    () => head.pad(8).out.push(8) && head.g("g").g(types),
  ]);
  return Buffer.from([...head.pad(8).out, ...body.out]);
}

/** A control as an app describes it. 40 is AT-SPI's number for a password field, 61 for a text. */
interface Control {
  role: number;
  name?: string;
  hidden?: boolean;
  /** A question about it that the app answers with an error. */
  fails?: string;
  height?: number;
  children?: Control[];
  /** More than it has, as a spreadsheet may say. */
  count?: number;
}

const PID = 4242;
const servers: net.Server[] = [];
const folders: string[] = [];
const asked: string[] = [];

/** One bus for the session and for accessibility, with one app on it. */
async function desktop(windows: Control[]): Promise<NodeJS.ProcessEnv> {
  const controls = new Map<string, Control>();
  const place = (control: Control, at: string): string => {
    controls.set(at, control);
    control.children?.forEach((child, index) => place(child, `${at}/${index}`));
    return at;
  };
  place({ role: 75, children: windows }, "/app");
  const folder = await mkdtemp(path.join(tmpdir(), "bus-"));
  const socket = path.join(folder, "bus");
  const reply = ({ serial, fields, body }: BusMessage): Buffer => {
    const at = String(fields.get(1));
    const member = String(fields.get(3));
    asked.push(`${member} ${at}`);
    const control = controls.get(at);
    const references = (paths: string[]) =>
      answer(serial, "a(so)", (b) =>
        b.list(
          8,
          paths.map((child) => () => b.pad(8).s(":1.7").s(child)),
        ),
      );
    if (member === "Hello") return answer(serial, "s", (b) => b.s(":1.99"));
    if (member === "GetAddress") return answer(serial, "s", (b) => b.s(`unix:path=${socket}`));
    if (member === "GetConnectionUnixProcessID") {
      return answer(serial, "u", (b) => b.u(body[0] === ":1.7" ? PID : 1));
    }
    if (at.endsWith("/accessible/root")) return references(["/app"]);
    if (!control || control.fails === member) return answer(serial, "s", (b) => b.s("gone"), 3);
    const children = control.children ?? [];
    if (member === "Get") {
      return answer(serial, "v", (b) => b.g("i").u(control.count ?? children.length));
    }
    if (member === "GetChildren") return references(children.map((_, i) => `${at}/${i}`));
    if (member === "GetRole") return answer(serial, "u", (b) => b.u(control.role));
    if (member === "GetRoleName") return answer(serial, "s", (b) => b.s(control.name ?? "panel"));
    if (member === "GetState") {
      const states = [control.hidden ? 0 : 1 << 25, 0];
      return answer(serial, "au", (b) =>
        b.list(
          4,
          states.map((state) => () => b.u(state)),
        ),
      );
    }
    return answer(serial, "(iiii)", (b) =>
      b
        .pad(8)
        .u(5)
        .u(-3)
        .u(200)
        .u(control.height ?? 30),
    );
  };
  const server = net.createServer((client) => {
    let data: Buffer = Buffer.alloc(0);
    let open = false;
    client.on("error", () => undefined);
    client.on("data", (more) => {
      data = Buffer.concat([data, more]);
      if (!open && data.includes("BEGIN\r\n")) {
        open = true;
        data = data.subarray(data.indexOf("BEGIN\r\n") + 7);
      } else if (!open) {
        client.write("OK 0123\r\n");
        return;
      }
      for (let next = decodeMessage(data); next; next = decodeMessage(data)) {
        data = data.subarray(next.length);
        const bytes = reply(next.message);
        // In two parts, as a socket may deliver them.
        client.write(bytes.subarray(0, 21));
        client.write(bytes.subarray(21));
      }
    });
  });
  servers.push(server);
  folders.push(folder);
  await new Promise<void>((resolve) => server.listen(socket, resolve));
  return { DBUS_SESSION_BUS_ADDRESS: `unix:path=${socket},guid=1` };
}

afterEach(async () => {
  asked.length = 0;
  for (const server of servers.splice(0)) server.close();
  for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true });
});

// Linux only code. Windows has no such sockets.
describe.skipIf(process.platform === "win32")("readTextFields", () => {
  it("tells a password field from a text field with the same name", async () => {
    const env = await desktop([
      {
        role: 69,
        children: [
          { role: 61, name: "text box" },
          { role: 39, children: [{ role: 40, name: "text box", height: 34 }] },
          { role: 40, name: "text box", hidden: true },
          { role: 40, name: "password text" },
          { role: 43, name: "button" },
        ],
      },
      { role: 69 },
    ]);
    await expect(readTextFields(PID, env)).resolves.toEqual([
      [
        { role: "text box", password: false, width: 200, height: 30 },
        { role: "text box", password: true, width: 200, height: 34 },
      ],
      [],
    ]);
  });

  it("doesn't read the rows of a long list", async () => {
    const list = { role: 55, count: 1_000_000 };
    const env = await desktop([{ role: 69, children: [{ role: 61, name: "text box" }, list] }]);
    const windows = await readTextFields(PID, env);
    // The field beside the list is known. Fields that the reading doesn't hold are not.
    const beside = { role: "text box", size: { w: 200, h: 30 } };
    const known = [{ ...beside }];
    markPasswordFields(known, windows);
    expect(known).toEqual([beside]);
    const more = [{ ...beside }, { ...beside }];
    markPasswordFields(more, windows);
    expect(more.map((entry) => (entry as { password?: string }).password)).toEqual([
      "maybe",
      "maybe",
    ]);
    expect(asked).not.toContain("GetChildren /app/0/1");
  });

  it.each(["GetRole", "Get", "GetChildren", "GetRoleName", "GetState", "GetExtents"])(
    "takes a field for a possible password when %s fails on the way to it",
    async (fails) => {
      const secret = { role: 40, name: "text box" };
      const onField = ["GetRole", "GetRoleName", "GetState", "GetExtents"].includes(fails);
      const env = await desktop([
        {
          role: 69,
          children: [onField ? { ...secret, fails } : { role: 39, fails, children: [secret] }],
        },
      ]);
      const listed = [{ role: "text box", size: { w: 200, h: 30 } }];
      markPasswordFields(listed, await readTextFields(PID, env));
      expect(listed).toEqual([expect.objectContaining({ password: "maybe" })]);
    },
  );

  it("says that it doesn't know when the app or the desktop doesn't answer", async () => {
    const env = await desktop([]);
    await expect(readTextFields(1_111, env)).resolves.toBeNull();
    await expect(readTextFields(PID, {})).resolves.toBeNull();
  });
});

describe("socketPath", () => {
  it("takes local sockets only", () => {
    expect(socketPath("unix:path=/run/user/1000/a%20b,guid=1")).toBe("/run/user/1000/a b");
    expect(socketPath("tcp:host=example.com,port=1;unix:abstract=/tmp/x")).toBe("\0/tmp/x");
    expect(() => socketPath("tcp:host=example.com,port=1")).toThrow(/no local socket/);
    expect(() => socketPath("")).toThrow(/no local socket/);
  });
});

describe("saysPassword", () => {
  it.each([
    ["Password", ""],
    ["Enter your PIN", ""],
    ["Mot de passe", ""],
    ["Parolă", ""],
    ["Пароль", ""],
    ["Wi-Fi key", "•••"],
    ["Key", "****"],
  ])("takes %j with the text %j for a password", (label, value) => {
    expect(saysPassword(label, value)).toBe(true);
  });

  it.each([
    ["User name", "abc"],
    ["Shipping address", ""],
    ["Search", "*"],
    ["Notes", "• milk"],
  ])("takes %j with the text %j for ordinary text", (label, value) => {
    expect(saysPassword(label, value)).toBe(false);
  });
});

describe("markPasswordFields", () => {
  const listed = (...roles: string[]) => roles.map((role) => ({ role, size: { w: 200, h: 30 } }));
  const field = (password: boolean, height = 30): AppTextField => ({
    role: "text box",
    password,
    width: 200,
    height,
  });
  const marks = (fields: ReturnType<typeof listed>, windows: AppTextField[][] | null) => {
    markPasswordFields(fields, windows);
    return fields.map((entry) => (entry as { password?: string }).password);
  };

  it("finds the password field by its place in the window", () => {
    const fields = listed("text box", "button", "text box");
    expect(marks(fields, [[field(false)], [field(false), field(true)]])).toEqual([
      undefined,
      undefined,
      "yes",
    ]);
  });

  it("takes any unclear field for a possible password when the lists differ", () => {
    const fields = listed("text box", "entry", "text box");
    expect(marks(fields, [[field(false), field(true, 90)]])).toEqual(["maybe", undefined, "maybe"]);
    expect(marks(listed("text"), null)).toEqual(["maybe"]);
  });

  it("marks nothing in an app without a password field", () => {
    expect(marks(listed("text box", "text"), [[field(false)]])).toEqual([undefined, undefined]);
  });

  it("marks a field that is a password in one of two windows that look the same", () => {
    const windows = [
      [field(true), field(false)],
      [field(false), field(false)],
    ];
    expect(marks(listed("text box", "text box"), windows)).toEqual(["yes", undefined]);
  });
});
