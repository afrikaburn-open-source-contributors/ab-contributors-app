#!/usr/bin/env bash
# Remove preview Neon branches and their git-branch-scoped Vercel env rows.
# The inverse of scripts/neon-preview-env.sh, which creates
# `preview/<head-ref>` and writes DATABASE_URL / DATABASE_URL_UNPOOLED onto each
# Vercel project as Preview env scoped to gitBranch=<head-ref>.
#
# Two modes:
#
#   HEAD_REF=<branch>   Delete exactly `preview/<branch>` and that branch's
#                       Vercel env rows. Run when a PR closes.
#
#   SWEEP=1             Delete every `preview/*` Neon branch, and every
#                       git-branch-scoped DATABASE_* Preview env row, whose git
#                       branch has no OPEN pull request and which is older than
#                       the grace period. This is the backstop: whatever made a
#                       per-PR cleanup miss (a GitHub policy change, a run that
#                       failed, a conflicted PR whose close event never fired),
#                       a leak lasts until the next sweep, not forever.
#
# Why this matters: leaked preview branches once filled the Neon project's
# branch quota, after which every preview deploy failed in ~1 second.
#
# Required env:
#   NEON_API_KEY, NEON_PROJECT_ID
#   VERCEL_TOKEN, VERCEL_ORG_ID, VERCEL_PROJECT_IDS (comma-separated)
#   HEAD_REF                                  (per-PR mode)
#   SWEEP=1, GH_TOKEN, GITHUB_REPOSITORY      (sweep mode; GH_TOKEN needs pull-requests: read)
#
# Optional:
#   DRY_RUN=1                 print what would be deleted, delete nothing
#   GRACE_HOURS               sweep only; default 24. Protects a preview made by
#                             a manual workflow_dispatch before its PR is opened.
#                             Measured from the branch's CREATION, not the PR's
#                             close, so 0 is the value for clearing a known leak.
#   GITHUB_STEP_SUMMARY       set by Actions; a run summary is appended to it.
#
# SAFETY: the Neon primary branch is PRODUCTION. A branch is only ever a
# candidate when it is not primary, not default, not protected, and its name
# starts with `preview/`. Sweep fails closed: if the open-PR list cannot be read,
# nothing is deleted.
set -euo pipefail

need() {
  local n="$1"
  if [ -z "${!n:-}" ]; then
    echo "::error::missing required env: $n" >&2
    exit 1
  fi
}

need NEON_API_KEY
need NEON_PROJECT_ID
need VERCEL_TOKEN
need VERCEL_ORG_ID
need VERCEL_PROJECT_IDS

DRY_RUN="${DRY_RUN:-0}"
SWEEP="${SWEEP:-0}"
GRACE_HOURS="${GRACE_HOURS:-24}"

if [ "$SWEEP" = "1" ]; then
  need GH_TOKEN
  need GITHUB_REPOSITORY
  case "$GRACE_HOURS" in
    '' | *[!0-9]*)
      echo "::error::GRACE_HOURS must be a whole number of hours (got '${GRACE_HOURS}')" >&2
      exit 1
      ;;
  esac
else
  need HEAD_REF
fi

neon_api="https://console.neon.tech/api/v2/projects/${NEON_PROJECT_ID}"
vercel_api="https://api.vercel.com"
auth_neon=(-H "Authorization: Bearer ${NEON_API_KEY}" -H "Accept: application/json")
auth_vercel=(-H "Authorization: Bearer ${VERCEL_TOKEN}" -H "Accept: application/json")
# Bounded timeouts + bounded retries: transient hangs and 5xx get retried,
# client errors do not (which is why --retry-all-errors is deliberately absent).
curl_opts=(--connect-timeout 10 --max-time 30 --retry 3 --retry-delay 5)

now_epoch="$(date -u +%s)"
failures=0
# For the run summary. Scheduled runs notify only whoever last edited the cron
# line, so the summary is what makes a sweep's result visible to anyone else.
deleted_branches=()
deleted_envs=0
kept_branches=0
total_branches=0

# --- Neon -----------------------------------------------------------------------

# Every branch in the project as one JSON array. Cursor-paginated: an
# over-quota project is exactly the one with enough branches to span pages, and
# missing the target there would be a silent leak.
neon_list_branches() {
  local all='[]' cursor='' url resp body status
  while :; do
    url="${neon_api}/branches?limit=10000"
    if [ -n "$cursor" ]; then
      url="${url}&cursor=${cursor}"
    fi
    resp="$(curl -sS "${curl_opts[@]}" -w $'\n%{http_code}' "${auth_neon[@]}" "$url")"
    body="$(printf '%s' "$resp" | sed '$d')"
    status="$(printf '%s' "$resp" | tail -n1)"
    if [ "$status" != "200" ] || ! printf '%s' "$body" | jq -e '.branches | type == "array"' >/dev/null 2>&1; then
      echo "::error::Neon API returned HTTP ${status} when listing branches" >&2
      printf '%s\n' "$body" | head -c 500 >&2
      exit 1
    fi
    all="$(jq -n --argjson acc "$all" --argjson page "$body" '$acc + $page.branches')"
    cursor="$(printf '%s' "$body" | jq -r '.pagination.next // empty')"
    [ -z "$cursor" ] && break
  done
  printf '%s' "$all"
}

