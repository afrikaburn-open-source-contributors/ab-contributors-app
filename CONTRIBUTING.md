# Contributing

Thanks for being here. This is the AfrikaBurn Theme Camp App (Quagga
Portal) — three apps serving burners, AfrikaBurn's organisers, and the
suppliers who work with them. It is volunteer-built and **already live**,
with real people's information in it. That second part shapes most of the
rules below.

This project follows a [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md). See
[`GOVERNANCE.md`](GOVERNANCE.md) for how decisions get made and
[`MAINTAINERS.md`](MAINTAINERS.md) for who currently reviews and merges.

You do not need to be a backend engineer to contribute. Most of the work is
front-end, design and wording, and none of it needs you to understand the
database.

**Before anything else: the app is live, so never test against it.** Run it
locally. [`SECURITY.md`](SECURITY.md) explains why in more detail, and it is the
one rule with no exceptions.

## Getting set up

You need **Node 24**, **pnpm** (matching `packageManager` in the root
`package.json`), **Docker** (only for the end-to-end tests — skip it if you are
doing front-end work), and **Aikido Safe Chain** wrapping `pnpm` so installs are
checked for malware and packages newer than 48 hours (threat model C6).

```bash
# 1. Node 24 and pnpm on PATH (corepack or https://pnpm.io/installation)
# 2. Wrap pnpm with Safe Chain (once per machine; pin + checksum verified)
./scripts/install-safe-chain.sh
# restart your terminal so the pnpm alias loads
pnpm safe-chain-verify            # must print: OK: Safe-chain works!

pnpm install
pnpm --filter @quagga/web dev          # participant app  → localhost:3000
pnpm --filter @quagga/org dev          # organiser console → localhost:3001
pnpm --filter @quagga/suppliers dev    # supplier portal   → localhost:3002
```

CI runs the same installer with `--ci` before every `pnpm install`, and a
dedicated **safe-chain · malware canary** job runs
`./scripts/verify-safe-chain.sh` (tries to install Aikido's `safe-chain-test`
package in a throwaway directory and asserts Safe Chain refuses it). Project
policy for the age gate lives in [`.aikido`](.aikido) at the repo root. A
Dependabot bump of a package published less than 48 hours ago will fail CI
until that window passes — that is intentional.


**Everything boots without a database.** There is no `.env` to beg for and no
secret to be handed. Screens that need data render an honest "not configured"
state instead of crashing, which is deliberate — it means a designer or
front-end contributor can run the real app on day one and see real layouts.

When you _do_ want real data locally:

```bash
pnpm e2e:local                    # brings up Postgres, migrates, seeds, runs everything
pnpm e2e:local specs/new-burner   # ...or just one persona
```

That seeds fake camps and fake burners. No real person is ever in it.

## Where things live

```
apps/web           participant app     — what burners see
apps/org           organiser console   — AfrikaBurn staff
apps/suppliers     supplier portal
packages/ui        shared components   — used by all three
packages/core      the domain rules    — permissions, privacy, state machines
packages/db        schema + migrations
design/            the Pencil canvas + brand assets
docs/              the specs. Where a spec and the code disagree, say so in your PR.
```

If you are changing how something **looks**, you are almost certainly in
`apps/*/components/` or `packages/ui/`. If you find yourself in `packages/core`
or `packages/db`, pause — those change behaviour in three apps at once, and they
need a careful maintainer review (see [`MAINTAINERS.md`](MAINTAINERS.md)).
Ownership is flat: any maintainer may approve any path; there is no path-based
`CODEOWNERS` file.

## The house rule

**Nothing in this product may claim something that isn't true.**

That sounds abstract; it is extremely concrete in review. A disabled button says
why it is disabled. A page never shows a placeholder that reads like real data.
A "saved" toast appears only after something was actually saved. A security
notice is never sent for a change that did not happen.

It is the single most common reason a change gets sent back, so it is worth
knowing before you write anything. If a control can't do the thing yet, say so on
the screen — the codebase is full of examples.

