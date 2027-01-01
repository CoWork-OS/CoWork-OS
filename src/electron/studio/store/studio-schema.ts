import type Database from "better-sqlite3";

/**
 * Tables of the Studio, and the two places where other parts of the database touch them: a
 * session that is deleted and a folder that is removed. Loaded by the schema bootstrap worker
 * on every launch, so nothing but SQL belongs here.
 *
 * A film's rows go with its workspace. Rentals and sign-ins have no link to a workspace: a
 * machine that costs money must stay in the list whatever happens to the film it was rented for.
 * Rentals, sign-ins and values are a handful of rows read by id or as a whole, so they have no
 * further indexes. New columns need a `table_info` check and an ALTER; a change here reaches new databases only.
 */
export const STUDIO_SCHEMA = `
  CREATE TABLE IF NOT EXISTS studio_films (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    brief TEXT NOT NULL,
    folder TEXT NOT NULL,
    fps REAL NOT NULL,
    width INTEGER NOT NULL,
    height INTEGER NOT NULL,
    paused INTEGER NOT NULL DEFAULT 0,
    crew_machine_ids TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    archived_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_studio_films_workspace ON studio_films(workspace_id);
  CREATE INDEX IF NOT EXISTS idx_studio_films_updated ON studio_films(updated_at);

  -- Preserve the existing project identity and every foreign key. A missing profile is a
  -- pre-existing film. Non-film projects never use the legacy NOT NULL video columns.
  CREATE TABLE IF NOT EXISTS studio_project_profiles (
    project_id TEXT PRIMARY KEY REFERENCES studio_films(id) ON DELETE CASCADE,
    kind TEXT NOT NULL
  );

  -- Projects where the person lets messages start agents on their own sign-ins and plans. No row:
  -- they don't. Its own table, so that it reaches an existing database without an ALTER.
  CREATE TABLE IF NOT EXISTS studio_plan_starts (
    project_id TEXT PRIMARY KEY NOT NULL REFERENCES studio_films(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS studio_items (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES studio_films(id) ON DELETE CASCADE,
    code TEXT NOT NULL,
    title TEXT NOT NULL,
    notes TEXT NOT NULL,
    status TEXT NOT NULL,
    owner_seat_id TEXT REFERENCES studio_seats(id) ON DELETE SET NULL,
    revision INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE(project_id,code)
  );

  -- A delayed agent reply may target an item by its short code and revision.
  -- Keep the last revision through deletion until this project reuses that code.
  CREATE TABLE IF NOT EXISTS studio_retired_item_codes (
    project_id TEXT NOT NULL REFERENCES studio_films(id) ON DELETE CASCADE,
    code TEXT NOT NULL,
    revision INTEGER NOT NULL,
    PRIMARY KEY(project_id,code)
  );

  CREATE TABLE IF NOT EXISTS studio_outputs (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES studio_films(id) ON DELETE CASCADE,
    item_id TEXT REFERENCES studio_items(id) ON DELETE SET NULL,
    from_seat_id TEXT REFERENCES studio_seats(id) ON DELETE SET NULL,
    path TEXT NOT NULL,
    label TEXT NOT NULL,
    bytes INTEGER NOT NULL,
    digest TEXT NOT NULL,
    state TEXT NOT NULL,
    feedback TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    revision INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_studio_outputs_project ON studio_outputs(project_id,created_at);

  CREATE TABLE IF NOT EXISTS studio_shots (
    id TEXT PRIMARY KEY,
    film_id TEXT NOT NULL REFERENCES studio_films(id) ON DELETE CASCADE,
    code TEXT NOT NULL,
    title TEXT NOT NULL,
    notes TEXT NOT NULL,
    frame_start INTEGER NOT NULL,
    frame_end INTEGER NOT NULL,
    frames_dir TEXT NOT NULL,
    status TEXT NOT NULL,
    owner_seat_id TEXT,
    position INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_studio_shots_code ON studio_shots(film_id, code);
  CREATE INDEX IF NOT EXISTS idx_studio_shots_position ON studio_shots(film_id, position);

  CREATE TABLE IF NOT EXISTS studio_seats (
    id TEXT PRIMARY KEY,
    film_id TEXT NOT NULL REFERENCES studio_films(id) ON DELETE CASCADE,
    handle TEXT NOT NULL,
    role TEXT NOT NULL,
    color INTEGER NOT NULL,
    runtime TEXT NOT NULL,
    access_profile_id TEXT,
    task_id TEXT,
    created_at INTEGER NOT NULL,
    removed_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_studio_seats_film ON studio_seats(film_id, created_at);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_studio_seats_handle
    ON studio_seats(film_id, handle) WHERE removed_at IS NULL;
  CREATE INDEX IF NOT EXISTS idx_studio_seats_task ON studio_seats(task_id);

  CREATE TABLE IF NOT EXISTS studio_detached_seats (
    seat_id TEXT PRIMARY KEY NOT NULL REFERENCES studio_seats(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS studio_messages (
    id TEXT PRIMARY KEY,
    film_id TEXT NOT NULL REFERENCES studio_films(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    kind TEXT NOT NULL,
    from_seat_id TEXT,
    to_seat_ids TEXT NOT NULL,
    to_everyone INTEGER NOT NULL,
    for_director INTEGER NOT NULL,
    body TEXT NOT NULL,
    shot_id TEXT,
    reply_to_id TEXT,
    hop INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_studio_messages_seq ON studio_messages(film_id, seq);

  -- Its own table, so that it reaches an existing database without an ALTER.
  CREATE TABLE IF NOT EXISTS studio_message_pictures (
    message_id TEXT NOT NULL REFERENCES studio_messages(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    PRIMARY KEY (message_id, name)
  );

  CREATE TABLE IF NOT EXISTS studio_deliveries (
    message_id TEXT NOT NULL REFERENCES studio_messages(id) ON DELETE CASCADE,
    seat_id TEXT NOT NULL REFERENCES studio_seats(id) ON DELETE CASCADE,
    state TEXT NOT NULL,
    at INTEGER NOT NULL,
    PRIMARY KEY (message_id, seat_id)
  );
  CREATE INDEX IF NOT EXISTS idx_studio_deliveries_seat ON studio_deliveries(seat_id, state);

  CREATE TABLE IF NOT EXISTS studio_wakes (
    seat_id TEXT NOT NULL REFERENCES studio_seats(id) ON DELETE CASCADE,
    at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_studio_wakes_seat ON studio_wakes(seat_id, at);

  CREATE TABLE IF NOT EXISTS studio_claims (
    id TEXT PRIMARY KEY,
    film_id TEXT NOT NULL REFERENCES studio_films(id) ON DELETE CASCADE,
    seat_id TEXT NOT NULL REFERENCES studio_seats(id) ON DELETE CASCADE,
    target TEXT NOT NULL,
    note TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_studio_claims_film ON studio_claims(film_id);
  CREATE INDEX IF NOT EXISTS idx_studio_claims_seat ON studio_claims(seat_id);
  CREATE INDEX IF NOT EXISTS idx_studio_claims_target ON studio_claims(target);
  CREATE INDEX IF NOT EXISTS idx_studio_claims_expiry ON studio_claims(expires_at);

  CREATE TABLE IF NOT EXISTS studio_jobs (
    id TEXT PRIMARY KEY,
    film_id TEXT NOT NULL REFERENCES studio_films(id) ON DELETE CASCADE,
    shot_id TEXT,
    seat_id TEXT,
    machine_id TEXT NOT NULL,
    remote_job_id TEXT NOT NULL,
    name TEXT NOT NULL,
    command TEXT NOT NULL,
    gpus TEXT NOT NULL,
    upload TEXT NOT NULL,
    send_code INTEGER NOT NULL,
    kept_here TEXT,
    frames TEXT,
    state TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    ended_at INTEGER,
    limit_seconds INTEGER NOT NULL,
    exit_code INTEGER,
    last_line TEXT,
    error TEXT,
    frames_done INTEGER,
    newest_frame INTEGER,
    stalled INTEGER,
    sync TEXT NOT NULL,
    hourly_usd REAL,
    again_of TEXT,
    bring_back INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_studio_jobs_film ON studio_jobs(film_id, started_at);
  CREATE INDEX IF NOT EXISTS idx_studio_jobs_machine ON studio_jobs(machine_id, started_at);
  CREATE INDEX IF NOT EXISTS idx_studio_jobs_state ON studio_jobs(state);
  CREATE INDEX IF NOT EXISTS idx_studio_jobs_ended ON studio_jobs(ended_at);

  CREATE TABLE IF NOT EXISTS studio_rentals (
    id TEXT PRIMARY KEY,
    cloud TEXT NOT NULL,
    name TEXT NOT NULL,
    title TEXT NOT NULL,
    region TEXT NOT NULL,
    hourly_usd REAL NOT NULL,
    state TEXT NOT NULL,
    machine_id TEXT,
    requested_at INTEGER NOT NULL,
    ready_at INTEGER,
    ended_at INTEGER,
    ends_at INTEGER NOT NULL,
    cap_usd REAL NOT NULL,
    end_when_done INTEGER NOT NULL,
    error TEXT,
    recovered INTEGER,
    instance_id TEXT,
    tag TEXT NOT NULL,
    film_id TEXT,
    last_busy_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS studio_accounts (
    id TEXT PRIMARY KEY,
    machine_id TEXT NOT NULL,
    program TEXT NOT NULL,
    label TEXT NOT NULL,
    config_dir TEXT NOT NULL,
    status TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS studio_turns (
    id TEXT PRIMARY KEY,
    film_id TEXT NOT NULL REFERENCES studio_films(id) ON DELETE CASCADE,
    seat_id TEXT NOT NULL REFERENCES studio_seats(id) ON DELETE CASCADE,
    machine_id TEXT NOT NULL,
    remote_job_id TEXT NOT NULL,
    program_session_id TEXT,
    prompt TEXT NOT NULL,
    state TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    ended_at INTEGER,
    error TEXT,
    usage TEXT,
    lines_read INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_studio_turns_film ON studio_turns(film_id);
  CREATE INDEX IF NOT EXISTS idx_studio_turns_seat ON studio_turns(seat_id, started_at);
  CREATE INDEX IF NOT EXISTS idx_studio_turns_state ON studio_turns(state);

  CREATE TABLE IF NOT EXISTS studio_turn_events (
    turn_id TEXT NOT NULL REFERENCES studio_turns(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    event TEXT NOT NULL,
    PRIMARY KEY (turn_id, seq)
  );

  CREATE TABLE IF NOT EXISTS studio_cuts (
    id TEXT PRIMARY KEY,
    film_id TEXT NOT NULL REFERENCES studio_films(id) ON DELETE CASCADE,
    shot_id TEXT,
    path TEXT NOT NULL,
    label TEXT NOT NULL,
    from_seat_id TEXT,
    state TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_studio_cuts_film ON studio_cuts(film_id, created_at);

  -- The file a decision on a cut was about. No row: nothing is decided, or it was before this
  -- table was here.
  CREATE TABLE IF NOT EXISTS studio_cut_decisions (
    cut_id TEXT PRIMARY KEY NOT NULL REFERENCES studio_cuts(id) ON DELETE CASCADE,
    file_version TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS studio_notes (
    id TEXT PRIMARY KEY,
    film_id TEXT NOT NULL REFERENCES studio_films(id) ON DELETE CASCADE,
    cut_id TEXT NOT NULL REFERENCES studio_cuts(id) ON DELETE CASCADE,
    frame INTEGER NOT NULL,
    body TEXT NOT NULL,
    done INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    message_id TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_studio_notes_film ON studio_notes(film_id);
  CREATE INDEX IF NOT EXISTS idx_studio_notes_cut ON studio_notes(cut_id, frame);

  CREATE TABLE IF NOT EXISTS studio_values (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`;

