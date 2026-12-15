#!/usr/bin/env bash
# Runs the shell of the resolve, identity, image-tag and tip-of-dev steps of
# .github/workflows/container-images.yml against a throwaway repository and a stubbed gh.
# Needs bash, git and awk only.
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORKFLOW="$ROOT/.github/workflows/container-images.yml"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/container-images-workflow.XXXXXX")" || exit 1
trap 'rm -rf "$WORK"' EXIT HUP INT TERM
fails=0
REPOSITORY=quokkify/marketdesk
BASELINE_TAG="$(awk '/^  BASELINE_TAG: / { print $2 }' "$WORKFLOW")"
IMAGE_PREFIX="$(awk '/^  IMAGE_PREFIX: / { print $2 }' "$WORKFLOW")"
if [[ "$BASELINE_TAG" != v0.21.1 || "$IMAGE_PREFIX" != ghcr.io/quokkify/marketdesk ]]; then
  echo "FAIL: unexpected workflow env BASELINE_TAG='$BASELINE_TAG' IMAGE_PREFIX='$IMAGE_PREFIX'" >&2
  exit 1
fi

# Prints the body of the `run: |` block of the step with the given name.
step_script() {
  awk -v name="$1" '
    $0 ~ "^ *- name: " name "$" { found = 1; next }
    found && !body && /^ *- name: / { exit }
    found && !body && /^ *run: \|$/ { body = 1; indent = index($0, "r") + 1; next }
    body {
      if ($0 ~ /^ *$/) { print ""; next }
      if (index($0, substr("                                        ", 1, indent)) != 1) { exit }
      print substr($0, indent + 1)
    }
  ' "$WORKFLOW"
}

step_script 'Resolve channel, version and commit' >"$WORK/resolve.sh"
step_script 'Verify build identity' >"$WORK/identity.sh"
step_script 'Resolve image tags' >"$WORK/metadata.sh"
step_script 'Check that the commit is still the tip of dev' >"$WORK/gate.sh"
for script in resolve.sh identity.sh metadata.sh gate.sh; do
  if [[ ! -s "$WORK/$script" ]]; then
    echo "FAIL: cannot extract $script from $WORKFLOW" >&2
    exit 1
  fi
done

expect() {
  local name="$1" want="$2" got="$3"
  if [[ "$want" != "$got" ]]; then
    echo "FAIL: $name (want exit $want, got $got)" >&2
    sed 's/^/  /' "$WORK/log" >&2
    fails=$((fails + 1))
  else
    echo "ok: $name"
  fi
}

expect_output() {
  local name="$1" want="$2"
  if ! grep -Fxq -- "$want" "$WORK/output"; then
    echo "FAIL: $name (no line '$want' in the step output)" >&2
    sed 's/^/  /' "$WORK/output" >&2
    fails=$((fails + 1))
  else
    echo "ok: $name"
  fi
}

expect_log() {
  local name="$1" want="$2"
  if ! grep -Fq -- "$want" "$WORK/log"; then
    echo "FAIL: $name (no '$want' in the step log)" >&2
    sed 's/^/  /' "$WORK/log" >&2
    fails=$((fails + 1))
  else
    echo "ok: $name"
  fi
}

