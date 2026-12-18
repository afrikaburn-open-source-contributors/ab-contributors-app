"use client";

import Link from "next/link";
import type {
  CampRosterRow,
  DuplicateCandidate,
  RosterBioStatus,
} from "@quagga/core";
import { ROSTER_ROLE_LABEL } from "@quagga/core";
import { Badge } from "@quagga/ui/components/badge";
import {
  ResponsiveDataTable,
  type ResponsiveColumn,
} from "@quagga/ui/components/responsive-data-table";
import {
  NoteCountChip,
  PossibleDuplicateChip,
  type DismissDuplicateAction,
} from "@/components/member-records/roster-record-chips";
import {
  MemberArchiveButton,
  type MemberArchiveAction,
} from "./member-archive-button";

// The camp roster table (epic #55). NEEDS DESIGN REVIEW — built from existing
// components without a canvas frame.
//
// Renders ONLY the `CampRosterRow` it is handed: a list shape with no slot for
// a phone, an emergency contact, an ID number or a medical note. Medical notes
// live on a member's detail view, never here.

const BIO_LABEL: Record<RosterBioStatus, string> = {
  complete: "Complete",
  incomplete: "In progress",
  none: "Not started",
};

const BIO_VARIANT: Record<
  RosterBioStatus,
  "success" | "secondary" | "outline"
> = {
  complete: "success",
  incomplete: "secondary",
  none: "outline",
};

/** `2027-04-20` → `20 Apr`. The year is the edition's, so it is noise here. */
function shortDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

function yesNo(value: boolean | undefined): string {
  if (value === undefined) return "—";
  return value ? "Yes" : "No";
}

/** What member records adds to the rows (docs/specifications/16-member-notes-and-duplicate-hints.md, source
 * canvas frame R2), exactly as the server's `loadRosterMemberRecords` decided it for THIS
 * viewer: a null part is one the viewer may not see, and renders nothing. */
export interface RosterRecordsView {
  slug: string;
  /** userId → note COUNT (never text). Note people only. */
  noteCounts: Record<string, number> | null;
  /** userId → the similar-named member(s). Roster viewers only. */
  duplicates: Record<string, DuplicateCandidate[]> | null;
  dismiss: DismissDuplicateAction;
}

function nameColumn(
  records: RosterRecordsView | undefined,
): ResponsiveColumn<CampRosterRow> {
  return {
    id: "name",
    header: "Name",
    role: "title",
    cell: (row) => {
      const notes = records?.noteCounts?.[row.userId] ?? 0;
      const others = records?.duplicates?.[row.userId] ?? [];
      return (
        <span className="flex flex-col items-start gap-1">
          <span className="flex flex-col items-start gap-1 md:flex-row md:flex-wrap md:items-center md:gap-2">
            <Link
              href={`/burners/${row.userId}`}
              className="font-medium underline-offset-2 hover:underline"
            >
              {row.displayName}
            </Link>
            {notes > 0 && <NoteCountChip count={notes} />}
          </span>
          {records && others.length > 0 && (
            <PossibleDuplicateChip
              slug={records.slug}
              userId={row.userId}
              name={row.displayName}
              others={others}
              dismiss={records.dismiss}
            />
          )}
        </span>
      );
    },
  };
}

const COLUMNS: ResponsiveColumn<CampRosterRow>[] = [
  {
    id: "roles",
    header: "Roles",
    cell: (row) => (
      <span className="flex flex-wrap gap-1">
        <Badge
          variant={row.structuralRole === "member" ? "outline" : "default"}
        >
          {ROSTER_ROLE_LABEL[row.structuralRole]}
        </Badge>
        {row.projectRoles.map((r) => (
          <Badge key={r.id} variant="secondary">
            {r.name}
          </Badge>
        ))}
      </span>
    ),
  },
  {
    id: "bio",
    header: "Bio",
    role: "badge",
    cell: (row) => (
      <Badge variant={BIO_VARIANT[row.bioStatus]}>
        {BIO_LABEL[row.bioStatus]}
      </Badge>
    ),
  },
  {
    id: "arrival",
    header: "Arrival",
    cell: (row) => shortDate(row.logistics?.arrivalDate ?? null),
  },
  {
    id: "departure",
    header: "Departure",
    cell: (row) => shortDate(row.logistics?.departureDate ?? null),
  },
  {
    id: "build",
    header: "Build",
    cell: (row) => yesNo(row.logistics?.joiningBuild),
  },
  {
    id: "strike",
    header: "Strike",
    cell: (row) => yesNo(row.logistics?.joiningStrike),
  },
];

/** What the roster may offer on each row: membershipId → the ONE action this
 * viewer may take, as the server's @quagga/core predicate decided it (a row
 * absent from the map offers nothing). The actions re-decide on every call. */
export interface RosterRowActions {
  slug: string;
  byMembership: Record<string, "archive" | "restore">;
  archive: MemberArchiveAction;
  restore: MemberArchiveAction;
}

function actionsColumn(
  actions: RosterRowActions,
): ResponsiveColumn<CampRosterRow> {
  return {
    id: "actions",
    header: "Actions",
    role: "actions",
    hideHeader: true,
    align: "right",
    cell: (row) => {
      const mode = actions.byMembership[row.membershipId];
      if (!mode) return null;
      return (
        <MemberArchiveButton
          slug={actions.slug}
          membershipId={row.membershipId}
          displayName={row.displayName}
          mode={mode}
          action={mode === "archive" ? actions.archive : actions.restore}
        />
      );
    },
  };
}

/** The camp roster: one row per member, with the archive / restore action
 * and the member-records chips the server allowed this viewer. */
export function RosterTable({
  rows,
  actions,
  records,
  label = "Camp roster",
  former = false,
}: {
  rows: CampRosterRow[];
  actions?: RosterRowActions;
  records?: RosterRecordsView;
  label?: string;
  /** The "Former members" list: no bio is loaded for them (roster-store), so
   * the column would only ever say "Not started" — drop it. */
  former?: boolean;
}) {
  const all = [nameColumn(records), ...COLUMNS];
  const base = former ? all.filter((c) => c.id !== "bio") : all;
  const columns =
    actions && Object.keys(actions.byMembership).length > 0
      ? [...base, actionsColumn(actions)]
      : base;
  return (
    <ResponsiveDataTable
      columns={columns}
      data={rows}
      getRowKey={(row) => row.membershipId}
      mobileAriaLabel={label}
      caption={<span className="sr-only">{label}</span>}
    />
  );
}
