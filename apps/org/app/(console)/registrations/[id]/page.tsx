import { notFound } from "next/navigation";
import { Check, ExternalLink, X } from "lucide-react";
import {
  formatPlotSize,
  SAFETY_DOCUMENT_VALIDITY_LABELS,
  legacyWapAsk,
  orgCanInDomain,
  orgCapabilityRefusal,
} from "@quagga/core";
import {
  SECTION_KEYS,
  SECTION_LABELS,
  type QuestionnaireResponses,
} from "@quagga/types";
import { guardConsole } from "@/lib/gate";
import {
  getRegistrationDetail,
  getRegistrationDecisionLog,
  getRegistrationOfficers,
  getRegistrationRoster,
  getWranglerCandidates,
  getWranglerForGroup,
  type RegistrationDetail,
} from "@/lib/queries";
import {
  classifySoundLevel,
  SOUND_LEVEL_LABELS,
  SOUND_LEVEL_SHORT,
} from "@/lib/org-logic";
import {
  GROUP_KIND_LABELS,
  JOINABILITY_LABELS,
  formatDate,
} from "@/lib/labels";
import {
  asProjectKind,
  getProjectRegistrationAnswers,
  getReviewSafetyDocuments,
} from "@/lib/project-registration";
import {
  ARTWORK_POWER_LABELS,
  VEHICLE_ACK_LABELS,
  buildProjectMeta,
  buildProjectSections,
  officersCopy,
  PROJECT_SUBJECT_NOUN,
  type ProjectField,
  type ProjectRegistrationView,
} from "@/lib/project-review";
import {
  getPlacementContext,
  getReviewComparison,
} from "@/lib/registration-placement";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@quagga/ui/components/card";
import { PlacementPanel } from "@/components/registration/placement-panel";
import { LayoutSnapshotView } from "@/components/registration/layout-snapshot";
import {
  getLayoutSnapshotForReview,
  type LayoutSnapshotForReview,
} from "@/lib/layout-snapshot";
import { RegistrationChanges } from "@quagga/ui/components/registration-changes";
import { SupplierStandingBadge } from "@/components/status-badges";
import { yesNo, type FieldSpec } from "@/components/field-list";
import { Badge } from "@quagga/ui/components/badge";
import { AlertTriangle } from "lucide-react";
import { getSavedGasFuelForReview } from "@/lib/gas-fuel";
import {
  placeSafetyReviewFields,
  safetyReviewFields,
  type SafetyReviewField,
} from "@/lib/registration-safety-review";

/** A safety field as the review's field list renders it: the Fuel depot
 * chip above its line. */
function toFieldSpec(f: SafetyReviewField): FieldSpec {
  if (!f.chip) return { label: f.label, value: f.value, wide: f.wide };
  return {
    label: f.label,
    wide: f.wide,
    value: (
      <span className="flex flex-col items-start gap-1">
        <Badge
          variant={f.chip.tone === "warning" ? "warning" : "success"}
          // "Over the limit", sentence case (source canvas frame LN9Ap).
          className="normal-case tracking-normal"
        >
          {f.chip.tone === "warning" && (
            <AlertTriangle className="h-3 w-3" aria-hidden />
          )}
          {f.chip.text}
        </Badge>
        <span>{f.value}</span>
      </span>
    ),
  };
}
import {
  RegistrationReview,
  type ReviewSectionView,
} from "@/components/registration-review";

export const dynamic = "force-dynamic";

const OPERATING_HOURS_LABELS: Record<string, string> = {
  morning: "Morning",
  day: "Day",
  night: "Night",
  late_night: "Late night",
};

