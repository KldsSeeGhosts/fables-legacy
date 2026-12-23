# Maintenance, power, and diagnostics

Control how aggressively T3 Code runs background checks, keep your computer awake while agents work, inspect server health, and analyze local trace files.

## Background activity and power

Configure under **Settings → Maintenance** (per environment):

- **Background activity**: Choose **Balanced**, **Performance**, or **Battery saver**—or expand **Advanced** to customize pausing on host lock / low-power / battery, **Git fetch interval**, and provider health check intervals.
- **Keep awake while agents work**: Prevents the host OS from sleeping while an agent turn is running, or while a pull request watch waits on running checks to resume its thread.
- **Continue threads after restarts**: Automatically resumes supported active threads after an update, crash, or reboot ([details](./updating.md#continue-threads-after-restarts)).
- **Provider update checks**: Enables checking for newer provider CLIs and updated model catalogs.
- **Artifacts and logs / Delete now**: Manage disk cleanup ([Storage cleanup](./project-settings.md#storage-cleanup)) and database compaction ([Reclaim database space](./background-service.md#reclaim-database-space)).

## Diagnostics view

Open **Settings → Maintenance → Diagnostics** (select an environment) to inspect:

- Live server logs and recent failures
- Trace spans and CPU/memory resource history
- Running child processes (with controls to signal or stop them)
- **OpenTelemetry export** (OTLP HTTP endpoints; see [Export diagnostics](./telemetry.md#export-diagnostics-to-your-own-opentelemetry-receiver))

On mobile, startup crashes from the last 7 days are recorded under **Settings → Diagnostics** for bug reports.

## Inspect local trace files (`t3 trace`)

Summarize latency, rates, interrupts, and failures from the server's rotated trace files directly from the host terminal:

```sh
t3 trace summary                    # Top 25 busiest spans
t3 trace summary --since 30m        # Spans ended in the last 30 minutes
t3 trace summary --since 2h --limit 50
```

Pass `--base-dir <path>` (or set `T3CODE_HOME`) for a non-default data directory.

## A compaction did not free as much context as expected

Record the engine and model, the before/after values on the **Context compacted** activity,
and the **Context window** after the first follow-up. These are different readings. In the Codex
adapter the immediate after-count comes from native reset telemetry (an estimate), not the next
model request or the compaction request's billable usage. Claude Code supplies its own
post-compaction count when available. The cached portion of input still occupies context.

From the repo, the read-only diagnostic below prints up to 12 rows for **one** thread. Pass the
app thread ID from its link and the host's database path. Do not post the database or raw logs.

```sh
node apps/server/scripts/compaction-counts.ts /path/to/statev2.sqlite "<thread-id>"
```

The output contains counts, engine labels and timestamps, not chat or tool text. The first
**recorded follow-up** may differ from an API sample inside the compaction turn, and it can be
unknown if the app cannot prove it's the same native session. To include outgoing text bytes by lane on new turns, start the server with
`T3CODE_TRACE_COMPACTION_COUNTS=1`. This is off by default and is not retroactive. Bytes from native history injection are separate from the inline
prompt. The output does not measure provider-retained summaries, native tool schemas, or media,
and is not a substitute for provider input-token telemetry.
