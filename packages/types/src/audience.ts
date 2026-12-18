import { z } from "zod";
import { Questionnaire } from "./questionnaire";
import { OfficerKey } from "./roles";

// Questionnaire audience targeting + activation inputs (docs/technical-spec/10-questionnaire-engine.md
// §"Authoring levels & audiences"). The builder writes a
// `questionnaire_definitions` row (a `Questionnaire` — see ./questionnaire);
// an ACTIVATION pairs that definition with an edition, an audience spec, and
// options (blocking / due date). Resolving the audience at send time is the
// pure `resolveAudience` function in @quagga/core.
//
// This file is the VALIDATION authority for the audience shapes; the storage
// authority is `questionnaire_activations.audience` (jsonb) +
// `authored_scope` / `group_id` columns in @quagga/db schema.ts. The two must
// stay in sync.

/**
 * Where an activation was authored, mirrored on
 * `questionnaire_activations.authored_scope`. `org` = the Organiser Console
 * (org_staff/god); `group` = a project's own dashboard (its lead/admin). This
 * is the hard boundary results visibility never crosses.
 *
 * Keep in sync with `questionnaireAuthoredScopeEnum` in @quagga/db schema.ts.
 */
export const QuestionnaireAuthoredScope = z.enum(["org", "group"]);
export type QuestionnaireAuthoredScope = z.infer<
  typeof QuestionnaireAuthoredScope
>;

/**
 * Org-level OUTBOUND audience selectors (docs/technical-spec/10-questionnaire-engine.md table). An outbound
 * activation targets one or more of these; each resolves to a set of user ids
 * in @quagga/core's `resolveAudience`. Grant-requester selectors resolve to
 * empty sets until the MV/art registration flows ship — that is expected.
 */
export const OrgOutboundSelector = z.enum([
  // every burner with a Burner Bio for the active edition
  "all_current_burners",
  // leads/admins of any theme_camp group
  "camp_leads",
  // leads/admins of camps with an approved registration this edition
  "registered_camp_leads",
  // leads/admins of mutant_vehicle groups
  "mv_leads",
  // MV groups whose current-edition registration has grants_interest = true
  "mv_grant_requesters",
  // leads/admins of artwork groups
  "art_leads",
  // artwork groups with grants_interest = true this edition
  "art_grant_requesters",
]);
export type OrgOutboundSelector = z.infer<typeof OrgOutboundSelector>;

/** All outbound selectors, for building a picker UI. */
export const ORG_OUTBOUND_SELECTORS = OrgOutboundSelector.options;

/** Human labels for the outbound selectors (audience picker copy). */
export const ORG_OUTBOUND_SELECTOR_LABELS: Record<OrgOutboundSelector, string> =
  {
    all_current_burners: "All current burners",
    camp_leads: "Theme camp leads",
    registered_camp_leads: "Registered camp leads",
    mv_leads: "Mutant vehicle leads",
    mv_grant_requesters: "MV grant requesters",
    art_leads: "Artwork leads",
    art_grant_requesters: "Art grant requesters",
  };

/**
 * Org INTERNAL audience — org members only. Appears solely in the Organiser
 * Console (never the participant app).
 */
export const OrgInternalAudience = z.object({
  kind: z.literal("org_internal"),
});
export type OrgInternalAudience = z.infer<typeof OrgInternalAudience>;

/** Org OUTBOUND audience — one or more outbound selectors. */
export const OrgOutboundAudience = z.object({
  kind: z.literal("org_outbound"),
  selectors: z.array(OrgOutboundSelector).min(1),
});
export type OrgOutboundAudience = z.infer<typeof OrgOutboundAudience>;

/**
 * Org OFFICER audience (docs/technical-spec/05-camp-roles-and-officers.md §"Officer roles"): target the members
 * assigned a given officer role across every REGISTERED camp, regardless of
 * camp-level aliases (officers are never aliasable). E.g. "All registered Sound
 * Officers". Only ACCEPTED officer assignments in registered camps resolve.
 */
export const OrgOfficerAudience = z.object({
  kind: z.literal("org_officer"),
  officerKeys: z.array(OfficerKey).min(1),
});
export type OrgOfficerAudience = z.infer<typeof OrgOfficerAudience>;

/** Human labels for officer audience selectors ("All registered X"). */
export const OFFICER_AUDIENCE_LABELS: Record<
  z.infer<typeof OfficerKey>,
  string
> = {
  lnt_officer: "All registered LNT Leads",
  safety_officer: "All registered Safety Officers",
  fire_safety_officer: "All registered Safety Barons",
  sound_officer: "All registered Sound Officers",
  safety_monitor: "All registered Safety Monitors",
};

/**
 * Org SUPPLIERS audience (notifications-spec §"Audiences"; design frame `U8CqE`
 * "Suppliers"): broadcast to every supplier that has claimed a portal account.
 * Suppliers are a DIFFERENT account kind from burners — they are not in any
 * `memberships`/`bios` set — so this resolves through `suppliers.user_id`
 * (the account link established by claim-by-email). Accountless catalog rows
 * (`user_id` null) have nobody to notify and resolve to nothing.
 */
export const OrgSuppliersAudience = z.object({
  kind: z.literal("org_suppliers"),
});
export type OrgSuppliersAudience = z.infer<typeof OrgSuppliersAudience>;

/** How long someone has been with THIS camp (epic #54, Ryan 28 Sep 2026):
 * `new` = no earlier edition with the camp; `returning` = has been with it
 * before. Relative to the camp, never to AfrikaBurn — a ten-burn veteran who
 * joined this camp this year is new to it. */
