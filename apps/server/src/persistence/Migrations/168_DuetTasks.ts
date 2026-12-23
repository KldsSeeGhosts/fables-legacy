import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS duet_tasks (
      task_id TEXT PRIMARY KEY,
      captain_id TEXT NOT NULL REFERENCES captains(id) ON DELETE CASCADE,
      number INTEGER NOT NULL,
      title TEXT NOT NULL,
      detail TEXT,
      done_means TEXT,
      status TEXT NOT NULL
        CHECK (status IN ('planned', 'working', 'waiting', 'needs_you', 'done', 'cancelled')),
      note TEXT,
      ask_json TEXT,
      created_by TEXT NOT NULL,
      closed_by TEXT,
      revision INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      closed_at TEXT,
      UNIQUE (captain_id, number)
    )
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS duet_task_dependencies (
      task_id TEXT NOT NULL REFERENCES duet_tasks(task_id) ON DELETE CASCADE,
      after_task_id TEXT NOT NULL REFERENCES duet_tasks(task_id) ON DELETE CASCADE,
      PRIMARY KEY (task_id, after_task_id)
    ) WITHOUT ROWID
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS duet_task_solos (
      task_id TEXT NOT NULL REFERENCES duet_tasks(task_id) ON DELETE CASCADE,
      subagent_id TEXT NOT NULL,
      linked_at TEXT NOT NULL,
      PRIMARY KEY (task_id, subagent_id)
    ) WITHOUT ROWID
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS duet_tasks_open_idx ON duet_tasks (captain_id, number)
    WHERE closed_at IS NULL
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS duet_tasks_closed_idx ON duet_tasks (closed_at)
    WHERE closed_at IS NOT NULL
  `;
});