# The throwaway repository mirrors the real history: the legacy v1.0.0 sits before the baseline
# v0.21.1 (which also carries the historical component tags), main has a tagged release after the
# baseline and one untagged commit after it, dev is one commit ahead of the release, a feature
# commit that never reached main carries a stray tag, and a side branch that forks before the
# baseline was merged into main later carries a tag that does not descend from the baseline.
REPO="$WORK/repo"
mkdir -p "$REPO" "$WORK/bin"
cd "$REPO" || exit 1
git init -q -b main . || exit 1
git config user.email ci@example.com
git config user.name ci
git config commit.gpgsign false
git config tag.gpgsign false
echo legacy >README.md
git add README.md && git commit -q -m "feat: legacy"
git tag v1.0.0
legacy_sha="$(git rev-parse HEAD)"
git switch -q -c side
echo side >side.txt
git add side.txt && git commit -q -m "feat: side work before the baseline"
git tag v0.30.0
side_sha="$(git rev-parse HEAD)"
git switch -q main
echo baseline >baseline.txt
git add baseline.txt && git commit -q -m "chore: release 0.21.1"
git tag v0.21.1
git tag backend-v0.21.1
baseline_sha="$(git rev-parse HEAD)"
git merge -q --no-ff -m "Merge side" side
echo release >release.txt
git add release.txt && git commit -q -m "chore(release): 0.22.0"
git tag v0.22.0
release_sha="$(git rev-parse HEAD)"
git tag v0.22.1
git switch -q -c dev
echo work >dev.txt
git add dev.txt && git commit -q -m "feat: work on dev"
dev_sha="$(git rev-parse HEAD)"
git switch -q -c feature main
echo stray >stray.txt
git add stray.txt && git commit -q -m "chore: stray"
git tag v9.9.9
stray_sha="$(git rev-parse HEAD)"
git switch -q main
echo next >next.txt
git add next.txt && git commit -q -m "fix: after the release"
main_next_sha="$(git rev-parse HEAD)"
git update-ref refs/remotes/origin/main "$main_next_sha"

# gh answers the tip of dev, or GH_TIP when set.
cat >"$WORK/bin/gh" <<EOF
#!/bin/sh
echo "\${GH_TIP:-$dev_sha}"
EOF
chmod +x "$WORK/bin/gh"

# Arguments are NAME=value overrides of the step environment.
resolve() {
  : >"$WORK/output"
  env PATH="$WORK/bin:$PATH" GITHUB_OUTPUT="$WORK/output" GITHUB_REPOSITORY="$REPOSITORY" \
    EVENT_NAME=push INPUT_VERSION= INPUT_TAG= INPUT_SHA= \
    RUN_CONCLUSION= RUN_EVENT= RUN_BRANCH= RUN_REPOSITORY= RUN_SHA= GH_TIP= \
    "$@" bash "$WORK/resolve.sh" >"$WORK/log" 2>&1
}

# Arguments: commit to check out, channel, version, tag, ref.
identity() {
  : >"$WORK/output"
  git -C "$REPO" checkout -q --detach "$1" || return 99
  (cd "$REPO" && env GITHUB_OUTPUT="$WORK/output" BASELINE_TAG="$BASELINE_TAG" CHANNEL="$2" VERSION="$3" \
    TAG="$4" REF="$5" bash "$WORK/identity.sh" >"$WORK/log" 2>&1)
}

# Arguments: channel, image, tag, revision.
metadata() {
  : >"$WORK/output"
  env GITHUB_OUTPUT="$WORK/output" IMAGE_PREFIX="$IMAGE_PREFIX" CHANNEL="$1" IMAGE_NAME="$2" TAG="$3" \
    REVISION="$4" bash "$WORK/metadata.sh" >"$WORK/log" 2>&1
}

# Arguments: commit to check out, then NAME=value overrides of the step environment.
gate() {
  : >"$WORK/output"
  git -C "$REPO" checkout -q --detach "$1" || return 99
  shift
  (cd "$REPO" && env PATH="$WORK/bin:$PATH" GITHUB_OUTPUT="$WORK/output" GITHUB_REPOSITORY="$REPOSITORY" \
    GH_TIP= "$@" bash "$WORK/gate.sh" >"$WORK/log" 2>&1)
}

# resolve: release call from the Release workflow
resolve INPUT_VERSION=0.22.0 INPUT_TAG=v0.22.0 INPUT_SHA="$release_sha"; expect "release call resolves" 0 $?
expect_output "release call is the release channel" "channel=release"
expect_output "release call carries the version" "version=0.22.0"
expect_output "release call carries the tag" "tag=v0.22.0"
expect_output "release call checks out the given commit" "ref=$release_sha"
resolve INPUT_VERSION=0.22.0 INPUT_TAG=v0.22.1 INPUT_SHA="$release_sha"; expect "release call with a tag for another version fails" 1 $?
resolve INPUT_VERSION=0.22.0 INPUT_TAG=backend-v0.22.0 INPUT_SHA="$release_sha"; expect "release call with a component tag fails" 1 $?
for version in 0.22 01.22.0 0.22.0-rc.1 v0.22.0 dev; do
  resolve INPUT_VERSION="$version" INPUT_TAG="v$version" INPUT_SHA="$release_sha"
  expect "release call with malformed version '$version' fails" 1 $?
