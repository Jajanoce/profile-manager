#!/bin/sh
# Real host-contract compatibility check for the Profile Manager 1.0.0 package.
#
# Mode: cargo-harness (offline). Compiles seven REAL read-only layout-worktree modules
# verbatim (strict_json, screen, layout, manifest, import, trust, companion) via
# tests/host-compat/ and runs the host v4 parser, candidate reader, Screen/Field
# rules and companion snapshot validation on 1.0.0/mod.json.
# NOT compiled: host.rs (Tauri/process/record stack). Its
# build_companion_snapshot/role_value (~2180-2206) are MANUALLY MIRRORED in
# tests/host-compat/src/main.rs, so a regression there would NOT fail this check.
# Proves the declared contract only; the app, install/activate and UI/turn
# runtime projection remain core-owned and are not executed here.
# Core is read-only: HEAD must match the pinned commit, and core status plus
# the acl-manifests.json hash must be identical before/after. mod.json and
# SHA256SUMS bytes must also be unchanged. Usage:
#   sh tests/host-compat-check.sh
#   sh tests/host-compat-check.sh --manifest PATH  # negative/mutation checks
#   sh tests/host-compat-check.sh --self-test-hash # hash, classifier, path and drift self-tests
#   sh tests/host-compat-check.sh --self-test      # same self-tests only
#   CORE_DIR=/path/to/layout-worktree sh tests/host-compat-check.sh  (default
#   ../../../tasks/mod-host-declarative-layout relative to repo root; must resolve to the canonical core worktree)
# Exit status: 0 only when every check passes.

set -eu

root=$(cd "$(dirname "$0")/.." && pwd -P)
cd "$root" || exit 1
expected_core_head=9f3c30010ecfb7352268909af7f28173b2fa3dad
default_core_rel=../../../tasks/mod-host-declarative-layout
manifest=1.0.0/mod.json
self_test_only=0

fail() { printf 'FAIL: %s\n' "$1" >&2; exit 1; }
usage() { fail "usage: sh tests/host-compat-check.sh [--manifest PATH | --self-test | --self-test-hash]"; }
env_fail() {
    printf 'ENVIRONMENT FAIL: %s\n  This is an environment requirement, not a manifest or contract failure.\n' "$1" >&2
    exit 1
}

# Classify a failed offline cargo build from its captured output: prints
# "env_fail" or "fail". Precedence is deliberate: a rustc compile error always
# wins as "fail" even when offline/registry markers also appear, so a code
# error is never hidden as an environment issue or given cargo fetch advice.
# Only known cargo offline/registry/cache markers are "env_fail"; anything
# unrecognized stays "fail".
classify_build_failure() {
    case "$1" in
        *'error[E'*|*'could not compile'*) printf 'fail\n'; return 0 ;;
    esac
    case "$1" in
        *'--offline'*|*'failed to download'*|*'no matching package named'*|*'failed to select a version'*|*'failed to get'*|*'unable to update registry'*|*'attempting to make an HTTP request'*)
            printf 'env_fail\n'; return 0 ;;
    esac
    printf 'fail\n'
}

# Report a failed cargo build: build/compiler errors are FAIL (no cargo fetch
# advice); only classified offline/cache failures become ENVIRONMENT FAIL and
# point at tests/host-compat/Cargo.toml instead of hardcoding crate versions.
report_build_failure() {
    [ -z "$1" ] || printf '%s\n' "$1" >&2
    if [ "$(classify_build_failure "$1")" = env_fail ]; then
        env_fail "offline cargo harness build failed: the pinned crates declared in tests/host-compat/Cargo.toml are missing from the local offline cargo cache. Remedy on a machine with network: cargo fetch --manifest-path tests/host-compat/Cargo.toml"
    fi
    fail "cargo harness build failed (compiler or project error, not an environment issue); fix the build errors reported above"
}

