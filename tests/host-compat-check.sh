#!/bin/sh
# Real host-contract compatibility check for the Profile Manager 1.0.0 package.
#
# Mode: cargo-harness (offline). Compiles the REAL read-only core modules
# core/src-tauri/src/mod_host/{strict_json,screen,manifest,import,trust,companion}.rs
# via tests/host-compat/ and runs the host v4 parser, candidate reader,
# Screen/Field rules and companion snapshot validation on 1.0.0/mod.json.
# Proves the declared contract only; the app, install/activate and UI/turn
# runtime projection remain core-owned and are not executed here.
# Core is read-only: HEAD must match the pinned commit, and core status plus
# the acl-manifests.json hash must be identical before/after. mod.json and
# SHA256SUMS bytes must also be unchanged. Usage:
#   sh tests/host-compat-check.sh
#   sh tests/host-compat-check.sh --manifest PATH  # negative/mutation checks
# Exit status: 0 only when every check passes.

set -eu

root=$(cd "$(dirname "$0")/.." && pwd -P)
cd "$root" || exit 1
core=$(cd ../../../core && pwd -P) || {
    printf 'FAIL: core reference directory not found\n' >&2
    exit 1
}
expected_core_head=fc166625b962398922f52a04d3c4b5141819019b
manifest=1.0.0/mod.json
if [ "${1:-}" = "--manifest" ] && [ "$#" -eq 2 ]; then
    manifest=$2
elif [ "$#" -ne 0 ]; then
    printf 'FAIL: usage: sh tests/host-compat-check.sh [--manifest PATH]\n' >&2
    exit 1
fi

fail() { printf 'FAIL: %s\n' "$1" >&2; exit 1; }
core_status() { GIT_OPTIONAL_LOCKS=0 git -C "$core" status --short; }
schema_hash() { sha256sum "$core/src-tauri/gen/schemas/acl-manifests.json" | awk '{print $1}'; }
file_hash() { sha256sum "$1" | awk '{print $1}'; }

printf 'mode: cargo-harness (offline, real core Rust sources)\n'
printf 'core: %s\n' "$core"
head=$(git -C "$core" rev-parse HEAD) || fail "cannot read core HEAD"
[ "$head" = "$expected_core_head" ] ||
    fail "core HEAD is $head, expected pinned $expected_core_head (fc16662)"
printf 'core HEAD: %s (pinned match)\n' "$head"

status_before=$(core_status)
schema_before=$(schema_hash)
mod_before=$(file_hash 1.0.0/mod.json)
sums_before=$(file_hash SHA256SUMS)
manifest_before=$(file_hash "$manifest")

printf '== package integrity: SHA256SUMS ==\n'
LC_ALL=C sha256sum -c SHA256SUMS || fail "SHA256SUMS does not match 1.0.0/mod.json"
[ "$(file_hash 1.0.0/mod.json)" = "$mod_before" ] ||
    fail "1.0.0/mod.json changed during the integrity check"

printf '== build offline cargo harness ==\n'
command -v cargo >/dev/null 2>&1 || fail "cargo is required for cargo-harness mode"
mkdir -p "$root/.host-compat/target"
CARGO_TARGET_DIR="$root/.host-compat/target" \
    cargo build --offline --quiet --manifest-path "$root/tests/host-compat/Cargo.toml" ||
    fail "offline cargo harness build failed"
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
schema_after=$(schema_hash)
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
