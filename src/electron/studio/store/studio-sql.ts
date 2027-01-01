import type Database from "better-sqlite3";
import {
  STUDIO_MAC_GPU_CLAIM,
  STUDIO_LIMITS,
  isFilmProject,
  serverSignInKey,
  type StudioItem,
  type StudioOutput,
  type StudioClaim,
  type StudioDelivery,
  type StudioProject,
  type StudioMessage,
  type StudioNote,
  type StudioShot,
  type StudioTurnEvent,
} from "../../../shared/studio";
import type {
  NewMessage,
  StoredAccount,
  StoredCut,
  StoredJob,
  StoredRental,
  StoredSeat,
  StoredTurn,
  StudioStoreMethods,
  UnreadMessage,
} from "../contracts";
import { budgetVersion, MONTH_LIMIT_KEY } from "../rentals/policy";
import { assertAvailable, claimKey, claimsOverlap } from "./claim-targets";
import {
  accountFromRow,
  accountToRow,
  claimFromRow,
  claimToRow,
  cutFromRow,
  cutToRow,
  deliveryFromRow,
  earlierCostFromRows,
  eventFromJson,
  filmFromRow,
  itemFromRow,
  outputFromRow,
  filmToRow,
  jobFromRow,
  jobToRow,
  messageFromRow,
  messageToRow,
  noteFromRow,
  noteToRow,
  rentalFromRow,
  rentalToRow,
  type Row,
  type SqlValue,
  seatFromRow,
  seatToRow,
  shotFromRow,
  shotToRow,
  turnFromRow,
  turnToRow,
} from "./studio-rows";

/** The beginning of a turn shows what it set out to do, the end what came of it. */
export const TURN_EVENTS_KEPT = { first: 200, last: 2_000 } as const;

const MAX_LISTED = 1_000;
/** Turns the Studio started itself are counted per hour; a day is enough to look back on. */
const WAKES_KEPT_MS = 24 * 60 * 60 * 1000;

const OPEN_JOB = "state IN ('starting', 'running', 'unreachable')";
const CLOSED_RENTAL = "state IN ('ended', 'failed')";
const SELECT_PROJECTS = `SELECT p.*, k.kind AS project_kind,
  s.project_id IS NOT NULL AS plan_starts FROM studio_films p
  LEFT JOIN studio_project_profiles k ON k.project_id = p.id
  LEFT JOIN studio_plan_starts s ON s.project_id = p.id`;
// A newer, different submission at the same path retires a review. Returning to the original
// bytes must not resurrect its earlier approval. Use insertion order even if the clock moved.
const SELECT_OUTPUTS = `SELECT *, rowid AS submitted,
  MIN(digest) OVER recent <> MAX(digest) OVER recent AS superseded
  FROM studio_outputs WHERE project_id=?
  WINDOW recent AS (PARTITION BY path ORDER BY rowid DESC ROWS UNBOUNDED PRECEDING)`;
const SELECT_SEATS = `SELECT s.*, d.seat_id IS NOT NULL AS session_deleted
  FROM studio_seats s LEFT JOIN studio_detached_seats d ON d.seat_id = s.id`;

const pageSize = (limit: number): number =>
  Math.min(MAX_LISTED, Math.max(1, Math.floor(Number.isFinite(limit) ? limit : MAX_LISTED)));

/**
 * The Studio's rows, synchronously over one connection. Services use the async facade
 * `createStudioStore`; every method is one of its transaction units.
 */
export class StudioSqlStore implements StudioStoreMethods {
  constructor(private readonly db: Database.Database) {}

  // ---- Films and shots -----------------------------------------------------------------------

  /** The archived films, or the ones that are not; the last changed first. */
  listFilms(archived: boolean): StudioProject[] {
    return this.all(
      `${SELECT_PROJECTS} WHERE archived_at IS ${archived ? "NOT NULL" : "NULL"}
       ORDER BY updated_at DESC, p.rowid DESC`,
    ).map(filmFromRow);
  }

  getFilm(id: string): StudioProject | null {
    const row = this.get(`${SELECT_PROJECTS} WHERE p.id = ?`, id);
    return row ? filmFromRow(row) : null;
  }

  putFilm(film: StudioProject, expectedUpdatedAt?: number): void {
    this.write(() => {
      const current = this.getFilm(film.id);
      if (expectedUpdatedAt !== undefined && current?.updatedAt !== expectedUpdatedAt)
        throw new Error("Project settings changed. Reopen the form before saving.");
      // Restores of different projects do not share a project lock. Decide the final
      // slot inside the same SQLite transaction as the insert or restore.
      if (
        film.archivedAt === undefined &&
        (!current || current.archivedAt !== undefined) &&
        Number(
          this.get("SELECT count(*) AS total FROM studio_films WHERE archived_at IS NULL")?.total,
        ) >= STUDIO_LIMITS.films
      )
        throw new Error(
          `The Studio holds up to ${STUDIO_LIMITS.films} open projects. Archive one of them first.`,
        );
      if (current && (current.kind ?? "film") !== (film.kind ?? "film"))
        throw new Error("The project type cannot be changed.");
      this.put("studio_films", filmToRow(film));
      if (!current && !isFilmProject(film)) {
        this.insert("studio_project_profiles", { project_id: film.id, kind: film.kind });
      }
      if (film.planStarts)
        this.run("INSERT OR IGNORE INTO studio_plan_starts (project_id) VALUES (?)", film.id);
      else this.run("DELETE FROM studio_plan_starts WHERE project_id = ?", film.id);
    });
  }