# Extract the single layout-worktree #[path] prefix; require
# <prefix>/tasks/mod-host-declarative-layout/src-tauri/... and one shared prefix.
harness_core_prefix() {
    raw=$(printf '%s\n' "$1" | sed -n 's/^[[:space:]]*#\[path[[:space:]]*=[[:space:]]*"\([^"]*\)".*/\1/p')
    [ -n "$raw" ] || fail "harness source declares no #[path] modules"
    prefixes=$(printf '%s\n' "$raw" | sed -n 's|^\(.*/tasks/mod-host-declarative-layout\)/src-tauri/.*$|\1|p')
    raw_count=$(printf '%s\n' "$raw" | grep -c . || true)
    prefix_count=$(printf '%s\n' "$prefixes" | grep -c . || true)
    [ "$raw_count" = "$prefix_count" ] || fail "harness source has a #[path] outside the layout worktree src-tauri/ tree"
    prefix=$(printf '%s\n' "$prefixes" | sed -n '1p')
    other=$(printf '%s\n' "$prefixes" | grep -vxF "$prefix" | sed -n '1p') || true
    [ -z "$other" ] || fail "harness source mixes #[path] core prefixes: $prefix and $other"
    printf '%s\n' "$prefix"
}

# Compare the core tree resolved from the harness #[path] prefix with the
# canonical core checkout; drift is a repo-internal FAIL, not ENVIRONMENT FAIL.
check_core_path_drift() {
    resolved=$1; canonical=$2
    [ "$resolved" = "$canonical" ] ||
        fail "core path drift: tests/host-compat/src/main.rs #[path] prefix resolves to $resolved, but tests/host-compat-check.sh canonical core is $canonical"
}

# Validate a digest as exactly 64 lowercase hex characters; never accept empty.
validate_hash() {
    digest=$1; label=$2
    case "$digest" in ''|*[!0-9a-f]*) printf 'FAIL: invalid sha256 digest for %s: [%s]\n' "$label" "$digest" >&2; return 1 ;; esac
    [ "${#digest}" -eq 64 ] || { printf 'FAIL: invalid sha256 digest length for %s: %s chars (expected 64)\n' "$label" "${#digest}" >&2; return 1; }
}

# Hash a regular file without a pipeline: check sha256sum's exit status and
# require a valid non-empty digest, so a read error can never yield "".
file_hash() {
    [ "$#" -eq 1 ] || { printf 'FAIL: file_hash requires one path\n' >&2; return 1; }
    [ -f "$1" ] || { printf 'FAIL: cannot hash missing or non-regular file: %s\n' "$1" >&2; return 1; }
    digest_line=$(LC_ALL=C sha256sum -- "$1") || { printf 'FAIL: sha256sum failed for %s\n' "$1" >&2; return 1; }
    digest=${digest_line%%[[:space:]]*}
    validate_hash "$digest" "$1" || return 1
    printf '%s\n' "$digest"
}

self_test_hashes() {
    printf '== hash helper self-test ==\n'
    tmpdir=$(mktemp -d) || fail "hash self-test: mktemp -d failed"
    missing_rc=0
    missing_out=$(file_hash "$tmpdir/missing-file.json" 2>&1) || missing_rc=$?
    rmdir "$tmpdir" || true
    [ "$missing_rc" -ne 0 ] || fail "hash self-test: nonexistent path was accepted"
    printf '  ok: nonexistent path rejected (exit %s) -> %s\n' "$missing_rc" "${missing_out#FAIL: }"
    bad_rc=0
    bad_out=$(validate_hash "not-a-64-hex-digest" "selftest-invalid" 2>&1) || bad_rc=$?
    [ "$bad_rc" -ne 0 ] || fail "hash self-test: invalid digest was accepted"
    printf '  ok: invalid digest rejected (exit %s) -> %s\n' "$bad_rc" "${bad_out#FAIL: }"
    short_rc=0
    short_out=$(validate_hash "$(printf '%063d' 0)" "selftest-short" 2>&1) || short_rc=$?
    [ "$short_rc" -ne 0 ] || fail "hash self-test: short digest was accepted"
    printf '  ok: short digest rejected (exit %s) -> %s\n' "$short_rc" "${short_out#FAIL: }"
    sample=$(file_hash 1.0.0/mod.json) || fail "hash self-test: cannot hash 1.0.0/mod.json"
    printf '  ok: valid digest accepted -> %s (1.0.0/mod.json)\n' "$sample"
}

