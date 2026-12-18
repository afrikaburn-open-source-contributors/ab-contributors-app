"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CircleDashed,
  Cloud,
  CloudOff,
  Loader2,
  Lock,
  Map as MapIcon,
  MessageSquareWarning,
  Send,
} from "lucide-react";
import {
  FIRE_KIND_LABELS,
  FIRE_KINDS,
  SECTION_KEYS,
  SECTION_LABELS,
  type FireKind,
  type SectionKey,
} from "@quagga/types";
import {
  adoptGateSuggestions,
  completedSectionsFor,
  getPlacementZones,
  isSectionComplete,
  isSubmittable,
  missingSections,
  normalizeFireAnswer,
  SOUND_SCALE,
  waterEstimateLitres,
  type ExtinguisherEstimate,
  type GateSuggestions,
  type RegistrationSectionData,
} from "@quagga/core";
import { Button } from "@quagga/ui/components/button";
import { Badge } from "@quagga/ui/components/badge";
import { AckRow } from "@quagga/ui/components/checkbox";
import { Wizard } from "@quagga/ui/components/wizard";
import { toast } from "@quagga/ui/components/toast";
import type {
  CampSectionReview,
  RegistrationValues,
  SaveDraftResult,
  SupplierOption,
  TransitionResult,
} from "@/lib/registration-store";
import {
  CheckGroup,
  ChoiceGroup,
  NumberField,
  PlacementSelect,
  RadioChoiceGroup,
  TextAreaField,
  TextField,
  WordLimitedTextArea,
  YesNoField,
} from "./field-kit";
import { LayoutUploads } from "./layout-uploads";
import { LayoutSectionCard, type WizardLayout } from "./layout-section-card";
import { SupplierPicker } from "./supplier-picker";
import { SectionReplyThread } from "./section-reply-thread";
import { withdrawConsequence } from "./withdraw-registration";
import {
  ExtinguisherGuidance,
  FireKindsField,
  GasFuelRecordCard,
  PolicyLink,
  SafetyChecklistFooter,
  WaterEstimateBox,
  type WizardGasFuel,
} from "./safety-fields";

/** Section 4's safety context (docs/specifications/17-registration-power-fire-gas-water.md), all worked
 * out on the server from the live layout and the saved gas & fuel record. */
export interface WizardSafety {
  /** The edition's last day, for the water guide. */
  editionEndDate: string;
  /** What the LIVE layout suggests for each gate. Never an answer. */
  suggestions: GateSuggestions;
  /** From the live layout; null when no layout is drawn. */
  extinguishers: ExtinguisherEstimate | null;
  gasFuel: WizardGasFuel;
}

/** "Sat 24 April" from an ISO date, in UTC so the server and the browser
 * agree. */
function dayLabel(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });
}

/** "Suggested from your layout …" — the prefill is a suggestion, not an
 * answer, until the camp saves section 4. */
function SuggestedNote({ what }: { what: string }) {
  return (
    <p
      className="flex items-start gap-2 text-xs text-muted-foreground"
      data-testid="s4-suggested"
    >
      <MapIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
      Filled in from your layout, which has {what}. It counts once you save;
      change it if that&apos;s wrong.
    </p>
  );
}

/** G2a's tick list in the order source canvas frames GFtHX / sSl0w draw it (open fire
 * first, then gas, performance, other). Display only: the stored keys keep
 * the schema's order. A Record, so a new kind cannot be left out. */
const FIRE_KIND_FORM_RANK: Record<FireKind, number> = {
  braai_brazier: 0,
  fire_pit: 1,
  burn_barrel: 2,
  flame_effect: 3,
  gas_cooking_heating: 4,
  fire_performance: 5,
  other: 6,
};
const FIRE_KIND_FORM_ORDER: readonly FireKind[] = [...FIRE_KINDS].sort(
  (a, b) => FIRE_KIND_FORM_RANK[a] - FIRE_KIND_FORM_RANK[b],
);

/** "Not answered yet" under an unanswered gate. */
function UnansweredNote() {
  return (
    <p className="flex items-start gap-2 text-xs text-muted-foreground">
      <CircleDashed className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
      Not answered yet. Answer it to finish this section.
    </p>
  );
}

const OPERATING_HOURS = [
  { value: "morning", label: "Morning" },
  { value: "day", label: "Day" },
  { value: "night", label: "Night" },
  { value: "late_night", label: "Late night" },
] as const;

const FAMILY_CHOICES = [
  { value: "Yes", label: "Yes" },
  { value: "No", label: "No" },
  { value: "Maybe", label: "Maybe" },
] as const;

type SaveState = "idle" | "saving" | "saved" | "error";