function hasTable(db: Database.Database, table: string): boolean {
  return Boolean(
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table),
  );
}

/**
 * Runs inside the task-delete transaction. The agent stays in the crew with its messages and
 * jobs and can be started again; what it had reserved is given back, because nobody is left to
 * release it.
 */
export function detachStudioSeatsFromTask(db: Database.Database, taskId: string): void {
  if (!hasTable(db, "studio_seats")) return;
  db.prepare(
    "DELETE FROM studio_claims WHERE seat_id IN (SELECT id FROM studio_seats WHERE task_id = ?)",
  ).run(taskId);
  // Only a seat that never had a session may start its first one without a click. Keep this
  // distinction across restarts without keeping the id of the deleted session.
  db.prepare(
    `INSERT OR IGNORE INTO studio_detached_seats (seat_id)
     SELECT id FROM studio_seats WHERE task_id = ? AND removed_at IS NULL`,
  ).run(taskId);
  db.prepare("UPDATE studio_seats SET task_id = NULL WHERE task_id = ?").run(taskId);
}

/**
 * Whether a machine that is still paid for works for a film of this workspace. Its jobs are what
 * tells which frames are not here yet and when the machine may end by itself, so they must not
 * disappear before it has ended.
 */
export function studioRentalUsesWorkspace(db: Database.Database, workspaceId: string): boolean {
  if (!hasTable(db, "studio_rentals")) return false;
  return Boolean(
    db
      .prepare(
        `SELECT 1 FROM studio_rentals r
         WHERE r.state NOT IN ('ended', 'failed') AND (
           r.film_id IN (SELECT id FROM studio_films WHERE workspace_id = @workspaceId)
           OR r.machine_id IN (
             SELECT j.machine_id FROM studio_jobs j JOIN studio_films f ON f.id = j.film_id
             WHERE f.workspace_id = @workspaceId))
         LIMIT 1`,
      )
      .get({ workspaceId }),
  );
}
