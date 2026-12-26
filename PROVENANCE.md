# Provenance

This repository is the independent, local-only Git repository for the Profile
Manager mod package. It has its own `.git` directory (it is not a worktree of
`core/`), branch `main`, and no remotes, tags, pushes or publications.

## 1. Repository history

The repository history through commit `c5d56d4` contains four commits. All were
authored and committed by `Gentle Shell <gentle-shell@agents.local>`:

| Commit | Date (authored) | Subject | Main additions |
| --- | --- | --- | --- |
| `3753b23c9bccfd6e6e00b802b7cadff6964ecaec` | 2026-12-25T23:30:51-03:00 | feat: add Profile Manager v4 package and strict validator | `1.0.0/mod.json`, `SHA256SUMS`, `tests/package-validate.sh`, negative fixtures, `.gitignore` |
| `b43addbd40824a16bb362c1a86f585af7c99c9fd` | 2026-12-25T23:42:46-03:00 | test: add 64 KiB boundary and real core v4 host-compat check | `tests/host-compat/`, `tests/host-compat-check.sh`, README validation notes |
| `b21be74e54754094a28e6220c4f12ae797440abb` | 2026-12-25T23:58:20-03:00 | fix: harden host-compat check, add CI and manual test guide | `.github/workflows/ci.yml`, `docs/INSTALL-AND-MANUAL-TEST.md`, hardened check and harness |
| `c5d56d477a20d3f20af9c0eaa8c7c72e7e9319cb` | 2026-12-26T00:19:17-03:00 | chore: close M3 review findings and add release hygiene files | `LICENSE`, `PROVENANCE.md`, `CONTRIBUTING.md`, review-hardened host-compat check and harness, README/docs/CI updates |

Through commit `c5d56d4`, `1.0.0/mod.json` (2165 bytes, SHA-256
`527a327981cf45768e52df10c104c3915baf6331fa09c7c7b5edfc1b775e1c8a`) and
`SHA256SUMS` had not changed since commit `3753b23`; their bytes were the
package identity. No history from `core/` or any other repository was imported;
the four commits above are the complete history through `c5d56d4`. A later
commit updates the package to the v5 manifest with its own `1.0.0/ui/` bundle
and changes `1.0.0/mod.json` and `SHA256SUMS`; the digest is the one recorded
in `SHA256SUMS`. Any later commits are recorded in `git log`.

## 2. Historical review follow-up

Commit `c5d56d477a20d3f20af9c0eaa8c7c72e7e9319cb` records the review follow-up
on top of `b21be74`: the host-compat check separates environment/offline-cache
failures (`ENVIRONMENT FAIL`, referencing `tests/host-compat/Cargo.toml`) from
rustc and contract failures (`FAIL`), self-tests the failure classifier and the
harness core-path parser, detects core path drift between the script and
`tests/host-compat/src/main.rs`, documents the exact environment-failure
taxonomy, corrects the CI comment to `../../../core`, and notes the core@fc16662
frontend limitation at that time (no `id-set` controls although the Rust backend
supports them). Repository hygiene files (`LICENSE`, `PROVENANCE.md`,
`CONTRIBUTING.md`) were added; at that historical commit `1.0.0/mod.json` and
`SHA256SUMS` remained byte-identical. The later v5 package update replaces the
old contract target and its host-compat reference; see the current `README.md`,
`tests/host-compat-check.sh` and `git log`.

## 3. Package identity

- Mod id: `modora.profile-manager`
- Version: `1.0.0`
- Kind: `screens` (schema version 5), capabilities `ui.screens` and
  `companion.profile`
- Host API range: `1.0.0` to `1.0.0`
- Package contract target: host commit
  `8711febb5527c8e9d2ab0c7ce8232da3a1cfb73f`
  (`tasks/mod-host-custom-ui`, branch `feat/mod-host-custom-ui`)
- Own UI bundle: `1.0.0/ui/**` (HTML, CSS and JavaScript), with `ui.entry`
  `ui/index.html`, every bundle file declared in `ui.files` with lowercase
  SHA-256 and exact byte count, and all package files plus `1.0.0/mod.json`
  covered by `SHA256SUMS`.
- No release tags were created.

## 4. License and attribution

`LICENSE` is the full AGPL-3.0 text (661 lines, 34,523 bytes, SHA-256
`0d96a4ff68ad6d4b6f1f30f713b18d5184912ba8dd389f86aa7710db079abcb0`), copied byte
for byte from the Bubble Control mod repository at
`/mnt/Datos-2TB/AI/Tools/utsuwa-modded/mods/bubble-control/main/LICENSE`. No
text was modified. The package is distributed under AGPL-3.0-or-later.

## 5. Deliberately not carried

- **Platform code.** The Rust Mod Host and the Svelte frontend live in `core/`
  (and the read-only host reference task worktree), which stay read-only and
  are not vendored here. The host-compat harness extracts six host Rust modules
  verbatim via `git show <pinned-commit>:<path>` from its read-only reference
  and compiles them outside that reference; the host reference and `core/` are
  not written, built or modified in place.
- **ODD records and internal evidence.** Review notes, task records and
  investigation documents are process artifacts and are not part of this
  repository.
- **Generated and scratch files.** `.host-compat/` extraction/build output and
  `tests/host-compat/Cargo.lock` are ignored and are not committed.

## 6. Identities

The four commits listed in section 1 use the resolved author and committer
identity `Gentle Shell <gentle-shell@agents.local>` with the dates shown above.
No identity was invented, changed to a personal one, or rewritten. Any later
commits are recorded in `git log`.

## 7. Functional validation

Validation recorded in this repository is structural, UI-logic and
host-contract only: `node --test tests/ui-logic.test.mjs` exercises the pure UI
logic in `1.0.0/ui/logic.js`; `tests/package-validate.sh` checks package
integrity (`SHA256SUMS` covering `1.0.0/mod.json` and `1.0.0/ui/**`), the v5
manifest/ui shape, UI/manifest/sum sync (`tests/ui-manifest-sync.sh --check`)
and the negative fixtures; `tests/host-compat-check.sh` extracts six real host
modules at the pinned host commit
`8711febb5527c8e9d2ab0c7ce8232da3a1cfb73f`, compiles them offline and runs the
host v5 parser and `import::Candidate::read`/`verify_ui_bundle` on the package,
while requiring unchanged host status/schema and package bytes. Desktop
install, approval, activation, profile application, turn projection and the UI
runtime are not executed here.

## 8. Publication status and portability

This is a local-only repository: it has no remotes configured, has never been
pushed or published, and carries no tags. The manifests and `SHA256SUMS` use
repository-relative paths; scripts resolve paths from the repository root or
`HOST_REF_DIR` (the host reference default is relative). The only
workstation-specific path recorded is the local source path of the copied
`LICENSE` in section 4 (plus the local reference paths named in the task
history, never required by the package at runtime).