/** One registration's review page in the console, section by section. */
export default async function RegistrationDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const guard = await guardConsole();
  if (!guard.ok) return guard.node;

  const { id } = await params;
  // The actor decides what the QUERIES select, not what the JSX renders: an
  // engineer's payload never contains the camp's contact people, the officers'
  // numbers or the reviewers' identities (lib/queries.ts).
  const { actor } = guard.session;
  const detail = await getRegistrationDetail(id, actor);
  if (!detail) notFound();

  const [decisionLog, officers, roster] = await Promise.all([
    getRegistrationDecisionLog(id, actor),
    getRegistrationOfficers(detail.group.id, detail.edition.id, actor),
    getRegistrationRoster(detail.group.id),
  ]);

  // MAY THIS VIEWER DECIDE? `decideRegistration` guards `update` in the
  // `registrations` domain; a lead scoped to a department that does not own
  // registrations cannot satisfy it. Nothing asked until 28 Jul 2026, so the
  // Approve and Reject buttons rendered live for every console account and only
  // announced the truth as a toast after the click.
  // The wrangler affordance asks the SAME capability as the decision, because
  // wrangling is the continuation of the review — see lib/actions/wranglers.ts.
  // Candidates and the current holder are read unconditionally: who shepherds a
  // camp is org scheduling, not personal information, so there is no branch here
  // that could withhold a name from an engineer and show it to a System manager.
  const wranglerRefusal = orgCanInDomain(actor, "update", "registrations")
    ? null
    : orgCapabilityRefusal(actor, "update", "registrations");
  const [wranglerCandidates, wrangler] = await Promise.all([
    getWranglerCandidates(guard.session.orgGroupId),
    getWranglerForGroup(detail.group.id, detail.edition.id),
  ]);

  const decisionRefusal = orgCanInDomain(actor, "update", "registrations")
    ? null
    : orgCapabilityRefusal(actor, "update", "registrations");

  const projectKind = asProjectKind(detail.group.kind);

  if (projectKind) {
    // Mutant-vehicle / artwork: the camp six-section shape can't honestly hold
    // these answers, so we render a kind-specific layout. The camp-shaped
    // `registrations` columns that stay TRUE for a project are read straight;
    // everything else comes from the authored answer payload.
    const { registration } = detail;
    const answers: QuestionnaireResponses | null =
      await getProjectRegistrationAnswers(
        detail.group.id,
        projectKind,
        detail.edition.id,
      );

    // Safety documents: decided per viewer INSIDE the loader (null = withheld).
    const safetyDocuments = await getReviewSafetyDocuments(
      registration.id,
      actor,
      new Date().toISOString().slice(0, 10),
    );

    const view: ProjectRegistrationView = {
      workAccessPasses: registration.s4WorkAccessPasses,
      safetyDocuments,
      contactEmail: registration.s1ContactEmail,
      areaDimensions: registration.s4AreaDimensions,
      imageUrls: registration.s4LayoutUploadUrls,
      soundRaw: registration.s5AmplifiedMusic,
      placementNotes: registration.s5PlacementFirstChoice,
      lntPlan: registration.s2LntPlan,
      grantsInterest: registration.grantsInterest,
    };

    const sections: ReviewSectionView[] = buildProjectSections(
      projectKind,
      detail.group.name,
      view,
      answers,
    ).map((s) => ({
      key: s.key,
      label: s.label,
      fields: s.fields.map(renderProjectField),
    }));

    const meta = buildProjectMeta(projectKind, {
      submittedAt: registration.submittedAt,
      cohort: detail.cohort,
      view,
      answers,
    });

    return (
      <RegistrationReview
        detail={detail}
        decisionLog={decisionLog}
        officers={officers}
        sections={sections}
        meta={meta}
        subjectNoun={PROJECT_SUBJECT_NOUN[detail.group.kind] ?? "project"}
        officersCopy={officersCopy(detail.group.kind)}
        showWrangler={false}
        roster={roster}
        decisionRefusal={decisionRefusal}
        wranglerCandidates={wranglerCandidates}
        wrangler={wrangler}
        wranglerRefusal={wranglerRefusal}
      />
    );
  }

  // Theme camp — the original six-section review, plus the two R1 additions.
  const { registration } = detail;

  // Placement and payment share the decision capability (both are the
  // registrations domain), so they reuse `decisionRefusal` rather than resolving
  // the same question a third time.
  const [placement, comparison, layoutSnapshot, gasFuel] = await Promise.all([
    getPlacementContext({
      registrationId: registration.id,
      editionId: detail.edition.id,
      campName: detail.group.name,
    }),
    getReviewComparison(registration, detail.edition.year),
    // The camp layout pinned at submit (docs/specifications/12-camp-layout-editor.md):
    // section 4, under the section's own review thread. Never the
    // working document, never its warnings.
    getLayoutSnapshotForReview(registration.id, detail.edition.year, actor),
    // The camp's SAVED gas & fuel record, read live (docs/specifications/17-registration-power-fire-gas-water.md
    // §"Org review": a camp record, not part of the submission). Drafts never.
    getSavedGasFuelForReview(registration.id, actor),
  ]);
  const safetyFields = safetyReviewFields({
    registration,
    edition: detail.edition,
    // Extinguishers and Structures from the PINNED snapshot only.
    pinnedLayout: layoutSnapshot?.document ?? null,
    gasFuel,
    wranglerAssigned: Boolean(wrangler?.wranglerUserId),
  });
  const fieldsBySection = buildSectionFields(
    detail,
    OPERATING_HOURS_LABELS,
    layoutSnapshot,
    safetyFields.map(toFieldSpec),
  );
  const sections: ReviewSectionView[] = SECTION_KEYS.map((key) => ({
    key,
    label: SECTION_LABELS[key],
    fields: fieldsBySection[key],
  }));

  // Camp header meta (canvas PRDdG: submitted · campers · sound · cohort).
  const soundShort =
    SOUND_LEVEL_SHORT[classifySoundLevel(registration.s5AmplifiedMusic)];
  const meta = [
    registration.submittedAt
      ? `Submitted ${formatDate(registration.submittedAt)}`
      : "Not yet submitted",
    registration.s4ExpectedPopulation != null
      ? `${registration.s4ExpectedPopulation} campers`
      : null,
    soundShort !== "—" ? `SOOP ${soundShort}` : null,
    `${detail.cohort === "returning" ? "Returning" : "New"} camp`,
  ].filter(Boolean) as string[];

  return (
    <RegistrationReview
      detail={detail}
      decisionLog={decisionLog}
      officers={officers}
      sections={sections}
      meta={meta}
      subjectNoun="camp"
      officersCopy={officersCopy("theme_camp")}
      showWrangler
      roster={roster}
      decisionRefusal={decisionRefusal}
      wranglerCandidates={wranglerCandidates}
      wrangler={wrangler}
      wranglerRefusal={wranglerRefusal}
      comparison={
        comparison ? (
          <RegistrationChanges
            priorYear={comparison.priorYear}
            currentYear={comparison.currentYear}
            changes={comparison.changes}
            basis={comparison.basis}
            audience="reviewer"
          />
        ) : null
      }
      // NO PAYMENT CARD HERE, and there must never be one. Registration is free
      // — AfrikaBurn does not charge theme camps — and the product law is
      // explicit that payment UI appears in no registration context (AGENTS.md
      // §Product laws; docs/synthesis.md names this screen specifically). An
      // earlier revision of this branch added one; review caught it.
      railExtras={
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Placement</CardTitle>
            <CardDescription>
              The camp code and erf AfrikaBurn assigns. Container booking and
              on-site logistics read these; nothing here draws a map.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <PlacementPanel
              registrationId={registration.id}
              campCode={placement.campCode}
              erf={placement.erf}
              suggestedCode={placement.suggestedCode}
              canAssign={decisionRefusal === null}
            />
          </CardContent>
        </Card>
      }
    />
  );
}

