import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import {
  BarChart3,
  Boxes,
  Droplets,
  MapPin,
  FileCheck2,
  Megaphone,
  CheckCircle2,
  ClipboardList,
  ListChecks,
  UserCog,
  Users,
} from "lucide-react";
import type {
  GroupKind,
  MembershipRole,
  RegistrationStatus,
} from "@quagga/types";
import { Badge } from "@quagga/ui/components/badge";
import { Button } from "@quagga/ui/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@quagga/ui/components/card";
import { DisabledHintTile } from "@quagga/ui/components/disabled-hint-tile";
import { PinnedBulletinBanner } from "@quagga/ui/components/pinned-bulletin-banner";
import { getAuthenticatedUser } from "@/lib/auth";
import { getCurrentCampUser, enforceGate } from "@/lib/session";
import { isDatabaseConfigured } from "@/lib/config";
import { getActiveEdition } from "@/lib/edition";
import { getCampBySlug } from "@/lib/groups-store";
import { getPinnedBulletinsForCurrentUser } from "@/lib/bulletins";
import { listInvites } from "@/lib/invites-store";
import {
  listRoles,
  getRoleAssignments,
  getOfficerStatus,
  getMemberPermissions,
  pendingOfficerConsents,
} from "@/lib/roles-store";
import {
  canManageShifts,
  canManageWorkAccessPasses,
  canViewCampPlacement,
  canViewCampRoster,
  canViewCampStats,
  CAMP_STATS_GROUP_KINDS,
  emptyMemberLogistics,
  hasProjectPermission,
  logisticsWindow,
  projectQuestionnairesPath,
  wapOwnPassLine,
} from "@quagga/core";
import { getOwnLogistics } from "@/lib/roster-store";
import { loadMemberParticipation } from "@/lib/camp-stats-store";
import { ParticipationSummary } from "@/components/stats/participation-summary";
import { getShiftTileSummary } from "@/lib/shifts-store";
import { ShiftsTile } from "@/components/shifts/shifts-tile";
import { getOwnWapPass, getWapTileSummary } from "@/lib/wap-store";
import { OwnPassLine, PassesTile } from "@/components/passes/passes-tile";
import { getMoneyTileSummary, loadMoneyAccess } from "@/lib/camp-money-store";
import { MoneyTile } from "@/components/money/money-tile";
import { loadCampLayout, loadLayoutAccess } from "@/lib/camp-layout-store";
import { layoutTileView } from "@/lib/layout-view";
import { LayoutTile } from "@/components/layout-view/layout-tile";
import { GasFuelTile } from "@/components/gas-fuel/gas-fuel-tile";
import {
  getGasFuelTileSummary,
  loadGasFuelAccess,
} from "@/lib/gas-fuel-store";
import {
  getNextCampMeeting,
  loadMeetingsAccess,
} from "@/lib/camp-meetings-store";
import { MeetingsTile } from "@/components/meetings/meetings-tile";
import { TeamsTile } from "@/components/teams/teams-tile";
import { listCampTeams } from "@/lib/camp-teams-store";
import { MyLogisticsCard } from "@/components/roster/my-logistics-card";
import { listPendingQuestionnaires } from "@/lib/questionnaire-store";
import { PreviewNotice } from "@/components/preview-notice";
import { CampInvites } from "@/components/camp-invites";
import { CampMembers } from "@/components/camp-members";
import { OfficerConsentBanner } from "@/components/roles/officer-consent-banner";
import { PendingQuestionnaires } from "@/components/questionnaire/pending-questionnaires";
import { LeaveCampButton } from "@/components/leave-camp-button";
import { MemberRefCode } from "@/components/member-ref-code";
import { CampPlacementCard } from "@/components/camp-placement";
import { getCampPlacement } from "@/lib/registration-store";
import {
  createInviteAction,
  leaveCampAction,
  revokeInviteAction,
  setMemberRolesAction,
  respondToOfficerAction,
} from "./actions";
import { saveMyLogisticsAction } from "./logistics-actions";

