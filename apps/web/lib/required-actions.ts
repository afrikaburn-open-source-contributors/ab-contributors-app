import "server-only";

import { cache } from "react";
import { and, asc, eq, ne, sql } from "drizzle-orm";
import type { RequiredActionLike } from "@quagga/core";
import {
  BURNER_BIO_ACTION_KEY,
  isParticipantFacingActivation,
  parseActivationActionKey,
} from "@quagga/core";
import { activeMembership } from "@quagga/db";
import { db, schema, type Tx } from "./db";
import { getActiveEdition } from "./edition";

// The code-side action-key → route registry (build-spec: the DB stores the key,
// never the component). Only keys with a built page appear here.
const ACTION_ROUTES: Record<string, string> = {
  [BURNER_BIO_ACTION_KEY]: "/onboarding",
};

/**
 * Route that satisfies a required-action key, or null if none is built. Static
 * keys (the Burner Bio) come from the registry; questionnaire-activation keys
 * (`questionnaire:<id>`) route dynamically to the shared fill page — this is
 * what lets BOTH org-outbound and project-authored activations gate/land here.
 */
export function actionRoute(actionKey: string): string | null {
  const activationId = parseActivationActionKey(actionKey);
  if (activationId) return `/questionnaires/${activationId}`;
  return ACTION_ROUTES[actionKey] ?? null;
}

/**
 * Ensure a pending `required_actions` row exists for this user + edition + key.
 * Idempotent; a completed row is left untouched.
 *
 * PER EDITION (migration 0024). The key used to be (user, action_key), so an
 * action satisfied once was satisfied for ever: a burner who completed their
 * Burner Bio in one year had the row marked `completed`, and the next year's
 * gate found that same row and never fired. The bio persists across editions by
 * design, but it has to be CONFIRMED once per burn — details, emergency contact
 * and medical notes are exactly the things that go stale.
 */
export async function ensureRequiredAction(input: {
  userId: string;
  editionId: string;
  actionKey: string;
  type: "questionnaire" | "acknowledgement" | "payment" | "profile_update";
  title: string;
  blocking?: boolean;
}): Promise<void> {
  await db()
    .insert(schema.requiredActions)
    .values({
      userId: input.userId,
      editionId: input.editionId,
      actionKey: input.actionKey,
      type: input.type,
      title: input.title,
      blocking: input.blocking ?? true,
      status: "pending",
    })
    .onConflictDoNothing({
      target: [
        schema.requiredActions.userId,
        schema.requiredActions.editionId,
        schema.requiredActions.actionKey,
      ],
    });
}

/**
 * Mark a required action completed for a user IN ONE EDITION. No-op if it
 * doesn't exist.
 *
 * Scoped to match the key: without the edition this would complete every
 * edition's copy of the action at once, which is the same "satisfied for ever"
 * bug from the other direction.
 *
 * `tx` MATTERS. Clearing the gate is the second half of a pair: something also
 * recorded the work as done (the Burner Bio stamps `burner_bios.completed_at`).
 * If those two halves can land separately, the user is left marked complete and
 * still gated — and `/onboarding` bounces a completed bio to `/profile` while
 * the gate bounces `/profile` back, which is a redirect loop with no way out.
 * Callers that write the "done" marker themselves MUST pass their transaction
 * handle so both commit or neither does. Omitting it keeps the old
 * single-write behaviour for callers that have nothing to pair with.
 */
export async function completeRequiredAction(
  userId: string,
  editionId: string,
  actionKey: string,
  tx?: Tx,
): Promise<void> {
  await (tx ?? db())
    .update(schema.requiredActions)
    .set({ status: "completed", completedAt: new Date() })
    .where(
      and(
        eq(schema.requiredActions.userId, userId),
        eq(schema.requiredActions.editionId, editionId),
        eq(schema.requiredActions.actionKey, actionKey),
        // A WAIVED action stays waived. Archiving a camp member waives their
        // pending questionnaires from that camp (CDB-036); an answer that
        // still reaches here must not flip it to "completed" and so read, in
        // the camp's results, as a former member having taken part.
        ne(schema.requiredActions.status, "waived"),
      ),
    );
}

