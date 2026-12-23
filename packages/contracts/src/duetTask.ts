import * as Schema from "effect/Schema";

import {
  EnvironmentId,
  IsoDateTime,
  NonNegativeInt,
  PositiveInt,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { CaptainId } from "./captainIdentity.ts";
import { OrchestrationV2CreationSource } from "./orchestrationV2.ts";

export const DuetTaskId = TrimmedNonEmptyString.check(Schema.isMaxLength(128)).pipe(
  Schema.brand("DuetTaskId"),
);
export type DuetTaskId = typeof DuetTaskId.Type;

/** What the Duet or the user decided. Whether a Solo is running is read from the Solo, never stored. */
export const DuetTaskStatus = Schema.Literals([
  "planned",
  "working",
  "waiting",
  "needs_you",
  "done",
  "cancelled",
]);
export type DuetTaskStatus = typeof DuetTaskStatus.Type;

const DuetTaskTitle = TrimmedNonEmptyString.check(Schema.isMaxLength(200));
const DuetTaskDetail = TrimmedNonEmptyString.check(Schema.isMaxLength(8_000));
const DuetTaskDoneMeans = TrimmedNonEmptyString.check(Schema.isMaxLength(1_000));
const DuetTaskNote = TrimmedNonEmptyString.check(Schema.isMaxLength(500));
const DuetTaskAnswer = TrimmedNonEmptyString.check(Schema.isMaxLength(4_000));

export const DuetTaskAsk = Schema.Struct({
  question: TrimmedNonEmptyString.check(Schema.isMaxLength(280)),
  options: Schema.optionalKey(
    Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(80))).check(Schema.isMaxLength(5)),
  ),
  /** One of `options`. */
  recommended: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(80))),
});
export type DuetTaskAsk = typeof DuetTaskAsk.Type;

export const DuetTaskSoloState = Schema.Literals([
  "running",
  "needs_you",
  "completed",
  "failed",
  "stopped",
]);
export type DuetTaskSoloState = typeof DuetTaskSoloState.Type;

export const DuetTaskSolo = Schema.Struct({
  /** The delegated task id that `task_status` takes. */
  taskId: Schema.String,
  threadId: Schema.NullOr(ThreadId),
  environmentId: EnvironmentId,
  title: Schema.String,
  state: DuetTaskSoloState,
  updatedAt: IsoDateTime,
});
export type DuetTaskSolo = typeof DuetTaskSolo.Type;

export const DuetTask = Schema.Struct({
  id: DuetTaskId,
  captainId: CaptainId,
  /** Counts up per Duet, so people and agents can say "#3". */
  number: PositiveInt,
  title: DuetTaskTitle,
  detail: Schema.NullOr(DuetTaskDetail),
  doneMeans: Schema.NullOr(DuetTaskDoneMeans),
  status: DuetTaskStatus,
  /** What it waits on, the outcome or the reason it was cancelled. */
  note: Schema.NullOr(DuetTaskNote),
  ask: Schema.NullOr(DuetTaskAsk),
  after: Schema.Array(PositiveInt),
  /** The numbers in `after` that are not done yet. */
  blockedBy: Schema.Array(PositiveInt),
  /** Newest first, one entry per Solo conversation. */
  solos: Schema.Array(DuetTaskSolo),
  createdBy: Schema.Literals(["user", "duet"]),
  revision: NonNegativeInt,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  closedAt: Schema.NullOr(IsoDateTime),
});
export type DuetTask = typeof DuetTask.Type;

export const isDuetTaskClosed = ({ status }: Pick<DuetTask, "status">) =>
  status === "done" || status === "cancelled";

const DuetTaskRevision = { taskId: DuetTaskId, revision: NonNegativeInt };

/** A change the user makes. The Duet hears about `answer`, and about `create` and `start` when it should begin. */
export const DuetTaskChangeInput = Schema.Struct({
  captainId: CaptainId,
  creationSource: Schema.optionalKey(OrchestrationV2CreationSource),
  change: Schema.Union([
    Schema.Struct({
      kind: Schema.Literal("create"),
      taskId: DuetTaskId,
      title: DuetTaskTitle,
      detail: Schema.optionalKey(DuetTaskDetail),
      start: Schema.Boolean,
    }),
    Schema.Struct({ kind: Schema.Literal("start"), ...DuetTaskRevision }),
    Schema.Struct({
      kind: Schema.Literal("answer"),
      ...DuetTaskRevision,
      answer: DuetTaskAnswer,
    }),
    Schema.Struct({
      kind: Schema.Literal("close"),
      ...DuetTaskRevision,
      outcome: Schema.Literals(["done", "cancelled"]),
    }),
    Schema.Struct({ kind: Schema.Literal("reopen"), ...DuetTaskRevision }),
  ]),
});
export type DuetTaskChangeInput = typeof DuetTaskChangeInput.Type;

const DuetTaskAfter = Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(40))).check(
  Schema.isMaxLength(20),
);

export const DuetTaskPlanInput = Schema.Struct({
  tasks: Schema.Array(
    Schema.Struct({
      key: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(40))),
      title: DuetTaskTitle.annotate({ description: "The outcome in plain words." }),
      detail: Schema.optionalKey(DuetTaskDetail),
      doneMeans: Schema.optionalKey(
        DuetTaskDoneMeans.annotate({ description: "The check that proves it is done." }),
      ),
      after: Schema.optionalKey(
        DuetTaskAfter.annotate({
          description: "Task numbers, or keys from this call, that must be done first.",
        }),
      ),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(20)),
});
export type DuetTaskPlanInput = typeof DuetTaskPlanInput.Type;

export const DuetTaskUpdateInput = Schema.Struct({
  number: PositiveInt,
  status: Schema.optionalKey(DuetTaskStatus),
  note: Schema.optionalKey(
    DuetTaskNote.annotate({
      description: "What it waits on, the outcome, or why it was cancelled.",
    }),
  ),
  ask: Schema.optionalKey(
    DuetTaskAsk.annotate({
      description: "One decision for the user. Sets needs_you. The answer arrives as a message.",
    }),
  ),
  title: Schema.optionalKey(DuetTaskTitle),
  detail: Schema.optionalKey(DuetTaskDetail),
  doneMeans: Schema.optionalKey(DuetTaskDoneMeans),
  after: Schema.optionalKey(
    DuetTaskAfter.annotate({ description: "Replaces the task numbers that must be done first." }),
  ),
});
export type DuetTaskUpdateInput = typeof DuetTaskUpdateInput.Type;

export const DuetTasksResult = Schema.Struct({
  tasks: Schema.Array(DuetTask),
  /** Planned tasks that can start now. */
  ready: Schema.Array(PositiveInt),
});
export type DuetTasksResult = typeof DuetTasksResult.Type;
