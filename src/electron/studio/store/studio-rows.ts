import {
  STUDIO_SERVER_PROGRAMS,
  STUDIO_WORK_KINDS,
  STUDIO_ITEM_STATUSES,
  STUDIO_OUTPUT_STATES,
  isFilmProject,
  type StudioItem,
  type StudioOutput,
  STUDIO_SHOT_STATUSES,
  type StudioClaim,
  type StudioCloudId,
  type StudioDelivery,
  type StudioProject,
  type StudioJobFrames,
  type StudioJobState,
  type StudioJobSync,
  type StudioMessage,
  type StudioNote,
  type StudioRentalState,
  type StudioRuntime,
  type StudioServerAccountStatus,
  type StudioShot,
  type StudioTurnEvent,
  type StudioTurnState,
} from "../../../shared/studio";
import type {
  StoredAccount,
  StoredCut,
  StoredJob,
  StoredRental,
  StoredSeat,
  StoredTurn,
  UnreadMessage,
} from "../contracts";

/**
 * Between the Studio's rows and its types. JSON columns and state words are checked when they are
 * read: a damaged value, or one written by a newer version, must not take a whole film down. The
 * replacement is always the careful one, never one that starts something or calls it finished.
 */

export type SqlValue = string | number | null;
export type Row = Record<string, SqlValue>;

const flag = (value: boolean | undefined): number => (value ? 1 : 0);
const text = (value: SqlValue): string => (typeof value === "string" ? value : "");
const num = (value: SqlValue): number => (typeof value === "number" ? value : 0);
const nullableText = (value: SqlValue): string | null => (typeof value === "string" ? value : null);

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return (allowed as readonly unknown[]).includes(value) ? (value as T) : fallback;
}

/** `{ [key]: value }`, or nothing when the column is empty: optional fields stay absent. */
function optional<K extends string, T extends SqlValue>(key: K, value: SqlValue): { [P in K]?: T } {
  return value === null || value === undefined ? {} : ({ [key]: value } as { [P in K]?: T });
}

function parseJson(raw: SqlValue): unknown {
  if (typeof raw !== "string") return undefined;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
}

