# Manifest fixtures

These files are inputs for `tests/package-validate.sh`. They are not packages to
install, none of them is referenced by the repository `SHA256SUMS`, and none of
them replaces the real package at `1.0.0/mod.json`.

Each JSON manifest fixture is a copy of the valid v4 declaration with one
deliberate violation (or, for the parser-limit fixtures, a minimal document over
one limit). The validator must reject every one of them with the reason listed
below. The altered-hash case pairs a valid manifest with a tampered checksum
file instead of modifying the real package.

**Their expected outcomes require the Mod Host and have NOT been validated
here.** Nothing in this repository can install, approve, activate or apply a
profile, so these fixtures only exercise the structural validator.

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

- Case: `schemaVersion` is `3` instead of `4`.
- Expected rejection: `[schema-version] schemaVersion must be 4`.

## `screen-id-too-long.json`

- Case: `screen.id` is 33 bytes long (limit is 32).
- Expected rejection: `[screen-id] screen.id ... at most 32 bytes`.

## `label-too-long.json`

- Case: the first field `label` is 81 ASCII bytes long (limit is 80).
- Expected rejection: `[label] ... at most 80 bytes`.

## `deep-nesting.json`

- Case: a JSON document with nine nested arrays (limit is eight containers).
- Expected rejection: `[depth] nesting exceeds 8 JSON containers`.

## `too-many-keys.json`

- Case: a JSON object with 298 keys (budget is 297 total keys).
- Expected rejection: `[keys] manifest exceeds the 297-key budget`.

## `string-too-long.json`

- Case: a JSON string value of 2049 ASCII bytes (limit is 2048 decoded bytes).
- Expected rejection: `[string-size] string value exceeds 2048 decoded bytes`.

## `altered-hash.json` and `altered-hash.sums`

- Case: `altered-hash.json` is a valid v4 manifest fixture; `altered-hash.sums`
  records a deliberately wrong SHA-256 for it (the real digest is not accepted).
- Expected rejection: `sha256sum -c tests/fixtures/altered-hash.sums` fails with
  `altered-hash.json: FAILED` (printed by the validator as `[integrity]`).
- Neither file is part of the package `SHA256SUMS`.

## Dynamic limit coverage (no large fixture file)

`tests/package-validate.sh` also builds the 64 KiB boundary in memory from
`1.0.0/mod.json`: a 65536-byte document padded with JSON whitespace is accepted
and validated, while a 65537-byte document is rejected with `[size] manifest is
65537 bytes, limit 65536`. No oversized blob is committed.

`tests/host-compat-check.sh` is a separate read-only contract check, not a
fixture runner. It compiles six real core `mod_host` Rust modules verbatim
(`strict_json`, `screen`, `manifest`, `import`, `trust`, `companion`) through
the offline harness in `tests/host-compat/` and validates `1.0.0/mod.json`
(hostApi, capabilities, 8 companion roles, empty defaults, companion snapshot),
while requiring core HEAD `fc16662` and unchanged core/package bytes. It does
NOT compile `host.rs`: the all-default role projection from
`build_companion_snapshot`/`role_value` is manually mirrored in
`tests/host-compat/src/main.rs`, so a regression there would NOT fail this
check. See the root `README.md` for that exact boundary and for `CORE_DIR` and
offline cargo-cache environment requirements.