## The `/v1` API (not built)

A speculative `/v1` HTTP API and SDK are specified as a **Draft** in
[`docs/sdk/`](docs/sdk/README.md) and
[`docs/sdk/delegation/`](docs/sdk/delegation/README.md), pending App
Specification Decision 005 (backend-first API/SDK direction, currently
`proposed`). **None of it exists in this codebase yet** — no `/v1` route, no
`packages/scopes`, no `packages/sdk-react`. If that work starts, the detailed
contributor checklist (endpoint construction, the scope vocabulary, what you
may not do) lives in `docs/sdk/delegation/05-docs-and-contribution-process.md`
and gets folded into this file at that point. Until then, skip to
[the house rule](#the-house-rule) — nothing below this section assumes `/v1`
exists.

## Designers: working on the canvas

`design/ab-initial-app.pen` is the source of truth for how the product looks. It
opens in [Pencil](https://pen.dev), and it lives in git like everything else.

**One person edits it at a time.** This is not a preference, and the reason is
worth knowing: the file is 173,000 lines of JSON describing one deeply nested
node tree. Git _can_ merge that line by line — which is the danger, not the
safeguard. Two designers' edits merged line-wise produce structurally valid JSON
that is semantically wrong: duplicated node ids, a frame holding children from
two different versions, one edit's geometry against the other's content. Pencil
opens it and shows something subtly broken, which is far worse than a file that
refuses to open, because nobody notices until it has been designed on top of.

`.gitattributes` marks `*.pen` as `-merge`, so git stops and says "both
modified" rather than doing it. Somebody then picks a side, reopens it in Pencil
and redoes the losing change by hand. That is the best outcome available, which
is why the coordination below matters more than it looks.

So, in practice:

1. Say in the project Slack (Requirements Decision 015: Slack for engineering
   coordination) that you're taking the canvas.
2. `git pull` **first**, always.
3. Make your changes in Pencil.
4. Commit and push **as soon as you stop**, even if the work isn't finished —
   a pushed half-change costs nothing; an unpushed one blocks everyone.
5. Say you're done.

If you want to propose something without touching the canvas, open a
**Design change** issue instead — that path exists precisely so you don't have to
take the file.

Keep `design/pen-lessons.md` up to date when you learn something about the
format the hard way. Several people have already paid for those lessons.

## Working on an issue

Say so on the issue before you start, so two people don't build the same thing.
Small PRs get reviewed quickly; large ones sit. If a change is getting big, open
it early as a draft and ask.

**Read the labels before you pick something up** — the full taxonomy and the
triage routine are in [`docs/triage.md`](docs/triage.md), but two of them change
how you should read an issue:

- **`needs-triage`** means nobody has looked at it yet. The `type:` may be wrong
  and there is no agreed priority. Not a great first pick unless you're triaging.
- **`source: in-app`** means it was filed by the in-app reporter — the words are a
  user's, published under the project's reporter service account, and unverified.
  Expect to reproduce it before believing the diagnosis, and expect not to be able
  to reply to the reporter (the issue deliberately carries no account identity).

If an issue contains personal information that should not be public, **say so
privately** ([`SECURITY.md`](SECURITY.md)) rather than commenting on it. Editing
it out is not enough — GitHub keeps the edit history.

## Commit and pull-request titles

[Conventional Commits](https://www.conventionalcommits.org/) with a **workspace
scope**, which is the standard for a pnpm/turbo monorepo:

```
type(scope): imperative subject
```

- **lowercase**, **imperative** ("add", not "adds" or "added"), **no full stop**
- **≤ 72 characters** — GitHub truncates the rest in list views, and a title that
  only makes sense when expanded is a title nobody reads
- `!` before the colon marks a breaking change, with a `BREAKING CHANGE:` footer

### Types

| type       | for                                                          |
| ---------- | ------------------------------------------------------------ |
| `feat`     | a capability that did not exist                              |
| `fix`      | behaviour that was wrong                                     |
| `perf`     | same behaviour, measurably faster                            |
| `refactor` | same behaviour, different shape                              |
| `test`     | tests only — including making a test actually test something |
| `docs`     | documentation and comments only                              |
| `build`    | build, bundling, dependencies                                |
| `ci`       | GitHub Actions, the e2e runner script                        |
| `chore`    | repo plumbing that is none of the above                      |
| `revert`   | reverting a previous commit                                  |

### Scopes

Two kinds:

- **workspace names with their npm scope dropped** —

  `web` · `org` · `suppliers` · `core` · `db` · `ui` · `auth` · `types` · `geo` · `e2e`

- **`repo`** — root-level changes (turbo config, workspace tooling, this file).

- **Several workspaces**: comma-separate, most-affected first — `fix(web,org): …`. Past
  three, use the one that owns the change or drop the scope.
- **Repo-wide**: omit the scope entirely, or use `repo`.

Kept in step with `commitlint.config.mjs`'s `SCOPES` — an unlisted scope fails
the commit-msg hook and CI. `scopes`, `sdk`, `react` and `api` are reserved for
the speculative `/v1` SDK (see [above](#the-v1-api-not-built)) and are not
currently accepted, since none of those workspaces exist yet.

### Examples from this repository

```
fix(web): exclude sanitized accounts from the anti-lockout counts
feat(org): assign a wrangler to an approved camp
fix(db): scope officer consent to one edition
test(e2e): drive the section-reply loop instead of skipping it
ci: give the god-sharing shards one worker
chore(repo): stop turbo archiving the dev server into its cache
```

### What a title is for

The subject line is the only part most people ever read, in `git log --oneline`
and in the PR list. Make it say **what changed**, not what area you were in:
`fix(web): the deletion guard counted deleted accounts` is useful;
`fix(web): deletion fixes` is not.

Prose headlines — `deletion didn't know about the rest of the product` — read
well in a changelog and sort, filter and tool badly. Put that sentence in the PR
body's summary, where it earns its place.

### Enforcement

Both halves are checked, because this repo **merges** pull requests rather than
squashing them — every individual commit lands on `main`, so the PR title is not
the only thing anyone reads.

| where                                               | what                                       | escape hatch             |
| --------------------------------------------------- | ------------------------------------------ | ------------------------ |
| `.husky/commit-msg`                                 | your commit message, as you write it       | `git commit --no-verify` |
| `.github/workflows/ci.yml` → **commit conventions** | the PR title, and every commit the PR adds | none                     |

The hook comes from `pnpm install` (via the `prepare` script). CI checks the
range from the merge base, so history already on `main` is out of scope — this
binds new commits without demanding the old ones be rewritten.

Rules live in `commitlint.config.mjs`. It extends `@commitlint/config-conventional`
and changes three things: the scope list is the enum above (an unlisted scope
fails — `fix(accounts):` looks reasonable and names nothing that exists), the
header limit is 72 rather than 100, and long body/footer lines warn instead of
failing, because hard-wrapping a URL to satisfy a linter makes a message worse.

Merge commits and git-generated reverts are ignored; they cannot be conventional
and are not written by a person. Dependabot PRs skip the CI job for the same
reason.

## Pull request descriptions

`.github/pull_request_template.md` is a **router**. GitHub has no PR template
chooser, so that default body only links to a typed template under
`.github/PULL_REQUEST_TEMPLATE/` (`feature`, `fix`, `database`, `security`,
`docs`, `chore`). Click the matching type on the compare page, or from the CLI:

```
gh pr create --body-file .github/PULL_REQUEST_TEMPLATE/<type>.md
```

**The typed template is the fill-in source of truth** — required sections, App
Spec modes, and Risk Matrix dimensions live there. Do not invent a universal
skeleton; fill only what that type ships.

### Who fills what

- **Summary** (human only) — why we are doing this. Plain Markdown, no length
  cap. This is the only section a human must write.
- **Everything after Summary** (agent) — the typed template sections. HTML
  comments mark `HUMAN START/END` and `AGENT START/END`; they do not render in
  the published PR.

**What Changed** is ≤3 sentences and ≤500 characters. Longer reasoning belongs
in **Summary** or **Notes for the Reviewer**.

### Cross-cutting rules (templates enforce the detail)

- **Requirements** — cite `PREFIX-NNN` IDs from
  `docs/requirements/requirements.md`. Modes are constrained
  per typed template. **Implements** and **Modifies** are mutually exclusive;
  never both. Hygiene uses **Exempt**.
- **Specifications** — new behaviour / product features use the **feature**
  template and must link an **approved** file under `docs/specifications/`
  (Decision 017). No new product feature without an approved Specification
  sourced from Requirements.
- **Database** — the product is **deployed**. Use the **database** template
  for a PR whose change is `schema.ts` or a generated migration alone. "None."
  on other types means you checked.

  **New behaviour plus a migration** in one PR uses the **feature** template,
  with the database template's **Generator path** section, its **Database**
  rows, and its migration **Testing** rows (Migration locally, App queries)
  added.

  **Never hand-write a migration.** Edit `packages/db/src/schema.ts`, run
  `pnpm --filter @quagga/db db:generate`, and commit both the SQL and the
  `meta/NNNN_snapshot.json` it writes. If generator output looks absurd, the
  snapshot chain is broken — repair it (`AGENTS.md` rule 1), do not write around it.
- **Risk Matrix / omit rule** — when filling, delete unused labeled lines; do not
  write "n/a".

"None." under Database and Notes for the Reviewer means you checked; silence
does not.

## Before you push

```
pnpm -w exec turbo run lint typecheck test build
```

and the e2e shard your change touches:

```
E2E_SERVE=build E2E_PROJECTS=desktop-chromium ./scripts/e2e-local.sh specs/<persona>
```

`scripts/e2e-local.sh` frees ports 3000-3002 first and refuses to run if it
cannot — a leftover server from an interrupted run will otherwise be silently
tested instead of your build.

**If you are doing front-end or design work**, the first command is the one that
matters. The e2e suite needs Docker and takes about ten minutes; run it if you
touched sign-in, sessions, permissions, or anything a person's privacy depends
on. Otherwise CI will run it on the pull request — every persona shard — when
the change touches product paths (`apps/`, `packages/`, `e2e/`, workflows, …).
Meta-only PRs (docs, CONTRIBUTING, PR templates, commitlint, and similar) skip
the e2e fleet; pushes to `main` always run it. Unlike most projects, **e2e runs
on forks too**, because none of it needs a secret.

### Two traps that have cost real time

- **A long-lived `next dev` keeps a stale module graph.** Delete a file something
  imports and the running server serves 500s while the build stays green. If you
  have deleted or moved anything, restart dev.
- **Local Postgres is not Neon.** Green locally is strong evidence, never proof.

## Review

Every pull request needs **at least one approving review** from a maintainer
(branch protection on `main`; authors cannot approve their own PRs). Ownership is
**flat**: any maintainer listed in [`MAINTAINERS.md`](MAINTAINERS.md) may review
any path. There is no `.github/CODEOWNERS` and no path-specialist gate.

Migrations, `packages/auth`, `packages/core`, and CI still deserve extra scrutiny
— a mistake there is expensive or cannot be undone, and migrations run against
the live database on the next deploy — but that is review judgment, not a separate
ownership file.

Expect questions about _why_, not just _what_. The comments in this codebase
carry a lot of history — most of them exist because something went wrong once —
and a change that removes a guard will be asked what the guard was for. That is
not suspicion of you; it is how the reasoning survives people leaving.

## Licensing of contributions

There is no CLA to sign. By opening a pull request you agree your
contribution is licensed under the project's licence
([`LICENSE`](LICENSE) — FSL-1.1-ALv2, converting to Apache 2.0 per-version
two years after that version's release; see the README's Licence section) —
inbound the same as outbound. A lightweight `Signed-off-by:` trailer
(`git commit -s`) on your commits is welcome as a provenance record but is
not currently enforced.