function parseRecord(raw: SqlValue): Record<string, unknown> {
  const value = parseJson(raw);
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function parseList<T>(raw: SqlValue, keep: (entry: unknown) => entry is T): T[] {
  const value = parseJson(raw);
  return Array.isArray(value) ? value.filter(keep) : [];
}

const isString = (value: unknown): value is string => typeof value === "string";
const isNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const stringOr = (value: unknown, fallback: string): string => (isString(value) ? value : fallback);
const numberOr = (value: unknown, fallback: number): number => (isNumber(value) ? value : fallback);

// ---- Films, shots, seats ---------------------------------------------------------------------

export function filmToRow(film: StudioProject): Row {
  return {
    id: film.id,
    workspace_id: film.workspaceId,
    name: film.name,
    brief: film.brief,
    folder: film.folder,
    fps: isFilmProject(film) ? film.fps : 0,
    width: isFilmProject(film) ? film.width : 0,
    height: isFilmProject(film) ? film.height : 0,
    paused: flag(film.paused),
    crew_machine_ids: JSON.stringify(film.crewMachineIds),
    created_at: film.createdAt,
    updated_at: film.updatedAt,
    archived_at: film.archivedAt ?? null,
  };
}

export function filmFromRow(row: Row): StudioProject {
  return {
    id: text(row.id),
    workspaceId: text(row.workspace_id),
    name: text(row.name),
    brief: text(row.brief),
    folder: text(row.folder),
    ...(row.project_kind == null
      ? { fps: num(row.fps), width: num(row.width), height: num(row.height) }
      : { kind: oneOf(row.project_kind, STUDIO_WORK_KINDS, "general") }),
    paused: row.paused !== 0,
    ...(row.plan_starts === 1 ? { planStarts: true } : {}),
    // An unreadable list opens no machine to the agents.
    crewMachineIds: parseList(row.crew_machine_ids, isString),
    createdAt: num(row.created_at),
    updatedAt: num(row.updated_at),
    ...optional<"archivedAt", number>("archivedAt", row.archived_at),
  };
}

export function itemFromRow(row: Row): StudioItem {
  return {
    id: text(row.id),
    projectId: text(row.project_id),
    code: text(row.code),
    title: text(row.title),
    notes: text(row.notes),
    status: oneOf(row.status, STUDIO_ITEM_STATUSES, "todo"),
    ownerSeatId: nullableText(row.owner_seat_id),
    revision: num(row.revision),
    updatedAt: num(row.updated_at),
  };
}
export function outputFromRow(row: Row): StudioOutput {
  return {
    id: text(row.id),
    projectId: text(row.project_id),
    itemId: nullableText(row.item_id),
    fromSeatId: nullableText(row.from_seat_id),
    path: text(row.path),
    label: text(row.label),
    bytes: num(row.bytes),
    digest: text(row.digest),
    state: oneOf(row.state, STUDIO_OUTPUT_STATES, "new"),
    ...(row.superseded === 1 ? { superseded: true } : {}),
    feedback: text(row.feedback),
    createdAt: num(row.created_at),
    revision: num(row.revision),
  };
}

export function shotToRow(shot: StudioShot): Row {
  return {
    id: shot.id,
    film_id: shot.filmId,
    code: shot.code,
    title: shot.title,
    notes: shot.notes,
    frame_start: shot.frameStart,
    frame_end: shot.frameEnd,
    frames_dir: shot.framesDir,
    status: shot.status,
    owner_seat_id: shot.ownerSeatId,
    position: shot.position,
    updated_at: shot.updatedAt,
  };
}

export function shotFromRow(row: Row): StudioShot {
  return {
    id: text(row.id),
    filmId: text(row.film_id),
    code: text(row.code),
    title: text(row.title),
    notes: text(row.notes),
    frameStart: num(row.frame_start),
    frameEnd: num(row.frame_end),
    framesDir: text(row.frames_dir),
    status: oneOf(row.status, STUDIO_SHOT_STATUSES, "todo"),
    ownerSeatId: nullableText(row.owner_seat_id),
    position: num(row.position),
    updatedAt: num(row.updated_at),
  };
}

/**
 * An agent whose program cannot be read becomes an added agent that does not exist: it keeps its
 * place and its name, but nothing can start it and no message wakes it.
 */
const UNREADABLE_RUNTIME: StudioRuntime = { kind: "agent", agentId: "" };

function parseRuntime(raw: SqlValue): StudioRuntime {
  const value = parseRecord(raw);
  switch (value.kind) {
    case "provider":
      if (!isString(value.providerType) || !isString(value.modelKey)) return UNREADABLE_RUNTIME;
      return { kind: "provider", providerType: value.providerType, modelKey: value.modelKey };
    case "claude_code":
      return {
        kind: "claude_code",
        ...(isString(value.model) ? { model: value.model } : {}),
        ...(isString(value.effort) ? { effort: value.effort } : {}),
      };
    case "agent": {
      if (!isString(value.agentId)) return UNREADABLE_RUNTIME;
      const options =
        value.options && typeof value.options === "object" && !Array.isArray(value.options)
          ? Object.fromEntries(
              Object.entries(value.options).filter((entry): entry is [string, string] =>
                isString(entry[1]),
              ),
            )
          : undefined;
      return { kind: "agent", agentId: value.agentId, ...(options ? { options } : {}) };
    }
    case "server":
      if (!isString(value.accountId)) return UNREADABLE_RUNTIME;
      return {
        kind: "server",
        accountId: value.accountId,
        access: value.access === "full" ? "full" : "edit",
        ...(isString(value.model) ? { model: value.model } : {}),
        ...(isString(value.folder) ? { folder: value.folder } : {}),
      };
    default:
      return UNREADABLE_RUNTIME;
  }
}

export function seatToRow(seat: StoredSeat): Row {
  return {
    id: seat.id,
    film_id: seat.filmId,
    handle: seat.handle,
    role: seat.role,
    color: seat.color,
    runtime: JSON.stringify(seat.runtime),
    access_profile_id: seat.accessProfileId ?? null,
    task_id: seat.taskId,
    created_at: seat.createdAt,
    removed_at: seat.removedAt ?? null,
  };
}

export function seatFromRow(row: Row): StoredSeat {
  return {
    id: text(row.id),
    filmId: text(row.film_id),
    handle: text(row.handle),
    role: text(row.role),
    color: num(row.color),
    runtime: parseRuntime(row.runtime),
    ...optional<"accessProfileId", string>("accessProfileId", row.access_profile_id),
    taskId: nullableText(row.task_id),
    ...(row.session_deleted ? { sessionDeleted: true } : {}),
    createdAt: num(row.created_at),
    ...optional<"removedAt", number>("removedAt", row.removed_at),
  };
}

// ---- Messages and claims ---------------------------------------------------------------------

const DELIVERY_STATES: readonly StudioDelivery["state"][] = ["waiting", "delivered", "read"];

export function deliveryFromRow(row: Row): StudioDelivery {
  return {
    seatId: text(row.seat_id),
    state: oneOf(row.state, DELIVERY_STATES, "waiting"),
    at: num(row.at),
  };
}

export function messageToRow(message: Omit<UnreadMessage, "deliveries">): Row {
  return {
    id: message.id,
    film_id: message.filmId,
    seq: message.seq,
    kind: message.kind,
    from_seat_id: message.fromSeatId,
    to_seat_ids: JSON.stringify(message.toSeatIds),
    to_everyone: flag(message.toEveryone),
    for_director: flag(message.forDirector),
    body: message.body,
    shot_id: message.shotId ?? null,
    reply_to_id: message.replyToId ?? null,
    hop: message.hop,
    created_at: message.createdAt,
  };
}

export function messageFromRow(
  row: Row,
  deliveries: StudioDelivery[],
  pictures: string[] = [],
): StudioMessage {
  return {
    id: text(row.id),
    filmId: text(row.film_id),
    seq: num(row.seq),
    kind: row.kind === "system" || row.kind === "review" ? row.kind : "message",
    fromSeatId: nullableText(row.from_seat_id),
    toSeatIds: parseList(row.to_seat_ids, isString),
    toEveryone: row.to_everyone !== 0,
    forDirector: row.for_director !== 0,
    body: text(row.body),
    ...(pictures.length > 0 ? { pictures } : {}),
    ...optional<"shotId", string>("shotId", row.shot_id),
    ...optional<"replyToId", string>("replyToId", row.reply_to_id),
    createdAt: num(row.created_at),
    deliveries,
  };
}

export function claimToRow(claim: StudioClaim): Row {
  return {
    id: claim.id,
    film_id: claim.filmId,
    seat_id: claim.seatId,
    target: claim.target,
    note: claim.note,
    created_at: claim.createdAt,
    expires_at: claim.expiresAt,
  };
}

export function claimFromRow(row: Row): StudioClaim {
  return {
    id: text(row.id),
    filmId: text(row.film_id),
    seatId: text(row.seat_id),
    target: text(row.target),
    note: text(row.note),
    createdAt: num(row.created_at),
    expiresAt: num(row.expires_at),
  };
}

// ---- Jobs and rentals ------------------------------------------------------------------------

const JOB_STATES: readonly StudioJobState[] = [
  "starting",
  "running",
  "finished",
  "failed",
  "timed_out",
  "stopped",
  "lost",
  "missing",
  "unreachable",
];

const SYNC_STATES: readonly StudioJobSync["state"][] = [
  "none",
  "copying",
  "partial",
  "verified",
  "conflict",
  "failed",
];

function parseFrames(raw: SqlValue): StudioJobFrames | undefined {
  const value = parseRecord(raw);
  if (!isString(value.remoteDir) || !isNumber(value.start) || !isNumber(value.end)) {
    return undefined;
  }
  return { remoteDir: value.remoteDir, start: value.start, end: value.end };
}

/** Without a readable record nothing is known to be here, so it is never called verified. */
function parseSync(raw: SqlValue): StudioJobSync {
  const value = parseRecord(raw);
  return {
    state: oneOf(value.state, SYNC_STATES, "none"),
    same: numberOr(value.same, 0),
    total: numberOr(value.total, 0),
    conflicts: Array.isArray(value.conflicts) ? value.conflicts.filter(isString) : [],
    ...(isNumber(value.at) ? { at: value.at } : {}),
    ...(isString(value.error) ? { error: value.error } : {}),
  };
}

export function jobToRow(job: StoredJob): Row {
  return {
    id: job.id,
    film_id: job.filmId,
    shot_id: job.shotId,
    seat_id: job.seatId,
    machine_id: job.machineId,
    remote_job_id: job.remoteJobId,
    name: job.name,
    command: job.command,
    gpus: JSON.stringify(job.gpus),
    upload: JSON.stringify(job.upload),
    send_code: flag(job.sendCode),
    kept_here: job.keptHere ? JSON.stringify(job.keptHere) : null,
    frames: job.frames ? JSON.stringify(job.frames) : null,
    state: job.state,
    started_at: job.startedAt,
    ended_at: job.endedAt ?? null,
    limit_seconds: job.limitSeconds,
    exit_code: job.exitCode ?? null,
    last_line: job.lastLine ?? null,
    error: job.error ?? null,
    frames_done: job.framesDone ?? null,
    newest_frame: job.newestFrame ?? null,
    stalled: job.stalled === undefined ? null : flag(job.stalled),
    sync: JSON.stringify(job.sync),
    hourly_usd: job.hourlyUsd ?? null,
    again_of: job.againOf ?? null,
    bring_back: flag(job.bringBack),
  };
}

export function jobFromRow(row: Row): StoredJob {
  const frames = parseFrames(row.frames);
  return {
    id: text(row.id),
    filmId: text(row.film_id),
    shotId: nullableText(row.shot_id),
    seatId: nullableText(row.seat_id),
    machineId: text(row.machine_id),
    remoteJobId: text(row.remote_job_id),
    name: text(row.name),
    command: text(row.command),
    gpus: parseList(row.gpus, isNumber),
    upload: parseList(row.upload, isString),
    sendCode: row.send_code !== 0,
    ...(row.kept_here === null ? {} : { keptHere: parseList(row.kept_here, isString) }),
    ...(frames ? { frames } : {}),
    state: oneOf(row.state, JOB_STATES, "unreachable"),
    startedAt: num(row.started_at),
    ...optional<"endedAt", number>("endedAt", row.ended_at),
    limitSeconds: num(row.limit_seconds),
    ...optional<"exitCode", number>("exitCode", row.exit_code),
    ...optional<"lastLine", string>("lastLine", row.last_line),
    ...optional<"error", string>("error", row.error),
    ...optional<"framesDone", number>("framesDone", row.frames_done),
    ...optional<"newestFrame", number>("newestFrame", row.newest_frame),
    ...(row.stalled === null ? {} : { stalled: row.stalled !== 0 }),
    sync: parseSync(row.sync),
    ...optional<"hourlyUsd", number>("hourlyUsd", row.hourly_usd),
    ...optional<"againOf", string>("againOf", row.again_of),
    bringBack: row.bring_back !== 0,
  };
}

const RENTAL_STATES: readonly StudioRentalState[] = [
  "requested",
  "starting",
  "ready",
  "stopped",
  "ending",
  "ended",
  "failed",
  "unknown",
];

export function rentalToRow(rental: StoredRental): Row {
  return {
    id: rental.id,
    cloud: rental.cloud,
    name: rental.name,
    title: rental.title,
    region: rental.region,
    hourly_usd: rental.hourlyUsd,
    state: rental.state,
    machine_id: rental.machineId ?? null,
    requested_at: rental.requestedAt,
    ready_at: rental.readyAt ?? null,
    ended_at: rental.endedAt ?? null,
    ends_at: rental.endsAt,
    cap_usd: rental.capUsd,
    end_when_done: flag(rental.endWhenDone),
    error: rental.error ?? null,
    recovered: rental.recovered === undefined ? null : flag(rental.recovered),
    instance_id: rental.instanceId ?? null,
    tag: rental.tag,
    film_id: rental.filmId ?? null,
    last_busy_at: rental.lastBusyAt ?? null,
  };
}

export function rentalFromRow(row: Row): StoredRental {
  return {
    id: text(row.id),
    // Kept as written: a guess here would ask the wrong provider whether a paid machine ended.
    cloud: text(row.cloud) as StudioCloudId,
    name: text(row.name),
    title: text(row.title),
    region: text(row.region),
    hourlyUsd: num(row.hourly_usd),
    state: oneOf(row.state, RENTAL_STATES, "unknown"),
    ...optional<"machineId", string>("machineId", row.machine_id),
    requestedAt: num(row.requested_at),
    ...optional<"readyAt", number>("readyAt", row.ready_at),
    ...optional<"endedAt", number>("endedAt", row.ended_at),
    endsAt: num(row.ends_at),
    capUsd: num(row.cap_usd),
    endWhenDone: row.end_when_done === 1,
    ...optional<"error", string>("error", row.error),
    ...(row.recovered === null ? {} : { recovered: row.recovered !== 0 }),
    ...optional<"instanceId", string>("instanceId", row.instance_id),
    tag: text(row.tag),
    ...optional<"filmId", string>("filmId", row.film_id),
    ...optional<"lastBusyAt", number>("lastBusyAt", row.last_busy_at),
  };
}

// ---- Programs on servers ---------------------------------------------------------------------

function parseAccountStatus(raw: SqlValue): StudioServerAccountStatus {
  const value = parseRecord(raw);
  return {
    ...(isNumber(value.checkedAt) ? { checkedAt: value.checkedAt } : {}),
    ...(typeof value.installed === "boolean" ? { installed: value.installed } : {}),
    ...(isString(value.version) ? { version: value.version } : {}),
    ...(typeof value.signedIn === "boolean" ? { signedIn: value.signedIn } : {}),
    ...(isString(value.plan) ? { plan: value.plan } : {}),
    ...(isString(value.error) ? { error: value.error } : {}),
  };
}

export function accountToRow(account: StoredAccount): Row {
  return {
    id: account.id,
    machine_id: account.machineId,
    program: account.program,
    label: account.label,
    config_dir: account.configDir,
    status: JSON.stringify(account.status),
  };
}

/** Null for a program this version does not know: it must not run as another one. */
export function accountFromRow(row: Row): StoredAccount | null {
  const program = STUDIO_SERVER_PROGRAMS.find((known) => known === row.program);
  if (!program) return null;
  return {
    id: text(row.id),
    machineId: text(row.machine_id),
    program,
    label: text(row.label),
    configDir: text(row.config_dir),
    status: parseAccountStatus(row.status),
  };
}

const TURN_STATES: readonly StudioTurnState[] = [
  "starting",
  "running",
  "done",
  "failed",
  "stopped",
  "lost",
];

function parseUsage(raw: SqlValue): StoredTurn["usage"] {
  if (raw === null) return undefined;
  const value = parseRecord(raw);
  const usage: NonNullable<StoredTurn["usage"]> = {};
  for (const key of [
    "inputTokens",
    "outputTokens",
    "costUsd",
    "turns",
    "sessionTotalUsd",
  ] as const) {
    const amount = value[key];
    if (isNumber(amount) && amount >= 0) usage[key] = amount;
  }
  return Object.keys(usage).length > 0 ? usage : undefined;
}

// Older versions subtracted only the preceding 200 turns from a cumulative reading.
const LEGACY_COST_WINDOW = 200;
const COST_EPSILON = 1e-9;

/** Newest first. Normally the previous reading alone is enough, even after a reset. */
export function earlierCostFromRows(rows: Iterable<Row>, reportedUsd?: number): number {
  let total = 0;
  let latest: number | undefined;
  let legacyTotal: number | undefined;
  let count = 0;
  for (const row of rows) {
    const usage = parseUsage(row.usage);
    if (latest === undefined && usage?.costUsd === undefined) continue;
    const cost = usage?.costUsd ?? 0;
    latest ??= cost;
    // The last legacy charge plus its 200 predecessors reconstructs the reading.
    // It must cover the charge that just fell out of the window, or the counter fell.
    if (count === LEGACY_COST_WINDOW + 1 && latest + COST_EPSILON >= cost) {
      legacyTotal = total;
    }
    if (usage?.sessionTotalUsd !== undefined) {
      total += usage.sessionTotalUsd;
      break;
    }
    total += cost;
    count++;
  }

  if (reportedUsd === undefined || total <= reportedUsd + COST_EPSILON) return total;
  if (legacyTotal !== undefined && legacyTotal <= reportedUsd + COST_EPSILON) return legacyTotal;
  // Even the last reading is higher. The program started counting again.
  return 0;
}

export function turnToRow(turn: StoredTurn): Row {
  return {
    id: turn.id,
    film_id: turn.filmId,
    seat_id: turn.seatId,
    machine_id: turn.machineId,
    remote_job_id: turn.remoteJobId,
    program_session_id: turn.sessionId ?? null,
    prompt: turn.prompt,
    state: turn.state,
    started_at: turn.startedAt,
    ended_at: turn.endedAt ?? null,
    error: turn.error ?? null,
    usage: turn.usage ? JSON.stringify(turn.usage) : null,
    lines_read: turn.linesRead,
  };
}

export function turnFromRow(row: Row): StoredTurn {
  const usage = parseUsage(row.usage);
  return {
    id: text(row.id),
    filmId: text(row.film_id),
    seatId: text(row.seat_id),
    machineId: text(row.machine_id),
    remoteJobId: text(row.remote_job_id),
    ...optional<"sessionId", string>("sessionId", row.program_session_id),
    prompt: text(row.prompt),
    state: oneOf(row.state, TURN_STATES, "lost"),
    startedAt: num(row.started_at),
    ...optional<"endedAt", number>("endedAt", row.ended_at),
    ...optional<"error", string>("error", row.error),
    ...(usage ? { usage } : {}),
    linesRead: num(row.lines_read),
  };
}

export function eventFromJson(raw: SqlValue): StudioTurnEvent | null {
  const value = parseRecord(raw);
  switch (value.type) {
    case "text":
    case "thinking":
    case "notice":
    case "error":
      return isString(value.text) ? { type: value.type, text: value.text } : null;
    case "tool":
      if (!isString(value.id)) return null;
      return {
        type: "tool",
        id: value.id,
        name: stringOr(value.name, ""),
        summary: stringOr(value.summary, ""),
      };
    case "tool_done":
      if (!isString(value.id)) return null;
      return {
        type: "tool_done",
        id: value.id,
        ok: value.ok === true,
        ...(isString(value.summary) ? { summary: value.summary } : {}),
      };
    default:
      return null;
  }
}

// ---- Review ----------------------------------------------------------------------------------

/** The version of a decision has a table of its own. */
export function cutToRow(cut: StoredCut): Row {
  return {
    id: cut.id,
    film_id: cut.filmId,
    shot_id: cut.shotId,
    path: cut.path,
    label: cut.label,
    from_seat_id: cut.fromSeatId,
    state: cut.state,
    created_at: cut.createdAt,
  };
}

export function cutFromRow(row: Row): StoredCut {
  return {
    id: text(row.id),
    filmId: text(row.film_id),
    shotId: nullableText(row.shot_id),
    path: text(row.path),
    label: text(row.label),
    fromSeatId: nullableText(row.from_seat_id),
    state: oneOf(row.state, ["new", "changes", "approved"] as const, "new"),
    createdAt: num(row.created_at),
    ...(isString(row.decided_version) ? { decidedVersion: row.decided_version } : {}),
  };
}

export function noteToRow(filmId: string, note: StudioNote): Row {
  return {
    id: note.id,
    film_id: filmId,
    cut_id: note.cutId,
    frame: note.frame,
    body: note.body,
    done: flag(note.done),
    created_at: note.createdAt,
    message_id: note.messageId ?? null,
  };
}

export function noteFromRow(row: Row): StudioNote {
  return {
    id: text(row.id),
    cutId: text(row.cut_id),
    frame: num(row.frame),
    body: text(row.body),
    done: row.done !== 0,
    createdAt: num(row.created_at),
    ...optional<"messageId", string>("messageId", row.message_id),
  };
}