  listItems(projectId: string): StudioItem[] {
    return this.all("SELECT * FROM studio_items WHERE project_id=? ORDER BY rowid", projectId).map(
      itemFromRow,
    );
  }

  private assertOpen(projectId: string): void {
    if (!this.get("SELECT 1 FROM studio_films WHERE id=? AND archived_at IS NULL", projectId))
      throw new Error("The project is archived or no longer available. Open it again first.");
  }

  private isMember(projectId: string, seatId: string): boolean {
    return !!this.get(
      "SELECT 1 FROM studio_seats WHERE id=? AND film_id=? AND removed_at IS NULL",
      seatId,
      projectId,
    );
  }

  private assertMember(projectId: string, seatId: string | null): void {
    if (seatId !== null && !this.isMember(projectId, seatId))
      throw new Error("Choose an active agent in this project.");
  }

  putItem(item: StudioItem): number {
    return this.write(() => {
      this.assertMember(item.projectId, item.ownerSeatId);
      const unassigning =
        item.ownerSeatId === null &&
        item.revision > 1 &&
        !!this.get(
          "SELECT 1 FROM studio_items WHERE project_id=? AND id=? AND owner_seat_id IS NOT NULL",
          item.projectId,
          item.id,
        );
      const row = {
        id: item.id,
        project_id: item.projectId,
        code: item.code,
        title: item.title,
        notes: item.notes,
        status: item.status,
        owner_seat_id: item.ownerSeatId,
        revision: item.revision,
        updated_at: item.updatedAt,
      };
      if (item.revision === 1) {
        const previous = this.get(
          "SELECT revision FROM studio_retired_item_codes WHERE project_id=? AND code=?",
          item.projectId,
          item.code,
        );
        if (previous) {
          row.revision = Number(previous.revision) + 1;
          this.run(
            "DELETE FROM studio_retired_item_codes WHERE project_id=? AND code=?",
            item.projectId,
            item.code,
          );
        }
        this.insert("studio_items", row);
      } else if (
        !this.run(
          `UPDATE studio_items SET title=?,notes=?,status=?,owner_seat_id=?,revision=?,updated_at=?
          WHERE id=? AND project_id=? AND code=? AND revision=?`,
          item.title,
          item.notes,
          item.status,
          item.ownerSeatId,
          item.revision,
          item.updatedAt,
          item.id,
          item.projectId,
          item.code,
          item.revision - 1,
        )
      )
        throw new Error("This to-do changed. Refresh it before editing.");
      // Changing assignee or completing work retires the obsolete reservation atomically.
      // An unrelated edit to unassigned work must leave a live reservation alone.
      if (unassigning || item.status === "done" || item.ownerSeatId !== null) {
        this.run(
          "DELETE FROM studio_claims WHERE film_id=? AND target=? AND (? IS NULL OR seat_id != ?)",
          item.projectId,
          "item:" + item.code,
          item.status === "done" ? null : item.ownerSeatId,
          item.ownerSeatId,
        );
      }
      return row.revision;
    });
  }

  deleteItem(projectId: string, id: string, revision: number): void {
    this.write(() => {
      const row = this.get(
        "SELECT code FROM studio_items WHERE project_id=? AND id=? AND revision=?",
        projectId,
        id,
        revision,
      );
      if (!row) throw new Error("This to-do changed. Refresh it before removing.");
      this.run(
        "DELETE FROM studio_claims WHERE film_id=? AND target=?",
        projectId,
        "item:" + row.code,
      );
      this.insert("studio_retired_item_codes", { project_id: projectId, code: row.code, revision });
      this.run("DELETE FROM studio_items WHERE project_id=? AND id=?", projectId, id);
    });
  }

  listOutputs(projectId: string): StudioOutput[] {
    return this.all(`${SELECT_OUTPUTS} ORDER BY submitted DESC`, projectId).map(outputFromRow);
  }

