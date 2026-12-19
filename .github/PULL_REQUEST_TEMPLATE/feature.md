<!--
TITLE: Conventional Commits with a workspace scope — see CONTRIBUTING.md.
    type(scope): imperative subject, lowercase, no full stop, <=72 chars
Scopes: web · org · suppliers · core · db · ui · auth · types · geo · e2e · repo
Template: feature — new user-visible behaviour.
Prove: product alignment (Implements) and who is affected.
Requirements: Implements only. Wrong template if Exempt or Modifies (use chore/fix or docs).
Agent: fill the sections after Summary.
-->

<!-- ===== HUMAN START: Summary ===== -->
## Summary

<!-- Fill: why we are doing this. Reasoning only — not what changed. No length cap. Plain Markdown. -->

<!-- ===== HUMAN END: Summary ===== -->

<!-- ===== AGENT START ===== -->

<!-- What Changed: capability the user gains — not files touched. ≤3 sentences AND ≤500 characters. -->
### What Changed

<!-- Requirements: cite PREFIX-NNN IDs this change delivers against
     (docs/requirements/requirements.md). Implements only. -->
### Requirements
**Implements:**

<!-- Specification: path to an approved feature spec under docs/specifications/.
     Required for new behaviour / product features (Decision 017). -->
### Specification
**Approved:** docs/specifications/<file> (approved)

<!-- Surfaces: which apps/consoles and primary audience. -->
### Surfaces
**Apps:** web · org · suppliers
**Audience:** camp leads | burners | org staff | suppliers

<!-- Blast Radius: packages touched; one deploy timing. Keep scannable. -->
### Blast Radius
**Packages:**
**Deploy:** next deploy | user-reachable before review

<!-- Risk Matrix — Privacy: none|camp|org|public-path; Authz: none|UI-only|server-predicate; Data durability: none|additive-migration|destructive; Behaviour change: none|internal|user-visible; Rollback: easy|migrate-forward|hard. Omit any dimension that does not apply (delete the line). Do not write "n/a". -->
### Risk Matrix
**Privacy:**
**Authz:**
**Data durability:**
**Behaviour change:**
**Rollback:**

<!-- Database: "None." When schema.ts / a migration is also in the diff, keep this template and add the
     database template's Generator path section above this one, its Database rows here, and its
     Migration locally / App queries rows under Testing. Never hand-write a migration. -->
### Database
None.

<!-- Testing: Gate alone is not enough for behavioural change. Use [x]/[ ] status lines. -->
### Testing
**Gate:** [ ] `pnpm -w exec turbo run lint typecheck test build`
**E2E:** [ ] shard(s):

<!-- Deliberately not in this PR: one short line of scope honesty. -->
### Deliberately not in this PR

<!-- Notes: decisions, tradeoffs, follow-ups, known tech debt. Default "None." -->
### Notes for the Reviewer
None.

<!-- ===== AGENT END ===== -->
