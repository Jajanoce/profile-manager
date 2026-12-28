# Manifest fixtures

These files are inputs for `tests/package-validate.sh`. They are not packages to
install, none of them is referenced by the repository `SHA256SUMS`, and none of
them replaces the real package at `1.0.0/mod.json`.

Each JSON manifest fixture is a copy of the valid v5 declaration (including a
synthetic `ui` block) with one deliberate violation (or, for the parser-limit
fixtures, a minimal document over one limit). The validator must reject every
one of them with the reason listed below. The altered-hash case pairs a valid
v5 manifest with a tampered checksum file instead of modifying the real
package.

**Their expected outcomes require the Mod Host and have NOT been validated
here.** Nothing in this repository can install, approve, activate or apply a
profile, so these fixtures only exercise the structural validator.

## Companion and capability fixtures

## `unknown-role.json`

- Case: `companion` adds an unknown role key (`"mood": "display-name"`).
- Expected rejection: `[companion-role] unknown companion role 'mood'`.

## `duplicate-role-field.json`

- Case: `voice` and `avatar` both map to the same field id (`voice-id`).
- Expected rejection: `[companion-duplicate] field 'voice-id' is mapped by both
  'voice' and 'avatar'`.

## `missing-capability.json`

- Case: `capabilities` contains only `ui.screens`; `companion.profile` is
  missing.
- Expected rejection: `[capabilities] capabilities must be exactly
  ['ui.screens', 'companion.profile']`.

## `id-set-non-empty-default.json`

- Case: the `idle-set` field declares a non-empty `default` (`["idle-loop"]`).
- Expected rejection: `[id-set-default] ... id-set default must be []`.

## `wrong-schema-version.json`

