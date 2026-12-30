/**
 * The far end of the one connection CoWork keeps to a server while turns run there. It prints
 * new lines of every turn's output and new requests of the studio command, and takes answers on
 * its standard input. It keeps nothing in memory that matters: after a lost connection a new one
 * starts from the line CoWork read last, and requests that have no answer yet are shown again.
 *
 * Arguments: base folder, name of this CoWork, number of this connection, seconds between two
 * looks, seconds of silence after which it ends. Input, one JSON object per line:
 *   {"c":"follow","seat","turn","job","from","cancelIfMissing"}   {"c":"drop","turn","close"}   {"c":"ping"}
 *   {"c":"answer","turn","name","ok","text"}
 * Output, one JSON object per line after the mark:
 *   {"t":"hello"}  {"t":"beat"}  {"t":"lines","turn","from","lines"}  {"t":"running","turn"}
 *   {"t":"request","turn","name","raw"}  {"t":"answered","turn","name"}  {"t":"gone","turn","name"}
 *   {"t":"end","turn","state","exit","stopped","elapsed","limit","lines","stderr","unread"}
 */
import { MAX_REQUEST_BYTES } from "./studio-command";
import { REPLY_MARK } from "./turn-script";

/** Longest line that crosses the connection; the texts in longer ones are shortened there. */
export const MAX_EVENT_LINE = 256 * 1024;

