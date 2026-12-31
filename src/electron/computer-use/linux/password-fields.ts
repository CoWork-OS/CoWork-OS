/**
 * Finds out which text fields of an app hold passwords.
 *
 * The driver reports what a control is by its name. GTK 4 and Qt give a password field the name
 * of any other text field, and only the number next to it says that it is one. So for those
 * names this asks the app itself, through the desktop's accessibility service (AT-SPI).
 */

import { createLogger } from "../../utils/logger";
import { MessageBus, type BusCall } from "./message-bus";

const log = createLogger("LinuxPasswordFields");

/** Names that GTK 4 ("text box") and Qt ("text") also give to password fields. */
const UNCLEAR_ROLE = /^(text|text box)$/i;
/** Some GTK 4 fields hide their letters and don't even have that number. Their label may tell. */
const PASSWORD_LABEL =
  /passwor|passphrase|passcode|\bpin\b|kennwort|mot de passe|contraseña|senha|palavra-passe|wachtwoord|lösenord|passord|adgangskode|salasana|hasło|heslo|jelszó|parol[aă]|şifre|парол|κωδικός|パスワード|密码|密碼|비밀번호|암호|كلمة المرور|كلمة السر|पासवर्ड|mật khẩu|kata sandi|รหัสผ่าน/iu;
const HIDDEN_TEXT = /^(?:[•●∙]+|\*{3,})$/u;
/** AT-SPI's numbers for a password field, a text and an entry. */
const PASSWORD_ROLE = 40;
const TEXT_ROLES = new Set([PASSWORD_ROLE, 61, 79]);
const SHOWING_STATE = 25;
/** A longer list holds rows of data, such as a spreadsheet's cells, and not a form. */
const MAX_CHILDREN = 1_000;
const MAX_CONTROLS = 5_000;
const TIME_LIMIT_MS = 3_000;

export interface AppTextField {
  role: string;
  password: boolean;
  width: number;
  height: number;
}

/** Stands for a part of the window that could not be read, so a password field may be in it. */
const UNREAD: AppTextField = { role: "", password: true, width: 0, height: 0 };

/** A text field as the driver lists it. */
export interface ListedField {
  role: string;
  /** As the app reports it, before it is fitted to the picture. */
  size?: { w: number; h: number };
  /** Set for unclear names only. "maybe" when nothing shows which field is the password. */
  password?: "yes" | "maybe";
}

export const isUnclear = ({ role }: ListedField) => UNCLEAR_ROLE.test(role);

/** Whether a field that looks like any other gives itself away. */
export const saysPassword = (label: string, value: string) =>
  PASSWORD_LABEL.test(label) || HIDDEN_TEXT.test(value);

type Reference = [bus: string, path: string];

async function onBus<T>(
  address: string,
  late: Promise<never>,
  run: (bus: MessageBus) => Promise<T>,
): Promise<T> {
  const bus = await MessageBus.connect(address);
  void late.catch(() => bus.close());
  try {
    return await run(bus);
  } finally {
    bus.close();
  }
}

async function busAddress(env: NodeJS.ProcessEnv, late: Promise<never>): Promise<string> {
  if (env.AT_SPI_BUS_ADDRESS) return env.AT_SPI_BUS_ADDRESS;
  const session =
    env.DBUS_SESSION_BUS_ADDRESS ||
    (env.XDG_RUNTIME_DIR ? `unix:path=${env.XDG_RUNTIME_DIR}/bus` : "");
  const [address] = await onBus(session, late, async (bus) =>
    bus.call({
      destination: "org.a11y.Bus",
      path: "/org/a11y/bus",
      interface: "org.a11y.Bus",
      member: "GetAddress",
    }),
  );
  return String(address);
}

