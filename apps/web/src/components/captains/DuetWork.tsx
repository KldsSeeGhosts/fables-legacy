import {
  duetWorkSections,
  type CaptainAssignmentCard,
} from "@t3tools/client-runtime/state/captains";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { openSoloHistory } from "../chat/threadDetailsTab";
import { Button } from "../ui/button";
import { useCaptainAssignments } from "./captainsDirectory";
import { SoloResult, SoloRow } from "./SoloJobs";
import { SoloRequestStrip } from "./SoloRequestStrip";
import { useCaptain } from "./useCaptain";

const PAGE_SIZE = 8;

export function DuetWork({ parent }: { parent: ScopedThreadRef }) {
  const gt = useGT();
  const captain = useCaptain(parent);
  const assignments = useCaptainAssignments(captain !== undefined);
  const rows = captain
    ? (assignments?.byEnvironment.get(parent.environmentId)?.get(captain.id) ?? [])
    : [];
  const sections = captain ? duetWorkSections(rows, captain) : null;
  return (
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 pt-1 pb-5">
      {sections === null || assignments === null ? (
        <p className="px-2 text-meta text-muted-foreground">
          <T>Live work is unavailable.</T>
        </p>
      ) : (
        <>
          {assignments.partial.size > 0 ? (
            <p className="px-2 text-meta text-muted-foreground">
              <T>Some pending work may not be shown here.</T>
            </p>
          ) : null}
          {Object.values(sections).every((rows) => rows.length === 0) ? (
            <p className="px-2 text-meta text-muted-foreground">
              <T>No delegated work yet.</T>
            </p>
          ) : null}
          <WorkSection
            title={gt`Needs you`}
            rows={sections.needsYou}
            all={rows}
            parent={parent}
            decisions
          />
          <WorkSection title={gt`Working`} rows={sections.working} all={rows} parent={parent} />
          <WorkSection
            title={gt`Ready to review`}
            rows={sections.review}
            all={rows}
            parent={parent}
            review
          />
          <WorkSection
            title={gt`Other open work`}
            rows={sections.blocked}
            all={rows}
            parent={parent}
          />
          <WorkSection title={gt`Recent`} rows={sections.recent} all={rows} parent={parent} />
        </>
      )}
      <Button variant="ghost" size="sm" onClick={() => openSoloHistory(parent)}>
        <T>Solo history</T>
      </Button>
    </div>
  );
}

function WorkSection({
  title,
  rows,
  all,
  parent,
  decisions = false,
  review = false,
}: {
  title: string;
  rows: ReadonlyArray<CaptainAssignmentCard>;
  all: ReadonlyArray<CaptainAssignmentCard>;
  parent: ScopedThreadRef;
  decisions?: boolean;
  review?: boolean;
}) {
  const [limit, setLimit] = useState(PAGE_SIZE);
  if (rows.length === 0) return null;
  const ownsThread = (row: CaptainAssignmentCard) =>
    !all.some(
      (other) =>
        other.cardKey !== row.cardKey &&
        other.environmentId === row.environmentId &&
        other.threadId === row.threadId,
    );

  return (
    <section aria-label={title} className="space-y-1.5">
      <h3 className="px-2 text-meta text-muted-foreground">
        {title} <span className="tabular-nums">{rows.length}</span>
      </h3>
      <div className="divide-y divide-(--duet-hairline) overflow-hidden rounded-xl border border-(--duet-hairline) bg-(--duet-card)">
        {rows.slice(0, limit).map((row) => (
          <div key={row.cardKey}>
            <SoloRow row={row} parent={parent} agent={undefined} />
            {decisions && row.sourceThreadId !== null && row.threadId !== null ? (
              <div className="px-2">
                <SoloRequestStrip
                  parent={{ environmentId: parent.environmentId, threadId: row.sourceThreadId }}
                  captainId={row.captainId}
                  inline
                  duet
                  focusReady={false}
                  belongs={(target, runId) =>
                    target.environmentId === row.environmentId &&
                    target.threadId === row.threadId &&
                    (runId === row.runId || (runId === null && ownsThread(row)))
                  }
                />
              </div>
            ) : null}
            {review ? (
              <div className="px-3 pb-2 text-meta">
                <SoloResult
                  row={row}
                  parent={parent}
                  showTitle={false}
                  includeThreadPullRequests={ownsThread(row)}
                />
              </div>
            ) : null}
          </div>
        ))}
      </div>
      {limit < rows.length ? (
        <Button variant="ghost" size="sm" onClick={() => setLimit(limit + PAGE_SIZE)}>
          <T>Show more</T>
        </Button>
      ) : null}
    </section>
  );
}
