import {
  CaptainError,
  DuetTask,
  DuetTaskAsk,
  DuetTaskId,
  type CaptainId,
  type DuetTaskPlanInput,
  type DuetTasksResult,
  type DuetTaskUpdateInput,
  type EnvironmentId,
  isDuetTaskClosed,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as AssignmentChanges from "./CaptainAssignmentChanges.ts";
import { captainUnavailable } from "./CaptainStore.ts";

const LIVE_LIMIT = 200;
const CLOSED_FOR_DUET = 10;
const LIVE_CLOSED_DAYS = 3;
const SOLOS_PER_TASK = 5;

const decodeTask = Schema.decodeUnknownEffect(DuetTask);
const askSchema = Schema.fromJsonString(DuetTaskAsk);
const decodeAsk = Schema.decodeUnknownEffect(askSchema);
const encodeAsk = Schema.encodeEffect(askSchema);

const invalid = (message: string) => new CaptainError({ code: "invalid_request", message });
const notFound = (number: number) =>
  new CaptainError({ code: "not_found", message: `Task #${number} was not found.` });
export const duetTaskChanged = () =>
  new CaptainError({
    code: "conflict",
    message: "This task just changed. Check it and try again.",
  });

const numberList = (numbers: ReadonlyArray<number>) => numbers.map((n) => `#${n}`).join(", ");
const isLive = ({ state }: DuetTask["solos"][number]) =>
  state === "running" || state === "needs_you";
export const isDuetTaskReady = (task: DuetTask) =>
  task.status === "planned" && task.blockedBy.length === 0;

const BRIEFED_TASKS = 12;

const briefedTask = (task: DuetTask) => {
  const [solo] = task.solos;
  const live = task.solos.some(isLive);
  const facts = [
    task.ask !== null && `asked the user: ${task.ask.question}`,
    task.status === "waiting" && task.note !== null && `waits on ${task.note}`,
    task.status === "planned" &&
      (task.blockedBy.length === 0 ? "ready to start" : `after ${numberList(task.blockedBy)}`),
    live &&
      solo !== undefined &&
      `Solo ${solo.state === "needs_you" ? "waits on an answer" : "running"} (${solo.taskId})`,
    task.status === "working" &&
      !live &&
      (solo === undefined ? "no Solo started" : `Solo ${solo.state}, nothing running`),
  ].filter((fact) => fact !== false);
  return `- #${task.number} ${task.status}: ${task.title}${facts.length === 0 ? "" : `. ${facts.join("; ")}`}`;
};

/** The Duet's open tasks as its briefing shows them, so they survive compaction and a new conversation. */
export const formatDuetTasks = (tasks: ReadonlyArray<DuetTask>) => {
  const open = tasks.filter((task) => !isDuetTaskClosed(task));
  if (open.length === 0) {
    return "Tasks: none open. Work that outlives this turn gets one (duet_task_plan), so the user can see it.";
  }
  const more = open.length - BRIEFED_TASKS;
  return [
    "Open tasks. The user sees these: keep them true with duet_task_update. Start Solos with delegate_task duetTask.",
    ...open.slice(0, BRIEFED_TASKS).map(briefedTask),
    ...(more > 0 ? [`- ${more} more: duet_task_list`] : []),
  ].join("\n");
};

const soloState = (status: string, pendingRequest: number): DuetTask["solos"][number]["state"] => {
  if (pendingRequest === 1) return "needs_you";
  switch (status) {
    case "completed":
    case "failed":
      return status;
    case "cancelled":
    case "interrupted":
    case "rolled_back":
      return "stopped";
    default:
      return "running";
  }
};

type Filter =
  | { readonly kind: "captain"; readonly captainId: CaptainId }
  | { readonly kind: "live" }
  | { readonly kind: "id"; readonly taskId: DuetTaskId };

/**
 * The work a Duet has taken on, including work with no Solo yet. A row holds only what the Duet or
 * the user decided. Solo state always comes from the Solo, so a task cannot claim work that stopped.
 */
export const makeDuetTasks = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const invalidate = yield* AssignmentChanges.makeInvalidator(sql);
  const now = Effect.map(DateTime.now, DateTime.formatIso);

  const read = Effect.fnUntraced(function* (environmentId: EnvironmentId, filter: Filter) {
    const closedSince = DateTime.formatIso(
      DateTime.subtract(yield* DateTime.now, { days: LIVE_CLOSED_DAYS }),
    );
    const rows = yield* sql<Record<string, unknown> & { id: string; askJson: string | null }>`
      SELECT task_id AS id, captain_id AS captainId, number, title, detail, done_means AS doneMeans,
        status, note, ask_json AS askJson, created_by AS createdBy, revision,
        created_at AS createdAt, updated_at AS updatedAt, closed_at AS closedAt
      FROM duet_tasks
      WHERE ${
        filter.kind === "id"
          ? sql`task_id = ${filter.taskId}`
          : filter.kind === "live"
            ? sql`(closed_at IS NULL OR closed_at >= ${closedSince})`
            : sql`captain_id = ${filter.captainId} AND (closed_at IS NULL OR task_id IN (
                SELECT task_id FROM duet_tasks
                WHERE captain_id = ${filter.captainId} AND closed_at IS NOT NULL
                ORDER BY closed_at DESC LIMIT ${CLOSED_FOR_DUET}
              ))`
      }
      ORDER BY closed_at IS NOT NULL, closed_at DESC, number
      LIMIT ${LIVE_LIMIT}
    `;
    if (rows.length === 0) return [];
    const ids = rows.map(({ id }) => id);
    const dependencies = yield* sql<{ taskId: string; number: number; status: string }>`
      SELECT link.task_id AS taskId, earlier.number, earlier.status
      FROM duet_task_dependencies link
      JOIN duet_tasks earlier ON earlier.task_id = link.after_task_id
      WHERE ${sql.in("link.task_id", ids)}
      ORDER BY earlier.number
    `;
    // A follow-up to a finished Solo is a new delegated task in the same thread, so the newest one
    // speaks for that Solo.
    const solos = yield* sql<{
      duetTaskId: string;
      taskId: string;
      threadId: string | null;
      environmentId: string;
      title: string;
      status: string;
      updatedAt: string;
      pendingRequest: number;
    }>`
      SELECT link.task_id AS duetTaskId, latest.subagent_id AS taskId,
        COALESCE(latest.child_thread_id, json_extract(latest.payload_json, '$.remoteChild.threadId')) AS threadId,
        COALESCE(json_extract(latest.payload_json, '$.remoteChild.environmentId'), ${environmentId}) AS environmentId,
        COALESCE(json_extract(latest.payload_json, '$.title'), 'Solo') AS title,
        latest.status, latest.updated_at AS updatedAt,
        latest.child_thread_id IS NOT NULL AND EXISTS (
          SELECT 1 FROM orchestration_v2_projection_runtime_requests request
          WHERE request.thread_id = latest.child_thread_id AND request.status = 'pending'
            AND request.kind NOT IN ('auth_refresh', 'dynamic_tool_call')
        ) AS pendingRequest
      FROM duet_task_solos link
      JOIN orchestration_v2_projection_subagents linked ON linked.subagent_id = link.subagent_id
      JOIN orchestration_v2_projection_subagents latest ON latest.subagent_id = COALESCE((
        SELECT follow.subagent_id FROM orchestration_v2_projection_subagents follow
        WHERE follow.thread_id = linked.thread_id AND follow.child_thread_id = linked.child_thread_id
        ORDER BY follow.started_at DESC, follow.subagent_id DESC LIMIT 1
      ), linked.subagent_id)
      WHERE ${sql.in("link.task_id", ids)}
      GROUP BY link.task_id, latest.subagent_id
      ORDER BY latest.updated_at DESC, latest.subagent_id
    `;
    const dependenciesByTask = Map.groupBy(dependencies, ({ taskId }) => taskId);
    const solosByTask = Map.groupBy(solos, ({ duetTaskId }) => duetTaskId);
    return yield* Effect.forEach(
      rows,
      Effect.fnUntraced(function* ({ askJson, ...row }) {
        const after = dependenciesByTask.get(row.id) ?? [];
        return yield* decodeTask({
          ...row,
          ask: askJson === null ? null : yield* decodeAsk(askJson),
          after: after.map(({ number }) => number),
          blockedBy: after.flatMap(({ number, status }) => (status === "done" ? [] : [number])),
          solos: (solosByTask.get(row.id) ?? [])
            .slice(0, SOLOS_PER_TASK)
            .map(({ duetTaskId: _duetTaskId, status, pendingRequest, ...solo }) => ({
              ...solo,
              state: soloState(status, pendingRequest),
            })),
        });
      }),
    );
  });

  const listForDuet = Effect.fn("DuetTasks.listForDuet")(
    function* (environmentId: EnvironmentId, captainId: CaptainId) {
      const tasks = yield* read(environmentId, { kind: "captain", captainId });
      return {
        tasks,
        ready: tasks.filter(isDuetTaskReady).map(({ number }) => number),
      } satisfies DuetTasksResult;
    },
    Effect.catchTags({ SqlError: captainUnavailable, SchemaError: captainUnavailable }),
  );

  const listLive = Effect.fn("DuetTasks.listLive")(
    (environmentId: EnvironmentId) => read(environmentId, { kind: "live" }),
    Effect.catchTags({ SqlError: captainUnavailable, SchemaError: captainUnavailable }),
  );

  const find = Effect.fn("DuetTasks.find")(
    function* (environmentId: EnvironmentId, captainId: CaptainId, taskId: DuetTaskId) {
      const [task] = yield* read(environmentId, { kind: "id", taskId });
      if (task === undefined || task.captainId !== captainId) {
        return yield* new CaptainError({ code: "not_found", message: "This task was not found." });
      }
      return task;
    },
    Effect.catchTags({ SqlError: captainUnavailable, SchemaError: captainUnavailable }),
  );

  const byNumber = Effect.fn("DuetTasks.byNumber")(
    function* (environmentId: EnvironmentId, captainId: CaptainId, number: number) {
      const [row] = yield* sql<{ id: string; closedBy: string | null }>`
      SELECT task_id AS id, closed_by AS closedBy FROM duet_tasks
      WHERE captain_id = ${captainId} AND number = ${number}
    `;
      if (row === undefined) return yield* notFound(number);
      const [task] = yield* read(environmentId, { kind: "id", taskId: DuetTaskId.make(row.id) });
      if (task === undefined) return yield* notFound(number);
      return { task, closedBy: row.closedBy };
    },
    Effect.catchTags({ SqlError: captainUnavailable, SchemaError: captainUnavailable }),
  );

  const insert = Effect.fnUntraced(function* (input: {
    readonly taskId: string;
    readonly captainId: CaptainId;
    readonly createdBy: DuetTask["createdBy"];
    readonly title: string;
    readonly detail?: string | undefined;
    readonly doneMeans?: string | undefined;
  }) {
    const at = yield* now;
    yield* sql`
      INSERT INTO duet_tasks (task_id, captain_id, number, title, detail, done_means, status,
        created_by, revision, created_at, updated_at)
      SELECT ${input.taskId}, ${input.captainId}, COALESCE(MAX(number), 0) + 1, ${input.title},
        ${input.detail ?? null}, ${input.doneMeans ?? null}, 'planned', ${input.createdBy}, 1, ${at}, ${at}
      FROM duet_tasks WHERE captain_id = ${input.captainId}
      ON CONFLICT (task_id) DO NOTHING
    `;
  });

  const setAfter = Effect.fnUntraced(function* (
    captainId: CaptainId,
    taskId: string,
    after: ReadonlyArray<string>,
    keys: ReadonlyMap<string, string> = new Map(),
  ) {
    yield* sql`DELETE FROM duet_task_dependencies WHERE task_id = ${taskId}`;
    for (const reference of new Set(after)) {
      const number = /^#?(\d+)$/u.exec(reference)?.[1];
      const known = keys.get(reference);
      const [earlier] =
        known !== undefined
          ? [{ id: known }]
          : number === undefined
            ? []
            : yield* sql<{ id: string }>`
                SELECT task_id AS id FROM duet_tasks
                WHERE captain_id = ${captainId} AND number = ${Number(number)}
              `;
      if (earlier === undefined) {
        return yield* invalid(
          `No task matches "${reference}" in after. Use a task number or a key from this call.`,
        );
      }
      yield* sql`
        INSERT INTO duet_task_dependencies (task_id, after_task_id) VALUES (${taskId}, ${earlier.id})
        ON CONFLICT DO NOTHING
      `;
    }
    const [cycle] = yield* sql`
      WITH RECURSIVE earlier (task_id) AS (
        SELECT after_task_id FROM duet_task_dependencies WHERE task_id = ${taskId}
        UNION
        SELECT link.after_task_id FROM duet_task_dependencies link
        JOIN earlier ON earlier.task_id = link.task_id
      )
      SELECT 1 FROM earlier WHERE task_id = ${taskId} LIMIT 1
    `;
    if (cycle !== undefined) return yield* invalid("These tasks would wait on each other.");
  });

  /** Adds a whole plan or nothing, so a bad reference cannot leave half of it behind. */
  const plan = Effect.fn("DuetTasks.plan")(
    function* (environmentId: EnvironmentId, captainId: CaptainId, { tasks }: DuetTaskPlanInput) {
      yield* sql.withTransaction(
        Effect.gen(function* () {
          const keys = new Map<string, string>();
          const drafts = yield* Effect.forEach(tasks, (draft) =>
            Effect.map(
              sql<{ taskId: string }>`SELECT lower(hex(randomblob(16))) AS taskId`,
              ([row]) => ({ draft, taskId: row!.taskId }),
            ),
          );
          for (const { draft, taskId } of drafts) {
            if (draft.key === undefined) continue;
            if (keys.has(draft.key)) return yield* invalid(`Two tasks use the key "${draft.key}".`);
            keys.set(draft.key, taskId);
          }
          for (const { draft, taskId } of drafts) {
            yield* insert({ ...draft, taskId, captainId, createdBy: "duet" });
          }
          for (const { draft, taskId } of drafts) {
            if (draft.after !== undefined) yield* setAfter(captainId, taskId, draft.after, keys);
          }
          yield* invalidate;
        }),
      );
      return yield* listForDuet(environmentId, captainId);
    },
    Effect.catchTags({ SqlError: captainUnavailable }),
  );

  const create = Effect.fn("DuetTasks.create")(
    function* (
      environmentId: EnvironmentId,
      input: {
        readonly taskId: DuetTaskId;
        readonly captainId: CaptainId;
        readonly title: string;
        readonly detail?: string | undefined;
      },
    ) {
      yield* sql.withTransaction(
        insert({ ...input, createdBy: "user" }).pipe(Effect.andThen(invalidate)),
      );
      return yield* find(environmentId, input.captainId, input.taskId);
    },
    Effect.catchTags({ SqlError: captainUnavailable }),
  );

  /** Writes a decision unless someone changed the task since `revision`. */
  const write = Effect.fnUntraced(function* (
    task: DuetTask,
    next: Pick<DuetTask, "status" | "note" | "ask">,
    by: "user" | "duet",
  ) {
    const at = yield* now;
    const closed = isDuetTaskClosed(next);
    const ask = next.ask === null ? null : yield* encodeAsk(next.ask);
    const [row] = yield* sql`
      UPDATE duet_tasks SET status = ${next.status}, note = ${next.note}, ask_json = ${ask},
        closed_at = ${closed ? (task.closedAt ?? at) : null}, closed_by = ${closed ? by : null},
        revision = revision + 1, updated_at = ${at}
      WHERE task_id = ${task.id} AND revision = ${task.revision}
      RETURNING task_id
    `;
    if (row === undefined) return yield* duetTaskChanged();
    yield* invalidate;
  });

  /** The user's own decision on the revision they were looking at. */
  const decide = Effect.fn("DuetTasks.decide")(
    function* (
      environmentId: EnvironmentId,
      task: DuetTask,
      next: Pick<DuetTask, "status" | "note" | "ask">,
    ) {
      if (isDuetTaskClosed(next)) yield* assertNoLiveSolo(task);
      yield* sql.withTransaction(write(task, next, "user"));
      return yield* find(environmentId, task.captainId, task.id);
    },
    Effect.catchTags({ SqlError: captainUnavailable, SchemaError: captainUnavailable }),
  );

  const assertNoLiveSolo = (task: DuetTask) => {
    const live = task.solos.find(isLive);
    return live === undefined
      ? Effect.void
      : Effect.fail(
          invalid(
            `Task #${task.number} still has a Solo at work (${live.title}, ${live.taskId}). Wait for it or stop it first.`,
          ),
        );
  };

  const update = Effect.fn("DuetTasks.update")(
    function* (environmentId: EnvironmentId, captainId: CaptainId, input: DuetTaskUpdateInput) {
      yield* sql.withTransaction(
        Effect.gen(function* () {
          const { task, closedBy } = yield* byNumber(environmentId, captainId, input.number);
          const status = input.status ?? (input.ask === undefined ? task.status : "needs_you");
          if (isDuetTaskClosed(task) && closedBy === "user") {
            return yield* invalid(`The user closed task #${task.number}. Ask before reopening it.`);
          }
          if (isDuetTaskClosed(task) && input.status === undefined) {
            return yield* invalid(`Task #${task.number} is closed. Set status to reopen it.`);
          }
          if (input.ask !== undefined && status !== "needs_you") {
            return yield* invalid("ask goes with status needs_you.");
          }
          const { ask: requested } = input;
          if (
            requested?.recommended !== undefined &&
            !requested.options?.includes(requested.recommended)
          ) {
            return yield* invalid("recommended must be one of the options.");
          }
          const ask = status === "needs_you" ? (requested ?? task.ask) : null;
          if (status === "needs_you" && ask === null) {
            return yield* invalid("Pass ask with the question for the user.");
          }
          if (status === "waiting" && input.note === undefined && task.status !== "waiting") {
            return yield* invalid("Pass note with what this task waits on.");
          }
          if (input.after !== undefined) yield* setAfter(captainId, task.id, input.after);
          if (
            input.title !== undefined ||
            input.detail !== undefined ||
            input.doneMeans !== undefined
          ) {
            yield* sql`
            UPDATE duet_tasks SET title = ${input.title ?? task.title},
              detail = ${input.detail ?? task.detail}, done_means = ${input.doneMeans ?? task.doneMeans}
            WHERE task_id = ${task.id}
          `;
          }
          const current =
            input.after === undefined
              ? task
              : (yield* byNumber(environmentId, captainId, input.number)).task;
          if (status === "working" && current.blockedBy.length > 0) {
            return yield* invalid(
              `Task #${task.number} waits on ${numberList(current.blockedBy)}. Finish that first or change after.`,
            );
          }
          if (isDuetTaskClosed({ status })) yield* assertNoLiveSolo(task);
          yield* write(
            task,
            { status, ask, note: input.note ?? (status === task.status ? task.note : null) },
            "duet",
          );
        }),
      );
      return yield* listForDuet(environmentId, captainId);
    },
    Effect.catchTags({ SqlError: captainUnavailable, SchemaError: captainUnavailable }),
  );

  /** Checks that a Solo may start for this task, before anything is launched. */
  const forDelegation = Effect.fn("DuetTasks.forDelegation")(function* (
    environmentId: EnvironmentId,
    captainId: CaptainId,
    number: number,
  ) {
    const { task } = yield* byNumber(environmentId, captainId, number);
    if (isDuetTaskClosed(task)) {
      return yield* invalid(`Task #${number} is closed. Reopen it or use another task.`);
    }
    if (task.blockedBy.length > 0) {
      return yield* invalid(
        `Task #${number} waits on ${numberList(task.blockedBy)}. No Solo was started.`,
      );
    }
    return task;
  });

  const linkSolo = Effect.fn("DuetTasks.linkSolo")(
    function* (taskId: DuetTaskId, subagentId: string) {
      const at = yield* now;
      yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`
          INSERT INTO duet_task_solos (task_id, subagent_id, linked_at)
          VALUES (${taskId}, ${subagentId}, ${at}) ON CONFLICT DO NOTHING
        `;
          // An open question stays with the user while a Solo gets on with the rest.
          yield* sql`
          UPDATE duet_tasks SET status = 'working', note = NULL, revision = revision + 1, updated_at = ${at}
          WHERE task_id = ${taskId} AND status IN ('planned', 'waiting')
        `;
          yield* invalidate;
        }),
      );
    },
    Effect.catchTags({ SqlError: captainUnavailable }),
  );

  return { listForDuet, listLive, find, plan, create, decide, update, forDelegation, linkSolo };
});