export const CampTenure = z.enum(["new", "returning"]);
export type CampTenure = z.infer<typeof CampTenure>;

/** The structural roles a project audience may be narrowed to. `admin` is the
 * co-lead. */
export const ProjectStructuralRole = z.enum(["lead", "admin", "member"]);
export type ProjectStructuralRole = z.infer<typeof ProjectStructuralRole>;

/**
 * How a project audience picks its people: the whole project, chosen custom
 * roles, or chosen camp teams (docs/specifications/15-team-audiences.md). `teams` is only
 * valid for camp ANNOUNCEMENTS and camp MEETINGS — questionnaires, onboarding
 * and org bulletins refuse it at their boundary (`AudienceSpecWithoutTeams`).
 */
export const ProjectAudienceMode = z.enum(["everyone", "roles", "teams"]);
export type ProjectAudienceMode = z.infer<typeof ProjectAudienceMode>;

/** Teams one announcement or meeting may be addressed to. */
export const AUDIENCE_MAX_TEAMS = 100;

/**
 * PROJECT audience — the project's own members: everyone, a subset by custom
 * project role, or (announcements and meetings only) a subset by camp team.
 * `groupId` is the project group; `roleIds` are `project_roles.id` values
 * (ignored unless `mode` is `roles`); `teamIds` are `shift_teams.id` values
 * (ignored unless `mode` is `teams`). `teamIds` is optional so every row
 * written before team audiences existed keeps its exact meaning.
 */
export const ProjectAudience = z.object({
  kind: z.literal("project"),
  groupId: z.string().min(1),
  mode: ProjectAudienceMode,
  roleIds: z.array(z.string().min(1)).default([]),
  teamIds: z.array(z.string().min(1)).max(AUDIENCE_MAX_TEAMS).optional(),
  // --- Narrowing filters (camp onboarding, epic #54) ----------------------
  // Both OPTIONAL and both only ever SUBTRACT from what mode/roleIds reach:
  // absent means "no filter", which is exactly how every audience written
  // before them resolves, so no stored row changes meaning. Because they can
  // only narrow, the send-scope check on mode/roleIds stays sufficient.
  /** Only people new to / returning to the camp. Absent = both. */
  tenure: z.array(CampTenure).min(1).max(2).optional(),
  /** Only people holding one of these structural roles. Absent = all three. */
  structuralRoles: z.array(ProjectStructuralRole).min(1).max(3).optional(),
});
export type ProjectAudience = z.infer<typeof ProjectAudience>;

/** The audience spec stored on `questionnaire_activations.audience`. */
export const AudienceSpec = z.discriminatedUnion("kind", [
  OrgInternalAudience,
  OrgOutboundAudience,
  OrgOfficerAudience,
  OrgSuppliersAudience,
  ProjectAudience,
]);
export type AudienceSpec = z.infer<typeof AudienceSpec>;

/** True for a project audience addressed to camp teams. */
export function isTeamAudience(spec: AudienceSpec | null | undefined): boolean {
  return spec?.kind === "project" && spec.mode === "teams";
}

/** The refusal every non-team surface gives a team audience. */
export const TEAM_AUDIENCE_REFUSED =
  "Teams can only be chosen for camp announcements and meetings.";

/**
 * An audience spec for a surface that does NOT take teams — questionnaires,
 * onboarding and org bulletins (docs/specifications/15-team-audiences.md §"Out of scope").
 * The shared shape gained `mode: "teams"`; these boundaries refuse it rather
 * than letting it resolve to nobody (or, worse, be read as "everyone").
 */
export const AudienceSpecWithoutTeams = AudienceSpec.refine(
  (spec) => !isTeamAudience(spec),
  { message: TEAM_AUDIENCE_REFUSED },
);

/** The authored scope implied by an audience spec (org vs group). */
export function authoredScopeForAudience(
  spec: AudienceSpec,
): QuestionnaireAuthoredScope {
  return spec.kind === "project" ? "group" : "org";
}

/** The owning group id for a group-scoped audience, else null (org-scoped). */
export function groupIdForAudience(spec: AudienceSpec): string | null {
  return spec.kind === "project" ? spec.groupId : null;
}

// --- Builder + activation inputs ----------------------------------------
// Boundary schemas the builder/activation route handlers parse. Reuse the
// existing `Questionnaire` field types wholesale.

/**
 * Create/edit a questionnaire definition. `key` absent = create (the server
 * derives a slug key); present = edit an existing definition.
 */
export const QuestionnaireBuilderInput = z.object({
  key: z.string().min(1).optional(),
  title: z.string().min(1),
  description: z.string().optional(),
  definition: Questionnaire,
});
export type QuestionnaireBuilderInput = z.infer<
  typeof QuestionnaireBuilderInput
>;

/**
 * Activate a definition against an edition + audience with delivery options.
 * `dueAt` is an ISO-8601 string or null; the route converts it to a Date.
 */
export const QuestionnaireActivationInput = z.object({
  questionnaireKey: z.string().min(1),
  version: z.string().min(1),
  title: z.string().min(1),
  description: z.string().optional(),
  editionId: z.string().min(1),
  audience: AudienceSpecWithoutTeams,
  blocking: z.boolean().default(true),
  dueAt: z.string().min(1).nullable().default(null),
});
export type QuestionnaireActivationInput = z.infer<
  typeof QuestionnaireActivationInput
>;
