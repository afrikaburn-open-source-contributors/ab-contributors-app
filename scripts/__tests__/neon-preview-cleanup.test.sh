#!/usr/bin/env bash
# Regression tests for scripts/neon-preview-cleanup.sh. Run: bash <this file>
#
# Nothing here touches Neon, Vercel or GitHub. `curl`, `gh` and `sleep` are
# replaced on PATH by stubs that serve fixture JSON and log every DELETE; the
# assertions are about exactly which DELETEs the script sent.
#
# The script holds credentials that can delete branches in the Neon project
# whose PRIMARY branch is production. The fixtures therefore include every
# branch that must survive (primary, protected, a primary branch that is
# NAMED like a preview, a non-preview branch) and every scenario checks that
# none of them was ever sent a DELETE.
#
# Checked for vacuity when written: removing the primary/default/protected
# guard in neon_preview_candidates fails the invariant (br-prot, br-evil);
# switching the per-PR exact name match back to a prefix match fails
# "per-PR deletes exactly its own branch" (br-ab).
set -uo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
script="${NEON_CLEANUP_SCRIPT:-${here}/../neon-preview-cleanup.sh}"  # override: mutation checks
work="$(mktemp -d)"
trap 'rm -rf "${work:?}"' EXIT
mkdir -p "${work}/bin"

# --- stubs ----------------------------------------------------------------------

cat >"${work}/bin/curl" <<'STUB'
#!/usr/bin/env python3
import json, os, sys, time

args = sys.argv[1:]
url = [a for a in args if a.startswith("http")][-1]
method = args[args.index("-X") + 1] if "-X" in args else "GET"
write_out = args[args.index("-w") + 1] if "-w" in args else None
body_to_null = "-o" in args
mode = os.environ.get("STUB_MODE", "")
log_path = os.environ["STUB_LOG"]

# "Young" fixtures are a minute old, not stamped "now": inside a 24h grace,
# but strictly before the cutoff when GRACE_HOURS=0. Stamping them with the
# stub's own clock raced the script's start time and failed on CI.
young = time.time() - 60
now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(young))
old = "2026-11-01T00:00:00Z"

def branch(id, name, created=old, **flags):
    return dict(id=id, name=name, created_at=created, **flags)

status, body = 200, {}
if method == "DELETE":
    with open(log_path, "a") as log:
        log.write("DELETE " + url.split("?")[0] + "\n")
    if mode == "busy" and "/branches/" in url:
        counter = log_path + ".busy"
        n = int(open(counter).read()) if os.path.exists(counter) else 0
        open(counter, "w").write(str(n + 1))
        status = 423 if n < 2 else 200
    elif mode == "delfail" and "/branches/" in url:
        status = 400
elif "/branches" in url:
    if mode == "neon500":
        status, body = 500, {"message": "boom"}
    elif "cursor=page2" in url:
        # Second page: proves pagination is followed.
        body = {"branches": [
            branch("br-closed-old", "preview/closed-old"),
            branch("br-closed-new", "preview/closed-new", now),
            branch("br-prot", "preview/protected-one", protected=True),
            branch("br-dev", "dev"),
            branch("br-evil", "preview/evil", primary=True),
        ]}
    else:
        body = {"branches": [
            branch("br-prod", "main", primary=True, default=True),
            branch("br-a", "preview/feat-a"),
            branch("br-ab", "preview/feat-a-b"),
        ], "pagination": {"next": "page2"}}
elif "/env" in url:
    if mode == "vercelfail":
        status, body = 403, {"error": {"code": "forbidden"}}
    else:
        project = url.split("/projects/")[1].split("/")[0]
        old_ms, now_ms = 1730000000000, int(young * 1000)
        def env(id, git_branch, target=("preview",), created=old_ms, key="DATABASE_URL"):
            return dict(id=project + "-" + id, key=key, target=list(target),
                        gitBranch=git_branch, createdAt=created)
        body = {"envs": [
            env("a", "feat-a"),
            env("ab", "feat-a-b", key="DATABASE_URL_UNPOOLED"),
            env("old", "closed-old"),
            env("new", "closed-new", created=now_ms),
            env("unscoped", None),
            env("prod", "closed-old", target=("production",)),
            dict(id=project + "-other", key="OTHER", target=["preview"],
                 gitBranch="closed-old", createdAt=old_ms),
        ]}

