import * as NodeSqlite from "node:sqlite";
import { expect, it } from "vite-plus/test";
import { readCompactionCounts } from "./CompactionCounts.ts";

it("keeps the native 198k → 98k estimate distinct from the next recorded same-session usage", () => {
  using db = new NodeSqlite.DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE orchestration_v2_projection_turn_items (
      turn_item_id, provider_thread_id, provider_turn_id, node_id, thread_id, type, status,
      updated_at, payload_json
    );
    CREATE TABLE orchestration_v2_projection_provider_turns (
      provider_thread_id, provider_turn_id, node_id, thread_id, run_attempt_id, ordinal,
      started_at, payload_json
    );
    CREATE TABLE orchestration_v2_projection_run_attempts (attempt_id, root_node_id, payload_json);
    INSERT INTO orchestration_v2_projection_turn_items VALUES
      ('cut', 'p', 'cut-turn', 'root', 'thread', 'compaction', 'completed', '2026-11-24T10:00:00Z',
        '{"driver":"codex","beforeTokenCount":198000,"afterTokenCount":98000,"text":"not exported"}'),
      ('elsewhere', 'p', NULL, 'root', 'other', 'compaction', 'completed', '2026-11-24T11:00:00Z',
        '{"driver":"claudeAgent","beforeTokenCount":100000,"afterTokenCount":20000}');
    INSERT INTO orchestration_v2_projection_run_attempts VALUES
      ('cut-a', 'root', '{"nativeThreadId":"same"}'),
      ('a1', 'root', '{"nativeThreadId":"replacement"}'),
      ('a2', 'root', '{"nativeThreadId":"same", "captainContextDiagnostics":{
        "totalBytes":626,"promptBytes":{"request":14,"inlineHistory":0,"nativeHistory":0,
          "sideChat":0,"restartNote":0,"inlineFraming":16,"inlinePromptTotal":656}}}'),
      ('a3', 'root', '{"nativeThreadId":"same"}');
    INSERT INTO orchestration_v2_projection_provider_turns VALUES
      ('p', 'cut-turn', 'root', 'thread', 'cut-a', 1, '2026-11-24T09:59:00Z',
        '{"tokenUsage":{"usedTokens":98000,"updatedAt":"2026-11-24T10:00:01Z"}}'),
      ('p', 'wrong', 'root', 'thread', 'a1', 2, '2026-11-24T10:01:00Z',
        '{"tokenUsage":{"usedTokens":999,"updatedAt":"2026-11-24T10:01:01Z"}}'),
      ('p', 'dropped', 'root', 'thread', 'a3', 3, '2026-11-24T10:02:00Z',
        '{"promptDropped":true,"tokenUsage":{"usedTokens":999,"updatedAt":"2026-11-24T10:02:01Z"}}'),
      ('p', 'next', 'root', 'thread', 'a2', 4, '2026-11-24T10:03:00Z',
        '{"text":"private synthetic fixture","tokenUsage":{"usedTokens":103000,"maxTokens":200000,
          "inputTokens":102000,"cachedInputTokens":80000,"outputTokens":1000,"updatedAt":"2026-11-24T10:03:01Z"}}');
  `);
  const counts = readCompactionCounts(db, "thread");
  expect(counts).toHaveLength(1);
  expect(counts[0]).toMatchObject({
    before_tokens: 198000,
    after_tokens: 98000,
    after_source: "native_reset_estimate",
    follow_up_context_window: 200000,
    follow_up_context_tokens: 103000,
    follow_up_source: "recorded_usage",
    follow_up_cached_input_tokens: 80000,
    follow_up_duet_bytes: 626,
    inline_total_bytes: 656,
  });
  expect(JSON.stringify(counts)).not.toMatch(/private|same|replacement|cut-turn|not exported/);
  expect(readCompactionCounts(db, "other")[0]).toMatchObject({
    after_source: "sdk_post_tokens",
    follow_up_context_tokens: null,
    follow_up_duet_bytes: null,
  });
});