  putOutput(output: StudioOutput, itemRevision?: number): void {
    this.write(() => {
      this.assertOpen(output.projectId);
      if (output.revision === 1) {
        this.assertMember(output.projectId, output.fromSeatId);
        const targets = ["path:" + output.path];
        if (output.itemId !== null) {
          const item = this.get(
            "SELECT code,status,owner_seat_id,revision FROM studio_items WHERE project_id=? AND id=?",
            output.projectId,
            output.itemId,
          );
          if (!item) throw new Error("Choose a to-do in this project.");
          if (output.fromSeatId !== null) {
            if (item.revision !== itemRevision)
              throw new Error("This to-do changed. Open it again.");
            targets.push("item:" + item.code);
            if (
              item.status === "done" ||
              (item.owner_seat_id !== null && item.owner_seat_id !== output.fromSeatId)
            )
              throw new Error("Choose open work assigned to you or leave the item out.");
            // Submission is evidence of progress by the assignee. Only the owner can mark it done.
            this.run(
              `UPDATE studio_items SET status='review', revision=revision+1, updated_at=MAX(updated_at,?)
              WHERE project_id=? AND id=? AND owner_seat_id=? AND status IN ('todo','working')`,
              output.createdAt,
              output.projectId,
              output.itemId,
              output.fromSeatId,
            );
          }
        }
        if (output.fromSeatId !== null)
          assertAvailable(
            this.listClaims(output.projectId, output.createdAt),
            output.projectId,
            output.fromSeatId,
            targets,
          );
        this.insert("studio_outputs", {
          id: output.id,
          project_id: output.projectId,
          item_id: output.itemId,
          from_seat_id: output.fromSeatId,
          path: output.path,
          label: output.label,
          bytes: output.bytes,
          digest: output.digest,
          state: output.state,
          feedback: output.feedback,
          created_at: output.createdAt,
          revision: 1,
        });
      } else if (
        !this.run(
          `UPDATE studio_outputs SET state=?,feedback=?,revision=? WHERE id=? AND project_id=? AND revision=? AND digest=?
           AND NOT EXISTS (SELECT 1 FROM studio_outputs AS later WHERE later.project_id=studio_outputs.project_id
             AND later.path=studio_outputs.path AND later.rowid>studio_outputs.rowid AND later.digest<>studio_outputs.digest)`,
          output.state,
          output.feedback,
          output.revision,
          output.id,
          output.projectId,
          output.revision - 1,
          output.digest,
        )
      )
        throw new Error("This file review changed. Open it again.");
    });
  }

  workCounts(projectId: string) {
    const row = this.get(
      `SELECT count(*) AS total,count(*) FILTER(WHERE status='done') AS done,
      (SELECT count(*) FROM (${SELECT_OUTPUTS}) WHERE state='new' AND superseded=0) AS pending
      FROM studio_items WHERE project_id=?`,
      projectId,
      projectId,
    );
    return {
      itemCount: Number(row?.total),
      doneItems: Number(row?.done),
      pendingOutputs: Number(row?.pending),
    };
  }

  listShots(filmId: string): StudioShot[] {
    return this.all(
      "SELECT * FROM studio_shots WHERE film_id = ? ORDER BY position, rowid",
      filmId,
    ).map(shotFromRow);
  }

  putShots(shots: StudioShot[]): void {
    this.write(() => {
      // Reservations use the public code. Remember their ids before changing any codes so
      // that a swap moves each reservation once and leaves other films alone.
      const byId = new Map(shots.map((shot) => [shot.id, shot]));
      const claims = this.all(
        `SELECT c.id, s.id AS shot_id, s.code FROM studio_shots s
         JOIN studio_claims c ON c.film_id = s.film_id AND c.target = 'shot:' || s.code
         WHERE s.id IN (SELECT value FROM json_each(?))`,
        JSON.stringify([...byId.keys()]),
      );
      const used = new Set<string>();
      for (const shot of shots) {
        const key = `${shot.filmId}\n${shot.code}`;
        if (used.has(key)) throw new Error(`The shot code ${shot.code} is used twice.`);
        used.add(key);
        // Two shots may swap their codes in one step, which the unique index would refuse.
        // No real code starts with a space.
        this.run(
          "UPDATE studio_shots SET code = ' ' || id WHERE id = ? AND film_id = ?",
          shot.id,
          shot.filmId,
        );
      }
      for (const shot of shots) {
        const taken = this.get(
          "SELECT 1 FROM studio_shots WHERE film_id = ? AND code = ? AND id <> ?",
          shot.filmId,
          shot.code,
          shot.id,
        );
        if (taken) throw new Error(`There is already a shot named ${shot.code}.`);
        this.assertMember(shot.filmId, shot.ownerSeatId);
        this.putInFilm("studio_shots", shotToRow(shot));
      }
      for (const claim of claims) {
        const shot = byId.get(String(claim.shot_id));
        if (shot && shot.code !== claim.code) {
          this.run(
            "UPDATE studio_claims SET target = ? WHERE id = ?",
            `shot:${shot.code}`,
            claim.id,
          );
        }
      }
    });
  }

  /** Its jobs, cuts and messages stay and lose only the link to it. */
  deleteShot(filmId: string, shotId: string): void {
    this.write(() => {
      const shot = this.get(
        "SELECT code FROM studio_shots WHERE id = ? AND film_id = ?",
        shotId,
        filmId,
      );
      if (!shot) return;
      for (const table of ["studio_jobs", "studio_cuts", "studio_messages"]) {
        this.run(
          `UPDATE ${table} SET shot_id = NULL WHERE film_id = ? AND shot_id = ?`,
          filmId,
          shotId,
        );
      }
      this.run(
        "DELETE FROM studio_claims WHERE film_id = ? AND target = ?",
        filmId,
        `shot:${shot.code}`,
      );
      this.run("DELETE FROM studio_shots WHERE id = ?", shotId);
    });
  }

