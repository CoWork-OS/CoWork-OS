/**
 * The `studio` command an agent on a server uses to work with the crew. It is a python3 script
 * without dependencies in the agent's own folder on the server. It has no way to reach CoWork by
 * itself: it leaves a signed request file in the mailbox of the present turn and waits for the
 * answer file, which the connection CoWork opened brings (`follower-script.ts`).
 *
 * <seat folder>/bin/studio, studio.py   this command
 * <seat folder>/seat.json               the present turn, its pass and the film's folder
 * <seat folder>/turns/<turn>/mail/      requests, taken, answers, late, alive
 */
import { STUDIO_LIMITS } from "../../../shared/studio";

/** Largest request the command sends and CoWork reads. */
export const MAX_REQUEST_BYTES = 64_000;

/** `-I` keeps python from loading modules out of the film's folder or the person's settings. */
export const STUDIO_WRAPPER = `#!/bin/sh
exec python3 -I "$(dirname "$0")/studio.py" "$@"
`;

const HELP = `studio: work with the crew of the film. The director is the person who started you.

  studio status                         the film, shots, crew, renders, messages waiting for you
  studio status --item draft            full notes or use --output ID for a file review
  studio inbox                          read your new messages
  studio send @light 'text'             send a message; also @light @opus, @director or @all
  studio wait 120                       wait up to 120 seconds for a message (5 to ${STUDIO_LIMITS.waitSeconds})
  studio claim shot:s3 --note 'light'   reserve shot:s3 or path:src/scene.py (--minutes 60)
  studio release shot:s3                give it back
  studio item plan --title Plan         use --revision N for every change to existing work
  studio shot s3 --status review        change or add a shot: --title --notes --first --last
                                        --frames-dir --status todo|working|review
                                        --mine makes you responsible for it, --mine=no gives
                                        it back
  studio submit out/s3.mp4 --label 'Shot 3, second light test' [--shot s3] [--note 'text']
                                        show a finished picture or video to the director
  studio job start --machine 'Lambda 1' --name 'render s3' [--shot s3 --frames-dir out/s3
      --first 0 --last 143] [--hours 2] [--gpus 0,1] [--upload path] [--code=no]
      -- python3 render.py
                                        start a long render; the film's code and what
                                        --upload names come from the director's computer,
                                        not from this server. --code=no leaves the code
                                        out. It also stays out when the render runs in
                                        the folder you work in, unless you say --code.
                                        Quote a command that has && | ; or > in it:
                                        -- 'cd src && python3 render.py > log.txt'
  studio job status ['render s3']
  studio job stop 'render s3'

Put text in single quotes. For longer text, or text with quotes in it, use standard input:

  studio send @light <<'END'
  The key light is too strong in s3.
  END

Exit codes: 0 done, 1 CoWork OS said no, 2 the command was not understood, 3 no answer from CoWork OS.
`;

const PROJECT_HELP = `studio: coordinate work in this project. The project owner uses @director.
  studio status                         show work, files, people, reservations and Linux jobs
  studio status --item draft            full notes or use --output ID for a file review
  studio inbox                          read new messages
  studio send @editor 'text'            send to an agent, @director or @all
  studio wait 120                       wait for an answer
  studio item draft --title Draft       create new work
  studio item draft --revision 2 --status working  for each change use the revision in studio status --item draft
  studio claim item:draft               reserve work or a path such as path:notes.md
  studio release item:draft             release your reservation
  studio submit notes.md --item draft --revision 3 --label 'First draft' [--note 'text']
      use the latest revision of the item, or omit both --item and --revision for a project file
  studio job start --machine worker --name report --hours 1 -- wc -w notes.md
  studio job status [report]
  studio job stop report
Jobs run in the default project directory on the selected server. A custom agent directory is separate.
Use --upload only to copy specific inputs from the owner's computer. Omit it for files already on the server.
`;