interface WizardProps {
  slug: string;
  campName: string;
  status: "draft" | "changes_requested";
  editionYear: number;
  initialValues: RegistrationValues;
  suppliers: SupplierOption[];
  reviews: CampSectionReview[];
  /**
   * WHY AFRIKABURN ASKED, in the reviewer's own words (migration 0025), or null.
   *
   * `applyReviewDecision` demands a reason for `request_changes` and used to
   * file it in `audit_events.meta` and the decision notification only — so this
   * screen told the camp to "read their notes on the flagged sections below"
   * even when the reviewer left no section comment and the whole explanation
   * was the sentence they typed into the dialog.
   */
  decisionReason: string | null;
  /** The viewer's db user id — labels their own replies "You" in the thread. */
  viewerUserId: string | null;
  blobConfigured: boolean;
  /** Section 4's camp layout (docs/specifications/12-camp-layout-editor.md), or
   * null where layouts do not apply. */
  layout: WizardLayout | null;
  /** Section 4's safety context, or null where it does not apply. */
  safety: WizardSafety | null;
  saveAction: (
    slug: string,
    values: RegistrationValues,
  ) => Promise<SaveDraftResult>;
  submitAction: (slug: string) => Promise<TransitionResult>;
  withdrawAction: (slug: string) => Promise<TransitionResult>;
}

/** Map the flat form values + camp name to the core completeness input. */
function toSectionData(
  campName: string,
  v: RegistrationValues,
  hasLayout: boolean,
): RegistrationSectionData {
  return {
    campName,
    hasLayout,
    campDescription: v.campDescription,
    s1ContactEmail: v.s1ContactEmail,
    s2LntPlan: v.s2LntPlan,
    s2LntLeadName: v.s2LntLeadName,
    s2LntLeadPhone: v.s2LntLeadPhone,
    s2LntLeadEmail: v.s2LntLeadEmail,
    s3ParticipationPlan: v.s3ParticipationPlan,
    s3OperatingHours: v.s3OperatingHours,
    s3GiftingFood: v.s3GiftingFood,
    s4ExpectedPopulation: v.s4ExpectedPopulation,
    s4FirstArrivalDate: v.s4FirstArrivalDate,
    s4AreaDimensions: v.s4AreaDimensions,
    s4HasGenerator: v.s4HasGenerator,
    s4HasFire: v.s4HasFire,
    s4FireKinds: v.s4FireKinds,
    s4HasGasOrFuel: v.s4HasGasOrFuel,
    s5AmplifiedMusic: v.s5AmplifiedMusic,
    s5SoundPlan: v.s5SoundPlan,
    s5PlacementFirstChoice: v.s5PlacementFirstChoice,
    s5FamilyFriendly: v.s5FamilyFriendly,
    s6PaidPerformers: v.s6PaidPerformers,
    s6FeeStructure: v.s6FeeStructure,
    s6PlugAndPlayAck: v.s6PlugAndPlayAck,
  };
}

function parseFamily(value: string | null): {
  choice: string | null;
  detail: string;
} {
  if (!value) return { choice: null, detail: "" };
  const [choice, ...rest] = value.split(" — ");
  return { choice: choice ?? null, detail: rest.join(" — ") };
}