self_test_build_failure_classification() {
    printf '== build-failure classifier self-test ==\n'
    rustc_out='error[E0425]: cannot find value `missing` in this scope
error: could not compile `host-compat` (bin "host-compat") due to 1 previous error'
    offline_out='error: failed to select a version for the requirement `probe-crate = "=1.2.3"`
error: no matching package named `probe-crate` found
As a reminder, you are using offline mode (--offline)'
    mixed_out="$rustc_out
$offline_out"
    for case_name in rustc mixed unknown; do
        case "$case_name" in
            rustc) sample=$rustc_out ;;
            mixed) sample=$mixed_out ;;
            unknown) sample='error: something unexpected happened' ;;
        esac
        kind=$(classify_build_failure "$sample") || fail "classifier self-test: classify_build_failure failed for $case_name"
        [ "$kind" = fail ] || fail "classifier self-test: $case_name output classified as [$kind], expected [fail]"
    done
    printf '  ok: rustc error, mixed output and unknown output classify as build failure (FAIL)\n'
    rc=0
    fail_msg=$(report_build_failure "$rustc_out" 2>&1) || rc=$?
    [ "$rc" -eq 1 ] || fail "classifier self-test: build failure exit code was $rc, expected 1"
    case "$fail_msg" in
        *'FAIL: '*) ;;
        *) fail "classifier self-test: build failure did not print a FAIL message" ;;
    esac
    case "$fail_msg" in
        *'cargo fetch'*) fail "classifier self-test: compile failure suggested cargo fetch" ;;
        *'ENVIRONMENT FAIL'*) fail "classifier self-test: compile failure was reported as environment" ;;
    esac
    printf '  ok: rustc compile error exits 1 with FAIL and no cargo fetch or environment advice\n'
    kind=$(classify_build_failure "$offline_out") || fail "classifier self-test: classify_build_failure failed for offline crate cache"
    [ "$kind" = env_fail ] || fail "classifier self-test: offline crate failure classified as [$kind], expected [env_fail]"
    rc=0
    env_msg=$(report_build_failure "$offline_out" 2>&1) || rc=$?
    [ "$rc" -eq 1 ] || fail "classifier self-test: environment failure exit code was $rc, expected 1"
    case "$env_msg" in
        *'ENVIRONMENT FAIL: '*tests/host-compat/Cargo.toml*) ;;
        *) fail "classifier self-test: missing offline crate did not print ENVIRONMENT FAIL with Cargo.toml guidance" ;;
    esac
    case "$env_msg" in
        *'cargo fetch --manifest-path tests/host-compat/Cargo.toml'*) ;;
        *) fail "classifier self-test: missing offline crate did not suggest cargo fetch for Cargo.toml" ;;
    esac
    env_note=${env_msg#*'ENVIRONMENT FAIL: '}
    case "$env_note" in
        *=1.2.3*) fail "classifier self-test: environment message hardcodes crate versions" ;;
    esac
    case "$env_msg" in
        *'toolchain is incomplete'*) fail "classifier self-test: environment message blames an incomplete toolchain" ;;
    esac
    printf '  ok: missing offline crate exits 1 with ENVIRONMENT FAIL and points to tests/host-compat/Cargo.toml\n'
}

