# Specifications

| Field                  | Value                                                                 |
| ---------------------- | --------------------------------------------------------------------- |
| **Category**           | Product                                                               |
| **Doc status**         | Active                                                                |
| **Normative language** | Descriptive only until a feature-spec format is accepted              |
| **Requirement IDs**    | N/A — index; each future spec cites Requirements IDs                  |
| **Owner / Updated**    | Repo maintainers, 2026-10-14                                          |

Feature **Specifications** describe how a change will work, scoped enough to
implement and review. They are **generated from**
[`docs/requirements/`](../requirements/README.md) and reviewed by engineers
before build.

**No new behaviour or product feature may ship without an approved
Specification** sourced from Requirements. Enforcement is convention and PR
templates (see `CONTRIBUTING.md`); there is no CI check yet.

## Roles

| Role | Responsibility |
| ---- | -------------- |
| **Product Owner / Designer** | Writes Specifications from Requirements |
| **Engineers** | Review and modify Specifications for technical implementation, then build |

## Lifecycle (provisional)

| Status | Meaning |
| ------ | ------- |
| `draft` | Being written; not ready for review |
| `in review` | Open for engineer (and working-group) objections |
| `approved` | Ready to implement; feature PRs must link this file |
| `implemented` | Delivered; keep for history / drift checks |

Exact file naming and body format remain **provisional**. The first port-wave
Spec below is the working pattern (metadata header, behaviour sections,
Requirements IDs, surfaces, out of scope, acceptance). Legacy as-built docs
remain under [`../technical-spec/`](../technical-spec/README.md).

**Spec and feature work.** Every built feature MUST have an accompanying Spec
([Decision 017](../requirements/decisions-record/decision-017-accepted-spec-driven-feature-delivery.md),
Amendment 1). Preferred: the Spec is `approved` before the feature work starts.
Permitted: Spec and implementation in one PR, provided the Spec is reviewed as
a Spec and is `approved` before that PR merges. Merging code never approves a
Spec, and the two must stay in step.

## Index

| Spec | Status | Requirements (primary) | Depends on |
| ---- | ------ | ---------------------- | ---------- |
| [`01-access-expiry-carry-forward-projects-campmates.md`](01-access-expiry-carry-forward-projects-campmates.md) | `approved` | `SEC-019`; `PREVYR-001/009/010/014`; `CREATIVE-007/014/017/019`; `CORE-002`; `CDB-007` | — |
| [`02-camp-announcements-and-direct-messages.md`](02-camp-announcements-and-direct-messages.md) | `approved` | `COMM-008`, `COMM-012`, `COMM-018` | Spec 01 |
| [`03-camp-roster-and-placement-notify.md`](03-camp-roster-and-placement-notify.md) | `approved` | `CDB-011`–`014`, `CDB-028`, `CDB-030`–`033`; placement notify (no ID) | Spec 02 |
| [`04-archive-former-camp-members.md`](04-archive-former-camp-members.md) | `approved` | `CDB-036` | Spec 03 |
| [`05-camp-shifts.md`](05-camp-shifts.md) | `approved` | `CORE-003`; in-wave `SHIFT-001`–`005`, `008`, `010`, `012`–`013`, `017`–`022`, `025`–`026` | Spec 04 |
| [`06-camp-onboarding-preset.md`](06-camp-onboarding-preset.md) | `approved` | `ONBOARD-019`, `ONBOARD-020` (+ `015`–`018`, `022`) | Spec 05 |
| [`07-hardening-invite-revoke-id-retention.md`](07-hardening-invite-revoke-id-retention.md) | `approved` | `SEC-020`; invite lifecycle (`CDB-027` hardening) | Spec 06 |
| [`08-sign-in-with-afrikaburn.md`](08-sign-in-with-afrikaburn.md) | `in review` | `SEC-024`; touches `SEC-013`–`016` | Decision 019; Decision 002; client from AfrikaBurn IT |
| [`09-work-access-pass-requests.md`](09-work-access-pass-requests.md) | `approved` | `WAP-001/003/004/005/007/008/009/015` | Spec 06 |
| [`10-camp-statistics.md`](10-camp-statistics.md) | `approved` | `STATS-011/017/018/019/022–027/030/031` | Spec 09 |
| [`11-camp-budget-dues-and-claims.md`](11-camp-budget-dues-and-claims.md) | `approved` | `BUDGET-003–009/011–013/015–018/021/052/054/057/058/060–062`, `PAY-010–012/018–020` (records) | Spec 10 |
| [`12-camp-layout-editor.md`](12-camp-layout-editor.md) | `approved` (held for Decision 011) | `CORE-008`, `LAYOUT-001–039/043`, `TENT-001–003/005–010/013/014/016–027/029`, `REG-012`, `PREVYR-005` | Spec 11 |
| [`13-camp-meetings-and-calendar.md`](13-camp-meetings-and-calendar.md) | `approved` | `COMM-011`; partial `COMM-010` | Spec 12 |
| [`14-camp-teams-and-team-chat.md`](14-camp-teams-and-team-chat.md) | `approved` | `COMM-014`; partial `COMM-008/012/013/016`, `CORE-003` | Spec 13 |
| [`15-team-audiences.md`](15-team-audiences.md) | `approved` | partial `COMM-011/012`; touches `COMM-014` | Spec 14 |
| [`16-member-notes-and-duplicate-hints.md`](16-member-notes-and-duplicate-hints.md) | `approved` | `CDB-025`; partial `CDB-034/037/038/040/042/043`, `SEC-013/014/016/020` | Spec 15 |
| [`17-registration-power-fire-gas-water.md`](17-registration-power-fire-gas-water.md) | `approved` | partial `REG-013/015/016/017/021`, `PREVYR-006/007`; not built `REG-020`, `PREVYR-017/019/020/021` | Spec 16 |

Each Spec includes an **Implementation gaps / drift** section: review notes
against Behaviour and Requirements; they do not change Behaviour and do not
authorize code fixes in the same PR.