export function studioCommand(film: boolean) {
  return String.raw`
import hashlib, hmac, io, json, os, re, select, shlex, sys, time

# Servers are often set to plain ASCII, where a message in Turkish could not even be printed.
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, "utf-8", errors="replace", line_buffering=True)
sys.stderr = io.TextIOWrapper(sys.stderr.buffer, "utf-8", errors="replace", line_buffering=True)

HELP = ${"r"}'''${film ? HELP : PROJECT_HELP}'''
SEAT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MAX_REQUEST = ${MAX_REQUEST_BYTES}


def fail(text, code=2):
    sys.stderr.write(text.rstrip() + "\n")
    sys.exit(code)


def usage(text):
    fail(text + "\nRun 'studio --help' to see every command.")


def load(path):
    with open(path, "rb") as handle:
        return json.loads(handle.read().decode("utf-8"))


def write(path, data):
    draft = "%s.%d.new" % (path, os.getpid())
    fd = os.open(draft, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "wb") as handle:
        handle.write(data)
    os.rename(draft, path)


def exists(path):
    return os.path.lexists(path)


def remove(path):
    try:
        os.unlink(path)
        return True
    except OSError:
        return False


class Mail(object):
    def __init__(self):
        try:
            self.seat = load(os.path.join(SEAT, "seat.json"))
            self.root = os.path.join(SEAT, "turns", self.seat["turn"], "mail")
        except (OSError, ValueError, KeyError):
            fail("This command works only while CoWork OS runs this agent.", 3)

    def path(self, box, name=""):
        return os.path.join(self.root, box, name)

    def connected(self):
        try:
            return time.time() - os.stat(self.path("alive")).st_mtime < 20
        except OSError:
            return False

    def answer(self, name):
        path = self.path("answers", name)
        try:
            found = load(path)
        except (OSError, ValueError):
            return None
        remove(path)
        return found

    def late(self):
        """Answers that came after an earlier call gave up or was ended by its program."""
        try:
            names = sorted(os.listdir(self.path("late")))
        except OSError:
            return
        for name in names:
            try:
                # A call that still waits keeps its mark fresh and reads its answer itself.
                if time.time() - os.stat(self.path("late", name)).st_mtime < 10:
                    continue
            except OSError:
                continue
            found = self.answer(name)
            if found is None:
                continue
            try:
                what = load(self.path("late", name)).get("what", "an earlier call")
            except (OSError, ValueError):
                what = "an earlier call"
            remove(self.path("late", name))
            print("Answer to %s:\n%s\n" % (what, found.get("text", "")))

    def call(self, tool, data, seconds, what, keep=False):
        self.late()
        body = json.dumps({"tool": tool, "input": data}, ensure_ascii=True)
        name = "%013d-%s.json" % (int(time.time() * 1000), os.urandom(6).hex())
        signed = "%s\n%s\n%s" % (self.seat["turn"], name, body)
        sig = hmac.new(self.seat["pass"].encode(), signed.encode(), hashlib.sha256).hexdigest()
        request = json.dumps({"body": body, "sig": sig}).encode()
        if len(request) > MAX_REQUEST:
            fail("That is too long. Write it to a file and name the file instead.")
        mark = self.path("late", name)
        try:
            write(mark, json.dumps({"what": what}).encode())
            write(self.path("requests", name), request)
        except OSError as error:
            remove(mark)
            fail("The request could not be written (%s)." % error.strerror, 3)
        grace = float(self.seat.get("grace", 12))
        deadline = time.time() + seconds
        seen = fresh = time.time()
        while True:
            found = self.answer(name)
            if found is not None:
                remove(mark)
                text = str(found.get("text", ""))
                if found.get("ok"):
                    print(text)
                    sys.exit(0)
                fail(text or "CoWork OS refused it.", 1)
            now = time.time()
            if now - fresh > 2:
                fresh = now
                try:
                    os.utime(mark, None)
                except OSError:
                    pass
            if self.connected():
                seen = now
            over = now >= deadline
            # Once CoWork OS has taken it, it is being done, so there is an answer to wait for.
            if not exists(self.path("taken", name)) and (over or now - seen >= grace):
                if keep:
                    if exists(self.path("requests", name)):
                        print("CoWork OS is not connected right now. Your message is kept and is "
                              "delivered as soon as it is back. Do not send it again.")
                        sys.exit(0)
                elif remove(self.path("requests", name)):
                    remove(mark)
                    fail("CoWork OS is not connected right now, so nothing was done. Go on with work "
                         "that does not need the crew and try again later.", 3)
            elif over:
                print("CoWork OS has it, but there is no answer yet. Do not repeat it. The answer is "
                      "shown the next time you use the studio command.")
                sys.exit(0 if keep else 3)
            time.sleep(0.2)


def options(args, known, flags=()):
    """Splits --name value and --name=value from the other words."""
    found, rest = {}, []
    index = 0
    while index < len(args):
        word = args[index]
        index += 1
        if not word.startswith("--") or len(word) < 3:
            rest.append(word)
            continue
        name, equals, value = word[2:].partition("=")
        if name in flags:
            answer = value.strip().lower() if equals else "yes"
            if answer not in ("yes", "true", "1", "no", "false", "0"):
                usage("--%s is on or off: --%s or --%s=no." % (name, name, name))
            found[name] = answer in ("yes", "true", "1")
            continue
        if name not in known:
            usage("There is no option --%s here. Known: %s." % (
                name, ", ".join("--" + entry for entry in list(known) + list(flags)) or "none"))
        if not equals:
            if index >= len(args):
                usage("--%s needs a value." % name)
            value = args[index]
            index += 1
        found.setdefault(name, []).append(value)
    return found, rest


def last(found, name):
    return found[name][-1] if name in found else None


def number(found, name, kind=int):
    value = last(found, name)
    if value is None:
        return None
    try:
        return kind(value)
    except ValueError:
        usage("--%s must be a number." % name)


def compact(data):
    return dict((key, value) for key, value in data.items() if value is not None)


def read_input():
    """Text from standard input, or nothing when no one is going to write any."""
    if sys.stdin is None or sys.stdin.isatty():
        return ""
    if not select.select([sys.stdin], [], [], 10)[0]:
        return ""
    data = sys.stdin.buffer.read(MAX_REQUEST + 1)
    return data.decode("utf-8", "replace").strip()


def in_film(path):
    """The path relative to the project folder, wherever the command is run."""
    folder = os.path.realpath(load(os.path.join(SEAT, "seat.json")).get("folder", "."))
    places = [os.path.expanduser(path), os.path.join(folder, path)]
    found = next((place for place in places if os.path.isfile(place)), None)
    if found is None:
        fail("There is no file %s. Name it relative to the project folder." % path)
    relative = os.path.relpath(os.path.realpath(found), folder)
    if relative.startswith(".."):
        fail("%s is outside the project folder. Copy it there first." % path)
    return relative


def send(mail, args):
    to, index = [], 0
    while index < len(args) and args[index].startswith("@"):
        to.extend(part for part in args[index].split(",") if part)
        index += 1
    rest = args[index:]
    if not to and rest and re.match(r"^[a-z][a-z0-9-]{0,23}(,@?[a-z][a-z0-9-]{0,23})*$", rest[0]):
        to, rest = rest[0].split(","), rest[1:]
    # Only --shot is an option here, so a text may hold any other word with dashes.
    shot, words = None, []
    position = 0
    while position < len(rest):
        word = rest[position]
        if word == "--shot" and position + 1 < len(rest):
            shot = rest[position + 1]
            position += 1
        elif word.startswith("--shot="):
            shot = word[7:]
        elif word != "--":
            words.append(word)
        position += 1
    if not to:
        usage("Say who it is for: studio send @light 'text'")
    text = " ".join(words).strip()
    if text in ("", "-"):
        text = read_input()
    if not text:
        usage("Say what to send: studio send @light 'text'")
    data = compact({"to": [name.lstrip("@") for name in to], "body": text, "shot": shot})
    mail.call("studio_send", data, 90, "your message to " + " ".join(to), keep=True)


def shot(mail, args):
    if args[:1] == ["update"]:
        args = args[1:]
    found, rest = options(
        args, ("title", "notes", "first", "last", "frames-dir", "status"), ("mine",))
    if len(rest) != 1:
        usage("Name one shot: studio shot s3 --status review")
    mail.call("studio_shot_update", compact({
        "shot": rest[0], "title": last(found, "title"), "notes": last(found, "notes"),
        "first_frame": number(found, "first"), "last_frame": number(found, "last"),
        "frames_dir": last(found, "frames-dir"), "status": last(found, "status"),
        "mine": found.get("mine"),
    }), 90, "the change of shot " + rest[0])


def job(mail, args):
    action, args = (args[0], args[1:]) if args else ("status", [])
    if action == "status":
        name = " ".join(args).strip()
        mail.call("studio_job_status", compact({"job": name or None}), 90, "job status")
    if action == "stop":
        if not args:
            usage("Name a job after studio job stop")
        mail.call("studio_job_stop", {"job": " ".join(args)}, 120, "stopping a job")
    if action != "start":
        usage("Use studio job start, studio job status or studio job stop.")
    command = []
    if "--" in args:
        command = args[args.index("--") + 1:]
        args = args[:args.index("--")]
    found, rest = options(args, (
        "machine", "name", "shot", "frames-dir", "first", "last", "hours", "gpus", "upload"),
        ("code",))
    if not command:
        command = rest
    elif rest:
        usage("Did not understand: " + " ".join(rest))
    if not command or not last(found, "machine") or not last(found, "name"):
        usage("studio job start --machine NAME --name JOB -- COMMAND")
    gpus = None
    if "gpus" in found:
        try:
            gpus = [int(part) for part in ",".join(found["gpus"]).split(",") if part.strip()]
        except ValueError:
            usage("--gpus takes numbers, such as 0,1.")
    if command[0] == "cd" and len(command) < 3:
        # The shell here took the rest of "cd src && python3 render.py" for itself.
        usage("The job would only change its folder. Put the whole command in one pair of quotes: "
              "-- 'cd src && python3 render.py'")
    line = command[0] if len(command) == 1 else " ".join(shlex.quote(word) for word in command)
    mail.call("studio_job_start", compact({
        "machine": last(found, "machine"), "name": last(found, "name"), "command": line,
        "upload": found.get("upload"), "send_code": found.get("code"), "gpus": gpus,
        "shot": last(found, "shot"),
        "frames_dir": last(found, "frames-dir"), "first_frame": number(found, "first"),
        "last_frame": number(found, "last"), "hours": number(found, "hours", float),
    }), 1800, "starting " + last(found, "name"))


def main(args):
    if not args or args[0] in ("help", "-h", "--help") or "--help" in args[1:2]:
        print(HELP)
        sys.exit(0)
    # "studio_send" is the name of the same tool in other programs.
    command = args[0][7:] if args[0].startswith("studio_") else args[0]
    args = args[1:]
    mail = Mail()
    if command == "status":
        found, rest = options(args, ("item", "output"))
        if rest:
            usage("studio status [--item CODE | --output ID]")
        mail.call("studio_status", compact({"item": last(found, "item"), "output": last(found, "output")}), 90, "studio status")
    if command == "inbox":
        mail.call("studio_inbox", {}, 90, "studio inbox")
    if command == "send":
        send(mail, args)
    if command == "wait":
        found, rest = options(args, ("seconds",))
        try:
            seconds = int(float((rest or found.get("seconds") or ["100"])[0].rstrip("s")))
        except ValueError:
            usage("Say how many seconds: studio wait 120")
        seconds = max(5, min(${STUDIO_LIMITS.waitSeconds}, seconds))
        mail.call("studio_wait", {"seconds": seconds}, seconds + 20, "studio wait")
    if command == "claim":
        found, rest = options(args, ("note", "minutes"))
        if len(rest) != 1:
            usage("Name one target: studio claim shot:s3 --note 'light test'")
        mail.call("studio_claim", compact({
            "target": rest[0], "note": last(found, "note"), "minutes": number(found, "minutes"),
        }), 90, "claiming " + rest[0])
    if command == "release":
        if len(args) != 1:
            usage("Name one target: studio release shot:s3")
        mail.call("studio_release", {"target": args[0]}, 90, "releasing " + args[0])
    if command in ("item", "item_update"):
        found, rest = options(args, ("title", "notes", "status", "revision"))
        if len(rest) != 1:
            usage("Name an item: studio item draft --title Draft --status working")
        mail.call("studio_item_update", compact({
            "code": rest[0], "revision": number(found, "revision"),
            "title": last(found, "title"), "notes": last(found, "notes"),
            "status": last(found, "status"),
        }), 90, "updating " + rest[0])
    if command in ("shot", "shot_update") and ${film ? "True" : "False"}:
        shot(mail, args)
    if command == "submit":
        found, rest = options(args, ("label", "shot", "note", "item", "revision"))
        if len(rest) != 1:
            usage("Name one file with studio submit PATH --label LABEL")
        path = in_film(rest[0])
        mail.call("studio_submit", compact({
            "path": path, "label": last(found, "label") or os.path.basename(path),
            "shot": last(found, "shot"), "note": last(found, "note"), "item":last(found,"item"),
            "revision": number(found, "revision"),
        }), 3600, "submitting " + path)
    if command == "job":
        job(mail, args)
    if command.startswith("job_"):
        job(mail, [command[4:]] + args)
    usage("There is no command 'studio %s'." % command)


try:
    main([os.fsencode(word).decode("utf-8", "replace") for word in sys.argv[1:]])
except KeyboardInterrupt:
    sys.exit(130)
except BrokenPipeError:
    # Cut short with "head", which is no error of ours.
    os.dup2(os.open(os.devnull, os.O_WRONLY), 1)
    sys.exit(0)
`;
}

export const STUDIO_COMMAND = studioCommand(true);

/**
 * Added to the first task of a conversation, since only this part knows where the command lies.
 * The briefing before it explains the command. `@STUDIO@` is replaced on the server.
 */
export const STUDIO_NOTE = `---
Written by CoWork OS: if your shell does not find the command \`studio\`, use its full path: @STUDIO@`;