/** Render a structured project field to a `FieldSpec` (JSX for uploads/acks). */
function renderProjectField(field: ProjectField): FieldSpec {
  const { value } = field;
  switch (value.type) {
    case "text":
      return {
        label: field.label,
        value: value.value ?? "—",
        wide: field.wide,
      };
    case "yesno":
      return {
        label: field.label,
        value: yesNo(value.value),
        wide: field.wide,
      };
    case "uploads":
      return {
        label: field.label,
        wide: field.wide,
        value:
          value.urls.length > 0 ? (
            <span className="flex flex-col gap-1">
              {value.urls.map((url, i) => (
                <a
                  key={url}
                  href={url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-accent hover:underline"
                >
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                  {value.noun} {i + 1}
                </a>
              ))}
            </span>
          ) : (
            "—"
          ),
      };
    case "acks": {
      const acked = new Set(value.ackedKeys);
      return {
        label: field.label,
        wide: field.wide,
        value: (
          <span className="flex flex-col gap-1.5">
            {VEHICLE_ACK_LABELS.map((ack) => {
              const ok = acked.has(ack.key);
              return (
                <span key={ack.key} className="flex items-start gap-1.5">
                  {ok ? (
                    <Check
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400"
                      aria-hidden
                    />
                  ) : (
                    <X
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground"
                      aria-hidden
                    />
                  )}
                  <span className={ok ? undefined : "text-muted-foreground"}>
                    {ack.label}
                  </span>
                </span>
              );
            })}
          </span>
        ),
      };
    }
    case "documents":
      return {
        label: field.label,
        wide: field.wide,
        value:
          value.docs === null ? (
            <span className="text-muted-foreground">
              Withheld — safety documents are visible to staff who read personal
              information for registrations.
            </span>
          ) : value.docs.length > 0 ? (
            <span className="flex flex-col gap-1.5">
              {value.docs.map((doc, i) => (
                <span
                  key={`${doc.url}-${i}`}
                  className="flex flex-wrap items-center gap-2"
                >
                  <a
                    href={doc.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-accent hover:underline"
                  >
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                    {doc.title}
                  </a>
                  <span className="text-xs text-muted-foreground">
                    expires {doc.expiresOn} ·{" "}
                    <span
                      className={
                        doc.validity === "valid"
                          ? undefined
                          : "font-medium text-destructive"
                      }
                    >
                      {SAFETY_DOCUMENT_VALIDITY_LABELS[doc.validity]}
                    </span>
                  </span>
                </span>
              ))}
            </span>
          ) : (
            "—"
          ),
      };
    case "power":
      return {
        label: field.label,
        wide: field.wide,
        value:
          value.keys.length > 0
            ? value.keys.map((k) => ARTWORK_POWER_LABELS[k] ?? k).join(", ")
            : "—",
      };
  }
}

/** The read-only fields each review section shows, Section 4's pinned layout
 * included. */
function buildSectionFields(
  detail: RegistrationDetail,
  hoursLabels: Record<string, string>,
  layoutSnapshot: LayoutSnapshotForReview | null,
  safetyFields: FieldSpec[],
): Record<(typeof SECTION_KEYS)[number], FieldSpec[]> {
  const r = detail.registration;
  const safety = placeSafetyReviewFields(safetyFields);
  const layoutLinks =
    r.s4LayoutUploadUrls.length > 0 ? (
      <span className="flex flex-col gap-1">
        {r.s4LayoutUploadUrls.map((url, i) => (
          <a
            key={url}
            href={url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-accent hover:underline"
          >
            <ExternalLink className="h-3.5 w-3.5" aria-hidden />
            Layout {i + 1}
          </a>
        ))}
      </span>
    ) : (
      "—"
    );

  const suppliers =
    detail.supplierDeclarations.length > 0 ? (
      <span className="flex flex-col gap-2">
        {detail.supplierDeclarations.map((s) => (
          <span key={s.supplierId} className="flex flex-col gap-0.5">
            <span className="flex items-center gap-2">
              <span className="font-medium text-foreground">{s.name}</span>
              <SupplierStandingBadge standing={s.standing} />
            </span>
            {s.services && (
              <span className="text-xs text-muted-foreground">
                {s.services}
              </span>
            )}
            {s.note && (
              <span className="text-xs text-muted-foreground">
                Note: {s.note}
              </span>
            )}
          </span>
        ))}
      </span>
    ) : (
      "—"
    );

  return {
    identity: [
      { label: "Camp name", value: detail.group.name },
      { label: "Camp kind", value: GROUP_KIND_LABELS[detail.group.kind] },
      {
        label: "Joinability",
        value:
          JOINABILITY_LABELS[detail.group.joinability] ??
          detail.group.joinability,
      },
      { label: "Contact email", value: r.s1ContactEmail },
      { label: "Description", value: detail.group.description, wide: true },
      { label: "Alt contact name", value: r.s1AltContactName },
      { label: "Alt contact phone", value: r.s1AltContactPhone },
      { label: "Alt contact email", value: r.s1AltContactEmail },
    ],
    lnt: [
      { label: "LNT plan", value: r.s2LntPlan, wide: true },
      { label: "LNT lead name", value: r.s2LntLeadName },
      { label: "LNT lead phone", value: r.s2LntLeadPhone },
      { label: "LNT lead email", value: r.s2LntLeadEmail },
    ],
    participation: [
      { label: "Participation plan", value: r.s3ParticipationPlan, wide: true },
      {
        label: "Operating hours",
        value:
          r.s3OperatingHours.length > 0
            ? r.s3OperatingHours.map((h) => hoursLabels[h] ?? h).join(", ")
            : "—",
      },
      { label: "Gifting food?", value: yesNo(r.s3GiftingFood) },
      { label: "Schedule detail", value: r.s3ScheduleDetail, wide: true },
    ],
    size_logistics: [
      { label: "Expected population", value: r.s4ExpectedPopulation ?? "—" },
      ...safety.besidePopulation,
      { label: "First arrival", value: formatDate(r.s4FirstArrivalDate) },
      // The OLD form's count only, and only when one was given (docs/specifications/09-work-access-pass-requests.md,
      // "The old registration-form field") — the requests live in the Passes tab.
      ...(legacyWapAsk(r.s4WorkAccessPasses) !== null
        ? [
            {
              label: "Work access passes",
              value: `Asked at registration: ${legacyWapAsk(r.s4WorkAccessPasses)}`,
            },
          ]
        : []),
      { label: "Area dimensions", value: r.s4AreaDimensions },
      ...safety.afterSize,
      ...(layoutSnapshot
        ? [
            {
              label: "Plot (from the layout)",
              value: formatPlotSize(layoutSnapshot.summary),
            },
            {
              label: "Layout",
              value: (
                <LayoutSnapshotView
                  snapshot={layoutSnapshot}
                  editionYear={detail.edition.year}
                />
              ),
              wide: true,
            },
          ]
        : []),
      { label: "Layout uploads", value: layoutLinks, wide: true },
    ],
    sound_placement: [
      {
        label: "Amplified music",
        value: r.s5AmplifiedMusic
          ? `${r.s5AmplifiedMusic} (${SOUND_LEVEL_LABELS[classifySoundLevel(r.s5AmplifiedMusic)]})`
          : "—",
      },
      { label: "Sound plan", value: r.s5SoundPlan, wide: true },
      { label: "Placement — 1st choice", value: r.s5PlacementFirstChoice },
      { label: "Placement — 2nd choice", value: r.s5PlacementSecondChoice },
      { label: "Neighbour request", value: r.s5NeighbourRequest },
      { label: "Family-friendly?", value: r.s5FamilyFriendly },
    ],
    suppliers_commerce: [
      { label: "Declared suppliers", value: suppliers, wide: true },
      { label: "Suppliers note", value: r.s6SuppliersNote, wide: true },
      { label: "Paid performers?", value: yesNo(r.s6PaidPerformers) },
      {
        label: "Expected budget",
        value:
          r.s6ExpectedBudgetZar != null
            ? `ZAR ${r.s6ExpectedBudgetZar.toLocaleString("en-ZA")}`
            : "—",
      },
      { label: "Fee structure", value: r.s6FeeStructure, wide: true },
      {
        label: "Plug & Play acknowledgement",
        value: yesNo(r.s6PlugAndPlayAck),
      },
    ],
  };
}
