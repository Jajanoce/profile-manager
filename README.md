# Profile Manager mod package

Declarative v4 `screens` + `companion` + optional `layout` package for Profile
Manager 1.0.0 (`1.0.0/mod.json`, checksummed by `SHA256SUMS`).

## Declarative layout

`1.0.0/mod.json` declares `layout.presentation: "dedicated"` with three tabs:

- `general` ("General"): `display-name`, `enabled`, `character-brief`.
- `voice-avatar` ("Voice & Avatar"): `voice-id`, `avatar-id` in a two-column
  section (`columns: 2`).
- `animations` ("Animations & Poses"): `thinking-clip`, `idle-set`,
  `gesture-set`, `photo-poses` in a section with `filter: true` and
  `boundedScroll: true`.

Every tab places its fields inside `sections`; all nine screen fields are
referenced exactly once, and the layout references only `screen.fields` ids (not
companion roles). The 1.0.0 compatibility target is the layout-support core
(`feat/mod-host-declarative-layout` at `9f3c300`); the historical `core@fc16662`
predates `layout` and rejects it with `E_SCHEMA`.

## Validation

```sh
sh tests/package-validate.sh
sh tests/host-compat-check.sh
```

- `tests/package-validate.sh` checks package integrity, the v4 manifest shape
  including the optional `layout` contract, the negative fixtures (including
  the layout fixtures), the exact 64 KiB parser boundary (generated in memory:
  65536 bytes accepted, 65537 rejected as `[size]`) and a tampered checksum.
- `tests/host-compat-check.sh` runs mode `cargo-harness`: it compiles the seven
  real read-only layout-worktree modules at commit `9f3c300` verbatim (`strict_json`,
  `screen`, `layout`, `manifest`, `import`, `trust`, `companion`) offline and validates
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
  core path as the script. `CORE_DIR` defaults to
  `../../../tasks/mod-host-declarative-layout` and must resolve to that same
  canonical layout worktree. Because the script requires layout-worktree HEAD
  `9f3c300`, `core/develop` stops at the pin check with `ENVIRONMENT FAIL`; the
  historical `core@fc16662` also predates `layout` and rejects the package with `E_SCHEMA`.
  Only these prerequisite/state failures print `ENVIRONMENT FAIL:` (exit
  non-zero, not a manifest or contract failure): missing or unresolvable core
  directory (`CORE_DIR` or the harness-relative `../../../tasks/mod-host-declarative-layout`); `CORE_DIR`
  resolving to a different canonical core checkout; core not being a Git
  checkout; unreadable core HEAD; core HEAD different from the pinned
  `9f3c30010ecfb7352268909af7f28173b2fa3dad`; missing `cargo` on `PATH`; and an
  offline cargo cache/registry failure for the pinned crates declared in
  `tests/host-compat/Cargo.toml` (remedy on a networked machine:
  `cargo fetch --manifest-path tests/host-compat/Cargo.toml`). Rustc compile
  errors, contract rejections, core-path drift and hash/integrity mismatches
  print `FAIL:` without `cargo fetch` advice.
  The check is structural only: installing, approving, activating or applying a
  profile, and the core UI/turn-projection runtime (including blank-voice
  text-only/no-warning behavior), are not executed here.

## Compatibility notes

- **Declarative layout:** the 1.0.0 compatibility target is the layout-support
  core `feat/mod-host-declarative-layout` at `9f3c300`; the historical
  `core@fc16662` does not know `layout` and rejects the package with `E_SCHEMA`.
- **`id-set` UI:** the historical `core@fc16662` frontend had no `id-set`
  control, but later Mod Host commits (`e5079d2`, `8b03172`, `22d7a4b`) added
  the accessible id-set chip control. Current `core/develop` builds can edit,
  save and clear `idle-set`, `gesture-set` and `photo-poses`; the old
  label-only limitation no longer applies. See
  [docs/INSTALL-AND-MANUAL-TEST.md](docs/INSTALL-AND-MANUAL-TEST.md).

## License

AGPL-3.0-or-later. See [LICENSE](LICENSE) and [PROVENANCE.md](PROVENANCE.md).