# Branches that may be deleted at all, as TSV: id, name, created_at epoch.
# The guards here are the ones that keep production safe; everything else
# narrows within this set.
neon_preview_candidates() {
  jq -r '
    .[]
    | select(.primary != true and .default != true and .protected != true)
    | select((.name // "") | startswith("preview/"))
    | [
        .id,
        .name,
        ((.created_at // "") | sub("\\.[0-9]+"; "") | (try fromdateiso8601 catch 0))
      ]
    | @tsv
  '
}

neon_delete_branch() {
  local id="$1" name="$2" attempt status
  if [ "$DRY_RUN" = "1" ]; then
    echo "  DRY_RUN: would delete Neon branch ${name} (id=${id})"
    deleted_branches+=("$name")
    return 0
  fi
  # 423 Locked / 409 Conflict: Neon refuses while another operation on the
  # branch is still running (e.g. a compute starting). Wait it out.
  for attempt in 1 2 3 4 5 6; do
    status="$(curl -sS "${curl_opts[@]}" -o /dev/null -w '%{http_code}' -X DELETE \
      "${auth_neon[@]}" "${neon_api}/branches/${id}")"
    case "$status" in
      200 | 202)
        echo "  deleted Neon branch ${name} (id=${id})"
        deleted_branches+=("$name")
        return 0
        ;;
      404)
        echo "  Neon branch ${name} (id=${id}) already gone"
        return 0
        ;;
      409 | 423)
        echo "  Neon branch ${name} busy (HTTP ${status}); retry ${attempt}/6"
        sleep 10
        ;;
      *)
        break
        ;;
    esac
  done
  echo "::error::failed to delete Neon branch ${name} (HTTP ${status})"
  return 1
}

# --- Vercel ---------------------------------------------------------------------

vercel_project_ids() {
  local raw id
  IFS=',' read -r -a raw <<<"$VERCEL_PROJECT_IDS"
  for id in "${raw[@]}"; do
    id="$(printf '%s' "$id" | tr -d '[:space:]')"
    [ -n "$id" ] && printf '%s\n' "$id"
  done
}