- Case: `schemaVersion` is `4` instead of `5` (visible v4 declarations are no
  longer this package's contract).
- Expected rejection: `[schema-version] schemaVersion must be 5, got 4`.

## `screen-id-too-long.json`

- Case: `screen.id` is 33 bytes long (limit is 32).
- Expected rejection: `[screen-id] screen.id ... at most 32 bytes`.

## `label-too-long.json`

- Case: the first field `label` is 81 ASCII bytes long (limit is 80).
- Expected rejection: `[label] ... at most 80 bytes`.

## Parser-limit fixtures

## `deep-nesting.json`

- Case: a JSON document with nine nested arrays (limit is eight containers).
- Expected rejection: `[depth] nesting exceeds 8 JSON containers`.

## `too-many-keys.json`

- Case: a JSON object with 493 keys (the v5 screens key budget is 492 total
  keys).
- Expected rejection: `[keys] manifest exceeds the 492-key budget`.

## `string-too-long.json`

- Case: a JSON string value of 2049 ASCII bytes (limit is 2048 decoded bytes).
- Expected rejection: `[string-size] string value exceeds 2048 decoded bytes`.

## `ui` block fixtures (schemaVersion 5)

## `missing-ui.json`

- Case: the required `ui` object is absent from a v5 manifest.
- Expected rejection: `[schema] manifest is missing keys: ui`.

## `ui-entry-not-html.json`

- Case: `ui.entry` is `ui/app.js`, not a lowercase `.html` path.
- Expected rejection: `[ui-entry] ui.entry: expected a lowercase .html path
  under ui/, got 'ui/app.js'`.

## `ui-entry-outside-ui.json`

- Case: `ui.entry` is `index.html`, outside the `ui/` root.
- Expected rejection: `[ui-path] ui.entry: 'index.html' must start with ui/`.

## `ui-entry-not-listed.json`

- Case: `ui.entry` is `ui/missing.html`, which is not listed in `ui.files`.
- Expected rejection: `[ui-entry] ui.entry 'ui/missing.html' is not listed in
  ui.files`.

## `ui-uppercase-sha256.json`

- Case: a `ui.files` entry has an uppercase hex `sha256` (`A` repeated 64
  times) instead of 64 lowercase hex characters.
- Expected rejection: `[ui-sha256] ui.files[0].sha256: expected 64 lowercase
  hex characters`.

## `ui-bytes-file-limit.json`

- Case: one `ui.files` entry declares `bytes` 2097153, over the 2 MiB per-file
  limit.
- Expected rejection: `[ui-bytes] ui.files[0].bytes: file size 2097153 exceeds
  2097152`.

## `ui-bytes-total-limit.json`

- Case: five `ui.files` entries at 2 MiB each exceed the 8 MiB total limit.
- Expected rejection: `[ui-bytes] ui.files: total declared bytes exceed
  8388608`.

## `ui-bytes-not-integer.json`

- Case: one `ui.files` entry declares `bytes` as the string `"100"`.
- Expected rejection: `[ui-bytes] ui.files[0].bytes: expected a non-negative
  64-bit integer`.

## `ui-path-traversal.json`

- Case: a `ui.files` path contains a `..` segment (`ui/../mod.json`).
- Expected rejection: `[ui-path] ui.files[1].path: 'ui/../mod.json' contains an
  unsafe path segment`.

## `ui-forbidden-extension.json`

- Case: a `ui.files` path uses a forbidden extension (`ui/app.exe`).
- Expected rejection: `[ui-path] ui.files[1].path: 'ui/app.exe' has no allowed
  lowercase extension`.

## `ui-duplicate-case-path.json`

- Case: `ui/INDEX.html` collides case-insensitively with the listed
  `ui/index.html`.
- Expected rejection: `[ui-file] ui.files[1].path: duplicate ui path
  'ui/INDEX.html'`.

## `ui-unknown-key.json`

- Case: the `ui` object has an unknown key (`"extra": true`).
- Expected rejection: `[schema] ui has unknown keys: extra`.

## `altered-hash.json` and `altered-hash.sums`

- Case: `altered-hash.json` is a valid v5 manifest fixture; `altered-hash.sums`
  records a deliberately wrong SHA-256 for it (the real digest is not accepted).
- Expected rejection: `sha256sum -c tests/fixtures/altered-hash.sums` fails with
  `altered-hash.json: FAILED` (printed by the validator as `[integrity]`).
- Neither file is part of the package `SHA256SUMS`.

## Dynamic limit coverage (no large fixture file)

`tests/package-validate.sh` also builds the 64 KiB boundary in memory from
`1.0.0/mod.json`: a 65536-byte document padded with JSON whitespace is accepted
and validated as v5, while a 65537-byte document is rejected with `[size]
manifest is 65537 bytes, limit 65536`. No oversized blob is committed.

`tests/ui-manifest-sync.sh --check` verifies the live `1.0.0/ui/**` bundle
against `1.0.0/mod.json` and `SHA256SUMS`; its `--self-test` mode uses temporary
copies outside the repository to check rejection of unlisted files, missing
files, wrong SHA-256, wrong bytes, an unlisted entry and an incomplete
`SHA256SUMS`.

`tests/host-compat-check.sh` is a separate read-only contract check, not a
fixture runner. It extracts six real host `mod_host` Rust modules verbatim
(`strict_json`, `screen`, `manifest`, `import`, `trust`, `companion`) at the
pinned host commit `8d3678049bccc198cf7d4253fca5799338c44cba` from
`../../../tasks/mod-host-custom-ui` into `.host-compat/host-8d36780/`, compiles
them offline through the harness in `tests/host-compat/` and validates
`1.0.0/mod.json` (schemaVersion 5, hostApi, capabilities, the `ui` bundle and
verified files through `import::Candidate::read`/`verify_ui_bundle`, 8
companion roles, empty defaults, companion snapshot), while requiring the host
checkout HEAD at the pinned commit and unchanged host status/schema and
package bytes. It does NOT compile `host.rs` or `ui_protocol.rs`: the
all-default role projection from `build_companion_snapshot`/`role_value` is
manually mirrored in `tests/host-compat/src/main.rs`, so a regression there
would NOT fail this check. See the root `README.md` for that exact boundary and
for `HOST_REF_DIR` and offline cargo-cache environment requirements.