self_test_harness_core_path() {
    printf '== harness core-path parser self-test ==\n'
    good_src='#[path = "../../../../../../tasks/mod-host-declarative-layout/src-tauri/src/mod_host/a.rs"] mod a;
#[path = "../../../../../../tasks/mod-host-declarative-layout/src-tauri/src/mod_host/b.rs"] mod b;'
    prefix=$(harness_core_prefix "$good_src") || fail "harness-path self-test: shared core prefix was rejected"
    [ "$prefix" = '../../../../../../tasks/mod-host-declarative-layout' ] || fail "harness-path self-test: unexpected prefix [$prefix]"
    printf '  ok: shared #[path] core prefix accepted -> %s\n' "$prefix"
    bad_src='#[path = "../../../../../../tasks/mod-host-declarative-layout/src-tauri/src/mod_host/a.rs"] mod a;
#[path = "../../../../../../../tasks/mod-host-declarative-layout/src-tauri/src/mod_host/b.rs"] mod b;'
    rc=0
    bad_msg=$(harness_core_prefix "$bad_src" 2>&1) || rc=$?
    [ "$rc" -ne 0 ] || fail "harness-path self-test: mixed #[path] core prefixes were accepted"
    printf '  ok: mixed #[path] core prefixes rejected (exit %s) -> %s\n' "$rc" "${bad_msg#FAIL: }"
    non_core_src='#[path = "../vendor/a.rs"] mod a;'
    rc=0
    non_core_msg=$(harness_core_prefix "$non_core_src" 2>&1) || rc=$?
    [ "$rc" -ne 0 ] || fail "harness-path self-test: non-core #[path] was accepted"
    printf '  ok: non-core #[path] rejected (exit %s) -> %s\n' "$rc" "${non_core_msg#FAIL: }"
    old_core_src='#[path = "../../../../../../core/src-tauri/src/mod_host/a.rs"] mod a;'
    rc=0
    old_core_msg=$(harness_core_prefix "$old_core_src" 2>&1) || rc=$?
    [ "$rc" -ne 0 ] || fail "harness-path self-test: historical core #[path] was accepted"
    printf '  ok: historical core #[path] rejected (exit %s) -> %s\n' "$rc" "${old_core_msg#FAIL: }"
    non_layout_src='#[path = "../../../../../../tasks/mod-host-declarative-layout/a.rs"] mod a;'
    rc=0
    non_layout_msg=$(harness_core_prefix "$non_layout_src" 2>&1) || rc=$?
    [ "$rc" -ne 0 ] || fail "harness-path self-test: #[path] outside core/src-tauri/ was accepted"
    printf '  ok: #[path] outside core/src-tauri/ rejected (exit %s) -> %s\n' "$rc" "${non_layout_msg#FAIL: }"
    extra_core_src='#[path = "../../../../../../tasks/mod-host-declarative-layout/src-tauri/src/mod_host/core/helper.rs"] mod helper;'
    prefix=$(harness_core_prefix "$extra_core_src") || fail "harness-path self-test: path with an extra /core/ segment was rejected"
    [ "$prefix" = '../../../../../../tasks/mod-host-declarative-layout' ] || fail "harness-path self-test: extra /core/ segment misparsed, got prefix [$prefix]"
    printf '  ok: extra /core/ segment keeps the core prefix -> %s\n' "$prefix"
}

self_test_core_path_drift() {
    printf '== core path drift helper self-test ==\n'
    tmpdir=$(mktemp -d) || fail "drift self-test: mktemp -d failed"
    mkdir "$tmpdir/core" "$tmpdir/other" || fail "drift self-test: cannot create temp dirs"
    ok_rc=0
    ok_msg=$(check_core_path_drift "$tmpdir/core" "$tmpdir/core" 2>&1) || ok_rc=$?
    drift_rc=0
    drift_msg=$(check_core_path_drift "$tmpdir/other" "$tmpdir/core" 2>&1) || drift_rc=$?
    rmdir "$tmpdir/core" "$tmpdir/other" "$tmpdir" || true
    [ "$ok_rc" -eq 0 ] || fail "drift self-test: matching core path exited $ok_rc: $ok_msg"
    case "$ok_msg" in
        *'FAIL:'*) fail "drift self-test: matching core path printed FAIL" ;;
    esac
    printf '  ok: matching core path accepted (exit %s)\n' "$ok_rc"
    [ "$drift_rc" -ne 0 ] || fail "drift self-test: core path drift was accepted"
    case "$drift_msg" in
        *'FAIL: core path drift:'*) ;;
        *) fail "drift self-test: drift did not report FAIL core path drift" ;;
    esac
    case "$drift_msg" in
        *'ENVIRONMENT FAIL'*) fail "drift self-test: drift was reported as an environment failure" ;;
    esac
    printf '  ok: core path drift rejected (exit %s) -> %s\n' "$drift_rc" "${drift_msg#FAIL: }"
}

case "${1:-}" in
    --manifest) [ "$#" -eq 2 ] || usage; manifest=$2 ;;
    --self-test-hash|--self-test) [ "$#" -eq 1 ] || usage; self_test_only=1 ;;
    '') ;;
    *) usage ;;
esac
self_test_hashes
self_test_build_failure_classification
self_test_harness_core_path
self_test_core_path_drift
[ "$self_test_only" -eq 0 ] || exit 0

