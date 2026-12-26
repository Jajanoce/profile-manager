#!/bin/sh
# Real host-contract compatibility check for the Profile Manager 1.0.0 package.
#
# Mode: cargo-harness (offline). Compiles six REAL read-only core modules
# verbatim (strict_json, screen, manifest, import, trust, companion) via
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
#   sh tests/host-compat-check.sh --self-test-hash # hash helper self-test
#   CORE_DIR=/path/to/core sh tests/host-compat-check.sh  (default ../../../core
#   relative to repo root; must resolve to the same canonical core checkout)
# Exit status: 0 only when every check passes.

set -eu

root=$(cd "$(dirname "$0")/.." && pwd -P)
cd "$root" || exit 1
expected_core_head=fc166625b962398922f52a04d3c4b5141819019b
manifest=1.0.0/mod.json
self_test_only=0

fail() { printf 'FAIL: %s\n' "$1" >&2; exit 1; }
usage() { fail "usage: sh tests/host-compat-check.sh [--manifest PATH | --self-test-hash]"; }
env_fail() {
    printf 'ENVIRONMENT FAIL: %s\n  This is an environment requirement, not a manifest or contract failure.\n' "$1" >&2
    exit 1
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
    printf '  ok: nonexistent path rejected (exit %s) -> %s\n' "$missing_rc" "$missing_out"
    bad_rc=0
    bad_out=$(validate_hash "not-a-64-hex-digest" "selftest-invalid" 2>&1) || bad_rc=$?
    [ "$bad_rc" -ne 0 ] || fail "hash self-test: invalid digest was accepted"
    printf '  ok: invalid digest rejected (exit %s) -> %s\n' "$bad_rc" "$bad_out"
    short_rc=0
    short_out=$(validate_hash "$(printf '%063d' 0)" "selftest-short" 2>&1) || short_rc=$?
    [ "$short_rc" -ne 0 ] || fail "hash self-test: short digest was accepted"
    printf '  ok: short digest rejected (exit %s) -> %s\n' "$short_rc" "$short_out"
    sample=$(file_hash 1.0.0/mod.json) || fail "hash self-test: cannot hash 1.0.0/mod.json"
    printf '  ok: valid digest accepted -> %s (1.0.0/mod.json)\n' "$sample"
}

case "${1:-}" in
    --manifest) [ "$#" -eq 2 ] || usage; manifest=$2 ;;
    --self-test-hash) [ "$#" -eq 1 ] || usage; self_test_only=1 ;;
    '') ;;
    *) usage ;;
esac
self_test_hashes
[ "$self_test_only" -eq 0 ] || exit 0

core_dir=${CORE_DIR:-../../../core}
[ -d "$core_dir" ] || env_fail "core reference directory not found: $core_dir (CORE_DIR default: ../../../core relative to $root)"
core=$(cd "$core_dir" && pwd -P) || env_fail "cannot resolve core directory: $core_dir"
harness_core=$(cd "$root/../../../core" 2>/dev/null && pwd -P) || env_fail "harness-relative core path not found: $root/../../../core"
[ "$core" = "$harness_core" ] || env_fail "CORE_DIR=$core_dir resolves to $core but tests/host-compat/src/main.rs #[path] includes compile from $harness_core; CORE_DIR must point to that same canonical core checkout"
git -C "$core" rev-parse --is-inside-work-tree >/dev/null 2>&1 || env_fail "core path is not a Git checkout: $core"
head=$(git -C "$core" rev-parse HEAD 2>/dev/null) || env_fail "cannot read core HEAD at $core"
[ "$head" = "$expected_core_head" ] || env_fail "core HEAD is $head, expected pinned $expected_core_head (fc16662)"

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
    [ -z "$build_out" ] || printf '%s\n' "$build_out" >&2
    env_fail "offline cargo harness build failed (pinned crates libc=0.2.191, semver=1.0.28, serde=1.0.229, serde_json=1.0.154, sha2=0.10.9); missing offline crate cache or incomplete toolchain is an ENVIRONMENT requirement, not a manifest failure. Remedy on a machine with network: cargo fetch --manifest-path tests/host-compat/Cargo.toml"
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
