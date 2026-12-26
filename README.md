# Profile Manager mod package

Declarative v4 `screens` + `companion` package for Profile Manager 1.0.0
(`1.0.0/mod.json`, checksummed by `SHA256SUMS`).

## Validation

```sh
sh tests/package-validate.sh
sh tests/host-compat-check.sh
```

- `tests/package-validate.sh` checks package integrity, the v4 manifest shape,
  the negative fixtures, the exact 64 KiB parser boundary (generated in memory:
  65536 bytes accepted, 65537 rejected as `[size]`) and a tampered checksum.
- `tests/host-compat-check.sh` runs mode `cargo-harness`: it compiles the six
  real read-only core modules at commit `fc16662` verbatim (`strict_json`,
  `screen`, `manifest`, `import`, `trust`, `companion`) offline and validates
  the package contract: exact `hostApi` `1.0.0..1.0.0`, exact capabilities
  `ui.screens` + `companion.profile`, all 8 companion roles including `avatar`,
  empty field defaults accepted, and an all-default companion snapshot that is
  unset (`null`) for scalar roles (blank voice is an unset value, not an
  unresolved id) and `[]` for animation/pose sets, with no global fallback.
  Exact boundary: `host.rs` is NOT compiled (it depends on the wider
  Tauri/process/record host stack). The harness manually mirrors
  `build_companion_snapshot`/`role_value` (host.rs ~2180-2206) to project
  defaults into roles, then the real `companion.rs` serializer/parser/validator
  checks that snapshot; a regression in host.rs `build_companion_snapshot` or
  `role_value` would NOT fail this check.
  It verifies core HEAD/status/schema hash and package bytes before and after,
  self-tests the hash helper (a missing path and an invalid digest must fail),
  accepts `CORE_DIR` (default `../../../core`, must resolve to the same
  canonical core checkout) and reports missing core or offline cargo-cache
  prerequisites as ENVIRONMENT failures, not manifest failures.
  The check is structural only: installing, approving, activating or applying a
  profile, and the core UI/turn-projection runtime (including blank-voice
  text-only/no-warning behavior), are not executed here.