/** The six-section registration wizard, with draft autosave and submit. */
export function RegistrationWizard(props: WizardProps) {
  const router = useRouter();
  const [values, setValues] = React.useState<RegistrationValues>(
    props.initialValues,
  );
  const [active, setActive] = React.useState<SectionKey>("identity");
  const [saveState, setSaveState] = React.useState<SaveState>("idle");
  const [lastSavedAt, setLastSavedAt] = React.useState<Date | null>(null);
  const [submitting, setSubmitting] = React.useState(false);

  const valuesRef = React.useRef(values);
  valuesRef.current = values;
  const dirtyRef = React.useRef(false);
  /** The RENDERABLE mirror of `dirtyRef` — a ref can't drive the indicator. */
  const [dirty, setDirty] = React.useState(false);
  /** The in-flight flush, so concurrent callers join it instead of racing it. */
  const flushRef = React.useRef<Promise<boolean> | null>(null);
  const debounceRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const zones = React.useMemo(
    () => getPlacementZones(props.editionYear),
    [props.editionYear],
  );

  // A drawn layout answers the area dimensions (Spec 12).
  const hasLayout = Boolean(props.layout?.plotSize);
  /** The layout lives on the registration row: true once a save made one. */
  const [rowExists, setRowExists] = React.useState(
    props.layout?.canStart ?? false,
  );
  const completed = React.useMemo(
    () =>
      new Set(
        completedSectionsFor(toSectionData(props.campName, values, hasLayout)),
      ),
    [props.campName, values, hasLayout],
  );
  // THE SERVER'S GATE, not a stricter one: submit needs the FORM 1 sections
  // (@quagga/core `isSubmittable`). Form 2's sections — section 4's safety
  // gates included — are never required for submit
  // (docs/specifications/17-registration-power-fire-gas-water.md; source canvas frame GFtHX).
  const allComplete = isSubmittable([...completed]);
  const missing = missingSections([...completed]);

  /**
   * Flush the draft to the server. Resolves TRUE only once the server holds
   * every edit made so far.
   *
   * This used to return early when a save was already in flight, merely setting
   * a `pending` flag and firing an unawaited follow-up. `handleSubmit` awaited
   * it and took the resolution to mean "draft is saved" — so submitting while an
   * autosave was in flight validated the PREVIOUS draft. That is how the wizard
   * could show "6 of 6 sections complete" in the header and refuse with
   * "Complete all six sections" from the server in the same click.
   *
   * Now: concurrent callers JOIN the in-flight flush rather than skipping it,
   * and the flush loops until the draft is clean, so an edit made mid-write is
   * written by the next iteration instead of being dropped.
   */
  const saveNow = React.useCallback((): Promise<boolean> => {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    if (flushRef.current) return flushRef.current;
    if (!dirtyRef.current) return Promise.resolve(true);

    const run = (async (): Promise<boolean> => {
      while (dirtyRef.current) {
        // Clear BEFORE the await: an edit that lands during the write re-dirties
        // it and is caught by the next pass. Clearing after would swallow it.
        dirtyRef.current = false;
        setSaveState("saving");
        const result = await props.saveAction(props.slug, valuesRef.current);
        if (!result.ok) {
          dirtyRef.current = true; // stay dirty so a later flush retries
          setSaveState("error");
          toast.error("Couldn't save", { description: result.error });
          return false;
        }
        setSaveState("saved");
        setLastSavedAt(new Date());
        setRowExists(true);
      }
      // The loop only exits with `dirtyRef` clear, i.e. the server now holds
      // every edit on screen. That — not "a save happened once" — is what the
      // indicator is allowed to call saved.
      setDirty(false);
      return true;
    })();

    flushRef.current = run;
    void run.finally(() => {
      if (flushRef.current === run) flushRef.current = null;
    });
    return run;
  }, [props]);

  // Update a field, mark dirty, and debounce an autosave.
  const update = React.useCallback(
    (patch: Partial<RegistrationValues>) => {
      setValues((prev) => ({ ...prev, ...patch }));
      dirtyRef.current = true;
      setDirty(true);
      setSaveState("idle");
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(() => void saveNow(), 1500);
    },
    [saveNow],
  );

  // Immediate flush on blur.
  const commit = React.useCallback(() => void saveNow(), [saveNow]);

  const suggestions = props.safety?.suggestions ?? null;
  /**
   * An edit in section 4. The first one also takes the layout's unsaved gate
   * suggestions as answers — "nothing is written to s4_has_* until the camp
   * saves the section" (spec §"Prefill from the layout"): touching section 4
   * is what saves it. A saved answer is never overwritten by the layout.
   */
  const updateS4 = React.useCallback(
    (patch: Partial<RegistrationValues>) => {
      const current = valuesRef.current;
      const adopted = suggestions
        ? adoptGateSuggestions(
            {
              s4HasGenerator: current.s4HasGenerator,
              s4HasFire: current.s4HasFire,
              s4FireKinds: current.s4FireKinds,
              s4HasGasOrFuel: current.s4HasGasOrFuel,
            },
            suggestions,
          )
        : null;
      const merged: Partial<RegistrationValues> = {
        ...(adopted
          ? {
              s4HasGenerator: adopted.s4HasGenerator,
              s4HasFire: adopted.s4HasFire,
              s4FireKinds: [...(adopted.s4FireKinds ?? [])],
              s4HasGasOrFuel: adopted.s4HasGasOrFuel,
            }
          : {}),
        ...patch,
      };
      // Answering G2 = No clears the kinds.
      if (merged.s4HasFire !== undefined) {
        merged.s4FireKinds = normalizeFireAnswer(
          merged.s4HasFire,
          merged.s4FireKinds ?? current.s4FireKinds,
        );
      }
      update(merged);
    },
    [suggestions, update],
  );

  // Periodic safety-net autosave + flush on unmount.
  React.useEffect(() => {
    const id = setInterval(() => {
      if (dirtyRef.current) void saveNow();
    }, 20000);
    return () => {
      clearInterval(id);
      if (dirtyRef.current) void saveNow();
    };
  }, [saveNow]);

  async function handleSubmit() {
    setSubmitting(true);
    // Persist every pending edit BEFORE the server re-checks completeness —
    // the server validates what it has stored, not what is on screen. If the
    // flush fails, stop: submitting now would judge a stale draft and produce
    // a refusal that contradicts the header.
    dirtyRef.current = true;
    const flushed = await saveNow();
    if (!flushed) {
      setSubmitting(false);
      toast.error("Couldn't submit", {
        description: "Your latest changes haven't saved yet. Try again.",
      });
      return;
    }
    const result = await props.submitAction(props.slug);
    setSubmitting(false);
    if (result.ok) {
      toast.success(
        props.status === "changes_requested"
          ? "Resubmitted for review."
          : "Registration submitted.",
      );
      router.refresh();
    } else {
      toast.error("Couldn't submit", { description: result.error });
    }
  }

  /** Withdraws the registration after a confirm that names the consequence. */
  async function handleWithdraw() {
    // Same consequence copy as the locked view's withdraw control. The old text
    // here promised the camp could "register again" — `registrations` is UNIQUE
    // on (group, edition) and `withdrawn` has no legal next state, so that was
    // never true.
    if (!window.confirm(withdrawConsequence(props.status, props.editionYear))) {
      return;
    }
    const result = await props.withdrawAction(props.slug);
    if (result.ok) {
      toast.success("Registration withdrawn.");
      router.refresh();
    } else {
      toast.error("Couldn't withdraw", { description: result.error });
    }
  }

  const activeReviews = props.reviews.filter((r) => r.sectionKey === active);
  const family = parseFamily(values.s5FamilyFriendly);

  // Wizard-navigator model (canvas RBIDd `YYwgl`) — the @quagga/ui Wizard is the
  // single numbered-sections component; sections are enterable in any order so
  // nothing is `blocked`.
  const wizardSections = SECTION_KEYS.map((key) => ({
    id: key,
    label: SECTION_LABELS[key],
    done: completed.has(key),
  }));
  const activeIndex = SECTION_KEYS.indexOf(active) + 1;
  const activeDone = completed.has(active);
  const activeFlagged = activeReviews.some((r) => r.status === "open");
  const activeState = activeFlagged
    ? "NEEDS CHANGES"
    : activeDone
      ? "COMPLETE"
      : "CURRENT";

  return (
    <div className="flex flex-col gap-6">
      {props.status === "changes_requested" && (
        <div className="flex items-start gap-3 rounded-lg border border-warning/40 bg-warning/10 p-4">
          <AlertTriangle
            className="mt-0.5 h-5 w-5 shrink-0 text-warning"
            aria-hidden
          />
          <div>
            <p className="text-sm font-medium text-foreground">
              AfrikaBurn asked for changes
            </p>
            <p className="mt-0.5 text-sm text-muted-foreground">
              Read their notes on the flagged sections below, update what&apos;s
              needed, then resubmit.
            </p>
            {props.decisionReason ? (
              <p className="mt-2 whitespace-pre-line rounded-lg border border-warning/30 bg-background/60 p-3 text-sm text-foreground">
                <span className="mb-1 block text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  From the reviewer
                </span>
                {props.decisionReason}
              </p>
            ) : null}
          </div>
        </div>
      )}

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:gap-8">
        {/* Section navigator — desktop rail / mobile strip (canvas `YYwgl`) */}
        <aside className="lg:sticky lg:top-6 lg:w-64 lg:shrink-0">
          <div className="flex flex-col gap-4 rounded-xl border border-border p-4">
            <div className="flex flex-col gap-2">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Your progress
              </p>
              <p className="text-sm font-medium text-foreground">
                {completed.size} of {SECTION_KEYS.length} sections complete
              </p>
              <div
                className="h-2 overflow-hidden rounded-full bg-secondary"
                role="progressbar"
                aria-valuenow={completed.size}
                aria-valuemin={0}
                aria-valuemax={SECTION_KEYS.length}
              >
                <div
                  className="h-full rounded-full bg-primary transition-all"
                  style={{
                    width: `${(completed.size / SECTION_KEYS.length) * 100}%`,
                  }}
                />
              </div>
              <p className="text-xs text-muted-foreground">
                Any order. Nothing is lost.
              </p>
            </div>

            {/* Desktop vertical rail */}
            <div className="hidden lg:block">
              <Wizard
                variant="rail"
                sections={wizardSections}
                currentId={active}
                onSelect={(id) => setActive(id as SectionKey)}
              />
            </div>
            {/* Mobile compact strip */}
            <div className="lg:hidden">
              <Wizard
                variant="strip"
                sections={wizardSections}
                currentId={active}
                onSelect={(id) => setActive(id as SectionKey)}
              />
            </div>

            <SaveStatus
              state={saveState}
              dirty={dirty}
              lastSavedAt={lastSavedAt}
            />
          </div>
        </aside>

        {/* Active section card */}
        <div className="flex min-w-0 flex-1 flex-col gap-6">
          <div className="flex flex-col gap-2">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Section {activeIndex} of {SECTION_KEYS.length} · {activeState}
            </p>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-2xl font-semibold uppercase tracking-tight">
                {SECTION_LABELS[active]}
              </h2>
              <Badge
                variant={
                  activeFlagged ? "warning" : activeDone ? "success" : "outline"
                }
              >
                {activeFlagged
                  ? "Changes requested"
                  : activeDone
                    ? "Complete"
                    : "In progress"}
              </Badge>
            </div>
          </div>

          {/* Org feedback on this section (canvas `fwnHH`) */}
          {activeReviews.length > 0 && (
            <div className="flex items-start gap-3 rounded-lg border border-warning/40 bg-warning/10 p-4">
              <MessageSquareWarning
                className="mt-0.5 h-5 w-5 shrink-0 text-warning"
                aria-hidden
              />
              <div className="flex min-w-0 flex-col gap-2">
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  Org feedback
                </p>
                <ul className="flex flex-col gap-4">
                  {activeReviews.map((r) => (
                    <li key={r.id} className="text-sm">
                      <Badge
                        variant={r.status === "open" ? "warning" : "success"}
                      >
                        {r.status === "open" ? "Open" : "Resolved"}
                      </Badge>
                      <p className="mt-1 whitespace-pre-wrap text-foreground">
                        {r.comment}
                      </p>
                      <SectionReplyThread
                        slug={props.slug}
                        reviewId={r.id}
                        replies={r.replies}
                        viewerUserId={props.viewerUserId}
                      />
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          {/* Active section fields */}
          <section className="flex flex-col gap-5 rounded-xl border border-border p-5">
            <p className="text-xs text-muted-foreground">
              {isSectionComplete(
                active,
                toSectionData(props.campName, values, hasLayout),
              )
                ? "All required fields complete."
                : "Required fields are marked with *."}
            </p>

            {active === "identity" && (
              <>
                <div className="rounded-lg border border-dashed border-border p-3 text-sm">
                  <span className="text-muted-foreground">Camp name: </span>
                  <span className="font-medium text-foreground">
                    {props.campName}
                  </span>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Your camp name is set on the camp page and can&apos;t change
                    here.
                  </p>
                </div>
                <WordLimitedTextArea
                  id="s1-description"
                  label="Camp description"
                  required
                  hint="What is your camp, in a nutshell? Public in the directory once approved."
                  value={values.campDescription}
                  onChange={(v) => update({ campDescription: v })}
                  onCommit={commit}
                />
                <TextField
                  id="s1-contact-email"
                  label="Contact email"
                  required
                  type="email"
                  hint="The camp lead's email — AfrikaBurn's main point of contact."
                  value={values.s1ContactEmail}
                  onChange={(v) => update({ s1ContactEmail: v })}
                  onCommit={commit}
                />
                <div className="grid gap-4 sm:grid-cols-2">
                  <TextField
                    id="s1-alt-name"
                    label="Alternative contact (name)"
                    value={values.s1AltContactName}
                    onChange={(v) => update({ s1AltContactName: v })}
                    onCommit={commit}
                  />
                  <TextField
                    id="s1-alt-phone"
                    label="Alternative contact (phone)"
                    value={values.s1AltContactPhone}
                    onChange={(v) => update({ s1AltContactPhone: v })}
                    onCommit={commit}
                  />
                </div>
                <TextField
                  id="s1-alt-email"
                  label="Alternative contact (email)"
                  type="email"
                  value={values.s1AltContactEmail}
                  onChange={(v) => update({ s1AltContactEmail: v })}
                  onCommit={commit}
                />
              </>
            )}

            {active === "lnt" && (
              <>
                <TextAreaField
                  id="s2-plan"
                  label="Leave No Trace plan"
                  required
                  rows={5}
                  hint="Your MOOP plan, grey-water handling, and waste streams."
                  value={values.s2LntPlan}
                  onChange={(v) => update({ s2LntPlan: v })}
                  onCommit={commit}
                />
                <div className="grid gap-4 sm:grid-cols-3">
                  <TextField
                    id="s2-lead-name"
                    label="LNT lead name"
                    required
                    hint="A separate person from the camp lead."
                    value={values.s2LntLeadName}
                    onChange={(v) => update({ s2LntLeadName: v })}
                    onCommit={commit}
                  />
                  <TextField
                    id="s2-lead-phone"
                    label="LNT lead phone"
                    required
                    value={values.s2LntLeadPhone}
                    onChange={(v) => update({ s2LntLeadPhone: v })}
                    onCommit={commit}
                  />
                  <TextField
                    id="s2-lead-email"
                    label="LNT lead email"
                    required
                    type="email"
                    value={values.s2LntLeadEmail}
                    onChange={(v) => update({ s2LntLeadEmail: v })}
                    onCommit={commit}
                  />
                </div>
              </>
            )}

            {active === "participation" && (
              <>
                <TextAreaField
                  id="s3-plan"
                  label="Participation plan"
                  required
                  rows={6}
                  hint="What will your camp offer and gift? Take all the space you need."
                  value={values.s3ParticipationPlan}
                  onChange={(v) => update({ s3ParticipationPlan: v })}
                  onCommit={commit}
                />
                <CheckGroup
                  label="Operating hours"
                  required
                  options={OPERATING_HOURS}
                  value={values.s3OperatingHours}
                  onChange={(v) => {
                    update({ s3OperatingHours: v });
                    setTimeout(commit, 0);
                  }}
                />
                <YesNoField
                  label="Gifting food?"
                  required
                  hint="Food or drink gifts qualify for the morning quiet-hours exception."
                  value={values.s3GiftingFood}
                  onChange={(v) => {
                    update({ s3GiftingFood: v });
                    setTimeout(commit, 0);
                  }}
                />
                <TextAreaField
                  id="s3-schedule"
                  label="Schedule detail (optional)"
                  rows={3}
                  value={values.s3ScheduleDetail}
                  onChange={(v) => update({ s3ScheduleDetail: v })}
                  onCommit={commit}
                />
              </>
            )}

            {active === "size_logistics" && (
              <>
                <div className="grid gap-4 sm:grid-cols-2">
                  <NumberField
                    id="s4-population"
                    label="Expected population"
                    required
                    hint="Roughly how many campers, e.g. 45."
                    value={values.s4ExpectedPopulation}
                    onChange={(v) => updateS4({ s4ExpectedPopulation: v })}
                    onCommit={commit}
                  />
                  {props.safety && (
                    <div className="sm:col-span-2">
                      <WaterEstimateBox
                        estimate={waterEstimateLitres({
                          population: values.s4ExpectedPopulation,
                          firstArrivalDate: values.s4FirstArrivalDate,
                          editionEndDate: props.safety.editionEndDate,
                        })}
                        arrivalLabel={dayLabel(values.s4FirstArrivalDate)}
                        endLabel={dayLabel(props.safety.editionEndDate) ?? ""}
                      />
                    </div>
                  )}
                  <TextField
                    id="s4-arrival"
                    label="First arrival date"
                    required
                    type="date"
                    hint="When your first member arrives on site."
                    value={values.s4FirstArrivalDate}
                    onChange={(v) => updateS4({ s4FirstArrivalDate: v })}
                    onCommit={commit}
                  />
                  <TextField
                    id="s4-dimensions"
                    label={
                      hasLayout
                        ? "Camp area dimensions (optional)"
                        : "Camp area dimensions"
                    }
                    required={!hasLayout}
                    placeholder="e.g. 20m x 15m"
                    hint={
                      hasLayout
                        ? `From your layout: ${props.layout?.plotSize}. Add a note only if it differs.`
                        : "Width x depth in metres."
                    }
                    value={values.s4AreaDimensions}
                    onChange={(v) => updateS4({ s4AreaDimensions: v })}
                    onCommit={commit}
                  />
                </div>
                {props.layout && (
                  <LayoutSectionCard
                    slug={props.slug}
                    layout={{ ...props.layout, canStart: rowExists }}
                  />
                )}
                {props.layout && props.safety && (
                  <ExtinguisherGuidance
                    slug={props.slug}
                    estimate={props.safety.extinguishers}
                  />
                )}
                <LayoutUploads
                  urls={values.s4LayoutUploadUrls}
                  blobConfigured={props.blobConfigured}
                  onChange={(urls) => updateS4({ s4LayoutUploadUrls: urls })}
                  onCommit={commit}
                />
                {props.safety && (
                  <SafetyGates
                    slug={props.slug}
                    values={values}
                    safety={props.safety}
                    onChange={(patch) => {
                      updateS4(patch);
                      setTimeout(commit, 0);
                    }}
                  />
                )}
              </>
            )}

            {active === "sound_placement" && (
              <>
                <RadioChoiceGroup
                  label="Sound level (SOOP)"
                  required
                  hint="Pick the loudest you'll get. This decides which zone you're placed in."
                  footnote="SOOP = Sound Out Of Place — how loud you are, relative to your camp neighbours."
                  options={SOUND_SCALE.map((s) => ({
                    value: s.value,
                    label: s.label,
                    blurb: s.blurb,
                  }))}
                  value={values.s5AmplifiedMusic}
                  onChange={(v) => {
                    update({ s5AmplifiedMusic: v });
                    setTimeout(commit, 0);
                  }}
                />
                <TextAreaField
                  id="s5-sound-plan"
                  label="Sound plan"
                  rows={4}
                  hint="Equipment, playing times, and how you'll keep within quiet hours. Required if you're bringing amplification."
                  value={values.s5SoundPlan}
                  onChange={(v) => update({ s5SoundPlan: v })}
                  onCommit={commit}
                />
                <div className="grid gap-4 sm:grid-cols-2">
                  <PlacementSelect
                    label="Placement — first choice"
                    required
                    options={zones.map((z) => ({
                      value: z.value,
                      label: z.label,
                      blurb: z.blurb,
                    }))}
                    value={values.s5PlacementFirstChoice}
                    onChange={(v) => {
                      update({ s5PlacementFirstChoice: v });
                      setTimeout(commit, 0);
                    }}
                    flagNote={
                      activeReviews.some((r) => r.status === "open")
                        ? "The placement team asked you to reconsider this."
                        : undefined
                    }
                  />
                  <PlacementSelect
                    label="Placement — second choice"
                    options={zones.map((z) => ({
                      value: z.value,
                      label: z.label,
                      blurb: z.blurb,
                    }))}
                    value={values.s5PlacementSecondChoice}
                    onChange={(v) => {
                      update({ s5PlacementSecondChoice: v });
                      setTimeout(commit, 0);
                    }}
                  />
                </div>
                <TextField
                  id="s5-neighbour"
                  label="Neighbour request (optional)"
                  hint="Name other camps you'd like to be placed near."
                  value={values.s5NeighbourRequest}
                  onChange={(v) => update({ s5NeighbourRequest: v })}
                  onCommit={commit}
                />
                <div className="flex flex-col gap-2">
                  <ChoiceGroup
                    label="Family-friendly?"
                    required
                    options={FAMILY_CHOICES}
                    value={family.choice}
                    onChange={(choice) => {
                      const composed = family.detail
                        ? `${choice} — ${family.detail}`
                        : choice;
                      update({ s5FamilyFriendly: composed });
                      setTimeout(commit, 0);
                    }}
                  />
                  {/* The detail is stored INSIDE `s5FamilyFriendly` as
                      "<choice> — <detail>", so it cannot exist without a
                      choice. This field used to invent one: typing here while
                      the required question was unanswered defaulted the choice
                      to "Maybe" and wrote it, which meant a camp could answer
                      "Maybe" to whether it was family-friendly — and mark the
                      whole section complete — without ever being asked. The
                      optional field is therefore restricted until the required
                      one is answered, with the reason shown. */}
                  <TextField
                    id="s5-family-detail"
                    label="Family-friendly detail (optional)"
                    disabled={family.choice === null}
                    hint={
                      family.choice === null
                        ? "Answer Family-friendly? above first — this detail is saved alongside that answer."
                        : undefined
                    }
                    value={family.detail || null}
                    onChange={(detail) => {
                      const choice = family.choice;
                      if (!choice) return; // never answer the question for them
                      update({
                        s5FamilyFriendly: detail
                          ? `${choice} — ${detail}`
                          : choice,
                      });
                    }}
                    onCommit={commit}
                  />
                </div>
              </>
            )}

            {active === "suppliers_commerce" && (
              <>
                <SupplierPicker
                  suppliers={props.suppliers}
                  selectedIds={values.supplierIds}
                  onChangeSelected={(ids) => update({ supplierIds: ids })}
                  onCommitSelected={commit}
                  note={values.s6SuppliersNote}
                  onChangeNote={(v) => update({ s6SuppliersNote: v })}
                  onCommitNote={commit}
                />
                <YesNoField
                  label="Paid performers?"
                  required
                  value={values.s6PaidPerformers}
                  onChange={(v) => {
                    update({ s6PaidPerformers: v });
                    setTimeout(commit, 0);
                  }}
                />
                <TextAreaField
                  id="s6-fee"
                  label="Camp fee structure"
                  required
                  rows={4}
                  hint="How does the camp fund itself?"
                  value={values.s6FeeStructure}
                  onChange={(v) => update({ s6FeeStructure: v })}
                  onCommit={commit}
                />
                <NumberField
                  id="s6-budget"
                  label="Expected budget in ZAR (optional)"
                  value={values.s6ExpectedBudgetZar}
                  onChange={(v) => update({ s6ExpectedBudgetZar: v })}
                  onCommit={commit}
                />
                <AckRow
                  checked={values.s6PlugAndPlayAck === true}
                  onChange={(e) => {
                    update({ s6PlugAndPlayAck: e.currentTarget.checked });
                    setTimeout(commit, 0);
                  }}
                >
                  <span className="font-medium text-foreground">
                    Plug &amp; Play acknowledgement{" "}
                    <span className="text-accent" aria-hidden>
                      *
                    </span>
                  </span>
                  <span className="mt-0.5 block text-muted-foreground">
                    We understand AfrikaBurn is a decommodified event: our camp
                    is participant-run, not a paid turnkey (&ldquo;plug &amp;
                    play&rdquo;) operation, and we commit to gifting and
                    communal effort over commerce.
                  </span>
                </AckRow>
              </>
            )}
          </section>
        </div>
      </div>

      {/* Submit area (source canvas `kDSa7`) — the gate stays locked until the
          Form 1 sections are complete. */}
      <div className="flex flex-col gap-4 border-t border-border pt-6">
        {!allComplete && (
          <>
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Lock className="h-4 w-4 shrink-0" aria-hidden />
              Submit opens once the Form 1 sections are complete
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Still needed:
              </span>
              {missing.map((k) => (
                <span
                  key={k}
                  className="inline-flex items-center gap-1.5 rounded-full border border-warning/40 bg-warning/10 px-2.5 py-0.5 text-xs text-foreground"
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full bg-warning"
                    aria-hidden
                  />
                  {SECTION_LABELS[k]}
                </span>
              ))}
            </div>
          </>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button
            type="button"
            variant="ghost"
            onClick={handleWithdraw}
            className="text-muted-foreground hover:text-destructive"
          >
            Withdraw registration
          </Button>
          <Button
            type="button"
            onClick={handleSubmit}
            disabled={!allComplete || submitting}
          >
            {submitting ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : allComplete ? (
              <Send className="h-4 w-4" aria-hidden />
            ) : (
              <Lock className="h-4 w-4" aria-hidden />
            )}
            {props.status === "changes_requested"
              ? "Resubmit registration"
              : "Submit registration"}
          </Button>
        </div>
      </div>
    </div>
  );
}

/**
 * The autosave indicator. `dirty` is load-bearing: the branch used to be
 * `state === "saved" || lastSavedAt`, so from the FIRST successful save onwards
 * the rail read a green "Saved just now" permanently — including while the
 * camp was typing, during the 1.5s debounce, and after any edit that had not
 * been flushed. The one moment a camp checks that line is the moment before it
 * closes the tab, and it was reassuring them about work the server did not have.
 */
function SaveStatus({
  state,
  dirty,
  lastSavedAt,
}: {
  state: SaveState;
  /** Edits on screen that the server does not hold yet. */
  dirty: boolean;
  lastSavedAt: Date | null;
}) {
  let icon: React.ReactNode;
  let text: string;
  if (state === "saving") {
    icon = <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />;
    text = "Saving…";
  } else if (state === "error") {
    icon = <CloudOff className="h-3.5 w-3.5 text-destructive" aria-hidden />;
    text = "Save failed — we'll retry";
  } else if (dirty) {
    icon = <Cloud className="h-3.5 w-3.5" aria-hidden />;
    text = "Unsaved changes — saving shortly";
  } else if (state === "saved" || lastSavedAt) {
    icon = <Cloud className="h-3.5 w-3.5 text-success" aria-hidden />;
    text = "Saved just now";
  } else {
    icon = <Cloud className="h-3.5 w-3.5" aria-hidden />;
    text = "Autosaves as you go";
  }
  return (
    <div
      className="flex items-center gap-1.5 text-xs text-muted-foreground"
      aria-live="polite"
    >
      {icon}
      <span>{text}</span>
    </div>
  );
}

/**
 * G1–G3 and the fire follow-up (docs/specifications/17-registration-power-fire-gas-water.md §"The three
 * gates"). A gate shows the layout's suggestion as selected, marked as such,
 * until the camp saves an answer; an unsaved gate is unanswered for
 * completeness.
 */
function SafetyGates({
  slug,
  values,
  safety,
  onChange,
}: {
  slug: string;
  values: RegistrationValues;
  safety: WizardSafety;
  onChange: (patch: Partial<RegistrationValues>) => void;
}) {
  const s = safety.suggestions;
  // What is shown is exactly what the first edit will adopt (updateS4), so
  // the display and the saved answer cannot disagree.
  const shown = adoptGateSuggestions(
    {
      s4HasGenerator: values.s4HasGenerator,
      s4HasFire: values.s4HasFire,
      s4FireKinds: values.s4FireKinds,
      s4HasGasOrFuel: values.s4HasGasOrFuel,
    },
    s,
  );
  const generator = shown.s4HasGenerator;
  const fire = shown.s4HasFire;
  const gas = shown.s4HasGasOrFuel;
  const fireKinds = shown.s4FireKinds;

  return (
    <section
      aria-labelledby="s4-safety-heading"
      // A rule between each gate, as in source canvas frame GFtHX.
      className="flex flex-col divide-y divide-border border-t border-border [&>*]:py-5 [&>*:last-child]:pb-0"
      data-testid="s4-safety"
    >
      <div>
        <h3
          id="s4-safety-heading"
          className="text-xs font-medium uppercase tracking-wide text-muted-foreground"
        >
          Power, fire &amp; fuel
        </h3>
        <p className="text-xs text-muted-foreground">
          Three yes-or-no questions. If you have fire, we&apos;ll also ask what
          kind.
        </p>
      </div>

      <div className="flex flex-col gap-2">
        <YesNoField
          label="Will you bring a generator?"
          required
          hint="A generator needs fuel and is a sound and fire risk, so we only ask whether you have one — no size or fuel estimate."
          value={generator}
          onChange={(v) => onChange({ s4HasGenerator: v })}
        />
        {values.s4HasGenerator === null && s.generator ? (
          <SuggestedNote what="a generator" />
        ) : values.s4HasGenerator === null ? (
          <UnansweredNote />
        ) : null}
        <PolicyLink policy="generator" />
      </div>

      <div className="flex flex-col gap-2">
        <YesNoField
          label="Will your camp have any fire?"
          required
          hint="Braai, brazier, burn barrel, fire pit, gas cooking or heating, flame effects or fire performance."
          value={fire}
          onChange={(v) => onChange({ s4HasFire: v })}
        />
        {values.s4HasFire === null && s.fire ? (
          <SuggestedNote what="a fire pit" />
        ) : values.s4HasFire === null ? (
          <UnansweredNote />
        ) : null}
        {fire === true ? (
          // The policy link sits inside the follow-up (source canvas frame GFtHX).
          <div className="ml-1 flex flex-col gap-2 border-l-2 border-primary/50 pl-4">
            <FireKindsField
              options={FIRE_KIND_FORM_ORDER.map((k) => ({
                value: k,
                label: FIRE_KIND_LABELS[k],
              }))}
              value={[...(fireKinds ?? [])]}
              onChange={(kinds) =>
                onChange({ s4HasFire: true, s4FireKinds: kinds })
              }
            />
            <PolicyLink policy="fire" />
          </div>
        ) : (
          <PolicyLink policy="fire" />
        )}
      </div>

      <div className="flex flex-col gap-2">
        <YesNoField
          label="Will you bring LPG gas or liquid fuel?"
          required
          hint="Gas bottles, or petrol, diesel or paraffin — for cooking, heating or a generator."
          value={gas}
          onChange={(v) => onChange({ s4HasGasOrFuel: v })}
        />
        {values.s4HasGasOrFuel === null && s.gas ? (
          <SuggestedNote what="gas storage" />
        ) : values.s4HasGasOrFuel === null ? (
          <UnansweredNote />
        ) : null}
        {gas === true ? (
          <div className="ml-1 flex flex-col gap-2 border-l-2 border-primary/50 pl-4">
            <GasFuelRecordCard slug={slug} gasFuel={safety.gasFuel} />
            <PolicyLink policy="gasFuel" />
          </div>
        ) : (
          <PolicyLink policy="gasFuel" />
        )}
      </div>

      <SafetyChecklistFooter />
    </section>
  );
}
