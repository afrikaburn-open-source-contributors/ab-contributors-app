#!/usr/bin/env bash
# Regression tests for the Vercel REDEPLOY step of scripts/neon-preview-env.sh.
# Run: bash <this file>
#
# Nothing here touches Neon or Vercel. `curl` and `sleep` are replaced on PATH
# by stubs that serve fixture JSON and log every request (with the body of
# every POST /v13/deployments); the assertions are about which redeploys the
# script sent and with what body.
#
# Issue #95: every CI redeploy failed with 400 "missing required property
# `name`", because the API fallback POSTed only {deploymentId}. The job stayed
# green, so a new branch's first preview ran without its database until the
# next push. The stub's /v13/deployments refuses a body without `name`
# exactly as Vercel did.
#
# Checked for vacuity when written: against the pre-fix script
# (NEON_ENV_SCRIPT=<old copy>) "redeploy sends deploymentId and name" fails
# with the exact pre-fix body, {"deploymentId":…}; removing the
# `!= "production"` filter fails it too (the production build is picked).
#
# Review of #96 (follow-ups): a redeploy now happens only when the env just
# changed (new Neon branch or a missing env row), so a plain push costs no
# extra builds; and with HEAD_SHA only that commit's preview is redeployed,
# never the previous commit's.
set -uo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
script="${NEON_ENV_SCRIPT:-${here}/../neon-preview-env.sh}"  # override: mutation checks
work="$(mktemp -d)"
trap 'rm -rf "${work:?}"' EXIT
mkdir -p "${work}/bin"

# --- stubs ----------------------------------------------------------------------

cat >"${work}/bin/curl" <<'STUB'
#!/usr/bin/env python3
import json, os, sys

args = sys.argv[1:]
url = [a for a in args if a.startswith("http")][-1]
method = args[args.index("-X") + 1] if "-X" in args else ("POST" if "-d" in args else "GET")
data = args[args.index("-d") + 1] if "-d" in args else None
mode = os.environ.get("STUB_MODE", "")
log_path = os.environ["STUB_LOG"]
path = url.split("?")[0]

with open(log_path, "a") as log:
    log.write(f"{method} {path}\n")

status, body = 200, {}
if path.endswith("/branches") and method == "POST":
    body = {"branch": {"id": "br-a", "name": "preview/feat-a"}}
elif path.endswith("/branches"):
    branches = [{"id": "br-prod", "name": "main", "primary": True}]
    if mode != "newbranch":
        branches.append({"id": "br-a", "name": "preview/feat-a"})
    body = {"branches": branches}
elif path.endswith("/endpoints"):
    body = {"endpoints": [{"id": "ep-a", "branch_id": "br-a", "current_state": "idle"}]}
elif path.endswith("/connection_uri"):
    host = "ep-a-pooler.example.neon.tech" if "pooled=true" in url else "ep-a.example.neon.tech"
    body = {"uri": f"postgresql://u:secret@{host}/db"}
elif "/env" in path and method == "GET":
    # "envpresent": both rows already exist for this git branch, as on every
    # push after the first.
    body = {"envs": [
        {"id": "e-" + k, "key": k, "target": ["preview"], "gitBranch": "feat-a"}
        for k in ("DATABASE_URL", "DATABASE_URL_UNPOOLED")
    ] if mode in ("envpresent", "newbranch") else []}
elif "/env" in path and method == "POST":
    body = {"created": {"id": "env1"}}
elif path.endswith("/v6/deployments"):
    project = url.split("projectId=")[1].split("&")[0]
    if mode == "listfail":
        status, body = 403, {"error": {"code": "forbidden"}}
    else:
        def dep(uid, ref, target=None, name=project + "-app", sha="sha-old"):
            d = {"uid": uid, "url": uid + ".vercel.app",
                 "meta": {"githubCommitRef": ref, "githubCommitSha": sha},
                 "target": target}
            if name is not None and mode != "noname":
                d["name"] = name
            return d
        # Newest first, as Vercel lists them. The branch's production build and
        # another branch's preview come first and must never be chosen.
        deps = [
            dep(f"dpl_{project}_prod", "feat-a", target="production", sha="sha-new"),
            dep(f"dpl_{project}_other", "feat-b", sha="sha-new"),
            dep(f"dpl_{project}_a", "feat-a"),
        ]
        if mode == "newlisted":
            # The new push's own build is listed, newest first.
            deps.insert(0, dep(f"dpl_{project}_a2", "feat-a", sha="sha-new"))
        body = {"deployments": deps}
elif path.endswith("/v13/deployments"):
    req = json.loads(data)
    with open(log_path, "a") as log:
        log.write("BODY " + json.dumps(req, separators=(",", ":")) + "\n")
    if mode == "redeployfail":
        status, body = 500, {"error": {"code": "internal_server_error"}}
    elif "name" not in req:
        # What Vercel actually answered, every time, before the fix.
        status, body = 400, {"error": {"code": "bad_request",
                                       "message": "Invalid request: missing required property `name`."}}
    else:
        body = {"id": "dpl_new_" + req["deploymentId"]}

sys.stdout.write(json.dumps(body))
STUB

printf '#!/bin/sh\nexit 0\n' >"${work}/bin/sleep"
chmod +x "${work}/bin/"*

# --- harness --------------------------------------------------------------------

pass=0
fail=0
code=0
out=""
log=""

