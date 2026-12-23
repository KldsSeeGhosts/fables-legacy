import type * as NodeSqlite from "node:sqlite";

/**
 * Export only counters for this thread's latest completed compactions. The projection holds later
 * snapshots, not every token event. Match native session identity so a provider-row reuse cannot
 * make a fresh session look like the first measured turn after an older compaction.
 */
export function readCompactionCounts(
  db: Pick<NodeSqlite.DatabaseSync, "prepare">,
  threadId: string,
) {
  return db
    .prepare(`
    WITH recent AS (
      SELECT item.provider_thread_id, item.provider_turn_id, item.node_id, item.thread_id,
        json_extract(item.payload_json, '$.driver') AS driver,
        json_extract(item.payload_json, '$.beforeTokenCount') AS before_tokens,
        json_extract(item.payload_json, '$.afterTokenCount') AS after_tokens,
        COALESCE(json_extract(item.payload_json, '$.completedAt'), item.updated_at) AS compacted_at,
        COALESCE(json_extract(t.payload_json, '$.nativeThreadRef.nativeId'),
          json_extract(a.payload_json, '$.nativeThreadId')) AS native_id
      FROM orchestration_v2_projection_turn_items AS item
      LEFT JOIN orchestration_v2_projection_provider_turns AS t
        ON t.provider_turn_id = item.provider_turn_id
      LEFT JOIN orchestration_v2_projection_run_attempts AS a
        ON a.attempt_id = t.run_attempt_id
      WHERE item.thread_id = ? AND item.type = 'compaction' AND item.status = 'completed'
      ORDER BY compacted_at DESC, item.turn_item_id DESC LIMIT 12
    )
    SELECT c.driver, c.compacted_at, c.before_tokens, c.after_tokens,
      CASE
        WHEN c.after_tokens IS NULL THEN NULL
        WHEN c.driver = 'codex' THEN 'native_reset_estimate'
        WHEN c.driver = 'claudeAgent' THEN 'sdk_post_tokens'
        ELSE 'unspecified'
      END AS after_source,
      json_extract(t.payload_json, '$.tokenUsage.updatedAt') AS follow_up_usage_at,
      CASE
        WHEN json_type(t.payload_json, '$.tokenUsage.usedTokens') IS NULL THEN NULL
        WHEN c.driver = 'codex'
          AND json_extract(t.payload_json, '$.tokenUsage.inputTokens') = 0
          AND json_extract(t.payload_json, '$.tokenUsage.cachedInputTokens') = 0
          AND json_extract(t.payload_json, '$.tokenUsage.outputTokens') = 0
          AND json_extract(t.payload_json, '$.tokenUsage.reasoningOutputTokens') = 0
          THEN 'native_counter_without_breakdown'
        ELSE 'recorded_usage'
      END AS follow_up_source,
      json_extract(t.payload_json, '$.tokenUsage.usedTokens') AS follow_up_context_tokens,
      json_extract(t.payload_json, '$.tokenUsage.maxTokens') AS follow_up_context_window,
      json_extract(t.payload_json, '$.tokenUsage.inputTokens') AS follow_up_input_tokens,
      json_extract(t.payload_json, '$.tokenUsage.cachedInputTokens') AS follow_up_cached_input_tokens,
      json_extract(t.payload_json, '$.tokenUsage.outputTokens') AS follow_up_output_tokens,
      json_extract(a.payload_json, '$.captainContextDiagnostics.contextTokensAtStart') AS follow_up_start_tokens,
      json_extract(a.payload_json, '$.captainContextDiagnostics.contextWindowAtStart') AS follow_up_start_window,
      json_extract(a.payload_json, '$.captainContextDiagnostics.totalBytes') AS follow_up_duet_bytes,
      json_extract(a.payload_json, '$.captainContextDiagnostics.promptBytes.request') AS request_bytes,
      json_extract(a.payload_json, '$.captainContextDiagnostics.promptBytes.inlineHistory') AS inline_history_bytes,
      json_extract(a.payload_json, '$.captainContextDiagnostics.promptBytes.nativeHistory') AS native_history_bytes,
      json_extract(a.payload_json, '$.captainContextDiagnostics.promptBytes.sideChat') AS side_chat_bytes,
      json_extract(a.payload_json, '$.captainContextDiagnostics.promptBytes.restartNote') AS restart_note_bytes,
      json_extract(a.payload_json, '$.captainContextDiagnostics.promptBytes.inlineFraming') AS framing_bytes,
      json_extract(a.payload_json, '$.captainContextDiagnostics.promptBytes.inlinePromptTotal') AS inline_total_bytes
    FROM recent AS c
    LEFT JOIN orchestration_v2_projection_provider_turns AS t
      ON t.provider_turn_id = (
        SELECT next.provider_turn_id
        FROM orchestration_v2_projection_provider_turns AS next
        JOIN orchestration_v2_projection_run_attempts AS attempt ON attempt.attempt_id = next.run_attempt_id
        WHERE c.native_id IS NOT NULL AND next.thread_id = c.thread_id
          AND next.provider_thread_id = c.provider_thread_id
          AND next.provider_turn_id IS NOT c.provider_turn_id
          AND attempt.root_node_id = next.node_id
          AND COALESCE(json_extract(next.payload_json, '$.nativeThreadRef.nativeId'),
            json_extract(attempt.payload_json, '$.nativeThreadId')) = c.native_id
          AND COALESCE(json_extract(next.payload_json, '$.promptDropped'), 0) = 0
          AND next.started_at >= c.compacted_at
          AND json_extract(next.payload_json, '$.tokenUsage.updatedAt') >= c.compacted_at
          AND json_type(next.payload_json, '$.tokenUsage.usedTokens') = 'integer'
        ORDER BY next.started_at, next.ordinal LIMIT 1
      )
    LEFT JOIN orchestration_v2_projection_run_attempts AS a ON a.attempt_id = t.run_attempt_id
    ORDER BY c.compacted_at DESC
  `)
    .all(threadId);
}