# DATABASE_* Preview rows scoped to a git branch, as TSV: id, gitBranch,
# createdAt epoch. Only scoped rows: an unscoped Preview DATABASE_URL would be
# a deliberate project-wide setting, never ours to remove.
vercel_scoped_db_envs() {
  local project_id="$1" list
  list="$(curl -sS "${curl_opts[@]}" "${auth_vercel[@]}" \
    "${vercel_api}/v9/projects/${project_id}/env?teamId=${VERCEL_ORG_ID}")"
  if ! printf '%s' "$list" | jq -e '.envs | type == "array"' >/dev/null 2>&1; then
    echo "::error::could not list Vercel env for ${project_id}" >&2
    printf '%s\n' "$list" | head -c 500 >&2
    return 1
  fi
  printf '%s' "$list" | jq -r '
    .envs[]
    | select(.key == "DATABASE_URL" or .key == "DATABASE_URL_UNPOOLED")
    | select((.target // []) | index("preview"))
    | select((.gitBranch // "") != "")
    | [.id, .gitBranch, (((.createdAt // 0) / 1000) | floor)]
    | @tsv
  '
}

vercel_delete_env() {
  local project_id="$1" eid="$2" branch="$3" code
  if [ "$DRY_RUN" = "1" ]; then
    echo "  DRY_RUN: would delete Vercel env ${eid} (gitBranch=${branch}) on ${project_id}"
    deleted_envs=$((deleted_envs + 1))
    return 0
  fi
  code="$(curl -sS "${curl_opts[@]}" "${auth_vercel[@]}" -o /dev/null -w '%{http_code}' -X DELETE \
    "${vercel_api}/v9/projects/${project_id}/env/${eid}?teamId=${VERCEL_ORG_ID}")"
  case "$code" in
    200 | 204 | 404)
      echo "  deleted Vercel env ${eid} (gitBranch=${branch}) on ${project_id}"
      deleted_envs=$((deleted_envs + 1))
      ;;
    *)
      echo "::error::delete Vercel env ${eid} on ${project_id} returned HTTP ${code}"
      return 1
      ;;
  esac
}

# --- Per-PR mode ----------------------------------------------------------------

cleanup_one() {
  local target="preview/${HEAD_REF}" id name _created project_id eid branch
  echo "Cleaning up preview for git branch: ${HEAD_REF}"

  # Captured first, not streamed through `< <(...)`: a failure inside process
  # substitution is invisible to `set -e`, and would read as "nothing to
  # delete", which is a silent leak.
  local branches candidates
  branches="$(neon_list_branches)"
  total_branches="$(printf '%s' "$branches" | jq 'length')"
  candidates="$(printf '%s' "$branches" | neon_preview_candidates)"

  # Exact name match. A prefix match would also take `preview/<ref>-other`,
  # i.e. another PR's live preview database.
  local found=0
  while IFS=$'\t' read -r id name _created; do
    [ -z "$id" ] && continue
    [ "$name" = "$target" ] || continue
    found=1
    neon_delete_branch "$id" "$name" || failures=$((failures + 1))
  done <<<"$candidates"
  if [ "$found" = "0" ]; then
    echo "  no Neon branch named ${target}; nothing to delete"
  fi

  while IFS= read -r project_id; do
    echo "Vercel project ${project_id}"
    local envs
    if ! envs="$(vercel_scoped_db_envs "$project_id")"; then
      failures=$((failures + 1))
      continue
    fi
    while IFS=$'\t' read -r eid branch _created; do
      [ -z "$eid" ] && continue
      [ "$branch" = "$HEAD_REF" ] || continue
      vercel_delete_env "$project_id" "$eid" "$branch" || failures=$((failures + 1))
    done <<<"$envs"
  done < <(vercel_project_ids)
}

# --- Sweep mode -----------------------------------------------------------------

sweep() {
  local cutoff=$((now_epoch - GRACE_HOURS * 3600))
  local open_refs id name created ref project_id eid branch

  # Head refs of every open PR, forks included: keeping too much is harmless,
  # deleting a live preview is not. Fails closed — `set -e` aborts the whole
  # sweep if this call fails, before anything is deleted.
  open_refs="$(gh api --paginate "repos/${GITHUB_REPOSITORY}/pulls?state=open&per_page=100" --jq '.[].head.ref')"
  echo "Open PRs: $(printf '%s' "$open_refs" | grep -c . || true)"

  is_open() {
    [ -n "$open_refs" ] && printf '%s\n' "$open_refs" | grep -Fxq -- "$1"
  }

  echo "Sweeping Neon preview branches (grace ${GRACE_HOURS}h)"
  local branches candidates
  branches="$(neon_list_branches)"
  total_branches="$(printf '%s' "$branches" | jq 'length')"
  candidates="$(printf '%s' "$branches" | neon_preview_candidates)"
  local kept=0 swept=0
  while IFS=$'\t' read -r id name created; do
    [ -z "$id" ] && continue
    ref="${name#preview/}"
    if is_open "$ref"; then
      kept=$((kept + 1))
      continue
    fi
    if [ "$created" -gt "$cutoff" ]; then
      echo "  keeping ${name}: no open PR, but inside the grace period"
      kept=$((kept + 1))
      continue
    fi
    swept=$((swept + 1))
    neon_delete_branch "$id" "$name" || failures=$((failures + 1))
  done <<<"$candidates"
  echo "  Neon: ${swept} swept, ${kept} kept"
  kept_branches="$kept"

  while IFS= read -r project_id; do
    echo "Sweeping Vercel env on ${project_id}"
    local envs
    if ! envs="$(vercel_scoped_db_envs "$project_id")"; then
      failures=$((failures + 1))
      continue
    fi
    while IFS=$'\t' read -r eid branch created; do
      [ -z "$eid" ] && continue
      is_open "$branch" && continue
      [ "$created" -gt "$cutoff" ] && continue
      vercel_delete_env "$project_id" "$eid" "$branch" || failures=$((failures + 1))
    done <<<"$envs"
  done < <(vercel_project_ids)
}

if [ "$SWEEP" = "1" ]; then
  sweep
else
  cleanup_one
fi

write_summary() {
  [ -n "${GITHUB_STEP_SUMMARY:-}" ] || return 0
  local verb="Deleted" suffix="" mode remaining b
  if [ "$DRY_RUN" = "1" ]; then
    verb="Would delete"
    suffix=" (dry run)"
  fi
  if [ "$SWEEP" = "1" ]; then
    mode="Sweep (grace ${GRACE_HOURS}h)"
  else
    mode="Cleanup for \`${HEAD_REF}\`"
  fi
  remaining=$((total_branches - ${#deleted_branches[@]}))
  [ "$DRY_RUN" = "1" ] && remaining="$total_branches"
  {
    echo "### Neon preview cleanup: ${mode}${suffix}"
    echo
    echo "| | |"
    echo "|---|---|"
    echo "| ${verb} Neon branches | ${#deleted_branches[@]} |"
    if [ "$SWEEP" = "1" ]; then
      echo "| Preview branches kept (open PR or in grace) | ${kept_branches} |"
    fi
    echo "| ${verb} Vercel env rows | ${deleted_envs} |"
    echo "| Branches in the Neon project afterwards (all kinds; this counts against the plan's branch limit) | ${remaining} |"
    echo "| Failed deletions | ${failures} |"
    if [ "${#deleted_branches[@]}" -gt 0 ]; then
      echo
      for b in "${deleted_branches[@]}"; do
        echo "- \`${b}\`"
      done
    fi
  } >>"$GITHUB_STEP_SUMMARY"
}
write_summary

if [ "$failures" -gt 0 ]; then
  echo "::error::${failures} deletion(s) failed; see above"
  exit 1
fi
echo "Done."