done
resolve INPUT_VERSION=0.22.0 INPUT_TAG=v0.22.0 INPUT_SHA=main; expect "release call without a full SHA fails" 1 $?
resolve EVENT_NAME=pull_request INPUT_VERSION=0.22.0 INPUT_TAG=v0.22.0 INPUT_SHA="$release_sha"
expect "release inputs win over the caller's event" 0 $?
expect_output "release inputs select the release channel" "channel=release"

# resolve: manual run
resolve EVENT_NAME=workflow_dispatch INPUT_TAG=v0.22.0; expect "dispatch with a release tag resolves" 0 $?
expect_output "dispatch is the release channel" "channel=release"
expect_output "dispatch checks out the tag" "ref=refs/tags/v0.22.0"
expect_output "dispatch carries the version" "version=0.22.0"
for tag in 0.22.0 v0.22 v0.22.0-rc.1 v01.22.0 backend-v0.21.1 assets-v0.21.1 dev ''; do
  resolve EVENT_NAME=workflow_dispatch INPUT_TAG="$tag"; expect "dispatch with tag '$tag' fails" 1 $?
done

# resolve: pull request build
resolve EVENT_NAME=pull_request; expect "pull request resolves" 0 $?
expect_output "pull request channel" "channel=pull-request"
expect_output "pull request has no commit to publish" "ref="

# resolve: :dev after Validate
dev_run() {
  resolve EVENT_NAME=workflow_run RUN_CONCLUSION=success RUN_EVENT=push RUN_BRANCH=dev \
    RUN_REPOSITORY="$REPOSITORY" RUN_SHA="$dev_sha" "$@"
}
dev_run; expect "green push run of Validate on the dev tip resolves" 0 $?
expect_output ":dev channel" "channel=dev"
expect_output ":dev version" "version=dev"
expect_output ":dev has no release tag" "tag="
expect_output ":dev commit" "ref=$dev_sha"
for case in "RUN_BRANCH=main:a run on main" "RUN_BRANCH=release/0.22.0:a run on a release branch" \
  "RUN_CONCLUSION=failure:a failed run" "RUN_CONCLUSION=cancelled:a cancelled run" \
  "RUN_EVENT=pull_request:a pull request run" "RUN_EVENT=workflow_dispatch:a manual run" \
  "RUN_REPOSITORY=someone/marketdesk:a run of a fork" "GH_TIP=$release_sha:a run of a stale dev commit"; do
  dev_run "${case%%:*}"; expect "${case#*:} exits cleanly" 0 $?
  expect_output "${case#*:} publishes nothing" "channel="
  expect_log "${case#*:} says why" "::notice::No :dev images published"
done
dev_run RUN_SHA=dev; expect "a Validate run without a full SHA fails" 1 $?
resolve EVENT_NAME=schedule; expect "unexpected event fails" 1 $?
resolve EVENT_NAME=push; expect "a plain push fails" 1 $?

# identity: release
identity "$release_sha" release 0.22.0 v0.22.0 "$release_sha"; expect "release on main after the baseline passes" 0 $?
expect_output "release revision is the tagged commit" "revision=$release_sha"
identity v0.22.0 release 0.22.0 v0.22.0 refs/tags/v0.22.0; expect "dispatch of a tag on main passes" 0 $?
identity "$baseline_sha" release 0.21.1 v0.21.1 "$baseline_sha"; expect "the baseline itself passes" 0 $?
identity "$release_sha" release 0.22.0 v0.22.1 "$release_sha"; expect "tag that does not match the version fails" 1 $?
identity "$release_sha" release 0.22 v0.22 "$release_sha"; expect "malformed release version fails" 1 $?
identity "$main_next_sha" release 0.22.0 v0.22.0 "$main_next_sha"; expect "tag on another commit of main fails" 1 $?
identity "$stray_sha" release 9.9.9 v9.9.9 "$stray_sha"; expect "tag on a commit that is not on main fails" 1 $?
expect_log "tag not on main says so" "which is not on main"
identity "$legacy_sha" release 1.0.0 v1.0.0 "$legacy_sha"; expect "legacy v1.0.0 fails" 1 $?
expect_log "legacy v1.0.0 names the baseline" "does not descend from the baseline v0.21.1"
identity "$side_sha" release 0.30.0 v0.30.0 "$side_sha"; expect "a tag on main that does not descend from the baseline fails" 1 $?
expect_log "a tag before the baseline names the baseline" "does not descend from the baseline v0.21.1"
identity "$release_sha" release 0.22.2 v0.22.2 "$release_sha"; expect "missing tag fails" 1 $?
identity "$release_sha" release 0.22.0 v0.22.0 "$dev_sha"; expect "checkout that is not the requested commit fails" 1 $?
git -C "$REPO" tag -d v0.21.1 >/dev/null
identity "$release_sha" release 0.22.0 v0.22.0 "$release_sha"; expect "missing baseline tag fails" 1 $?
git -C "$REPO" tag v0.21.1 "$baseline_sha"