async function readWindows(bus: MessageBus, pid: number): Promise<AppTextField[][]> {
  let controls = 0;
  const ask = async ([destination, path]: Reference, member: string, more: Partial<BusCall> = {}) =>
    (
      await bus.call({
        destination,
        path,
        interface: "org.a11y.atspi.Accessible",
        member,
        ...more,
      })
    )[0];
  const children = async (node: Reference): Promise<Reference[]> => {
    const count = await ask(node, "Get", {
      interface: "org.freedesktop.DBus.Properties",
      args: ["org.a11y.atspi.Accessible", "ChildCount"],
    });
    if (typeof count !== "number" || count > MAX_CHILDREN) throw new Error("Not a form.");
    if (count < 1) return [];
    return (await ask(node, "GetChildren")) as Reference[];
  };
  const field = async (node: Reference, role: number): Promise<AppTextField[]> => {
    const [name, state, extents] = await Promise.all([
      ask(node, "GetRoleName"),
      ask(node, "GetState"),
      ask(node, "GetExtents", { interface: "org.a11y.atspi.Component", args: [1] }),
    ]);
    if (((state as number[])[0] & (1 << SHOWING_STATE)) === 0) return [];
    if (!UNCLEAR_ROLE.test(String(name))) return [];
    const [, , width, height] = extents as number[];
    return [{ role: String(name), password: role === PASSWORD_ROLE, width, height }];
  };
  const visit = async (node: Reference): Promise<AppTextField[]> => {
    controls += 1;
    if (controls > MAX_CONTROLS) throw new Error("The window has too many controls.");
    const role = await ask(node, "GetRole").catch(() => null);
    const [own, inside] = await Promise.all([
      typeof role !== "number"
        ? [UNREAD]
        : TEXT_ROLES.has(role)
          ? field(node, role).catch(() => [UNREAD])
          : [],
      children(node).then(
        async (nodes) => await Promise.all(nodes.map(visit)),
        () => [[UNREAD]],
      ),
    ]);
    return [...own, ...inside.flat()];
  };

  const apps = (await ask(
    ["org.a11y.atspi.Registry", "/org/a11y/atspi/accessible/root"],
    "GetChildren",
  )) as Reference[];
  const owners = await Promise.all(
    apps.map(async ([name]) =>
      ask(["org.freedesktop.DBus", "/org/freedesktop/DBus"], "GetConnectionUnixProcessID", {
        interface: "org.freedesktop.DBus",
        args: [name],
      }).catch(() => 0),
    ),
  );
  const own = apps.filter((_, index) => owners[index] === pid);
  if (own.length === 0) throw new Error("The app isn't registered.");
  const windows = (await Promise.all(own.map(children))).flat();
  return await Promise.all(windows.map(visit));
}

/** The text fields of each window of an app, or null when the app doesn't say in time. */
export async function readTextFields(
  pid: number,
  env: NodeJS.ProcessEnv = process.env,
): Promise<AppTextField[][] | null> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error("No answer in time.")), TIME_LIMIT_MS);
  });
  const read = async () =>
    await onBus(await busAddress(env, late), late, async (bus) => await readWindows(bus, pid));
  try {
    return await Promise.race([read(), late]);
  } catch (error) {
    log.warn("Could not read which fields hold passwords:", error);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Marks the password fields in the driver's list of one window. Both lists have the same order,
 * so equal lists show which field is which. When they differ and the app has a password field, or
 * a part that could not be read, any of the unclear ones may be it.
 */
export function markPasswordFields(listed: ListedField[], windows: AppTextField[][] | null): void {
  const unclear = listed.filter(isUnclear);
  if (windows && !windows.flat().some(({ password }) => password)) return;
  const near = (a: number, b: number) => Math.abs(a - b) <= 2;
  const read = (windows ?? []).map((fields) => fields.filter((field) => field !== UNREAD));
  const same = read.filter(
    (fields) =>
      fields.length === unclear.length &&
      fields.every(({ role, width, height }, index) => {
        const { role: listedRole, size } = unclear[index];
        return role === listedRole && size && near(size.w, width) && near(size.h, height);
      }),
  );
  unclear.forEach((field, index) => {
    if (same.length === 0) field.password ??= "maybe";
    else if (same.some((fields) => fields[index].password)) field.password = "yes";
  });
}
