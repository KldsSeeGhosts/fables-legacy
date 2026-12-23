import * as NodeSqlite from "node:sqlite";
import { readCompactionCounts } from "../src/orchestration-v2/CompactionCounts.ts";

const [dbPath, threadId] = process.argv.slice(2);
if (!dbPath || !threadId || process.argv.length !== 4) {
  process.stderr.write(
    "Usage: node apps/server/scripts/compaction-counts.ts <statev2.sqlite> <thread-id>\n",
  );
  process.exitCode = 2;
} else {
  try {
    using db = new NodeSqlite.DatabaseSync(dbPath, { readOnly: true, timeout: 1_000 });
    process.stdout.write(JSON.stringify(readCompactionCounts(db, threadId), null, 2) + "\n");
  } catch {
    process.stderr.write(
      "Could not read compaction counts. Check the database path and Fables schema.\n",
    );
    process.exitCode = 1;
  }
}