  /** Shots that are not named, such as one an agent added meanwhile, follow in their old order. */
  reorderShots(filmId: string, shotIds: string[], now: number): void {
    this.write(() => {
      const current = this.all(
        "SELECT id, position FROM studio_shots WHERE film_id = ? ORDER BY position, rowid",
        filmId,
      );
      const known = new Set(current.map((row) => row.id));
      const named = [...new Set(shotIds)].filter((id) => known.has(id));
      const rest = current.map((row) => String(row.id)).filter((id) => !named.includes(id));
      [...named, ...rest].forEach((id, position) => {
        this.run(
          "UPDATE studio_shots SET position = ?, updated_at = ? WHERE id = ? AND position <> ?",
          position,
          now,
          id,
          position,
        );
      });
    });
  }

  // ---- Crew ----------------------------------------------------------------------------------

  listSeats(filmId: string, withRemoved: boolean): StoredSeat[] {
    return this.all(
      `${SELECT_SEATS} WHERE film_id = ? ${withRemoved ? "" : "AND removed_at IS NULL"}
       ORDER BY created_at, s.rowid`,
      filmId,
    ).map(seatFromRow);
  }

  getSeat(id: string): StoredSeat | null {
    const row = this.get(`${SELECT_SEATS} WHERE s.id = ?`, id);
    return row ? seatFromRow(row) : null;
  }

