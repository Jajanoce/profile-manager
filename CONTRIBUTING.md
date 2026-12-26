# Contributing to Profile Manager

Profile Manager is a small declarative mod package for Modora. Contributions
that improve the package, its own UI, its validator, its compatibility harness
or its documentation are welcome.

This is a local-only repository with no remote configured. Coordinate changes
with the repository owner before editing, keep changes focused on one topic, and
do not rewrite history, tags or `1.0.0/mod.json` bytes unintentionally.

## Ground rules

- **Do not hand-edit `1.0.0/mod.json`'s `ui` block or `SHA256SUMS`.** Its bytes
  are the package identity and are covered by `SHA256SUMS`. After changing
  anything under `1.0.0/ui/**`, run `sh tests/ui-manifest-sync.sh --write` to
  deterministically regenerate the `ui` block (`entry` plus sorted `ui.files`
  with lowercase SHA-256 and exact bytes) and then `SHA256SUMS` (including the
  manifest's own new hash). For an intentional manifest change outside the
  `ui` block, explain why in the change.
- **Do not write to the host reference or `core/`.** The host reference
  (`../../../tasks/mod-host-custom-ui`) is a read-only source for the
  compatibility harness at pinned commit
  `8711febb5527c8e9d2ab0c7ce8232da3a1cfb73f`; neither it nor `core/` may be
  modified, built in place, or have files created inside them.
- Do not commit generated `.host-compat/` build/extraction output or
  `tests/host-compat/Cargo.lock` (both are ignored).

## Validating changes

Run the UI logic tests with Node's built-in runner, the structural validator
and the UI sync check (needs `node`, `sh`, `sha256sum` and `python3`):

```sh
node --test tests/ui-logic.test.mjs
sh tests/package-validate.sh
sh tests/ui-manifest-sync.sh --check
```

When the read-only host reference checkout at the pinned `8711febb` commit and
an offline Cargo cache for the crates declared in `tests/host-compat/Cargo.toml`
are available, also run the real host-contract check:

```sh
sh tests/host-compat-check.sh
```

`HOST_REF_DIR` may point to another path only if it resolves to a Git checkout
whose HEAD is the pinned commit `8711febb5527c8e9d2ab0c7ce8232da3a1cfb73f`. The
script self-tests its helpers with `sh tests/host-compat-check.sh --self-test`
(or `--self-test-hash`). CI runs `node --test tests/ui-logic.test.mjs` and
`tests/package-validate.sh`, because the host-compat check needs the host
checkout and a local cargo cache.

## Checklist

- [ ] `node --test tests/ui-logic.test.mjs` passes
- [ ] `sh tests/ui-manifest-sync.sh --write` run after any `1.0.0/ui/**` change, then `--check` passes
- [ ] `sh tests/package-validate.sh` passes
- [ ] `sh tests/host-compat-check.sh` passes when the host reference and the cargo cache are available
- [ ] `1.0.0/mod.json` and `SHA256SUMS` are unchanged unless the package change is intentional
- [ ] Documentation is updated when behavior, limitations or prerequisites change

## License

By contributing, you agree that your contributions are licensed under
AGPL-3.0-or-later, the license of this repository. See [LICENSE](LICENSE).