# run <name> [VAR=value ...]: runs the script with a clean environment. PATH
# deliberately has no `vercel`, so the API fallback is what runs, as in CI.
run() {
  local name="$1"
  shift
  log="${work}/${name}.log"
  : >"$log"
  out="$(env -i HOME="$HOME" PATH="${work}/bin:/usr/bin:/bin" STUB_LOG="$log" \
    NEON_API_KEY=k NEON_PROJECT_ID=p VERCEL_TOKEN=t VERCEL_ORG_ID=team \
    VERCEL_PROJECT_IDS="prj1, prj2" HEAD_REF=feat-a \
    NEON_DATABASE=db NEON_ROLE=u "$@" bash "$script" 2>&1)"
  code=$?
}

ok() { pass=$((pass + 1)); }
bad() {
  fail=$((fail + 1))
  echo "FAIL: $*"
  echo "  exit=${code}"
  printf '%s\n' "$out" | sed 's/^/  out| /'
  sed 's/^/  log| /' "$log"
}

expect_exit() { # 0 | nonzero
  if [ "$1" = "0" ] && [ "$code" -eq 0 ]; then ok
  elif [ "$1" = "nonzero" ] && [ "$code" -ne 0 ]; then ok
  else bad "${2}: expected exit $1"
  fi
}

# Redeploy bodies sent, normalised to compact sorted-key JSON, one per line.
bodies() {
  grep '^BODY ' "$log" | sed 's/^BODY //' | jq -cS . | sort
}

expect_bodies() { # label, expected compact JSON lines...
  local label="$1" expected
  shift
  expected="$(printf '%s\n' "$@" | sed '/^$/d' | jq -cS . | sort)"
  if [ "$(bodies)" = "$expected" ]; then ok
  else bad "${label}: expected bodies [$(printf '%s' "$expected" | tr '\n' ' ')], got [$(bodies | tr '\n' ' ')]"
  fi
}

expect_out() { # label, fixed string
  if printf '%s' "$out" | grep -qF -- "$2"; then ok
  else bad "${1}: output lacks '$2'"
  fi
}

expect_no_out() {
  if printf '%s' "$out" | grep -qF -- "$2"; then bad "${1}: output has '$2'"
  else ok
  fi
}

# --- scenarios ------------------------------------------------------------------

run happy
expect_exit 0 "happy path"
expect_bodies "redeploy sends deploymentId and name, for this branch's preview only" \
  '{"deploymentId":"dpl_prj1_a","name":"prj1-app"}' \
  '{"deploymentId":"dpl_prj2_a","name":"prj2-app"}'
expect_out "happy path reports the new deployment (prj1)" "new deployment: dpl_new_dpl_prj1_a"
expect_out "happy path reports the new deployment (prj2)" "new deployment: dpl_new_dpl_prj2_a"
expect_no_out "happy path raises no warning" "::warning::"
expect_no_out "happy path never logs the database password" "secret"

run noname STUB_MODE=noname
expect_exit 0 "deployment without a name"
expect_bodies "deployment without a name: no redeploy sent"
expect_out "deployment without a name is annotated" "::warning::deployment dpl_prj1_a on prj1 has no name"

run redeployfail STUB_MODE=redeployfail
expect_exit 0 "redeploy refused is best-effort"
expect_out "redeploy refused is annotated, not buried" "::warning::redeploy failed on prj1"

run listfail STUB_MODE=listfail
expect_exit 0 "deployment list refused is best-effort"
expect_bodies "deployment list refused: no redeploy sent"
expect_out "deployment list refused is annotated" "::warning::could not list deployments for prj1"

run skip SKIP_REDEPLOY=1
expect_exit 0 "SKIP_REDEPLOY"
if grep -q "/v6/deployments\|/v13/deployments" "$log"; then
  bad "SKIP_REDEPLOY still talked to the deployments API"
else ok
fi

run unchanged STUB_MODE=envpresent
expect_exit 0 "env unchanged"
expect_bodies "env unchanged (a plain push): no redeploy sent"
if grep -q "/v6/deployments" "$log"; then
  bad "env unchanged still listed deployments"
else ok
fi
expect_out "env unchanged says why it skipped" "not redeploying"

run forced STUB_MODE=envpresent FORCE_REDEPLOY=1
expect_bodies "FORCE_REDEPLOY redeploys even when the env did not change" \
  '{"deploymentId":"dpl_prj1_a","name":"prj1-app"}' \
  '{"deploymentId":"dpl_prj2_a","name":"prj2-app"}'

run newbranch STUB_MODE=newbranch
expect_exit 0 "new Neon branch"
expect_bodies "new Neon branch redeploys, even when env rows existed" \
  '{"deploymentId":"dpl_prj1_a","name":"prj1-app"}' \
  '{"deploymentId":"dpl_prj2_a","name":"prj2-app"}'

run shamissing HEAD_SHA=sha-new
expect_exit 0 "HEAD_SHA not listed yet"
expect_bodies "HEAD_SHA not listed yet: the previous commit's preview is not redeployed"
expect_out "HEAD_SHA not listed yet says why" "no existing preview deployment for feat-a at sha-new"

run shalisted STUB_MODE=newlisted HEAD_SHA=sha-new
expect_bodies "HEAD_SHA listed: exactly that commit's preview is redeployed" \
  '{"deploymentId":"dpl_prj1_a2","name":"prj1-app"}' \
  '{"deploymentId":"dpl_prj2_a2","name":"prj2-app"}'

echo "neon-preview-env: ${pass} passed, ${fail} failed"
[ "$fail" -eq 0 ]
