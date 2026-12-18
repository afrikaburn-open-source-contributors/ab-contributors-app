#!/usr/bin/env bash
# Create (or reuse) a Neon branch for a git head ref and point all three
# Vercel apps' git-branch-scoped Preview env at it.
#
# Why manual (not the Vercel↔Neon integration): this monorepo deploys three
# Vercel projects against one shared Postgres. The integration is effectively
# one Neon project → one Vercel project, so only a single app ever received
# preview DATABASE_* injection. We create one Neon branch per git branch and
# attach the same pooled + unpooled URLs to web, org and suppliers.
#
# Required env:
#   NEON_API_KEY
#   NEON_PROJECT_ID
#   VERCEL_TOKEN
#   VERCEL_ORG_ID                          (team_…)
#   VERCEL_PROJECT_IDS                     (comma-separated prj_… list)
#   HEAD_REF                               (git head branch name)
#
# Optional:
#   NEON_DATABASE                          default: first non-system db
#   NEON_ROLE                              default: first login role on branch
#   DRY_RUN=1                              print actions only
#   SKIP_REDEPLOY=1                        do not trigger Vercel redeploys
#   FORCE_REDEPLOY=1                       redeploy even when the env did not change
#   HEAD_SHA                               redeploy only this commit's preview
#
# Redeploys happen only when the env just changed: the Neon branch was created
# by this run, or a Preview env row for this git branch was missing. Otherwise
# the existing previews already have the database, and a redeploy on every push
# would only add up to three extra builds.
# Safe to re-run: branch create is idempotent; env rows for this git branch
# are replaced; redeploy is best-effort.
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
need HEAD_REF

DRY_RUN="${DRY_RUN:-0}"
SKIP_REDEPLOY="${SKIP_REDEPLOY:-0}"
FORCE_REDEPLOY="${FORCE_REDEPLOY:-0}"
HEAD_SHA="${HEAD_SHA:-}"
# Set below; together they decide whether the previews need a redeploy.
branch_created=0
env_was_missing=0
BRANCH_NAME="preview/${HEAD_REF}"

neon_api="https://console.neon.tech/api/v2/projects/${NEON_PROJECT_ID}"
vercel_api="https://api.vercel.com"
auth_neon=( -H "Authorization: Bearer ${NEON_API_KEY}" -H "Accept: application/json" -H "Content-Type: application/json" )
auth_vercel=( -H "Authorization: Bearer ${VERCEL_TOKEN}" -H "Accept: application/json" -H "Content-Type: application/json" )
curl_opts=( --connect-timeout 10 --max-time 60 --retry 3 --retry-delay 3 )

echo "Neon branch target: ${BRANCH_NAME}"
echo "Vercel org: ${VERCEL_ORG_ID}"
echo "Vercel projects: ${VERCEL_PROJECT_IDS}"

neon_get() {
  local path="$1"
  curl -sS "${curl_opts[@]}" "${auth_neon[@]}" "${neon_api}${path}"
}

neon_post() {
  local path="$1"
  local body="$2"
  curl -sS "${curl_opts[@]}" "${auth_neon[@]}" -d "$body" "${neon_api}${path}"
}

vercel_get() {
  local path="$1"
  curl -sS "${curl_opts[@]}" "${auth_vercel[@]}" "${vercel_api}${path}?teamId=${VERCEL_ORG_ID}"
}

vercel_json() {
  local method="$1"
  local path="$2"
  local body="${3:-}"
  if [ -n "$body" ]; then
    curl -sS "${curl_opts[@]}" "${auth_vercel[@]}" -X "$method" -d "$body" \
      "${vercel_api}${path}?teamId=${VERCEL_ORG_ID}"
  else
    curl -sS "${curl_opts[@]}" "${auth_vercel[@]}" -X "$method" \
      "${vercel_api}${path}?teamId=${VERCEL_ORG_ID}"
  fi
}

# --- Neon: find or create branch ------------------------------------------------

branches_json="$(neon_get "/branches?limit=10000")"
if ! printf '%s' "$branches_json" | jq -e '.branches' >/dev/null 2>&1; then
  echo "::error::failed to list Neon branches" >&2
  printf '%s\n' "$branches_json" >&2
  exit 1
fi

