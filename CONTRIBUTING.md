# Contributing to Profile Manager

Profile Manager is a small declarative mod package for Modora. Contributions
that improve the package, its validator, its compatibility harness or its
documentation are welcome.

This is a local-only repository with no remote configured. Coordinate changes
with the repository owner before editing, keep changes focused on one topic, and
do not rewrite history, tags or `1.0.0/mod.json` bytes unintentionally.

## Ground rules

- **Do not reformat `1.0.0/mod.json`.** Its bytes are the package identity and
  are pinned by `SHA256SUMS`; even whitespace or key-order changes alter the
  SHA-256 digest. If a manifest change is intentional, update `SHA256SUMS` in
  the same change and explain why.
- **Do not write to `core/`.** The core checkout is a read-only reference for
  the compatibility harness; it must stay at the pinned commit and unchanged
  status.
- Do not commit generated `.host-compat/` build output or
  `tests/host-compat/Cargo.lock` (both are ignored).

## Validating changes

Run the structural validator (needs `sh`, `sha256sum` and `python3`):

```sh
sh tests/package-validate.sh
```

When the read-only layout worktree at the pinned `9f3c300` commit and an offline
Cargo cache for the crates declared in `tests/host-compat/Cargo.toml` are
available, also run the real host-contract check:

```sh
sh tests/host-compat-check.sh
```

`CORE_DIR` may point to another path only if it resolves to the same canonical
`../../../tasks/mod-host-declarative-layout` worktree. The script self-tests its helpers with
`sh tests/host-compat-check.sh --self-test` (or `--self-test-hash`). CI runs
only `tests/package-validate.sh`, because the host-compat check needs the
`../../../tasks/mod-host-declarative-layout` checkout and a local cargo cache.

## Checklist

- [ ] `sh tests/package-validate.sh` passes
- [ ] `sh tests/host-compat-check.sh` passes when core and the cargo cache are available
- [ ] `1.0.0/mod.json` and `SHA256SUMS` are unchanged unless the package change is intentional
- [ ] Documentation is updated when behavior, limitations or prerequisites change

## License

By contributing, you agree that your contributions are licensed under
AGPL-3.0-or-later, the license of this repository. See [LICENSE](LICENSE).