core_dir=${CORE_DIR:-$default_core_rel}
[ -d "$core_dir" ] || env_fail "core reference directory not found: $core_dir (CORE_DIR default: $default_core_rel relative to $root)"
core=$(cd "$core_dir" && pwd -P) || env_fail "cannot resolve core directory: $core_dir"
harness_core=$(cd "$root/$default_core_rel" 2>/dev/null && pwd -P) || env_fail "harness-relative core path not found: $root/$default_core_rel"
[ "$core" = "$harness_core" ] || env_fail "CORE_DIR=$core_dir resolves to $core but tests/host-compat/src/main.rs #[path] includes compile from $harness_core; CORE_DIR must point to that same canonical core checkout"
harness_src=$(cat "$root/tests/host-compat/src/main.rs") || fail "cannot read tests/host-compat/src/main.rs"
harness_prefix=$(harness_core_prefix "$harness_src") || exit 1
harness_path_core=$(cd "$root/tests/host-compat/src/$harness_prefix" 2>/dev/null && pwd -P) ||
    fail "tests/host-compat/src/main.rs #[path] prefix $harness_prefix does not resolve from tests/host-compat/src"
check_core_path_drift "$harness_path_core" "$harness_core"
git -C "$core" rev-parse --is-inside-work-tree >/dev/null 2>&1 || env_fail "core path is not a Git checkout: $core"
head=$(git -C "$core" rev-parse HEAD 2>/dev/null) || env_fail "cannot read core HEAD at $core"
[ "$head" = "$expected_core_head" ] || env_fail "core HEAD is $head, expected pinned $expected_core_head (9f3c300)"

core_status() { GIT_OPTIONAL_LOCKS=0 git -C "$core" status --short; }
schema_path="$core/src-tauri/gen/schemas/acl-manifests.json"

printf 'mode: cargo-harness (offline, real core Rust sources)\n'
printf 'core: %s\n' "$core"
printf 'core HEAD: %s (pinned match)\n' "$head"

status_before=$(core_status)
schema_before=$(file_hash "$schema_path")
mod_before=$(file_hash 1.0.0/mod.json)
sums_before=$(file_hash SHA256SUMS)
manifest_before=$(file_hash "$manifest")

printf '== package integrity: SHA256SUMS ==\n'
LC_ALL=C sha256sum -c SHA256SUMS || fail "SHA256SUMS does not match 1.0.0/mod.json"
[ "$(file_hash 1.0.0/mod.json)" = "$mod_before" ] ||
    fail "1.0.0/mod.json changed during the integrity check"

printf '== build offline cargo harness ==\n'
command -v cargo >/dev/null 2>&1 ||
    env_fail "cargo is required for cargo-harness mode (install a Rust toolchain)"
mkdir -p "$root/.host-compat/target"
if ! build_out=$(CARGO_TARGET_DIR="$root/.host-compat/target" \
    cargo build --offline --quiet --manifest-path "$root/tests/host-compat/Cargo.toml" 2>&1); then
    report_build_failure "$build_out"
fi
harness="$root/.host-compat/target/debug/host-compat"
[ -x "$harness" ] || fail "harness binary was not built at $harness"

printf '== real core v4 contract checks: %s ==\n' "$manifest"
if ! out=$("$harness" "$manifest" 2>&1); then
    printf '%s\n' "$out"
    fail "real core contract harness rejected $manifest"
fi
printf '%s\n' "$out"
case "$out" in
    *"manifest SHA-256: $manifest_before"*) ;;
    *) fail "harness digest does not match sha256 of $manifest" ;;
esac

status_after=$(core_status)
schema_after=$(file_hash "$schema_path")
mod_after=$(file_hash 1.0.0/mod.json)
sums_after=$(file_hash SHA256SUMS)
manifest_after=$(file_hash "$manifest")
[ "$status_after" = "$status_before" ] || fail "core git status changed during the run"
[ "$schema_after" = "$schema_before" ] || fail "core acl-manifests.json changed during the run"
[ "$mod_after" = "$mod_before" ] || fail "1.0.0/mod.json bytes changed during the run"
[ "$sums_after" = "$sums_before" ] || fail "SHA256SUMS bytes changed during the run"
[ "$manifest_after" = "$manifest_before" ] || fail "$manifest bytes changed during the run"
printf '== read-only and byte-immutability checks ==\n'
printf '  ok: core status --short unchanged; acl-manifests.json sha256 %s unchanged\n' "$schema_before"
printf '  ok: 1.0.0/mod.json and SHA256SUMS bytes unchanged\n'
printf 'OK: %s matches the real core v4 contract (mode: cargo-harness)\n' "$manifest"
