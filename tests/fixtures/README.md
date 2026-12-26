# Manifest fixtures

These files are inputs for `tests/package-validate.sh`. They are not packages to
install, none of them is referenced by the repository `SHA256SUMS`, and none of
them replaces the real package at `1.0.0/mod.json`.

Each JSON manifest fixture is a copy of the valid v4 declaration with one
deliberate violation (or, for the parser-limit fixtures, a minimal document over
one limit). The layout fixtures are compact descriptors: each carries only
`expected` plus either a `layout` value or a `generate` case name. The validator
builds the full manifest from `1.0.0/mod.json` without `layout`, injects the
layout, and generates boundary payloads in memory. The validator must reject
every fixture with the reason listed below. The altered-hash case pairs a valid
manifest with a tampered checksum file instead of modifying the real package.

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

## Layout fixtures

| Fixture | Case | Expected rejection |
|---|---|---|
| `layout-empty.json` | `layout` is `{}` | `[layout] layout must declare presentation, tabs or sections` |
| `layout-null.json` | `layout` is `null` | `[layout] layout must be an object` |
| `layout-tabs-and-sections.json` | `tabs` and `sections` are both present | `[layout] layout.tabs and layout.sections are mutually exclusive` |
| `layout-unknown-key.json` | `layout` has an unknown key (`extra`) | `[schema] layout has unknown keys: extra` |
| `layout-undeclared-field.json` | a section references `name` (a companion role, not a screen field) | `[layout-field] ... field 'name' is not declared in screen.fields or settings` |
| `layout-duplicate-field.json` | `display-name` is referenced in two sections | `[layout-field] ... field 'display-name' is referenced more than once` |
| `layout-duplicate-section-id.json` | two tabs use the same section id | `[layout-id] ... duplicate section id 'same'` |
| `layout-duplicate-tab-id.json` | two tabs use the same tab id | `[layout-id] ... duplicate tab id 'same'` |
| `layout-bad-id.json` | tab id `Animations` starts uppercase | `[layout-id] ... expected a string matching ^[a-z][a-z0-9-]*$ of at most 32 bytes` |
| `layout-bad-section-id.json` | section id `a_b` contains an underscore | `[layout-id] ... expected a string matching ^[a-z][a-z0-9-]*$ of at most 32 bytes` |
| `layout-bad-label.json` | section label ` General` has leading whitespace | `[layout-label] ... expected non-empty trimmed text of at most 80 bytes without controls` |
| `layout-default-collapsed.json` | `defaultCollapsed: true` without `collapsible: true` | `[layout-collapsible] ... defaultCollapsed: true requires collapsible: true` |
| `layout-columns.json` | `columns` is `3` | `[layout-columns] ... columns: expected 1 or 2` |
| `layout-explicit-null.json` | optional `filter` is `null` | `[layout] ... filter: expected boolean` |
| `layout-too-many-tabs.json` | generated: 9 tabs (limit is 8) | `[layout-tabs] layout.tabs: expected 1..=8 tabs` |
| `layout-too-many-sections.json` | generated: 17 sections (limit is 16) | `[layout-sections] layout.sections: expected 1..=16 sections` |
| `layout-too-many-fields.json` | generated: 33 fields in one section (limit is 32) | `[layout-fields] ... fields: expected 1..=32 fields` |
| `layout-too-many-keys.json` | generated: 1052 keys inside `layout` (limit is 1051) | `[keys] layout exceeds the 1051-key budget` |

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
fixture runner. It compiles seven real layout-worktree `mod_host` Rust modules
verbatim (`strict_json`, `screen`, `layout`, `manifest`, `import`, `trust`,
`companion`) through the offline harness in `tests/host-compat/` and validates
`1.0.0/mod.json` including `layout` (hostApi, capabilities, 8 companion roles,
empty defaults, companion snapshot), while requiring layout-worktree HEAD
`9f3c300` and unchanged worktree/package bytes. The historical `core@fc16662`
predates `layout` and rejects the package with `E_SCHEMA`; the layout contract
is validated against that worktree. The check does NOT compile `host.rs`: the
all-default role projection from `build_companion_snapshot`/`role_value` is
manually mirrored in `tests/host-compat/src/main.rs`, so a regression there
would NOT fail this check. See the root `README.md` for that exact boundary and
for `CORE_DIR` and offline cargo-cache environment requirements.