  /** The session of a removed agent is an ordinary session again, without the Studio's tools. */
  seatByTask(taskId: string): StoredSeat | null {
    const row = this.get(
      `SELECT * FROM studio_seats WHERE task_id = ? AND removed_at IS NULL
       ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      taskId,
    );
    return row ? seatFromRow(row) : null;
  }

  putSeat(seat: StoredSeat, expectedServerSignIn?: string): void {
    this.write(() => {
      if (expectedServerSignIn !== undefined) {
        const { runtime } = seat;
        const account =
          runtime.kind === "server" &&
          this.listAccounts().find((entry) => entry.id === runtime.accountId);
        if (!account || serverSignInKey(account) !== expectedServerSignIn)
          throw new Error("This sign-in changed. Choose it again before adding the agent.");
      }
      if (seat.removedAt === undefined) {
        const previous = this.get("SELECT removed_at FROM studio_seats WHERE id=?", seat.id);
        if (!previous) this.assertOpen(seat.filmId);
        else if (previous.removed_at !== null)
          throw new Error("This agent was removed from the project.");
      }
      const taken =
        seat.removedAt === undefined &&
        this.get(
          `SELECT 1 FROM studio_seats
           WHERE film_id = ? AND handle = ? AND removed_at IS NULL AND id <> ?`,
          seat.filmId,
          seat.handle,
          seat.id,
        );
      if (taken) throw new Error(`There is already an agent named @${seat.handle}.`);
      const row = seatToRow(seat);
      // An edit to the name or role may have read the seat just before its session was
      // deleted. Only a link made from the detached seat can attach a new session.
      if (
        seat.taskId &&
        !seat.sessionDeleted &&
        this.get("SELECT 1 FROM studio_detached_seats WHERE seat_id = ?", seat.id)
      ) {
        row.task_id = null;
      }
      this.putInFilm("studio_seats", row);
      // A restart after this commit must not leave the agent holding a shared GPU or a shot.
      if (seat.removedAt !== undefined) {
        this.run("DELETE FROM studio_claims WHERE seat_id=?", seat.id);
        this.run(
          "UPDATE studio_shots SET owner_seat_id=NULL WHERE film_id=? AND owner_seat_id=?",
          seat.filmId,
          seat.id,
        );
        this.run(
          "UPDATE studio_items SET owner_seat_id=NULL,revision=revision+1,updated_at=MAX(updated_at,?) WHERE owner_seat_id=?",
          seat.removedAt,
          seat.id,
        );
      }
      if (row.task_id || seat.removedAt !== undefined) {
        this.run("DELETE FROM studio_detached_seats WHERE seat_id = ?", seat.id);
      }
    });
  }

  // ---- Messages ------------------------------------------------------------------------------

  /**
   * Numbers the message and writes one delivery per recipient in the same step. A message that
   * is already there is returned as it is: a server that lost its connection sends again what it
   * could not see arrive.
   */
  appendMessage(message: NewMessage): StudioMessage {
    return this.write(() => {
      const known = this.getMessage(message.id);
      if (known) {
        if (known.filmId !== message.filmId) throw new Error("This message id is already used.");
        const { hop: _hop, ...stored } = known;
        return stored;
      }
      const last = this.get(
        "SELECT MAX(seq) AS seq FROM studio_messages WHERE film_id = ?",
        message.filmId,
      );
      const { recipients, ...rest } = message;
      // A finished job remains part of project history even after its agent or shot leaves.
      // A person's or agent's message must still reach the whole selection.
      const notice = message.kind === "system";
      if (!notice) this.assertOpen(message.filmId);
      this.assertMember(message.filmId, message.fromSeatId);
      if (rest.shotId && !this.liveShot(rest.filmId, rest.shotId)) {
        if (!notice) throw new Error("Nothing was sent. The selected shot no longer exists.");
        delete rest.shotId;
      }
      const active = new Set<string>();
      for (const seatId of new Set(recipients)) {
        if (seatId === message.fromSeatId) continue;
        if (this.isMember(message.filmId, seatId)) active.add(seatId);
        else if (!notice)
          throw new Error("Nothing was sent. A selected agent is not in this project anymore.");
      }
      if (notice) rest.toSeatIds = rest.toSeatIds.filter((id) => active.has(id));
      const seq = Number(last?.seq ?? 0) + 1;
      this.insert("studio_messages", messageToRow({ ...rest, seq }));
      for (const name of rest.pictures ?? []) {
        this.insert("studio_message_pictures", { message_id: message.id, name });
      }
      const deliveries: StudioDelivery[] = [];
      for (const seatId of active) {
        this.insert("studio_deliveries", {
          message_id: message.id,
          seat_id: seatId,
          state: "waiting",
          at: message.createdAt,
        });
        deliveries.push({ seatId, state: "waiting", at: message.createdAt });
      }
      const { hop: _hop, ...shown } = rest;
      return { ...shown, seq, deliveries };
    });
  }

  listMessages(filmId: string, beforeSeq: number | null, limit: number): StudioMessage[] {
    const rows = this.all(
      `SELECT * FROM studio_messages WHERE film_id = ? AND seq < ? ORDER BY seq DESC LIMIT ?`,
      filmId,
      beforeSeq ?? Number.MAX_SAFE_INTEGER,
      pageSize(limit),
    ).reverse();
    return this.withDeliveries(rows).map(({ hop: _hop, ...message }) => message);
  }

  getMessage(id: string): UnreadMessage | null {
    const row = this.get("SELECT * FROM studio_messages WHERE id = ?", id);
    return row ? this.withDeliveries([row])[0] : null;
  }

  unreadFor(seatId: string, states: StudioDelivery["state"][]): UnreadMessage[] {
    const rows = this.all(
      `SELECT m.* FROM studio_deliveries d JOIN studio_messages m ON m.id = d.message_id
       WHERE d.seat_id = ? AND d.state <> 'read'
         AND d.state IN (SELECT value FROM json_each(?))
       ORDER BY m.seq`,
      seatId,
      JSON.stringify(states),
    );
    return this.withDeliveries(rows);
  }

  /**
   * `read` is final. A delivery that was handed over may go back to `waiting`, for a turn that
   * could not be started after all.
   */
  setDeliveries(
    seatId: string,
    messageIds: string[],
    state: StudioDelivery["state"],
    at: number,
  ): void {
    this.run(
      `UPDATE studio_deliveries SET state = ?, at = ?
       WHERE seat_id = ? AND state <> 'read' AND state <> ?
         AND message_id IN (SELECT value FROM json_each(?))`,
      state,
      at,
      seatId,
      state,
      JSON.stringify(messageIds),
    );
  }

  /** Every agent of the film is named, with 0 when nothing waits for it. */
  waitingCounts(filmId: string): Record<string, number> {
    const rows = this.all(
      `SELECT s.id, COUNT(d.message_id) AS waiting
       FROM studio_seats s
       LEFT JOIN studio_deliveries d ON d.seat_id = s.id AND d.state = 'waiting'
       WHERE s.film_id = ? GROUP BY s.id`,
      filmId,
    );
    return Object.fromEntries(rows.map((row) => [String(row.id), Number(row.waiting)]));
  }

  recordWake(seatId: string, at: number): void {
    this.write(() => {
      this.run("DELETE FROM studio_wakes WHERE seat_id = ? AND at < ?", seatId, at - WAKES_KEPT_MS);
      this.insert("studio_wakes", { seat_id: seatId, at });
    });
  }

  countWakes(seatId: string, since: number): number {
    const row = this.get(
      "SELECT COUNT(*) AS n FROM studio_wakes WHERE seat_id = ? AND at >= ?",
      seatId,
      since,
    );
    return Number(row?.n ?? 0);
  }

  // ---- Claims --------------------------------------------------------------------------------

  tryClaim(claim: StudioClaim, now: number): { claim: StudioClaim } | { holder: StudioClaim } {
    return this.write(() => {
      this.run("DELETE FROM studio_claims WHERE expires_at <= ?", now);
      const target = claim.target.trim();
      this.assertOpen(claim.filmId);
      this.assertMember(claim.filmId, claim.seatId);
      if (target.startsWith("item:")) {
        const item = this.get(
          "SELECT owner_seat_id,status FROM studio_items WHERE project_id=? AND code=?",
          claim.filmId,
          target.slice(5),
        );
        if (
          !item ||
          item.status === "done" ||
          (item.owner_seat_id !== null && item.owner_seat_id !== claim.seatId)
        )
          throw new Error("This item was removed, completed or assigned to another agent.");
      }
      const live = (
        target === STUDIO_MAC_GPU_CLAIM
          ? this.all("SELECT * FROM studio_claims WHERE target = ?", target)
          : this.all("SELECT * FROM studio_claims WHERE film_id = ?", claim.filmId)
      ).map(claimFromRow);
      const holder = live
        .filter((held) => held.seatId !== claim.seatId && claimsOverlap(held.target, target))
        // With several holders, the one to wait for is the last to run out.
        .sort((a, b) => b.expiresAt - a.expiresAt)[0];
      if (holder) return { holder };
      const own = live.find(
        (held) => held.seatId === claim.seatId && claimKey(held.target) === claimKey(target),
      );
      const granted: StudioClaim = own
        ? // Claimed again to keep it longer, never to lose time that was already given.
          { ...own, note: claim.note, expiresAt: Math.max(own.expiresAt, claim.expiresAt) }
        : { ...claim, target };
      this.putInFilm("studio_claims", claimToRow(granted));
      return { claim: granted };
    });
  }

  /**
   * By id, a film's page may also release the graphics card held from another film, because it
   * shows that claim too.
   */
  releaseClaim(filmId: string, by: { id: string } | { seatId: string; target: string }): boolean {
    if ("id" in by) {
      return (
        this.run(
          "DELETE FROM studio_claims WHERE id = ? AND (film_id = ? OR target = ?)",
          by.id,
          filmId,
          STUDIO_MAC_GPU_CLAIM,
        ) > 0
      );
    }
    return this.write(() => {
      const held = this.all(
        "SELECT * FROM studio_claims WHERE film_id = ? AND seat_id = ?",
        filmId,
        by.seatId,
      )
        .map(claimFromRow)
        .filter((claim) => claimKey(claim.target) === claimKey(by.target));
      for (const claim of held) this.run("DELETE FROM studio_claims WHERE id = ?", claim.id);
      return held.length > 0;
    });
  }

  listClaims(filmId: string, now: number): StudioClaim[] {
    return this.all(
      `SELECT * FROM studio_claims WHERE (film_id = ? OR target = ?) AND expires_at > ?
       ORDER BY created_at, rowid`,
      filmId,
      STUDIO_MAC_GPU_CLAIM,
      now,
    ).map(claimFromRow);
  }

  // ---- Jobs, rentals, sign-ins ---------------------------------------------------------------

  putJob(job: StoredJob): void {
    this.write(() => {
      this.putInFilm("studio_jobs", {
        ...jobToRow(job),
        shot_id: this.liveShot(job.filmId, job.shotId),
      });
    });
  }

  getJob(id: string): StoredJob | null {
    const row = this.get("SELECT * FROM studio_jobs WHERE id = ?", id);
    return row ? jobFromRow(row) : null;
  }

  /** `since` keeps the open jobs and those that ended after it. The newest come first. */
  listJobs(filter: {
    filmId?: string;
    machineId?: string;
    openOnly?: boolean;
    since?: number;
    limit?: number;
  }): StoredJob[] {
    const where: string[] = [];
    const values: SqlValue[] = [];
    if (filter.filmId !== undefined) {
      where.push("film_id = ?");
      values.push(filter.filmId);
    }
    if (filter.machineId !== undefined) {
      where.push("machine_id = ?");
      values.push(filter.machineId);
    }
    if (filter.openOnly) {
      where.push(OPEN_JOB);
    } else if (filter.since !== undefined) {
      // An ended job without an end time is judged by its start, so it does not vanish at once.
      where.push(`(${OPEN_JOB} OR ended_at >= ? OR (ended_at IS NULL AND started_at >= ?))`);
      values.push(filter.since, filter.since);
    }
    return this.all(
      `SELECT * FROM studio_jobs ${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY started_at DESC, rowid DESC LIMIT ?`,
      ...values,
      // SQLite reads a negative number as "all of them".
      filter.limit ?? -1,
    ).map(jobFromRow);
  }

  insertRental(rental: StoredRental): void {
    this.write(() => {
      if (this.get("SELECT 1 FROM studio_rentals WHERE id = ?", rental.id)) {
        throw new Error("This rental was already written down; the provider is not asked again.");
      }
      this.insert("studio_rentals", rentalToRow(rental));
    });
  }

  putRental(rental: StoredRental, expectedBudget?: string): void {
    this.write(() => {
      if (
        expectedBudget !== undefined &&
        budgetVersion(this.listRentals(Number.MAX_SAFE_INTEGER), this.getValue(MONTH_LIMIT_KEY)) !==
          expectedBudget
      ) {
        throw new Error("The monthly budget changed in another window. Review the plan again.");
      }
      this.put("studio_rentals", rentalToRow(rental));
    });
  }

  getRental(id: string): StoredRental | null {
    const row = this.get("SELECT * FROM studio_rentals WHERE id = ?", id);
    return row ? rentalFromRow(row) : null;
  }

  /** All rentals that may still cost money, and those that ended since then; newest first. */
  listRentals(since: number): StoredRental[] {
    return this.all(
      `SELECT * FROM studio_rentals
       WHERE NOT ${CLOSED_RENTAL} OR COALESCE(ended_at, requested_at) >= ?
       ORDER BY requested_at DESC, rowid DESC`,
      since,
    ).map(rentalFromRow);
  }

  putAccount(account: StoredAccount): void {
    this.write(() => {
      // The account check in the dialog may finish before a concurrent seat is saved.
      const current = this.listAccounts().find((entry) => entry.id === account.id);
      if (
        current &&
        serverSignInKey(current) !== serverSignInKey(account) &&
        this.all("SELECT * FROM studio_seats WHERE removed_at IS NULL").some((row) => {
          const { runtime } = seatFromRow(row);
          return runtime.kind === "server" && runtime.accountId === account.id;
        })
      )
        throw new Error("A project agent uses this sign-in. Add a new sign-in instead.");
      this.put("studio_accounts", accountToRow(account));
    });
  }

  listAccounts(): StoredAccount[] {
    return this.all("SELECT * FROM studio_accounts ORDER BY rowid")
      .map(accountFromRow)
      .filter((account): account is StoredAccount => account !== null);
  }

  deleteAccount(id: string): void {
    this.run("DELETE FROM studio_accounts WHERE id = ?", id);
  }

  // ---- Turns on servers ----------------------------------------------------------------------

  /** `linesRead` never goes back, so a turn that was read earlier cannot repeat its events. */
  putTurn(turn: StoredTurn): void {
    this.putInFilm("studio_turns", turnToRow(turn), {
      lines_read: "MAX(studio_turns.lines_read, excluded.lines_read)",
    });
  }

  getTurn(id: string): StoredTurn | null {
    const row = this.get("SELECT * FROM studio_turns WHERE id = ?", id);
    return row ? turnFromRow(row) : null;
  }

  listTurns(seatId: string, limit: number): StoredTurn[] {
    return this.all(
      `SELECT * FROM studio_turns WHERE seat_id = ?
       ORDER BY started_at DESC, rowid DESC LIMIT ?`,
      seatId,
      pageSize(limit),
    )
      .reverse()
      .map(turnFromRow);
  }

  earlierTurnCost(turnId: string, sessionId: string, reportedUsd?: number): number {
    // Match listTurns' order, even after a restart where this row already has usage.
    const rows = this.db
      .prepare<[string, string], Row>(
        `SELECT t.usage FROM studio_turns AS current JOIN studio_turns AS t
           ON t.seat_id = current.seat_id AND t.machine_id = current.machine_id
          AND (t.started_at, t.rowid) < (current.started_at, current.rowid)
          WHERE current.id = ? AND t.program_session_id = ?
          ORDER BY t.started_at DESC, t.rowid DESC`,
      )
      .iterate(turnId, sessionId);
    return earlierCostFromRows(rows, reportedUsd);
  }

  openTurns(): StoredTurn[] {
    return this.all(
      `SELECT * FROM studio_turns WHERE state IN ('starting', 'running')
       ORDER BY started_at, rowid`,
    ).map(turnFromRow);
  }

  appendTurnEvents(
    turnId: string,
    fromLine: number,
    toLine: number,
    events: StudioTurnEvent[],
  ): boolean {
    return this.write(() => {
      const moved = this.run(
        "UPDATE studio_turns SET lines_read = ? WHERE id = ? AND lines_read = ? AND ? >= lines_read",
        toLine,
        turnId,
        fromLine,
        toLine,
      );
      if (moved === 0) return false;
      if (events.length === 0) return true;
      const last = this.get(
        "SELECT MAX(seq) AS seq FROM studio_turn_events WHERE turn_id = ?",
        turnId,
      );
      const start = Number(last?.seq ?? -1) + 1;
      // The newest event always stays, so its number also tells how many there have been.
      const tail = start + events.length - TURN_EVENTS_KEPT.last;
      events.forEach((event, index) => {
        const seq = start + index;
        if (seq >= TURN_EVENTS_KEPT.first && seq < tail) return;
        this.insert("studio_turn_events", { turn_id: turnId, seq, event: JSON.stringify(event) });
      });
      this.run(
        "DELETE FROM studio_turn_events WHERE turn_id = ? AND seq >= ? AND seq < ?",
        turnId,
        TURN_EVENTS_KEPT.first,
        tail,
      );
      return true;
    });
  }

  /** Where steps were dropped, a notice says how many. */
  turnEvents(turnId: string): StudioTurnEvent[] {
    const events: StudioTurnEvent[] = [];
    let next = 0;
    for (const row of this.all(
      "SELECT seq, event FROM studio_turn_events WHERE turn_id = ? ORDER BY seq",
      turnId,
    )) {
      const dropped = Number(row.seq) - next;
      if (dropped > 0) {
        const steps = dropped === 1 ? "1 step is" : `${dropped.toLocaleString("en-US")} steps are`;
        events.push({ type: "notice", text: `${steps} not kept here.` });
      }
      next = Number(row.seq) + 1;
      const event = eventFromJson(row.event);
      if (event) events.push(event);
    }
    return events;
  }

  // ---- Review and values ---------------------------------------------------------------------

  putCut(cut: StoredCut): void {
    this.write(() => {
      this.putInFilm("studio_cuts", {
        ...cutToRow(cut),
        shot_id: this.liveShot(cut.filmId, cut.shotId),
      });
      this.run("DELETE FROM studio_cut_decisions WHERE cut_id = ?", cut.id);
      if (cut.decidedVersion !== undefined) {
        this.insert("studio_cut_decisions", {
          cut_id: cut.id,
          file_version: cut.decidedVersion,
        });
      }
    });
  }

  listCuts(filmId: string): StoredCut[] {
    return this.all(
      `SELECT c.*, d.file_version AS decided_version FROM studio_cuts c
       LEFT JOIN studio_cut_decisions d ON d.cut_id = c.id
       WHERE c.film_id = ? ORDER BY c.created_at DESC, c.rowid DESC`,
      filmId,
    ).map(cutFromRow);
  }

  /** Its notes go with it. */
  deleteCut(filmId: string, cutId: string): void {
    this.run("DELETE FROM studio_cuts WHERE id = ? AND film_id = ?", cutId, filmId);
  }

  putNote(filmId: string, note: StudioNote): void {
    this.write(() => {
      const cut = this.get(
        "SELECT 1 FROM studio_cuts WHERE id = ? AND film_id = ?",
        note.cutId,
        filmId,
      );
      if (!cut) throw new Error("This cut is no longer in the film.");
      this.putInFilm("studio_notes", noteToRow(filmId, note));
    });
  }

  listNotes(filmId: string): StudioNote[] {
    return this.all(
      "SELECT * FROM studio_notes WHERE film_id = ? ORDER BY cut_id, frame, created_at, rowid",
      filmId,
    ).map(noteFromRow);
  }

  deleteNote(filmId: string, noteId: string): void {
    this.run("DELETE FROM studio_notes WHERE id = ? AND film_id = ?", noteId, filmId);
  }

  getValue(key: string): string | null {
    const row = this.get("SELECT value FROM studio_values WHERE key = ?", key);
    return row ? String(row.value) : null;
  }

  setValue(key: string, value: string | null): void {
    if (value === null) {
      this.run("DELETE FROM studio_values WHERE key = ?", key);
      return;
    }
    this.run(
      `INSERT INTO studio_values (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      key,
      value,
    );
  }

  // ---- Helpers -------------------------------------------------------------------------------

  private get(sql: string, ...values: SqlValue[]): Row | undefined {
    return this.db.prepare(sql).get(...values) as Row | undefined;
  }

  private all(sql: string, ...values: SqlValue[]): Row[] {
    return this.db.prepare(sql).all(...values) as Row[];
  }

  private run(sql: string, ...values: SqlValue[]): number {
    return this.db.prepare(sql).run(...values).changes;
  }

  /**
   * One transaction that takes the write lock at once: a read that decides a write must not see
   * rows another process is about to change. Inside a unit it is a savepoint.
   */
  private write<T>(work: () => T): T {
    return this.db.transaction(work).immediate();
  }

  // Table and column names below come from this module's row functions, never from a request.

  private insert(table: string, row: Row): void {
    const columns = Object.keys(row);
    this.db
      .prepare(
        `INSERT INTO ${table} (${columns.join(", ")})
         VALUES (${columns.map((column) => `@${column}`).join(", ")})`,
      )
      .run(row);
  }

  /** Adds the row or updates it in place; REPLACE would delete everything that hangs on it. */
  private put(
    table: string,
    row: Row,
    options: { merge?: Record<string, string>; where?: string } = {},
  ): number {
    const columns = Object.keys(row);
    const updates = columns
      .filter((column) => column !== "id")
      .map((column) => `${column} = ${options.merge?.[column] ?? `excluded.${column}`}`);
    return this.db
      .prepare(
        `INSERT INTO ${table} (${columns.join(", ")})
         VALUES (${columns.map((column) => `@${column}`).join(", ")})
         ON CONFLICT(id) DO UPDATE SET ${updates.join(", ")}
         ${options.where ? `WHERE ${options.where}` : ""}`,
      )
      .run(row).changes;
  }

  /** An id from the window can name a row of another film; such a row is never moved over. */
  private putInFilm(table: string, row: Row, merge?: Record<string, string>): void {
    const where = `${table}.film_id = excluded.film_id`;
    if (this.put(table, row, { merge, where }) === 0) {
      throw new Error("This belongs to another project.");
    }
  }

  /** A job or cut that is written back after its shot was deleted must not name it again. */
  private liveShot(filmId: string, shotId: string | null): string | null {
    if (shotId === null) return null;
    return this.get("SELECT 1 FROM studio_shots WHERE id = ? AND film_id = ?", shotId, filmId)
      ? shotId
      : null;
  }

  private withDeliveries(rows: Row[]): UnreadMessage[] {
    if (rows.length === 0) return [];
    const byMessage = new Map<string, StudioDelivery[]>();
    const ids = JSON.stringify(rows.map((row) => row.id));
    const pictures = new Map<string, string[]>();
    for (const row of this.all(
      `SELECT message_id, name FROM studio_message_pictures
       WHERE message_id IN (SELECT value FROM json_each(?)) ORDER BY rowid`,
      ids,
    )) {
      const id = String(row.message_id);
      pictures.set(id, [...(pictures.get(id) ?? []), String(row.name)]);
    }
    for (const row of this.all(
      `SELECT * FROM studio_deliveries
       WHERE message_id IN (SELECT value FROM json_each(?)) ORDER BY rowid`,
      ids,
    )) {
      const list = byMessage.get(String(row.message_id)) ?? [];
      list.push(deliveryFromRow(row));
      byMessage.set(String(row.message_id), list);
    }
    return rows.map((row) => ({
      ...messageFromRow(row, byMessage.get(String(row.id)) ?? [], pictures.get(String(row.id))),
      hop: Number(row.hop),
    }));
  }
}