# identity: :dev and pull requests
identity "$dev_sha" dev dev "" "$dev_sha"; expect ":dev passes" 0 $?
expect_output ":dev revision is the dev commit" "revision=$dev_sha"
identity "$dev_sha" dev dev v0.22.0 "$dev_sha"; expect ":dev with a release tag fails" 1 $?
identity "$dev_sha" dev 0.22.0 "" "$dev_sha"; expect ":dev with a release version fails" 1 $?
identity "$dev_sha" dev dev "" "$release_sha"; expect ":dev of another commit fails" 1 $?
identity "$dev_sha" pull-request "" "" ""; expect "pull request build passes" 0 $?
identity "$dev_sha" pull-request "" v0.22.0 ""; expect "pull request build with a release tag fails" 1 $?
identity "$dev_sha" other dev "" "$dev_sha"; expect "unknown channel fails" 1 $?

# image tags
metadata release backend v0.22.0 "$release_sha"; expect "release backend tags resolve" 0 $?
expect_output "release backend pushes" "push=true"
expect_output "release backend bakes the release tag" "release-tag=v0.22.0"
expect_output "release backend image tag" "$IMAGE_PREFIX-backend:v0.22.0"
for image in frontend assets; do
  metadata release "$image" v0.22.0 "$release_sha"; expect "release $image tags resolve" 0 $?
  expect_output "release $image image tag" "$IMAGE_PREFIX-$image:v0.22.0"
  expect_output "release $image bakes no tag" "release-tag="
done
metadata dev backend "" "$dev_sha"; expect ":dev tags resolve" 0 $?
expect_output ":dev pushes the immutable commit tag" "$IMAGE_PREFIX-backend:sha-${dev_sha::12}"
expect_output ":dev bakes no release tag" "release-tag="
if grep -Eq ':(dev|v[0-9])' "$WORK/output"; then
  echo "FAIL: a :dev build names :dev or a release tag" >&2
  fails=$((fails + 1))
else
  echo "ok: a :dev build moves neither :dev nor a release tag"
fi
metadata pull-request frontend "" "$dev_sha"; expect "pull request tags resolve" 0 $?
expect_output "pull request pushes nothing" "push=false"
metadata other backend "" "$dev_sha"; expect "unknown channel has no tags" 1 $?

# tip of dev right before :dev moves
gate "$dev_sha" CHANNEL=dev REVISION="$dev_sha"; expect ":dev of the dev tip passes the gate" 0 $?
expect_output ":dev of the dev tip promotes" "promote=true"
gate "$dev_sha" CHANNEL=dev REVISION="$dev_sha" GH_TIP="$stray_sha"; expect ":dev overtaken during the build exits cleanly" 0 $?
expect_output ":dev overtaken during the build promotes nothing" "promote=false"
gate "$dev_sha" CHANNEL=release REVISION="$dev_sha"; expect "a release never moves :dev" 1 $?
gate "$dev_sha" CHANNEL=dev REVISION="$release_sha" GH_TIP="$release_sha"; expect "a checkout of another commit fails" 1 $?
gate "$dev_sha" CHANNEL=dev REVISION=dev; expect "a revision that is not a full SHA fails" 1 $?

if [[ "$fails" -ne 0 ]]; then
  echo "$fails check(s) failed" >&2
  exit 1
fi
echo "all checks passed"
