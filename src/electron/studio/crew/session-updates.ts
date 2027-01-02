/**
 * What an agent's session says and does, as the updates on the crew page. An update begins when
 * the agent writes something and holds what it did until it writes again. Agents can work for a
 * long time without a word, so a stretch of work without one becomes an update of its own.
 */
import { createHash } from "node:crypto";
import * as path from "node:path";
import {
  pictureFileOf,
  soundFileOf,
  STUDIO_PICTURE_FILE,
  STUDIO_SOUND_FILE,
  type StudioTurn,
} from "../../../shared/studio";
import type { SessionSound, SessionUpdate } from "../contracts";

/** Session events an update is made of. */
export const UPDATE_EVENTS = [
  "user_message",
  "assistant_message",
  "tool_result",
  "file_created",
  "file_modified",
  "task_completed",
] as const;
export type UpdateEventType = (typeof UPDATE_EVENTS)[number];

export interface UpdateEvent {
  type: UpdateEventType;
  id: string;
  at: number;
  payload: unknown;
}

/** Without a word of the agent, a new update begins after this. */
const STRETCH_MS = 5 * 60_000;
const UPDATES_KEPT = 40;
const TEXT_LENGTH = 12_000;
/** `![words](file)`, up to the end of the file's name. It can stand in angle brackets. */
const PICTURE_IN_TEXT = /!\[[^\]\n]{0,400}\]\(\s*(?:<([^<>\n]+)>|((?:[^\s()<>]|\([^\s()]*\))+))/g;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);
const textOf = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

const pictureId = (file: string, at: number) =>
  createHash("sha256").update(`${file}\0${at}`).digest("hex").slice(0, 24);

/** The pictures that an agent shows in what it wrote, each once. */
function picturesInText({ text = "", at }: SessionUpdate): SessionUpdate["pictures"] {
  const files = new Set<string>();
  for (const [, bracketed, plain] of text.matchAll(PICTURE_IN_TEXT)) {
    const file = pictureFileOf(bracketed ?? plain);
    if (file) files.add(file);
  }
  return [...files].map((file) => ({
    id: pictureId(`text\0${file}`, at),
    name: file,
    seen: false,
    inText: true,
    file,
  }));
}

const SOUNDS_PER_UPDATE = 12;

/** The sound files that a text names: as code, as a link or as a plain word. */
function soundsInText(text: string): string[] {
  const files = new Set<string>();
  const take = (name: string) => {
    const file = soundFileOf(name);
    if (file) files.add(file);
    return " ";
  };
  text
    .replace(/`([^`\n]+)`/g, (_, code: string) => take(code))
    .replace(
      /\]\(\s*(?:<([^<>\n]+)>|((?:[^\s()<>]|\([^\s()]*\))+))/g,
      (_, bracketed?: string, plain?: string) => take(bracketed ?? plain ?? ""),
    )
    .replace(/[^\s`"'()[\]<>*|]+/g, (word) => take(word.replace(/[.,;:!?]+$/, "")));
  return [...files];
}

/** One may be given from the project's folder, the workspace or the top of the disk. */
const isSameFile = (a: string, b: string) => a === b || a.endsWith(`/${b}`) || b.endsWith(`/${a}`);

/**
 * An agent names a file while it makes, checks and hands it in. One player is enough, in the
 * newest update. The other names stay as `others`, because the last one is often only short.
 */
function keepNewestSounds(updates: readonly SessionUpdate[]): void {
  const kept: SessionSound[] = [];
  for (const update of updates.toReversed()) {
    const own: SessionSound[] = [];
    const named = soundsInText(update.text ?? "").map((name) => ({
      id: pictureId(`text\0${name}`, update.at),
      name,
      inText: true,
    }));
    for (const sound of [...(update.sounds ?? []), ...named]) {
      const { name, inText } = sound;
      // One text can name two files, such as old/a.mp3 and a.mp3.
      const same =
        kept.find((other) => other.name === name) ??
        kept.find((other) => isSameFile(other.name, name)) ??
        own.find(
          (other) =>
            isSameFile(other.name, name) &&
            (!other.inText || path.isAbsolute(other.name) || path.isAbsolute(name)),
        );
      if (same) (same.others ??= []).push({ name, inText });
      else own.push(sound);
    }
    kept.push(...own);
    if (own.length > 0) update.sounds = own.slice(0, SOUNDS_PER_UPDATE);
    else delete update.sounds;
  }
}

/** Counted for the line under an update. Files and pictures come with their own events. */
function kindOfStep(tool: string): "commands" | "reads" | "pages" | null {
  if (tool === "run_command") return "commands";
  if (/^read_files?$/.test(tool)) return "reads";
  if (/^(web_|browser_)/.test(tool)) return "pages";
  return null;
}