/**
 * All of a user's required actions, oldest first — the participant-app gating
 * spine reads this. Org-INTERNAL questionnaire activations are excluded: they
 * gate the org console only and must never gate/route the participant app, even
 * for an org_staff/god who is also a camp user (spec §"Authoring levels").
 * Rows with no activation (the Burner Bio) are kept via the LEFT JOIN + null
 * audience.
 *
 * Request-scoped (`cache`): the hard gate consults this on essentially every
 * gated surface, and several pages ask twice (once through `enforceGate`, once
 * to render the pending-questionnaire card). Same user, same request, same
 * answer — one query.
 */
export const listRequiredActions = cache(async function listRequiredActions(
  userId: string,
): Promise<RequiredActionLike[]> {
  // SCOPED TO THE ACTIVE EDITION (migration 0024). Resolved here rather than
  // threaded through the two dozen `pendingBlockingRoute` call sites: the
  // question every one of them asks is "is this person blocked RIGHT NOW",
  // which is always about the burn now running. `getActiveEdition` is
  // request-cache()d, so this costs nothing.
  //
  // Without it, making the WRITE per-edition would have been worse than
  // leaving it alone: last edition's pending rows would gate the app for ever.
  const edition = await getActiveEdition();
  if (!edition) return [];
  const rows = await db()
    .select({
      actionKey: schema.requiredActions.actionKey,
      blocking: schema.requiredActions.blocking,
      status: schema.requiredActions.status,
      audience: schema.questionnaireActivations.audience,
      // CLOSING AN ACTIVATION MUST RELEASE ITS GATE. `closeActivation` flips
      // `questionnaire_activations.status` to "closed" and leaves the
      // `required_actions` rows `pending` — and this query never read that
      // column, so a closed questionnaire went on hard-gating every recipient
      // out of the whole app with no way back. "Close" is the ONLY undo for a
      // mis-sent blocking send; it has to mean it.
      //
      // Read here rather than by expiring the action rows, so it is also right
      // for rows written before the fix, and so reopening an activation
      // restores the gate rather than needing a second migration of state.
      activationStatus: schema.questionnaireActivations.status,
      // A CAMP QUESTIONNAIRE GATES ONLY A CURRENT MEMBER OF THAT CAMP (#69).
      // Archiving a member waives their pending rows from that camp
      // (CDB-036), but a send that read its recipients just before the
      // archive committed can still write a new pending, blocking row after
      // it. `mayAnswerForCamp` would then refuse them the fill page, so the
      // gate would point at a form they can never open. Checked here, at read
      // time, so no route by which a former member ends up holding a camp
      // row can gate them — the same rule `firstUnacknowledgedAnnouncement`
      // applies to camp announcements. True for anything not camp-authored
      // (org sends, and rows with no activation like the Burner Bio), with the
      // same test `mayAnswerForCamp` uses, so the gate and the fill page agree.
      mayAnswer: sql<boolean>`(${schema.questionnaireActivations.authoredScope} is distinct from 'group' or ${schema.questionnaireActivations.groupId} is null or exists (select 1 from ${schema.memberships} where ${schema.memberships.groupId} = ${schema.questionnaireActivations.groupId} and ${schema.memberships.userId} = ${userId} and ${activeMembership()}))`,
    })
    .from(schema.requiredActions)
    .leftJoin(
      schema.questionnaireActivations,
      eq(
        schema.questionnaireActivations.id,
        schema.requiredActions.activationId,
      ),
    )
    .where(
      and(
        eq(schema.requiredActions.userId, userId),
        eq(schema.requiredActions.editionId, edition.id),
      ),
    )
    .orderBy(asc(schema.requiredActions.createdAt));
  return rows
    .filter((r) => isParticipantFacingActivation(r.audience))
    .map(({ actionKey, blocking, status, activationStatus, mayAnswer }) => ({
      actionKey,
      // A row whose activation is no longer open still EXISTS (it stays in the
      // inbox and in the audit trail) but it cannot block. `activationStatus`
      // is null for non-questionnaire actions like the Burner Bio, which have
      // no activation and must keep blocking. Likewise a camp row held by a
      // former member of that camp (`mayAnswer` false) stays but cannot block.
      blocking:
        blocking &&
        (activationStatus === null || activationStatus === "open") &&
        mayAnswer !== false,
      status,
    }));
});