export const dynamic = "force-dynamic";

const KIND_LABEL: Record<GroupKind, string> = {
  org: "AfrikaBurn",
  theme_camp: "Theme camp",
  artwork: "Artwork",
  mutant_vehicle: "Mutant vehicle",
};

// `god` renders as "System manager": the stored enum value stays `god` on
// purpose (@quagga/types roles.ts), and this is the label layer.
const ROLE_LABEL: Record<MembershipRole, string> = {
  god: "System manager",
  org_staff: "Org staff",
  engineer: "Engineer",
  lead: "Lead",
  admin: "Co-lead",
  member: "Member",
};

const STATUS_LABEL: Record<RegistrationStatus, string> = {
  draft: "Draft",
  submitted: "Submitted",
  under_review: "Under review",
  changes_requested: "Changes requested",
  approved: "Approved",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
};

/** A camp's home page, with its registration status and layout tile. */
export default async function CampPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;

  if (!isDatabaseConfigured()) {
    return <PreviewNotice feature="Camp dashboards" />;
  }

  const authUser = await getAuthenticatedUser();
  // The edition does not depend on who is asking, so it goes out alongside the
  // camp-user upsert rather than after it.
  const [campUser, edition] = await Promise.all([
    authUser ? getCurrentCampUser() : null,
    getActiveEdition(),
  ]);
  if (!edition) {
    return <PreviewNotice feature="Camp dashboards" />;
  }

  const camp = await getCampBySlug(slug, edition.id, campUser?.id ?? null);
  if (!camp) notFound();

  // Free (unregistered) camps are members-only.
  if (!camp.registered && !camp.viewerRole) {
    if (!authUser) redirect("/auth/sign-in");
    notFound();
  }

  // Signed-in members are subject to the hard gate — a pending blocking action
  // (Burner Bio or a required questionnaire) sends them to fill it first.
  if (campUser) await enforceGate(campUser.id);

  const isAdmin = camp.viewerRole === "lead" || camp.viewerRole === "admin";
  const isMember = camp.viewerRole !== null;
  // One answer for the Shifts tile's summary AND its label, from the same
  // source: a separate permissions read can come back null for a lead.
  const viewerManagesShifts =
    isMember &&
    canManageShifts({
      structuralRole: camp.viewerRole!,
      rolePermissions: [],
    });
  // Work Access Passes (feature-source epic #53): the tile is for the project's leads and
  // co-leads, the same rule the Passes page and its actions enforce.
  const viewerManagesPasses =
    isMember && canManageWorkAccessPasses({ structuralRole: camp.viewerRole! });

  // Independent reads, issued together rather than one after another.
  //
  // They were a sequential chain, and the chain WAS this page's cost: each is a
  // separate HTTP round trip to the database, so the render could not finish
  // before the slowest path through all of them, in series. Nothing here feeds
  // anything else here — every one keys off `camp.id`, `campUser.id` or
  // `edition.id`, all of which are already known — so the ordering bought
  // nothing. The authorisation flags are UNCHANGED: each query is still scoped
  // by the same viewer id and the same `isAdmin`/`isMember` predicate it was
  // scoped by before, and the hard gate above still runs to completion first.
  const [
    invites,
    roles,
    assignments,
    viewerPerms,
    officerStatus,
    officerConsents,
    pending,
    pinnedBulletins,
    placement,
    myLogistics,
    shiftSummary,
    passSummary,
    ownPass,
    ownParticipation,
    moneySummary,
    layoutTile,
    meetingsTile,
    teamsView,
    gasFuelTile,
  ] = await Promise.all([
    isAdmin ? listInvites(camp.id) : [],
    isMember ? listRoles(camp.id) : [],
    isMember
      ? getRoleAssignments(camp.id)
      : new Map<
          string,
          Awaited<ReturnType<typeof getRoleAssignments>> extends Map<
            string,
            infer V
          >
            ? V
            : never
        >(),
    campUser ? getMemberPermissions(camp.id, campUser.id) : null,
    isMember ? getOfficerStatus(camp.id, edition.id) : null,
    campUser ? pendingOfficerConsents(campUser.id) : [],
    campUser ? listPendingQuestionnaires(campUser.id) : [],
    campUser ? getPinnedBulletinsForCurrentUser(camp.id) : [],
    // Epic #48: the camp code and erf, for members only — never loaded for a
    // stranger, so nothing below can render it for one.
    canViewCampPlacement(isMember)
      ? getCampPlacement(camp.id, edition.id)
      : null,
    // The member's OWN plans (epic #55). `undefined` when they may hold none
    // here; the store re-derives whose from the session user + slug.
    campUser && isMember
      ? getOwnLogistics({
          slug: camp.slug,
          userId: campUser.id,
          editionId: edition.id,
        })
      : undefined,
    // Camp shifts (epic #57): counts for the tile, members only.
    isMember
      ? getShiftTileSummary(camp.id, edition.id, {
          canManage: viewerManagesShifts,
        })
      : null,
    // Work Access Passes (feature-source epic #53): counts for the leads' tile, and the
    // viewer's OWN pass — never anyone else's.
    viewerManagesPasses ? getWapTileSummary(camp.id, edition.id) : null,
    campUser && isMember
      ? getOwnWapPass({
          groupId: camp.id,
          editionId: edition.id,
          userId: campUser.id,
        })
      : null,
    // Camp statistics: the member's OWN participation summary ("Your
    // participation", source canvas frame C3). Self only — the store and core re-check
    // that the subject is the viewer or the viewer may see the roster.
    campUser && isMember && CAMP_STATS_GROUP_KINDS.includes(camp.kind)
      ? loadMemberParticipation({
          slug: camp.slug,
          viewerUserId: campUser.id,
          subjectUserId: campUser.id,
          edition,
        })
      : null,
    // Camp money (docs/specifications/11-camp-budget-dues-and-claims.md): the open-books totals and the
    // viewer's OWN outstanding dues, for current members of a theme camp.
    // `loadMoneyAccess` re-checks membership and kind; null hides the tile.
    campUser && isMember
      ? loadMoneyAccess(camp.slug, campUser.id).then((access) =>
          access
            ? getMoneyTileSummary(access, {
                id: edition.id,
                year: edition.year,
              })
            : null,
        )
      : null,
    // Camp layout (docs/specifications/12-camp-layout-editor.md): the tile, for current members
    // of a theme camp — `loadLayoutAccess` re-checks both; null hides it.
    // The plan is never public, so a stranger never reaches this read.
    campUser && isMember
      ? loadLayoutAccess(camp.slug, campUser.id).then(async (access) =>
          access
            ? {
                canEdit: access.canEdit,
                view: layoutTileView(
                  await loadCampLayout(access, {
                    id: edition.id,
                    year: edition.year,
                  }),
                ),
              }
            : null,
        )
      : null,
    // Camp meetings (docs/specifications/13-camp-meetings-and-calendar.md): the next meeting meant for
    // THIS member — `loadMeetingsAccess` re-checks current membership, and
    // the store filters to the meetings in their audience. Null hides it.
    campUser && isMember
      ? loadMeetingsAccess(camp.slug, campUser.id).then(async (access) =>
          access
            ? {
                canSchedule: access.canSchedule,
                next: await getNextCampMeeting(
                  access,
                  {
                    id: edition.id,
                    startDate: edition.startDate,
                    endDate: edition.endDate,
                  },
                  new Date(),
                ),
              }
            : null,
        )
      : null,
    // Camp teams (docs/specifications/14-camp-teams-and-team-chat.md): counts for the tile. The store
    // re-checks current membership and returns null for anyone else.
    campUser && isMember
      ? listCampTeams({ slug: camp.slug, viewerUserId: campUser.id })
      : null,
    // The gas & fuel record (docs/specifications/17-registration-power-fire-gas-water.md): the tile, for
    // current members of a theme camp — `loadGasFuelAccess` re-checks both.
    // Never a draft; never public.
    campUser && isMember
      ? loadGasFuelAccess(camp.slug, campUser.id).then((access) =>
          access
            ? getGasFuelTileSummary(access, {
                id: edition.id,
                year: edition.year,
                endDate: edition.endDate,
              })
            : null,
        )
      : null,
  ]);
  const ownPassLine = ownPass
    ? wapOwnPassLine(ownPass.listStatus, ownPass.onList)
    : null;

  const baselineRole = roles.find((r) => r.kind === "baseline");
  const memberVMs = camp.members.map((m) => {
    // Chips: baseline (everyone) + accepted non-officer assignments.
    const accepted = (assignments.get(m.membershipId) ?? [])
      .filter((a) => a.consent === "accepted")
      .map((a) => a.projectRoleId);
    const chipIds = baselineRole ? [baselineRole.id, ...accepted] : accepted;
    return {
      membershipId: m.membershipId,
      userId: m.userId,
      displayName: m.displayName,
      role: m.role,
      refCode: m.refCode,
      isViewer: m.isViewer,
      roleIds: [...new Set(chipIds)],
    };
  });

  // Assignable roles for quick-assign: not baseline (derived), not officer.
  const assignableRoles = roles.filter(
    (r) => r.kind !== "baseline" && r.kind !== "officer",
  );

  // Permission-gated management (lead/admin OR permission holders).
  const canAssignRoles =
    !!viewerPerms && hasProjectPermission(viewerPerms, "assign_roles");
  const canManageRoles =
    !!viewerPerms && hasProjectPermission(viewerPerms, "manage_roles");
  const canViewDetails =
    !!viewerPerms && hasProjectPermission(viewerPerms, "view_member_details");
  // Epic #55: the roster (search, filter, stats, export). Linked only for a
  // viewer @quagga/core lets in; the roster page and the export route re-check
  // on every request, so this is a convenience, never the boundary.
  const canSeeRoster = canViewCampRoster({
    groupKind: camp.kind,
    viewerMembership: viewerPerms,
  });
  // Camp statistics share the roster's audience (one predicate) — theme camps
  // only in this epic. The page re-checks; this only decides the link.
  const canSeeStats = canViewCampStats({
    groupKind: camp.kind,
    viewerMembership: viewerPerms,
  });
  const canPostAnnouncements =
    !!viewerPerms && hasProjectPermission(viewerPerms, "post_announcements");

  // Officer status → settings-link badge; the member's OWN officer roles →
  // banner. The query is app-wide, so narrow it to this camp here. It returns
  // both the pending invitations and the roles they have already accepted —
  // consent that cannot be withdrawn is not consent, and the withdraw control
  // lives in that banner (nothing else a plain member can reach can free it).
  const myOfficerRoles = officerConsents.filter((p) => p.groupId === camp.id);

  const statusLabel = camp.registrationStatus
    ? STATUS_LABEL[camp.registrationStatus as RegistrationStatus]
    : "Not started";

  const myRefCode = camp.members.find((m) => m.isViewer)?.refCode ?? null;

  // MV / artwork projects register + re-edit through their OWN forms (never the
  // camp wizard, which would overwrite their kind-specific fields). This is the
  // edit-resubmit entry point for those kinds.
  const projectEditHref =
    camp.kind === "mutant_vehicle"
      ? `/vehicles/${camp.slug}/edit`
      : camp.kind === "artwork"
        ? `/artworks/${camp.slug}/edit`
        : null;
  const projectEditLabel =
    camp.registrationStatus === "changes_requested"
      ? "Update & resubmit"
      : camp.registrationStatus === "draft"
        ? "Continue registration"
        : "Edit registration";

  // Pinned banners (canvas RGcNS `adNWQ`). Only pinned, PUBLISHED bulletins
  // this viewer actually RECEIVED resolve — the query joins through their own
  // delivery rows, so an untargeted (or org-internal) broadcast, or a camp
  // announcement sent to roles they don't hold, can never light a banner.
  // AfrikaBurn's pins and THIS camp's own, in `sortPinned` order; every one is
  // shown (a pin is never silently dropped off the end) and none dismisses —
  // a pin stays until its author unpins it.
  const pinnedBanners = pinnedBulletins.map((b) => ({
    id: b.id,
    title: b.campName ? `${b.campName}: ${b.title}` : b.title,
    href: `/bulletins/${b.id}`,
  }));

  return (
    <>
      <div className="flex flex-col gap-6">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <p className="text-xs uppercase tracking-wide text-muted-foreground">
                {KIND_LABEL[camp.kind]}
              </p>
              {camp.registered ? (
                <Badge variant="success">Registered</Badge>
              ) : (
                <Badge variant="outline">Free camp</Badge>
              )}
            </div>
            <h1 className="mt-1 text-3xl font-semibold tracking-tight">
              {camp.name}
            </h1>
            {camp.description && (
              <p className="mt-2 max-w-prose text-sm text-muted-foreground">
                {camp.description}
              </p>
            )}
          </div>
          {camp.viewerRole && (
            <LeaveCampButton slug={camp.slug} action={leaveCampAction} />
          )}
        </header>

        {pinnedBanners.length > 0 && (
          <div className="flex flex-col gap-2">
            {pinnedBanners.map((b) => (
              <PinnedBulletinBanner key={b.id} title={b.title} href={b.href} />
            ))}
          </div>
        )}

        {myRefCode && <MemberRefCode code={myRefCode} prominent />}

        {placement && <CampPlacementCard placement={placement} />}

        {myOfficerRoles.length > 0 && (
          <OfficerConsentBanner
            slug={camp.slug}
            invitations={myOfficerRoles.map((p) => ({
              roleId: p.roleId,
              officerName: p.officerName,
              emoji: p.emoji,
              consent: p.consent,
            }))}
            respondAction={respondToOfficerAction}
          />
        )}

        {pending.length > 0 && <PendingQuestionnaires items={pending} />}

        <div className="grid gap-6 lg:grid-cols-3">
          {/* Members */}
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle className="text-base">
                Members ({camp.members.length})
              </CardTitle>
              <CardDescription>
                {camp.joinability === "open"
                  ? "Accepting new members via invite link."
                  : "Invite-only — members join through a one-time link."}
              </CardDescription>
              {/* Epic #68: the opt-in people view. Linked for members of a
                  theme camp only; the page itself re-checks membership. */}
              {isMember && camp.kind === "theme_camp" && (
                <Button
                  asChild
                  variant="outline"
                  size="sm"
                  className="mt-2 w-fit"
                >
                  <Link href={`/camps/${camp.slug}/people`}>
                    <Users className="h-4 w-4" aria-hidden />
                    People in this camp
                  </Link>
                </Button>
              )}
              {canSeeRoster && (
                <Button
                  asChild
                  variant="outline"
                  size="sm"
                  className="mt-2 w-fit"
                >
                  <Link href={`/camps/${camp.slug}/roster`}>
                    <ListChecks className="h-4 w-4" aria-hidden />
                    Roster &amp; plans
                  </Link>
                </Button>
              )}
              {canSeeStats && (
                <Button
                  asChild
                  variant="outline"
                  size="sm"
                  className="mt-2 w-fit"
                >
                  <Link href={`/camps/${camp.slug}/stats`}>
                    <BarChart3 className="h-4 w-4" aria-hidden />
                    Statistics
                  </Link>
                </Button>
              )}
            </CardHeader>
            <CardContent>
              {isMember ? (
                <CampMembers
                  slug={camp.slug}
                  canAssignRoles={canAssignRoles}
                  canManageRoles={canManageRoles}
                  showRefCodes={canViewDetails}
                  officersOutstanding={
                    officerStatus?.outstanding.outstanding.length ?? 0
                  }
                  roles={roles.map((r) => ({
                    id: r.id,
                    name: r.name,
                    kind: r.kind,
                    color: r.color,
                    emoji: r.emoji,
                  }))}
                  assignableRoleIds={assignableRoles.map((r) => r.id)}
                  members={memberVMs}
                  setMemberRolesAction={setMemberRolesAction}
                />
              ) : (
                <>
                  <ul className="flex flex-col divide-y divide-border">
                    {camp.members.map((m) => (
                      <li
                        key={m.userId}
                        className="flex items-center justify-between gap-3 py-2.5"
                      >
                        <span className="min-w-0 truncate text-sm">
                          <Link
                            href={`/burners/${m.userId}`}
                            className="rounded-sm underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            {m.displayName}
                          </Link>
                        </span>
                        <Badge
                          variant={
                            m.role === "lead"
                              ? "default"
                              : m.role === "admin"
                                ? "secondary"
                                : "outline"
                          }
                        >
                          {ROLE_LABEL[m.role]}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-4 rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">
                    Ask a camp lead for an invite link to join.
                  </p>
                </>
              )}
            </CardContent>
          </Card>

          {/* Registration status tile */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <FileCheck2 className="h-4 w-4 text-accent" aria-hidden />
                Registration
              </CardTitle>
              <CardDescription>
                Approval earns entitlements for {edition.name}.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <span className="text-sm text-muted-foreground">Status</span>
                <Badge variant={camp.registered ? "success" : "secondary"}>
                  {statusLabel}
                </Badge>
              </div>
              {camp.registered ? (
                <>
                  {/* Approved-note (canvas RGcNS `xPpft`): registered camps read
                      the confirmation + a link to the locked submission, not a
                      "begin/continue" CTA. */}
                  <div className="flex items-start gap-2 rounded-lg border border-success/40 bg-success/10 p-3 text-sm">
                    <CheckCircle2
                      className="mt-0.5 h-4 w-4 shrink-0 text-success"
                      aria-hidden
                    />
                    <span className="text-foreground">
                      Registered for {edition.name} — your entitlements are
                      live.
                    </span>
                  </div>
                  {/* WHO YOUR WRANGLER IS. The org's assignment notification
                      says "<name> from the theme camp leads team is now your
                      wrangler" and links here, so this page has to agree with
                      it — a notification pointing at a screen that has never
                      heard of the person is how a camp decides the app is
                      lying to them. Name only: how to reach AfrikaBurn is the
                      channels they already run. */}
                  {camp.wranglerName ? (
                    <p className="flex items-start gap-2 rounded-lg border border-border bg-secondary/40 p-3 text-sm">
                      <UserCog
                        className="mt-0.5 h-4 w-4 shrink-0 text-accent"
                        aria-hidden
                      />
                      <span className="text-foreground">
                        <strong>{camp.wranglerName}</strong> from the theme camp
                        leads team is your wrangler — they&rsquo;ll help you
                        through build week and check-in.
                      </span>
                    </p>
                  ) : null}
                  {isAdmin &&
                    // Theme camps view the camp-shaped submission; MV/art view
                    // their own (locked, once approved) registration form.
                    (camp.kind === "theme_camp" ? (
                      <Link
                        href={`/camps/${camp.slug}/registration`}
                        className="inline-flex items-center gap-1 text-sm font-medium text-accent underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        View submission
                      </Link>
                    ) : projectEditHref ? (
                      <Link
                        href={projectEditHref}
                        className="inline-flex items-center gap-1 text-sm font-medium text-accent underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        View registration
                      </Link>
                    ) : null)}
                </>
              ) : (
                isAdmin &&
                // The six-section wizard at /camps/[slug]/registration is
                // CAMP-shaped: its section predicates, labels and stored columns
                // all assume a theme camp. Mutant vehicles and artworks register
                // through their own forms (/vehicles/new, /artworks/new) and
                // re-open through their own edit routes — following the camp CTA
                // would let camp answers overwrite their sound/LNT/dimension
                // fields.
                (camp.kind === "theme_camp" ? (
                  <Button asChild size="sm" className="w-full">
                    <Link href={`/camps/${camp.slug}/registration`}>
                      {/* A terminal or submitted registration is not something
                          you "continue" — the wizard is read-only there and the
                          label sent people to a screen that would not let them
                          type. A withdrawn one is reopenable from that screen,
                          which is what "View" leads to. */}
                      {camp.registrationStatus === null
                        ? "Begin registration"
                        : camp.registrationStatus === "draft" ||
                            camp.registrationStatus === "changes_requested"
                          ? "Continue registration"
                          : camp.registrationStatus === "withdrawn"
                            ? "Reopen registration"
                            : "View registration"}
                    </Link>
                  </Button>
                ) : projectEditHref ? (
                  <Button asChild size="sm" className="w-full">
                    <Link href={projectEditHref}>{projectEditLabel}</Link>
                  </Button>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    {KIND_LABEL[camp.kind]} projects register through their own
                    form — ask AfrikaBurn if you need to change a submission.
                  </p>
                ))
              )}
            </CardContent>
          </Card>

          {/* The member's own Work Access Pass (feature-source epic #53). Top-aligned: a
              one-line strip, never stretched to the height of its row. */}
          {ownPassLine && (
            <div className="lg:self-start">
              <OwnPassLine line={ownPassLine} />
            </div>
          )}

          {/* The member's own build/strike/arrival/departure (feature-source epic #55), and
              under it their participation summary (camp stats, source canvas frame C3 —
              for them alone). One column, so the tall summary stacks below
              Your plans instead of stretching the cards beside it. */}
          {(myLogistics !== undefined || ownParticipation) && (
            <div className="flex flex-col gap-6">
              {myLogistics !== undefined && (
                <MyLogisticsCard
                  slug={camp.slug}
                  initial={myLogistics ?? emptyMemberLogistics()}
                  window={logisticsWindow(edition)}
                  saveAction={saveMyLogisticsAction}
                />
              )}
              {ownParticipation && (
                <ParticipationSummary
                  participation={ownParticipation}
                  audience="self"
                  campName={camp.name}
                />
              )}
            </div>
          )}

          {/* Questionnaires — lead/admin only */}
          {isAdmin && (
            <Card className="lg:self-start">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <ClipboardList className="h-4 w-4 text-accent" aria-hidden />
                  Questionnaires
                </CardTitle>
                <CardDescription>
                  Ask your members what you need — target by role, track who has
                  answered.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Button
                  asChild
                  size="sm"
                  variant="secondary"
                  className="w-full"
                >
                  <Link href={projectQuestionnairesPath(camp.kind, camp.slug)}>
                    Manage questionnaires
                  </Link>
                </Button>
              </CardContent>
            </Card>
          )}

          {/* Announcements — lead/admin, or anyone granted post_announcements */}
          {canPostAnnouncements && (
            <Card className="lg:self-start">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Megaphone className="h-4 w-4 text-accent" aria-hidden />
                  Announcements
                </CardTitle>
                <CardDescription>
                  Tell your members what&apos;s happening — the whole camp or
                  chosen roles, and see who has read it.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Button
                  asChild
                  size="sm"
                  variant="secondary"
                  className="w-full"
                >
                  <Link href={`/camps/${camp.slug}/announcements`}>
                    Manage announcements
                  </Link>
                </Button>
              </CardContent>
            </Card>
          )}
        </div>

        {/* Invites — lead/admin only */}
        {isAdmin && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Invite links</CardTitle>
              <CardDescription>
                One-time links. A member link adds a member; a lead-transfer
                link hands over the lead role to whoever redeems it.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <CampInvites
                slug={camp.slug}
                initialInvites={invites}
                canLeadTransfer={camp.viewerRole === "lead"}
                createAction={createInviteAction}
                revokeAction={revokeInviteAction}
              />
            </CardContent>
          </Card>
        )}

        {/* Entitlements + parked capabilities */}
        <section className="flex flex-col gap-3">
          <h2 className="text-sm font-medium uppercase tracking-wide text-muted-foreground">
            Entitlements & tools
          </h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <DisabledHintTile
              title="Placement & art grants"
              hint={
                camp.registered
                  ? "Entitlement unlocked — placement application opens once AfrikaBurn confirms the process."
                  : "Unlocks once your registration is approved."
              }
              tag="Entitlement"
              icon={<MapPin className="h-4 w-4" />}
            />
            <DisabledHintTile
              title="Water, ice & gas orders"
              hint="Pending AfrikaBurn input — separate delivery apps."
              tag="Pending AB"
              icon={<Droplets className="h-4 w-4" />}
            />
            <DisabledHintTile
              title="Containers"
              hint="Separate app — for the large camps that use them."
              tag="Separate app"
              icon={<Boxes className="h-4 w-4" />}
            />
            {/* Shifts (epic #57) — the way in, for the camp's members. */}
            {shiftSummary && (
              <ShiftsTile
                slug={camp.slug}
                canManage={viewerManagesShifts}
                summary={shiftSummary}
              />
            )}
            {/* Camp meetings (docs/specifications/13-camp-meetings-and-calendar.md) — members only. */}
            {meetingsTile && (
              <MeetingsTile
                slug={camp.slug}
                next={meetingsTile.next}
                canSchedule={meetingsTile.canSchedule}
              />
            )}
            {/* Camp teams (docs/specifications/14-camp-teams-and-team-chat.md) — members only. */}
            {teamsView && (
              <TeamsTile
                slug={camp.slug}
                teams={teamsView.teams.length}
                mine={teamsView.teams.filter((t) => t.viewerOnTeam).length}
                canCreate={teamsView.canCreate}
              />
            )}
            {/* Work Access Passes (feature-source epic #53) — leads and co-leads. */}
            {passSummary && (
              <PassesTile
                slug={camp.slug}
                kind={camp.kind}
                summary={passSummary}
              />
            )}
            {/*
              Camp money (docs/specifications/11-camp-budget-dues-and-claims.md;
              source owner, 13 Oct 2026). This replaces the earlier "no budget
              tile" rule (26 Jul). The app TRACKS camp money like a
              spreadsheet and does not hold or move it: the current stance
              pending Decision 009 (proposed, docs/requirements/decisions-record/).
              This tile shows totals and "You owe R…"; it has no pay button.
            */}
            {moneySummary && (
              <MoneyTile slug={camp.slug} summary={moneySummary} />
            )}
            {/* Gas & fuel record (docs/specifications/17-registration-power-fire-gas-water.md) — members only. */}
            {gasFuelTile && (
              <GasFuelTile slug={camp.slug} summary={gasFuelTile} />
            )}
            {/* Camp layout (docs/specifications/12-camp-layout-editor.md) — members only. */}
            {layoutTile && (
              <LayoutTile
                slug={camp.slug}
                editionName={edition.name}
                editionYear={edition.year}
                canEdit={layoutTile.canEdit}
                canStartRegistration={isAdmin}
                state={layoutTile.view}
                now={new Date()}
              />
            )}
          </div>
        </section>
      </div>
    </>
  );
}