/** Newest first. `events` may come in any order. */
export function updatesOfSession(events: readonly UpdateEvent[]): SessionUpdate[] {
  const updates: SessionUpdate[] = [];
  let current: SessionUpdate | null = null;
  /** Where the updates of the present turn begin. */
  let turn = 0;

  const begin = (event: UpdateEvent, text?: string): SessionUpdate => {
    current = {
      id: event.id,
      at: event.at,
      ...(text ? { text: text.slice(0, TEXT_LENGTH) } : {}),
      commands: 0,
      reads: 0,
      pages: 0,
      files: [],
      pictures: [],
    };
    updates.push(current);
    return current;
  };
  const during = (event: UpdateEvent): SessionUpdate =>
    current && event.at - current.at < STRETCH_MS ? current : begin(event);
  const addPicture = (event: UpdateEvent, file: string, name: string, seen: boolean) => {
    const { pictures } = during(event);
    // Looked at or written again: only its newest state is shown.
    const before = pictures.findIndex((picture) => picture.name === name);
    if (before >= 0) pictures.splice(before, 1);
    pictures.push({ id: pictureId(file, event.at), name, seen, file });
  };

  const forget = (file: string) => {
    for (const update of updates) {
      update.pictures = update.pictures.filter((picture) => picture.name !== file);
      update.files = update.files.filter((name) => name !== path.basename(file));
      update.sounds = update.sounds?.filter((sound) => sound.name !== file);
    }
  };

  for (const event of [...events].sort((a, b) => a.at - b.at)) {
    const payload = isRecord(event.payload) ? event.payload : {};
    switch (event.type) {
      case "user_message":
        current = null;
        turn = updates.length;
        break;
      case "assistant_message": {
        // "Choose Allow once below" stands over the card in the session. The page has that card
        // above its tabs (AgentRequests), so here the line would lead nowhere.
        if (payload.source === "assistant_approval_request") break;
        // "You chose: ..." is the person's answer to a card, not something the agent wrote.
        if (payload.source === "structured_input_selection") break;
        const text = textOf(payload.message);
        // CoWork's own agent also notes the result of each step, which its session hides too, and
        // begins with a set phrase when the model wrote none.
        if (text && payload.internal !== true && payload.kickoffSummary !== true)
          begin(event, text);
        break;
      }
      case "task_completed": {
        const summary = textOf(payload.resultSummary).slice(0, TEXT_LENGTH);
        // The end repeats the last answer, or says it in full for the first time.
        const last = updates.slice(turn).findLast((update) => update.text !== undefined);
        if (summary && !last?.text?.includes(summary)) {
          if (last?.text && summary.includes(last.text)) last.text = summary;
          else begin(event, summary);
        }
        current = null;
        turn = updates.length;
        break;
      }
      case "tool_result": {
        const picture = textOf(payload.picturePath);
        if (picture) {
          addPicture(event, picture, textOf(payload.pictureSource) || picture, true);
          break;
        }
        const kind = kindOfStep(textOf(payload.tool));
        if (kind) during(event)[kind] += 1;
        break;
      }
      case "file_created":
      case "file_modified": {
        // A rename has no path of its own. The old name leads nowhere from now on.
        const renamed = payload.action === "rename" ? textOf(payload.from) : "";
        const file = renamed ? textOf(payload.to) : textOf(payload.path);
        if (!file || payload.type === "directory") break;
        if (renamed) forget(renamed);
        if (STUDIO_PICTURE_FILE.test(file)) addPicture(event, file, file, false);
        else {
          const update = during(event);
          const name = path.basename(file);
          if (!update.files.includes(name)) update.files.push(name);
          if (STUDIO_SOUND_FILE.test(file)) {
            const others = (update.sounds ?? []).filter((sound) => sound.name !== file);
            update.sounds = [...others, { id: pictureId(file, event.at), name: file }];
          }
        }
        break;
      }
    }
  }
  // Files fetched with a command have no event, so the text is what tells of them.
  for (const update of updates) update.pictures.push(...picturesInText(update));
  keepNewestSounds(updates);
  // A renamed picture can have been all there was to an update.
  const filled = updates.filter(
    ({ text, commands, reads, pages, files, pictures }) =>
      text || commands + reads + pages + files.length + pictures.length > 0,
  );
  return filled.slice(-UPDATES_KEPT).reverse();
}

/**
 * The same for an agent on a server. Its program reports no time for a line, so all of a turn
 * carry the time at which the turn began. Its pictures are on the server.
 */
export function updatesOfTurns(turns: readonly StudioTurn[]): SessionUpdate[] {
  const updates: SessionUpdate[] = [];
  for (const turn of [...turns].sort((a, b) => a.startedAt - b.startedAt)) {
    let current: SessionUpdate | null = null;
    const begin = (index: number, text?: string): SessionUpdate => {
      current = {
        id: `${turn.id}:${index}`,
        at: turn.startedAt,
        ...(text ? { text: text.slice(0, TEXT_LENGTH) } : {}),
        commands: 0,
        reads: 0,
        pages: 0,
        files: [],
        pictures: [],
      };
      updates.push(current);
      return current;
    };
    turn.events.forEach((event, index) => {
      if (event.type === "text" && event.text.trim()) begin(index, event.text.trim());
      if (event.type !== "tool") return;
      const update = current ?? begin(index);
      if (/bash|command|shell/i.test(event.name)) update.commands += 1;
      else if (/^read/i.test(event.name)) update.reads += 1;
      else if (/web/i.test(event.name)) update.pages += 1;
    });
  }
  return updates.slice(-UPDATES_KEPT).reverse();
}