out = "" if body_to_null else json.dumps(body)
if write_out:
    out += write_out.replace("%{http_code}", str(status))
sys.stdout.write(out)
STUB

cat >"${work}/bin/gh" <<'STUB'
#!/usr/bin/env bash
if [ "${STUB_MODE:-}" = "ghfail" ]; then
  echo "gh: HTTP 502" >&2
  exit 1
fi
printf '%s' "${STUB_OPEN_REFS-feat-a}"
[ -n "${STUB_OPEN_REFS-feat-a}" ] && echo
exit 0
STUB

printf '#!/bin/sh\nexit 0\n' >"${work}/bin/sleep"
chmod +x "${work}/bin/"*

# --- harness --------------------------------------------------------------------

pass=0
fail=0
code=0
out=""
deletes=""
summary=""
never_delete="br-prod br-prot br-evil br-dev"

# run <name> [VAR=value ...]: runs the script with a clean environment.
run() {
  local name="$1"
  shift
  local log="${work}/${name}.log"
  summary="${work}/${name}.summary"
  : >"$log"
  : >"$summary"
  out="$(env -i HOME="$HOME" PATH="${work}/bin:/usr/bin:/bin" STUB_LOG="$log" \
    GITHUB_STEP_SUMMARY="$summary" \
    NEON_API_KEY=k NEON_PROJECT_ID=p VERCEL_TOKEN=t VERCEL_ORG_ID=team \
    VERCEL_PROJECT_IDS="prj1, prj2" "$@" bash "$script" 2>&1)"
  code=$?
  # Normalise to "branches/<id>" / "env/<id>", sorted, one per line.
  deletes="$(sed -E 's#^DELETE .*/(branches|env)/#\1/#' "$log" | sort)"

  local id
  for id in $never_delete; do
    if printf '%s\n' "$deletes" | grep -qx "branches/${id}"; then
      bad "$name: sent DELETE to protected branch ${id}"
    fi
  done
}

ok() { pass=$((pass + 1)); }
bad() {
  fail=$((fail + 1))
  echo "FAIL: $*"
  echo "  exit=${code}"
  printf '%s\n' "$out" | sed 's/^/  out| /'
  printf '%s\n' "$deletes" | sed 's/^/  del| /'
}

expect_exit() { # 0 | nonzero
  if [ "$1" = "0" ] && [ "$code" -eq 0 ]; then ok
  elif [ "$1" = "nonzero" ] && [ "$code" -ne 0 ]; then ok
  else bad "${2}: expected exit $1"
  fi
}

