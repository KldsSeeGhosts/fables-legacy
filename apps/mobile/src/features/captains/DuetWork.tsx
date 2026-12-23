import {
  duetWorkSections,
  type CaptainAssignmentCard,
} from "@t3tools/client-runtime/state/captains";
import type { Captain, ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { DuetJobSoloRow } from "./DuetJob";
import { ProfileCard, ProfileRow, Section } from "./DuetProfileRows";
import { useCaptainAssignments } from "./useCaptainsDirectory";

const PAGE_SIZE = 8;

export function DuetWork({
  parent,
  captain,
  available,
}: {
  parent: ScopedThreadRef;
  captain: Captain;
  available: boolean;
}) {
  const gt = useGT();
  const assignments = useCaptainAssignments(available);
  if (!available || assignments === null) {
    return (
      <Text className="py-4 text-sm text-foreground-muted">{gt`Live work is unavailable.`}</Text>
    );
  }
  const rows = assignments.byEnvironment.get(parent.environmentId)?.get(captain.id) ?? [];
  const sections = duetWorkSections(rows, captain);
  return (
    <>
      {assignments.partial.size > 0 ? (
        <Text className="py-2 text-sm text-foreground-muted">
          {gt`Some pending work may not be shown here.`}
        </Text>
      ) : null}
      {Object.values(sections).every((section) => section.length === 0) ? (
        <Text className="py-4 text-sm text-foreground-muted">{gt`No delegated work yet.`}</Text>
      ) : null}
      <WorkSection title={gt`Needs you`} rows={sections.needsYou} all={rows} parent={parent} />
      <WorkSection title={gt`Working`} rows={sections.working} all={rows} parent={parent} />
      <WorkSection title={gt`Ready to review`} rows={sections.review} all={rows} parent={parent} />
      <WorkSection title={gt`Other open work`} rows={sections.blocked} all={rows} parent={parent} />
      <WorkSection title={gt`Recent`} rows={sections.recent} all={rows} parent={parent} />
    </>
  );
}

function WorkSection({
  title,
  rows,
  all,
  parent,
}: {
  title: string;
  rows: ReadonlyArray<CaptainAssignmentCard>;
  all: ReadonlyArray<CaptainAssignmentCard>;
  parent: ScopedThreadRef;
}) {
  const gt = useGT();
  const [limit, setLimit] = useState(PAGE_SIZE);
  if (rows.length === 0) return null;
  return (
    <Section title={title} detail={String(rows.length)}>
      <ProfileCard>
        {rows.slice(0, limit).map((row) => {
          if (row.sourceThreadId === null) return null;
          const uniqueThread = !all.some(
            (other) =>
              other.cardKey !== row.cardKey &&
              other.environmentId === row.environmentId &&
              other.threadId === row.threadId,
          );
          return (
            <View key={row.cardKey} className="px-3 py-2">
              <DuetJobSoloRow
                row={row}
                // A reused thread's pull requests may belong to another task.
                includeThreadPullRequests={uniqueThread}
                parent={{ ...parent, threadId: row.sourceThreadId }}
                uniqueThread={uniqueThread}
              />
            </View>
          );
        })}
        {limit < rows.length ? (
          <ProfileRow
            icon="ellipsis"
            label={gt`Show more`}
            quiet
            separated
            onPress={() => setLimit(limit + PAGE_SIZE)}
          />
        ) : null}
      </ProfileCard>
    </Section>
  );
}
