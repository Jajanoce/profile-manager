# Profile Manager mod package

Declarative v5 `screens` + `companion` + `ui` package for Profile Manager
1.0.0 (`1.0.0/mod.json`, checksummed by `SHA256SUMS`). The package carries its
own UI bundle under `1.0.0/ui/` (HTML, CSS and JavaScript, no external
network); the v5 `ui` block declares the `.html` entry and every file with its
lowercase SHA-256 and exact byte count.

## Validation

```sh
node --test tests/ui-logic.test.mjs
sh tests/package-validate.sh
sh tests/host-compat-check.sh --self-test
sh tests/host-compat-check.sh
sha256sum -c SHA256SUMS
```

- `tests/ui-logic.test.mjs` runs Node's built-in test runner against the pure
  UI logic in `1.0.0/ui/logic.js` (UTF-8 byte limits, id-set validation and
  pending-ID merge, save preparation, catalog fallback, companion status and
  error messages); it needs no external packages or network.
- `tests/package-validate.sh` checks package integrity (`SHA256SUMS` covers
  `1.0.0/mod.json` and every file under `1.0.0/ui/**`), the v5 `screens` +
  `companion` + `ui` manifest shape (including the exact 64 KiB parser
  boundary, generated in memory: 65536 bytes accepted, 65537 rejected as
  `[size]`), UI/manifest/SHA256SUMS drift via `tests/ui-manifest-sync.sh
  --check`, the helper's drift self-tests, all negative fixtures in
  `tests/fixtures/` and a tampered checksum.
- `tests/ui-manifest-sync.sh --write` deterministically rewrites
  `1.0.0/mod.json`'s `ui` block (entry `ui/index.html` and sorted `ui.files`
  with lowercase SHA-256 and exact bytes) from the current `1.0.0/ui/**`
  contents and then regenerates `SHA256SUMS` for `1.0.0/mod.json` plus all UI
  files (the manifest's own hash is regenerated last). `--check` fails on any
  drift: unlisted/missing file or directory, wrong hash or bytes, entry not
  listed, non-deterministic order or a stale `SHA256SUMS`.
- `tests/host-compat-check.sh` runs mode `cargo-harness` against the read-only
  host reference at pinned commit
  `8711febb5527c8e9d2ab0c7ce8232da3a1cfb73f` (default
  `../../../tasks/mod-host-custom-ui`). It extracts six real host modules
  verbatim (`strict_json`, `screen`, `manifest`, `import`, `trust`,
  `companion`) with `git show <pinned-commit>:<path>` into the gitignored
  `.host-compat/host-8711feb/` directory, never writing, building or creating
  files inside the host worktree, and compiles them offline. It runs the host
  v5 parser and `import::Candidate::read`/`verify_ui_bundle` (declared UI file
  lengths and SHA-256, no symlinks or undeclared files under `ui/`), plus the
  package contract checks: exact `hostApi` `1.0.0..1.0.0`, exact capabilities
  `ui.screens` + `companion.profile`, all 8 companion roles including
  `avatar`, empty field defaults accepted, and an all-default companion
  snapshot that is unset (`null`) for scalar roles (blank voice is an unset
  value, not an unresolved id) and `[]` for animation/pose sets, with no
  global fallback.
  Exact boundary: host `host.rs` is NOT compiled (it depends on the wider
  Tauri/process/record host stack), and `ui_protocol.rs`/the runtime/UI bridge
  layer is NOT compiled. The harness manually mirrors
  `build_companion_snapshot`/`role_value` to project defaults into roles, then
  the real `companion.rs` serializer/parser/validator checks that snapshot; a
  regression in host.rs `build_companion_snapshot` or `role_value` would NOT
  fail this check.
  It verifies host HEAD/status/schema hash and package bytes before and after,
  self-tests the hash helper, the build-failure classifier, the harness
  host-path parser and the extraction path drift helper, and requires the
  `#[path]` prefix in `tests/host-compat/src/main.rs` to resolve to
  `.host-compat/host-8711feb`. `HOST_REF_DIR` defaults to
  `../../../tasks/mod-host-custom-ui` and must resolve to a Git checkout whose
  HEAD is the pinned commit.
  Only these prerequisite/state failures print `ENVIRONMENT FAIL:` (exit
  non-zero, not a manifest or contract failure): missing or unresolvable host
  reference directory (`HOST_REF_DIR` or the default relative path); host path
  not being a Git checkout; unreadable host HEAD; host HEAD different from the
  pinned `8711febb5527c8e9d2ab0c7ce8232da3a1cfb73f`; missing `cargo` on `PATH`;
  and an offline cargo cache/registry failure for the pinned crates declared
  in `tests/host-compat/Cargo.toml` (remedy on a networked machine:
  `cargo fetch --manifest-path tests/host-compat/Cargo.toml`). Rustc compile
  errors, contract rejections, extraction path drift and hash/integrity
  mismatches print `FAIL:` without `cargo fetch` advice.
  The check is structural only: installing, approving, activating or applying a
  profile, and the UI/companion runtime projection, are not executed here.

## UI contract

The own UI under `1.0.0/ui/` is served by the host's v5 read-only UI protocol.
It uses the `modora-mod-ui` v1 postMessage bridge (`records.load`,
`records.create`, `records.edit`, `records.delete`, `records.select`,
`companion.view`, `companion.apply`, `companion.clear`, `theme.get`,
`catalog.voices`, `catalog.avatars`, `catalog.animations`, `catalog.poses`,
`ui.close`, `ui.reload`), handles `theme.changed`, and surfaces host errors
including `E_TAKEOVER`, `E_OWNER`, revision conflicts and validation errors.
Writes use `expectedRevision`. No install, approval, activation, profile
application or UI runtime is executed by the offline checks in this repository.
See [docs/INSTALL-AND-MANUAL-TEST.md](docs/INSTALL-AND-MANUAL-TEST.md) for the
manual test guide.

## License

AGPL-3.0-or-later. See [LICENSE](LICENSE) and [PROVENANCE.md](PROVENANCE.md).