expect_deletes() { # label, expected lines...
  local label="$1" expected
  shift
  expected="$(printf '%s\n' "$@" | sed '/^$/d' | sort)"
  if [ "$deletes" = "$expected" ]; then ok
  else bad "${label}: expected deletes [$(echo $expected)]"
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

run perpr HEAD_REF=feat-a
expect_exit 0 "per-PR"
expect_deletes "per-PR deletes exactly its own branch" \
  branches/br-a env/prj1-a env/prj2-a

run perpr_missing HEAD_REF=never-existed
expect_exit 0 "per-PR, no branch"
expect_deletes "per-PR, no branch"
expect_out "per-PR, no branch" "nothing to delete"

run perpr_dry HEAD_REF=feat-a DRY_RUN=1
expect_exit 0 "per-PR dry run"
expect_deletes "per-PR dry run deletes nothing"
expect_out "per-PR dry run" "DRY_RUN: would delete Neon branch preview/feat-a"

run sweep SWEEP=1 GH_TOKEN=x GITHUB_REPOSITORY=o/r
expect_exit 0 "sweep"
expect_deletes "sweep: closed and out of grace only (incl. page 2)" \
  branches/br-ab branches/br-closed-old \
  env/prj1-ab env/prj1-old env/prj2-ab env/prj2-old
if grep -qF "Deleted Neon branches | 2 |" "$summary" &&
  grep -qF "afterwards (all kinds; this counts against the plan's branch limit) | 6 |" "$summary" &&
  grep -qF '`preview/closed-old`' "$summary"; then ok
else bad "sweep: step summary wrong: $(cat "$summary")"
fi

run sweep_dry SWEEP=1 GH_TOKEN=x GITHUB_REPOSITORY=o/r DRY_RUN=1
expect_exit 0 "sweep dry run"
expect_deletes "sweep dry run deletes nothing"
if grep -qF "Would delete Neon branches | 2 |" "$summary" &&
  grep -qF "(dry run)" "$summary"; then ok
else bad "sweep dry run: step summary wrong: $(cat "$summary")"
fi

run sweep_grace0 SWEEP=1 GH_TOKEN=x GITHUB_REPOSITORY=o/r GRACE_HOURS=0
expect_exit 0 "sweep grace 0"
expect_deletes "sweep grace 0 also takes the young branch" \
  branches/br-ab branches/br-closed-old branches/br-closed-new \
  env/prj1-ab env/prj1-old env/prj1-new env/prj2-ab env/prj2-old env/prj2-new

run sweep_no_open_prs SWEEP=1 GH_TOKEN=x GITHUB_REPOSITORY=o/r STUB_OPEN_REFS=
expect_exit 0 "sweep, zero open PRs"
expect_deletes "sweep, zero open PRs: every old preview, nothing else" \
  branches/br-a branches/br-ab branches/br-closed-old \
  env/prj1-a env/prj1-ab env/prj1-old env/prj2-a env/prj2-ab env/prj2-old

run sweep_ghfail SWEEP=1 GH_TOKEN=x GITHUB_REPOSITORY=o/r STUB_MODE=ghfail
expect_exit nonzero "sweep fails closed when open PRs cannot be listed"
expect_deletes "sweep, PR list failed: deletes nothing"

run perpr_neon500 HEAD_REF=feat-a STUB_MODE=neon500
expect_exit nonzero "per-PR, Neon list 500"
expect_deletes "per-PR, Neon list 500: deletes nothing"
expect_no_out "per-PR, Neon list 500 is not 'nothing to delete'" "nothing to delete"

run sweep_neon500 SWEEP=1 GH_TOKEN=x GITHUB_REPOSITORY=o/r STUB_MODE=neon500
expect_exit nonzero "sweep, Neon list 500"
expect_deletes "sweep, Neon list 500: deletes nothing"

run perpr_busy HEAD_REF=feat-a STUB_MODE=busy
expect_exit 0 "per-PR, Neon busy then free"
expect_deletes "per-PR, Neon busy: retried until deleted" \
  branches/br-a branches/br-a branches/br-a env/prj1-a env/prj2-a

run perpr_delfail HEAD_REF=feat-a STUB_MODE=delfail
expect_exit nonzero "per-PR, Neon delete refused"

run perpr_vercelfail HEAD_REF=feat-a STUB_MODE=vercelfail
expect_exit nonzero "per-PR, Vercel env list refused"

run missing_ref
expect_exit nonzero "per-PR without HEAD_REF"
expect_deletes "per-PR without HEAD_REF deletes nothing"

run bad_grace SWEEP=1 GH_TOKEN=x GITHUB_REPOSITORY=o/r GRACE_HOURS=abc
expect_exit nonzero "non-numeric GRACE_HOURS"
expect_deletes "non-numeric GRACE_HOURS deletes nothing"

echo "neon-preview-cleanup: ${pass} passed, ${fail} failed"
[ "$fail" -eq 0 ]