primary_id="$(printf '%s' "$branches_json" | jq -r '.branches[] | select(.primary == true) | .id' | head -n1)"
if [ -z "$primary_id" ] || [ "$primary_id" = "null" ]; then
  echo "::error::no primary Neon branch found" >&2
  exit 1
fi
echo "Neon primary branch id: ${primary_id}"

branch_id="$(printf '%s' "$branches_json" | jq -r --arg n "$BRANCH_NAME" \
  '.branches[] | select(.name == $n) | .id' | head -n1)"

if [ -z "$branch_id" ] || [ "$branch_id" = "null" ]; then
  echo "Creating Neon branch ${BRANCH_NAME} from primary…"
  if [ "$DRY_RUN" = "1" ]; then
    echo "DRY_RUN: would POST /branches name=${BRANCH_NAME} parent=${primary_id} + read_write endpoint"
    branch_id="dry-run-branch"
  else
    # Neon creates branches WITHOUT a compute unless `endpoints` is set
    # (API: "If omitted, the branch is created without any compute endpoint").
    # That yields permanent "endpoint not found" on connection_uri — not a brief
    # race. Always request a read_write endpoint with the branch.
    create_body="$(jq -n --arg name "$BRANCH_NAME" --arg parent "$primary_id" \
      '{branch:{name:$name,parent_id:$parent},endpoints:[{type:"read_write"}]}')"
    create_resp="$(neon_post "/branches" "$create_body")"
    branch_id="$(printf '%s' "$create_resp" | jq -r '.branch.id // empty')"
    [ -n "$branch_id" ] && branch_created=1
    if [ -z "$branch_id" ]; then
      # Race: another runner created it — re-list.
      branches_json="$(neon_get "/branches?limit=10000")"
      branch_id="$(printf '%s' "$branches_json" | jq -r --arg n "$BRANCH_NAME" \
        '.branches[] | select(.name == $n) | .id' | head -n1)"
    fi
    if [ -z "$branch_id" ] || [ "$branch_id" = "null" ]; then
      # Quota exhaustion is the failure that has actually happened, every time
      # because closed PRs leaked their preview branches. Say what to do.
      if printf '%s' "${create_resp:-}" | jq -e '.code == "BRANCHES_LIMIT_EXCEEDED"' >/dev/null 2>&1; then
        echo "::error::Neon branch limit reached, so no preview database for ${HEAD_REF}. Usually closed PRs whose preview branches were never deleted. Fix: Actions > 'Delete Neon branch for closed PR' > Run workflow, head_ref empty, dry_run ticked to see what would go; then again unticked (grace_hours 0 skips the 24h grace). Then re-run this job." >&2
        exit 1
      fi
      echo "::error::failed to create or find Neon branch ${BRANCH_NAME}" >&2
      printf '%s\n' "${create_resp:-}" >&2
      exit 1
    fi
  fi
else
  echo "Reusing existing Neon branch id: ${branch_id}"
fi

if [ "$DRY_RUN" = "1" ]; then
  echo "DRY_RUN: skipping connection URI fetch and Vercel updates"
  exit 0
fi

# Branches created before this script requested an endpoint (or created without
# one) have no compute. Ensure a read_write endpoint exists, then wait until it
# is past "init" before connection_uri.
endpoint_id_for_branch() {
  local endpoints_json="$1"
  printf '%s' "$endpoints_json" | jq -r --arg bid "$branch_id" '
    [.endpoints[]? | select(.branch_id == $bid) | .id][0] // empty
  '
}

ensure_neon_endpoint() {
  local endpoints_json existing create_ep_body create_ep_resp new_id

  endpoints_json="$(neon_get "/endpoints")"
  existing="$(endpoint_id_for_branch "$endpoints_json")"
  if [ -n "$existing" ]; then
    echo "Neon endpoint already present for branch: ${existing}"
    return 0
  fi

  echo "No compute on branch ${branch_id} — creating read_write endpoint…"
  create_ep_body="$(jq -n --arg bid "$branch_id" \
    '{endpoint:{branch_id:$bid,type:"read_write"}}')"
  create_ep_resp="$(neon_post "/endpoints" "$create_ep_body")"
  new_id="$(printf '%s' "$create_ep_resp" | jq -r '.endpoint.id // empty')"
  if [ -z "$new_id" ]; then
    # Another runner may have won the race — re-list once.
    endpoints_json="$(neon_get "/endpoints")"
    new_id="$(endpoint_id_for_branch "$endpoints_json")"
  fi
  if [ -z "$new_id" ]; then
    echo "::error::failed to create Neon endpoint for branch ${branch_id}" >&2
    printf '%s\n' "$create_ep_resp" >&2
    exit 1
  fi
  echo "Created Neon endpoint: ${new_id}"
}