export const FOLLOWER_SCRIPT = String.raw`
import json, os, re, select, stat, sys, time

BASE, CLIENT, NUMBER = sys.argv[1], sys.argv[2], sys.argv[3]
PAUSE, SILENCE = float(sys.argv[4]), float(sys.argv[5])
IDS = re.compile(r"^[A-Za-z0-9-]{1,80}$")
NAMES = re.compile(r"^[0-9]{13}-[0-9a-f]{12}\.json$")
HOME = os.path.join(BASE, ".cowork", "studio")
MAX_LINE = ${MAX_EVENT_LINE}
MAX_READ = 32 * 1024 * 1024
os.umask(0o077)


def out(data):
    line = ("${REPLY_MARK}" + json.dumps(data) + "\n").encode("ascii")
    while line:
        line = line[os.write(1, line):]


def text_of(path, limit=4096):
    try:
        with open(path, "rb") as handle:
            return handle.read(limit).decode("utf-8", "replace").strip()
    except OSError:
        return ""


def write(path, data):
    draft = path + ".new"
    with open(draft, "wb") as handle:
        handle.write(data)
    os.rename(draft, path)


def shorten(value, limit):
    if isinstance(value, str):
        return value if len(value) <= limit else value[:limit]
    if isinstance(value, list):
        return [shorten(entry, limit) for entry in value[:200]]
    if isinstance(value, dict):
        return dict((key, shorten(entry, limit)) for key, entry in value.items())
    return value


def portable(raw):
    """One line of output, never longer than what the other side takes."""
    line = raw.decode("utf-8", "replace").rstrip("\r\n")
    if len(raw) <= MAX_LINE:
        return line
    try:
        data = json.loads(line)
    except ValueError:
        return line[:2000]
    for limit in (24000, 2000, 100):
        shorter = json.dumps(shorten(data, limit))
        if len(shorter) <= MAX_LINE:
            return shorter
    return "{}"


class Turn(object):
    def __init__(self, seat, turn, job, start, cancel_if_missing):
        self.id, self.start = turn, start
        self.cancel_if_missing, self.retry = cancel_if_missing, 0
        self.folder = os.path.join(HOME, seat, "turns", turn)
        self.mail = os.path.join(self.folder, "mail")
        self.job = os.path.join(BASE, ".cowork", "jobs", job)
        self.count, self.file, self.rest, self.size, self.cut = 0, None, [], 0, False
        self.shown, self.ended, self.running, self.dead, self.looked = set(), False, False, None, 0
        self.open = set()
        self.pending = {}

    def close(self):
        if self.file:
            self.file.close()
        self.file = None

    def next_line(self, final):
        """The next complete line; at the very end also one without a line break."""
        if self.file is None:
            try:
                self.file = open(os.path.join(self.folder, "events.jsonl"), "rb")
            except OSError:
                return None
        while True:
            piece = self.file.readline(1024 * 1024)
            if not piece and not (final and self.size):
                return None
            self.size += len(piece)
            if self.size > MAX_READ:
                self.cut, self.rest = True, []
            elif piece:
                self.rest.append(piece)
            if piece.endswith(b"\n") or not piece:
                line = b"{}" if self.cut else b"".join(self.rest)
                self.rest, self.size, self.cut = [], 0, False
                self.count += 1
                return line

    def lines(self, final):
        """Sends one package of new lines. True when there may be more."""
        found, size = [], 0
        while len(found) < 200 and size < MAX_LINE:
            line = self.next_line(final)
            if line is None:
                break
            if self.count > self.start:
                found.append(portable(line))
                size += len(found[-1])
        if found:
            out({"t": "lines", "turn": self.id, "from": self.count - len(found), "lines": found})
        return bool(found)

    def requests(self):
        """Takes new requests by moving them, so the command knows that they are being done."""
        for name in list(self.pending):
            self.deliver(name)
        try:
            for name in sorted(os.listdir(os.path.join(self.mail, "requests"))):
                if NAMES.match(name):
                    os.rename(os.path.join(self.mail, "requests", name),
                              os.path.join(self.mail, "taken", name))
            names = sorted(os.listdir(os.path.join(self.mail, "taken")))
        except OSError:
            return
        for name in names:
            if name in self.shown or not NAMES.match(name):
                continue
            self.shown.add(name)
            path = os.path.join(self.mail, "taken", name)
            try:
                info = os.lstat(path)
            except OSError:
                continue
            if not stat.S_ISREG(info.st_mode) or info.st_size > ${MAX_REQUEST_BYTES}:
                self.answer(name, False, "The request is too long.")
                continue
            out({"t": "request", "turn": self.id, "name": name,
                 "raw": text_of(path, ${MAX_REQUEST_BYTES})})
            self.open.add(name)

    def left(self):
        """Tells of commands that were ended while they waited: they no longer renew their mark."""
        if time.time() - self.looked < 2:
            return
        self.looked = time.time()
        for name in sorted(self.open):
            try:
                age = time.time() - os.stat(os.path.join(self.mail, "late", name)).st_mtime
            except OSError:
                continue
            if age > 12:
                self.open.discard(name)
                out({"t": "gone", "turn": self.id, "name": name})

    def unread(self):
        """Answers that nobody took, and requests that have none yet."""
        found = []
        for box in ("answers", "taken"):
            try:
                found += [name for name in os.listdir(os.path.join(self.mail, box))
                          if NAMES.match(name)]
            except OSError:
                return None
        names = sorted(set(found))
        return names if len(names) <= 1000 else None

    def answer(self, name, ok, text):
        self.open.discard(name)
        self.pending[name] = json.dumps({"ok": ok, "text": text}).encode("ascii")
        self.deliver(name)

    def deliver(self, name):
        # A failed write leaves the request in taken. Retry only the file operation,
        # never the command, and keep the local replay record until both steps succeed.
        if self.pending[name] is not None:
            try:
                write(os.path.join(self.mail, "answers", name), self.pending[name])
            except OSError:
                return
            self.pending[name] = None
        try:
            os.unlink(os.path.join(self.mail, "taken", name))
        except FileNotFoundError:
            pass
        except OSError:
            return
        del self.pending[name]
        out({"t": "answered", "turn": self.id, "name": name})

    def alive(self):
        boot = text_of("/proc/sys/kernel/random/boot_id")
        try:
            if boot != text_of(os.path.join(self.job, "boot")):
                return False
            os.kill(int(text_of(os.path.join(self.job, "pid"))), 0)
            return True
        except PermissionError:
            return True
        except (OSError, ValueError):
            return False

    def state(self):
        # A queued shell can already have made the directory and still be reading its
        # command. The supervisor and the launcher publish their pids separately.
        if (self.cancel_if_missing and not os.path.exists(os.path.join(self.job, "pid"))
                and not os.path.exists(os.path.join(self.folder, "pid"))
                and not os.path.exists(os.path.join(self.job, "exit"))):
            # Set the same stop mark the launcher reads before executing the program.
            if time.monotonic() < self.retry:
                return "waiting"
            try:
                with open(os.path.join(self.folder, "stopped"), "a"):
                    pass
            except FileNotFoundError:
                # Without a prepared turn there is no launch.json for a late start.
                return "missing"
            except OSError:
                self.retry = time.monotonic() + 5
                return "waiting"
        self.cancel_if_missing = False
        # A job created during the write may already be running. Follow it to the end.
        if not os.path.isdir(self.job):
            return "missing"
        if os.path.exists(os.path.join(self.job, "exit")):
            return "ended"
        if self.alive():
            self.dead = None
            return "running"
        # The end may be written down this very moment, so a missing process is looked at twice.
        if self.dead is None:
            self.dead = time.time()
        return "lost" if time.time() - self.dead > 2 else "running"

    def look(self):
        """One round. True when there was something new."""
        if self.ended:
            return False
        state = self.state()
        if state == "waiting":
            return False
        over = state != "running"
        if not over and not self.running:
            self.running = True
            out({"t": "running", "turn": self.id})
        if self.lines(over):
            return True
        self.requests()
        self.left()
        if over:
            self.finish(state)
        return False

    def finish(self, state):
        self.ended = True
        self.close()

        def number(name):
            value = text_of(os.path.join(self.job, name))
            return int(value) if re.match(r"^[0-9]{1,15}$", value) else None

        began, end = number("started"), number("ended")
        errors = ""
        try:
            with open(os.path.join(self.folder, "stderr.log"), "rb") as handle:
                handle.seek(0, 2)
                handle.seek(max(0, handle.tell() - 6000))
                errors = handle.read().decode("utf-8", "replace")
        except OSError:
            pass
        out({"t": "end", "turn": self.id, "state": state, "exit": number("exit"),
             "stopped": os.path.exists(os.path.join(self.job, "stopped")) or
                        os.path.exists(os.path.join(self.folder, "stopped")),
             "elapsed": end - began if began is not None and end is not None else None,
             "limit": number("limit"), "lines": max(self.count, self.start) if state == "missing"
             else self.count, "stderr": errors, "unread": self.unread()})

    def touch(self):
        path = os.path.join(self.mail, "alive")
        try:
            with open(path, "a"):
                os.utime(path, None)
        except OSError:
            pass

    def leave(self):
        self.close()
        try:
            os.unlink(os.path.join(self.mail, "alive"))
        except OSError:
            pass


turns = {}


def obey(line):
    try:
        order = json.loads(line.decode("utf-8"))
    except ValueError:
        return
    action, turn = order.get("c"), str(order.get("turn", ""))
    if action == "ping" or not IDS.match(turn):
        return
    if action == "follow" and IDS.match(order["seat"]) and IDS.match(order["job"]):
        if turn in turns:
            turns[turn].close()
        turns[turn] = Turn(order["seat"], turn, order["job"], int(order["from"]),
                           order.get("cancelIfMissing") is True)
        turns[turn].touch()
    elif action == "drop" and turn in turns:
        gone = turns.pop(turn)
        gone.leave()
        if order.get("close"):
            try:
                open(os.path.join(gone.folder, "closed"), "w").close()
            except OSError:
                pass
    elif action == "answer" and turn in turns and NAMES.match(str(order.get("name", ""))):
        turns[turn].answer(order["name"], order.get("ok") is True, str(order.get("text", "")))


def main():
    # A connection that broke without a word leaves its far end behind; the newer one goes first.
    marks = os.path.join(HOME, "followers")
    os.makedirs(marks, exist_ok=True)
    mark = os.path.join(marks, CLIENT)
    write(mark, NUMBER.encode("ascii"))
    out({"t": "hello"})
    rest, heard, touched, beat, checked = b"", time.time(), 0, time.time(), time.time()
    busy = False
    while True:
        if select.select([0], [], [], 0 if busy else PAUSE)[0]:
            data = os.read(0, 65536)
            if not data:
                return
            heard = time.time()
            parts = (rest + data).split(b"\n")
            rest = parts.pop()
            for part in parts:
                if part.strip():
                    obey(part)
            if select.select([0], [], [], 0)[0]:
                continue
        now = time.time()
        # Without a sign of life nobody may be reading any more, and requests must not be taken.
        if now - heard > SILENCE:
            return
        if now - checked > 2:
            checked = now
            if text_of(mark) != NUMBER:
                return
        if now - touched > 4:
            touched = now
            for turn in turns.values():
                turn.touch()
        if now - beat > 10:
            beat = now
            out({"t": "beat"})
        busy = False
        for turn in list(turns.values()):
            busy = turn.look() or busy


try:
    main()
except (BrokenPipeError, KeyboardInterrupt):
    pass
finally:
    for turn in turns.values():
        turn.leave()
os._exit(0)
`;
