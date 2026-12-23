import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE captain_handoffs ADD COLUMN starts_new_job INTEGER NOT NULL DEFAULT 0`;
  yield* sql`
    CREATE INDEX captain_job_boundaries_idx ON captain_handoffs(captain_id, created_at)
    WHERE starts_new_job = 1
  `;
});
