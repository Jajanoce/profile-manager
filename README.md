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
  `8d3678049bccc198cf7d4253fca5799338c44cba` (default
  `../../../tasks/mod-host-custom-ui`). It extracts six real host modules
  verbatim (`strict_json`, `screen`, `manifest`, `import`, `trust`,
  `companion`) with `git show <pinned-commit>:<path>` into the gitignored
  `.host-compat/host-8d36780/` directory, never writing, building or creating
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
  `.host-compat/host-8d36780`. `HOST_REF_DIR` defaults to
  `../../../tasks/mod-host-custom-ui` and must resolve to a Git checkout whose
  HEAD is the pinned commit.
  Only these prerequisite/state failures print `ENVIRONMENT FAIL:` (exit
  non-zero, not a manifest or contract failure): missing or unresolvable host
  reference directory (`HOST_REF_DIR` or the default relative path); host path
  not being a Git checkout; unreadable host HEAD; host HEAD different from the
  pinned `8d3678049bccc198cf7d4253fca5799338c44cba`; missing `cargo` on `PATH`;
  and an offline cargo cache/registry failure for the pinned crates declared
  in `tests/host-compat/Cargo.toml` (remedy on a networked machine:
  `cargo fetch --manifest-path tests/host-compat/Cargo.toml`). Rustc compile
  errors, contract rejections, extraction path drift and hash/integrity
  mismatches print `FAIL:` without `cargo fetch` advice.
  The check is structural only: installing, approving, activating or applying a
  profile, and the UI/companion runtime projection, are not executed here.

## UI contract

The own UI under `1.0.0/ui/` is the SEÑAL / V3 Profile Manager screen. It does
not draw the host top bar. The page heading is `Profile Manager · <selected
profile>` with an Active badge or `Standby — No active profile`. There is no
"Mod screen · Profiles" eyebrow and no summary block above the sidebar footer.

It uses the `modora-mod-ui` v1 postMessage bridge: `records.load`,
`records.create`, `records.edit`, `records.delete`, `records.select`,
`settings.get`, `settings.catalog`, `settings.apply`, `settings.standby`,
`settings.setStandby`, `animations.preview`, `theme.get`, `ui.reload`, plus
`theme.changed`, `settings.changed` and `standby.changed`. Clicking a profile
only selects it. **Activate** sends `settings.apply` with the six profile
blocks; the host clears standby on apply. **Save profile** writes the record
and does not apply it. **Deactivate** sends `settings.setStandby` with
`{ standby: true }`. It does not create, edit or delete a record, call
`settings.apply` or `companion.clear`, or change companion, TTS, avatar or
animation settings. The host persists that manual standby, so Reload stays
Standby. **Play** on an emote sends `animations.preview` with `{ id }`. The
host plays that animation and navigates to the companion view. A rejection
(`E_PROFILE_INVALID`, `E_PERMISSION`, `E_UNAVAILABLE`, timeout and the other
non-method errors) shows a dismissible notice and does not navigate from this
screen. If the host answers `E_METHOD` (older host), Play stays disabled with
"Preview is not available on this Mod Host." and Deactivate falls back to the
session-only path below.

The active-profile id is not a record field. When `settings.get` includes a
standby state, that host state is the source of truth: `standby` or
`manualOverride` keeps Standby across Reload even if `localStorage` is
unavailable, and a stale stored standby cannot override a host `active: true`.
The old `localStorage` key `modora.profile-manager.active-profile`
(`{ id, explicit }` where `explicit` is `active` or `standby`) is cleared after
a successful `settings.setStandby` and is not written as the standby record.
It remains only for the `E_METHOD` fallback and for disambiguating two saved
profiles that match the same applied settings. That write is guarded with
try/catch. The host iframe is `sandbox="allow-scripts"` (opaque origin), so
the fallback write throws and an explicit Deactivate may not survive Reload
on an older host. A host `standby.changed` or `settings.changed` standby that
is not this screen's own Deactivate echo still clears the active id and shows
"Manual change detected in Modora Settings. Your saved profiles were not
modified." Saved profiles are not overwritten.

Record fields keep the original nine (`display-name`, `character-brief`,
`voice-id`, `avatar-id`, `idle-set`, `thinking-clip`, `gesture-set`,
`photo-poses`, `enabled`) and add eleven optional empty-default fields
(`companion-name`, `notes`, `personality`, `system-prompt`, `tts-provider`,
`tts-model`, `tts-voice`, `avatar-ref`, `idle-pool`, `thinking-id`,
`enabled-emotes`). Missing new fields migrate from the old ones:
`display-name` → `companion-name`, `character-brief` → `personality`,
`voice-id` → `tts-voice`, `avatar-id` → `avatar-ref`, `idle-set` → `idle-pool`,
`thinking-clip` → `thinking-id`, `gesture-set` → `enabled-emotes`. A present
new field, including empty, is not overwritten. `photo-poses` and `enabled`
are preserved and are not part of `settings.apply`. The eight companion role
mappings stay on the original fields so the host contract is unchanged; this
screen does not call `companion.apply`.

Avatar thumbnails use `<img src=previewUrl>` and fall back to the VRM
silhouette when `previewUrl` is null or the image errors (CSP `img-src` is
`'self' data:`). Idle and emote lists cap at 64. Unchecking the last idle is
refused. No install, approval, activation, profile application or UI runtime
is executed by the offline checks in this repository.
See [docs/INSTALL-AND-MANUAL-TEST.md](docs/INSTALL-AND-MANUAL-TEST.md) for the
manual test guide.

## License

AGPL-3.0-or-later. See [LICENSE](LICENSE) and [PROVENANCE.md](PROVENANCE.md).
