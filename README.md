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
  self-tests the hash helper, the build-failure classifier, the harness
  core-path parser and the core path drift helper, and requires the `#[path]`
  prefix in `tests/host-compat/src/main.rs` to resolve to the same canonical
  core path as the script. `CORE_DIR` defaults to `../../../core` and must
  resolve to the same canonical core checkout.
  Only these prerequisite/state failures print `ENVIRONMENT FAIL:` (exit
  non-zero, not a manifest or contract failure): missing or unresolvable core
  directory (`CORE_DIR` or the harness-relative `../../../core`); `CORE_DIR`
  resolving to a different canonical core checkout; core not being a Git
  checkout; unreadable core HEAD; core HEAD different from the pinned
  `fc166625b962398922f52a04d3c4b5141819019b`; missing `cargo` on `PATH`; and an
  offline cargo cache/registry failure for the pinned crates declared in
  `tests/host-compat/Cargo.toml` (remedy on a networked machine:
  `cargo fetch --manifest-path tests/host-compat/Cargo.toml`). Rustc compile
  errors, contract rejections, core-path drift and hash/integrity mismatches
  print `FAIL:` without `cargo fetch` advice.
  The check is structural only: installing, approving, activating or applying a
  profile, and the core UI/turn-projection runtime (including blank-voice
  text-only/no-warning behavior), are not executed here.

## Known limitation (core@fc16662)

The Rust backend (`core/src-tauri/src/mod_host/screen.rs`) supports `id-set`
fields, but the core@fc16662 frontend has no `id-set` control:
`ModSettingsForm.svelte` only renders mod `settings`
(boolean/integer/string/enum), and `ScreenRecordForm.svelte` renders screen
record fields only for boolean, integer, string, enum and text. In this package
`idle-set`, `gesture-set` and `photo-poses` are `id-set` fields: the desktop UI
shows their labels without inputs, Save omits them (stored unset/`null`), and
entering ids or explicit `[]` from the UI is not possible at fc16662. See
[docs/INSTALL-AND-MANUAL-TEST.md](docs/INSTALL-AND-MANUAL-TEST.md).

## License

AGPL-3.0-or-later. See [LICENSE](LICENSE) and [PROVENANCE.md](PROVENANCE.md).