wait_for_neon_endpoint() {
  local deadline=$((SECONDS + 180))
  local endpoints_json endpoint_id endpoint_state

  while (( SECONDS < deadline )); do
    endpoints_json="$(neon_get "/endpoints")"
    if ! printf '%s' "$endpoints_json" | jq -e '.endpoints' >/dev/null 2>&1; then
      echo "Waiting for Neon endpoints list for branch ${branch_id}…"
      sleep 5
      continue
    fi

    # Prefer an endpoint that has left "init" (provisioned — idle or active).
    endpoint_id="$(printf '%s' "$endpoints_json" | jq -r --arg bid "$branch_id" '
      [.endpoints[]?
        | select(.branch_id == $bid)
        | select((.current_state // .state // "") != "init")
        | .id
      ][0] // empty
    ')"
    endpoint_state="$(printf '%s' "$endpoints_json" | jq -r --arg bid "$branch_id" --arg eid "$endpoint_id" '
      [.endpoints[]?
        | select(.branch_id == $bid)
        | select(.id == $eid)
        | (.current_state // .state // "")
      ][0] // empty
    ')"

    if [ -n "$endpoint_id" ]; then
      echo "Neon endpoint ready: ${endpoint_id} (state=${endpoint_state:-unknown})"
      return 0
    fi

    # Still only init, or still missing after create — keep waiting.
    endpoint_id="$(endpoint_id_for_branch "$endpoints_json")"
    if [ -n "$endpoint_id" ]; then
      echo "Neon endpoint ${endpoint_id} still initializing for branch ${branch_id}…"
    else
      echo "Waiting for Neon endpoint to become ready for branch ${branch_id}…"
    fi
    sleep 5
  done

  echo "::error::Neon endpoint never became ready for branch ${branch_id}" >&2
  neon_get "/endpoints" >&2 || true
  exit 1
}

ensure_neon_endpoint
wait_for_neon_endpoint

# --- Neon: connection URIs ------------------------------------------------------

# Resolve database + role if not provided.
if [ -z "${NEON_DATABASE:-}" ]; then
  dbs_json="$(neon_get "/branches/${branch_id}/databases")"
  NEON_DATABASE="$(printf '%s' "$dbs_json" | jq -r \
    '[.databases[]? | select(.name != "postgres")][0].name // .databases[0].name // empty')"
fi
if [ -z "${NEON_ROLE:-}" ]; then
  roles_json="$(neon_get "/branches/${branch_id}/roles")"
  NEON_ROLE="$(printf '%s' "$roles_json" | jq -r \
    '[.roles[]? | select(.protected != true)][0].name // .roles[0].name // empty')"
fi
if [ -z "$NEON_DATABASE" ] || [ -z "$NEON_ROLE" ]; then
  echo "::error::could not resolve NEON_DATABASE/NEON_ROLE (got db='${NEON_DATABASE:-}' role='${NEON_ROLE:-}')" >&2
  exit 1
fi
echo "Using database=${NEON_DATABASE} role=${NEON_ROLE}"

uri_for() {
  local pooled="$1" # true|false
  local resp uri attempt
  for attempt in $(seq 1 20); do
    resp="$(curl -sS "${curl_opts[@]}" "${auth_neon[@]}" \
      "${neon_api}/connection_uri?branch_id=${branch_id}&database_name=${NEON_DATABASE}&role_name=${NEON_ROLE}&pooled=${pooled}")"
    uri="$(printf '%s' "$resp" | jq -r '.uri // empty')"

    if [ -n "$uri" ] && [ "$uri" != "null" ]; then
      printf '%s' "$uri"
      return 0
    fi

    if printf '%s' "$resp" | jq -e '
      (.message // "") | test("endpoint not found|not ready|not found"; "i")
    ' >/dev/null 2>&1; then
      echo "Neon endpoint not ready for connection_uri pooled=${pooled}; retrying (${attempt}/20)…" >&2
      sleep 5
      continue
    fi

    echo "::error::failed to fetch connection_uri pooled=${pooled}" >&2
    printf '%s\n' "$resp" >&2
    exit 1
  done

  echo "::error::timed out waiting for Neon connection_uri pooled=${pooled}" >&2
  exit 1
}

DATABASE_URL="$(uri_for true)"
DATABASE_URL_UNPOOLED="$(uri_for false)"

# Host-only log (never log full URI — contains password).
host_of() {
  python3 - "$1" <<'PY'
import sys, re
u = sys.argv[1]
m = re.match(r"postgres(?:ql)?://[^@]+@([^/]+)", u)
print(m.group(1) if m else "(unknown-host)")
PY
}
echo "DATABASE_URL host: $(host_of "$DATABASE_URL")"
echo "DATABASE_URL_UNPOOLED host: $(host_of "$DATABASE_URL_UNPOOLED")"

# --- Vercel: upsert git-branch-scoped Preview env ------------------------------

upsert_env() {
  local project_id="$1"
  local key="$2"
  local value="$3"

  local list
  list="$(vercel_get "/v9/projects/${project_id}/env")"
  # Match existing row for this key + preview + this git branch.
  local existing_ids
  existing_ids="$(printf '%s' "$list" | jq -r --arg key "$key" --arg branch "$HEAD_REF" '
    .envs[]?
    | select(.key == $key)
    | select((.target // []) | index("preview"))
    | select((.gitBranch // "") == $branch)
    | .id
  ')"

  if [ -z "$existing_ids" ]; then
    env_was_missing=1
  else
    while IFS= read -r eid; do
      [ -z "$eid" ] && continue
      echo "  deleting existing ${key} id=${eid}"
      vercel_json DELETE "/v9/projects/${project_id}/env/${eid}" >/dev/null
    done <<< "$existing_ids"
  fi

  local body
  body="$(jq -n --arg key "$key" --arg value "$value" --arg branch "$HEAD_REF" \
    '{key:$key, value:$value, type:"encrypted", target:["preview"], gitBranch:$branch}')"
  echo "  creating ${key} for preview gitBranch=${HEAD_REF}"
  local created
  created="$(vercel_json POST "/v10/projects/${project_id}/env" "$body")"
  if ! printf '%s' "$created" | jq -e '.created // .id // .key' >/dev/null 2>&1; then
    # Some API shapes return the env object at top level; accept either.
    if ! printf '%s' "$created" | jq -e 'if type=="object" then (.key? // .created?) else empty end' >/dev/null 2>&1; then
      echo "::error::failed to create ${key} on ${project_id}" >&2
      printf '%s\n' "$created" >&2
      exit 1
    fi
  fi
}

IFS=',' read -r -a project_ids <<< "$VERCEL_PROJECT_IDS"
for project_id in "${project_ids[@]}"; do
  project_id="$(echo "$project_id" | tr -d '[:space:]')"
  [ -z "$project_id" ] && continue
  echo "Updating Vercel project ${project_id}…"
  upsert_env "$project_id" "DATABASE_URL" "$DATABASE_URL"
  upsert_env "$project_id" "DATABASE_URL_UNPOOLED" "$DATABASE_URL_UNPOOLED"
done

# --- Vercel: redeploy latest preview deployment for this git branch ------------

if [ "$SKIP_REDEPLOY" = "1" ]; then
  echo "SKIP_REDEPLOY=1 — not triggering redeploys"
  exit 0
fi

if [ "$branch_created" = "0" ] && [ "$env_was_missing" = "0" ] && [ "$FORCE_REDEPLOY" != "1" ]; then
  echo "Neon branch and Preview env already existed — previews have the database; not redeploying"
  exit 0
fi

redeploy_project() {
  local project_id="$1"
  local deps=""
  local dep=""
  local dep_url=""
  local dep_id=""
  local dep_name=""
  local resp=""
  local new_id=""

  deps="$(curl -sS "${curl_opts[@]}" "${auth_vercel[@]}" \
    "${vercel_api}/v6/deployments?projectId=${project_id}&limit=30&teamId=${VERCEL_ORG_ID}" || true)"

  if ! printf '%s' "$deps" | jq -e '.deployments' >/dev/null 2>&1; then
    echo "::warning::could not list deployments for ${project_id}; skip redeploy (next push will pick up env)"
    printf '%s\n' "$deps" | head -c 300
    echo
    return 0
  fi

  # meta keys vary by git provider / Vercel version. With HEAD_SHA, only this
  # commit's preview counts: if Vercel has not listed it yet, the newest one is
  # the PREVIOUS commit's, and redeploying that could finish after this
  # commit's build and point the branch alias back at old code. A build that
  # is not listed yet starts after the env was written, so it needs no redeploy.
  dep="$(printf '%s' "$deps" | jq -c --arg ref "$HEAD_REF" --arg sha "$HEAD_SHA" '
    [.deployments[]?
      | select(
          (.meta.gitBranch // .meta.githubCommitRef // .meta.gitlabBranch // "") == $ref
        )
      | select((.target // "") != "production")
      | select($sha == "" or (.meta.githubCommitSha // .meta.gitlabCommitSha // "") == $sha)
    ][0] // empty
  ' || true)"
  dep_url="$(printf '%s' "$dep" | jq -r '.url // empty' 2>/dev/null || true)"
  dep_id="$(printf '%s' "$dep" | jq -r '.uid // empty' 2>/dev/null || true)"
  dep_name="$(printf '%s' "$dep" | jq -r '.name // empty' 2>/dev/null || true)"

  if [ -z "${dep_url}" ] && [ -z "${dep_id}" ]; then
    echo "  no existing preview deployment for ${HEAD_REF}${HEAD_SHA:+ at ${HEAD_SHA}} on ${project_id} — skip redeploy"
    return 0
  fi
  echo "  redeploying ${dep_id:-unknown} (${dep_url:+https://${dep_url}}) on ${project_id}"

  # Prefer CLI when present (local one-shot); API otherwise (CI).
  if [ -n "${dep_url}" ] && command -v vercel >/dev/null 2>&1; then
    if vercel redeploy "https://${dep_url}" --scope "${VERCEL_ORG_ID}" --no-wait 2>&1; then
      return 0
    fi
    echo "  warning: vercel redeploy CLI failed; trying API"
  fi

  # A failed redeploy leaves the branch's current preview built WITHOUT the
  # env just written, while the job stays green. Annotate (::warning::) so it
  # shows on the run page instead of only deep in the log.
  if [ -z "${dep_id}" ]; then
    echo "::warning::no deployment id to redeploy on ${project_id}; next push will pick up env"
    return 0
  fi

  # POST /v13/deployments REQUIRES `name` (the project name), even when
  # `deploymentId` names the deployment to redeploy: without it Vercel answers
  # 400 "missing required property `name`". That is what every CI redeploy did
  # until issue #95. Use the deployment's own name. `target` is left out on
  # purpose: omitted means preview, and these are never production (filtered
  # above).
  if [ -z "${dep_name}" ]; then
    echo "::warning::deployment ${dep_id} on ${project_id} has no name to redeploy with; next push will pick up env"
    return 0
  fi

  resp="$(curl -sS "${curl_opts[@]}" "${auth_vercel[@]}" -X POST \
    -d "$(jq -n --arg id "$dep_id" --arg name "$dep_name" '{deploymentId:$id, name:$name}')" \
    "${vercel_api}/v13/deployments?teamId=${VERCEL_ORG_ID}&forceNew=1" || true)"
  new_id="$(printf '%s' "$resp" | jq -r '.id // .uid // empty' 2>/dev/null || true)"
  if [ -z "${new_id}" ]; then
    echo "::warning::redeploy failed on ${project_id}; next push will pick up env"
    printf '%s\n' "$resp" | head -c 400
    echo
  else
    echo "  new deployment: ${new_id}"
  fi
}

for project_id in "${project_ids[@]}"; do
  project_id="$(echo "$project_id" | tr -d '[:space:]')"
  [ -z "$project_id" ] && continue
  redeploy_project "$project_id"
done

echo "Done. Neon branch ${BRANCH_NAME} (${branch_id}) wired to Preview for ${HEAD_REF}."
