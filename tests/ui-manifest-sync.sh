#!/bin/sh
# Deterministic sync/check helper for the v5 Profile Manager UI bundle.
#
# Modes:
#   sh tests/ui-manifest-sync.sh --write [ROOT]
#       Rewrites 1.0.0/mod.json's ui block (entry ui/index.html and sorted
#       ui.files with lowercase SHA-256 and exact byte counts for every file
#       under 1.0.0/ui/**) and then regenerates SHA256SUMS for 1.0.0/mod.json
#       plus every 1.0.0/ui/** file.
#   sh tests/ui-manifest-sync.sh --check [ROOT]
#       Fails on any drift: unlisted or missing files/directories, changed
#       hash or byte count, entry not listed, non-deterministic order, or a
#       SHA256SUMS that does not match the package files.
#   sh tests/ui-manifest-sync.sh --self-test
#       Runs the drift checks against temporary copies outside the repository.
#
# ROOT defaults to the repository root derived from this script's location.
# This is a POSIX sh wrapper; Python 3 is required (already needed by
# tests/package-validate.sh).

set -eu

mode=${1:-}
case "$mode" in
    --write|--check|--self-test)
        shift
        ;;
    *)
        printf 'usage: sh tests/ui-manifest-sync.sh --write|--check [ROOT] | --self-test\n' >&2
        exit 2
        ;;
esac

if [ "$mode" = "--self-test" ]; then
    [ "$#" -eq 0 ] || {
        printf 'usage: sh tests/ui-manifest-sync.sh --self-test\n' >&2
        exit 2
    }
    root=''
else
    [ "$#" -le 1 ] || {
        printf 'usage: sh tests/ui-manifest-sync.sh --write|--check [ROOT]\n' >&2
        exit 2
    }
    if [ "$#" -eq 1 ]; then
        root=$1
    else
        root=$(cd "$(dirname "$0")/.." && pwd -P)
    fi
fi

python3 - "$mode" "$root" <<'PY'
import hashlib
import json
import os
import re
import sys
import tempfile
from pathlib import Path

MODE = sys.argv[1]
ROOT = Path(sys.argv[2]) if sys.argv[2] else None
VERSION = "1.0.0"
ENTRY = "ui/index.html"
SUMS_LINE = re.compile(r"^([0-9a-f]{64})  (.+)$")


class Failure(Exception):
    pass


def fail(message):
    raise Failure(message)


def byte_key(text):
    return os.fsencode(text)


def sha256_bytes(data):
    return hashlib.sha256(data).hexdigest()


def read_regular(path, label):
    try:
        if path.is_symlink() or not path.is_file():
            fail("%s is missing or not a regular file" % label)
        return path.read_bytes()
    except OSError as error:
        fail("cannot read %s: %s" % (label, error))


def collect_ui(root):
    ui_dir = root / VERSION / "ui"
    label = VERSION + "/ui"
    if ui_dir.is_symlink() or not ui_dir.is_dir():
        fail("%s is missing or not a directory" % label)
    files = []
    directories = set()

    def walk(directory, prefix):
        try:
            entries = sorted(os.scandir(directory), key=lambda entry: os.fsencode(entry.name))
        except OSError as error:
            fail("cannot read %s/%s: %s" % (label, prefix or "", error))
        for entry in entries:
            relative = "%s/%s" % (prefix, entry.name) if prefix else entry.name
            if entry.is_symlink():
                fail("%s/%s is a symlink" % (label, relative))
            if entry.is_dir(follow_symlinks=False):
                directories.add(relative)
                walk(entry.path, relative)
            elif entry.is_file(follow_symlinks=False):
                data = read_regular(Path(entry.path), "%s/%s" % (label, relative))
                files.append(
                    {
                        "path": "ui/" + relative,
                        "sha256": sha256_bytes(data),
                        "bytes": len(data),
                    }
                )
            else:
                fail("%s/%s is not a regular file" % (label, relative))

    walk(ui_dir, "")
    files.sort(key=lambda item: byte_key(item["path"]))
    if not any(item["path"] == ENTRY for item in files):
        fail("%s/%s is missing" % (VERSION, ENTRY))
    needed_dirs = set()
    for item in files:
        parts = item["path"].split("/")[1:-1]
        for index in range(1, len(parts) + 1):
            needed_dirs.add("/".join(parts[:index]))
    extra_dirs = sorted(directories - needed_dirs, key=byte_key)
    if extra_dirs:
        fail("%s/%s is an empty or unneeded directory" % (label, extra_dirs[0]))
    return files


def load_manifest(root):
    label = VERSION + "/mod.json"
    data = read_regular(root / VERSION / "mod.json", label)
    try:
        manifest = json.loads(data.decode("utf-8"))
    except (UnicodeDecodeError, ValueError) as error:
        fail("%s is not valid JSON: %s" % (label, error))
    if not isinstance(manifest, dict):
        fail("%s root must be a JSON object" % label)
    return manifest


def serialize_manifest(manifest):
    return (json.dumps(manifest, indent=2, ensure_ascii=False) + "\n").encode("utf-8")


def expected_sums(root, files):
    entries = [("1.0.0/mod.json", sha256_bytes(read_regular(root / VERSION / "mod.json", "1.0.0/mod.json")))]
    for item in files:
        entries.append(("1.0.0/" + item["path"], item["sha256"]))
    entries.sort(key=lambda pair: byte_key(pair[0]))
    return "".join("%s  %s\n" % (digest, path) for path, digest in entries)


def write_package(root):
    files = collect_ui(root)
    manifest = load_manifest(root)
    manifest["ui"] = {"entry": ENTRY, "files": files}
    (root / VERSION / "mod.json").write_bytes(serialize_manifest(manifest))
    sums_text = expected_sums(root, files)
    (root / "SHA256SUMS").write_bytes(sums_text.encode("utf-8"))
    print("ok: wrote 1.0.0/mod.json ui block (%d files) and SHA256SUMS" % len(files))


def check_package(root):
    files = collect_ui(root)
    manifest = load_manifest(root)
    ui = manifest.get("ui")
    if not isinstance(ui, dict):
        fail("1.0.0/mod.json has no ui object")
    entry = ui.get("entry")
    declared_raw = ui.get("files")
    if not isinstance(entry, str):
        fail("ui.entry is missing or not a string")
    if not isinstance(declared_raw, list):
        fail("ui.files is missing or not an array")
    declared = {}
    declared_order = []
    for index, item in enumerate(declared_raw):
        if not isinstance(item, dict) or set(item) != {"path", "sha256", "bytes"}:
            fail("ui.files[%d] must have exactly path, sha256 and bytes" % index)
        path = item["path"]
        if not isinstance(path, str):
            fail("ui.files[%d].path is not a string" % index)
        if path in declared:
            fail("ui.files lists duplicate path %s" % path)
        declared[path] = item
        declared_order.append(path)
    if entry != ENTRY:
        fail("ui.entry is %r, expected %r" % (entry, ENTRY))
    if entry not in declared:
        fail("ui.entry %r is not listed in ui.files" % entry)
    actual = {item["path"]: item for item in files}
    if entry not in actual:
        fail("ui.entry %r is missing from 1.0.0/ui" % entry)
    missing = sorted(set(declared) - set(actual), key=byte_key)
    if missing:
        fail("listed ui file is missing: 1.0.0/%s" % missing[0])
    unlisted = sorted(set(actual) - set(declared), key=byte_key)
    if unlisted:
        fail("unlisted ui file under 1.0.0/ui: 1.0.0/%s" % unlisted[0])
    expected_order = [item["path"] for item in files]
    if declared_order != expected_order:
        fail("ui.files is not in deterministic sorted path order")
    for path in expected_order:
        expected = actual[path]
        item = declared[path]
        if item["sha256"] != expected["sha256"]:
            fail(
                "ui file sha256 drift for %s: manifest %r, actual %s"
                % (path, item["sha256"], expected["sha256"])
            )
        if type(item["bytes"]) is not int or item["bytes"] != expected["bytes"]:
            fail(
                "ui file bytes drift for %s: manifest %r, actual %d"
                % (path, item["bytes"], expected["bytes"])
            )
    sums_path = root / "SHA256SUMS"
    sums_label = "SHA256SUMS"
    sums_text = read_regular(sums_path, sums_label).decode("utf-8", errors="replace")
    lines = sums_text.splitlines()
    seen = {}
    order = []
    for line_number, line in enumerate(lines, 1):
        if not line:
            fail("SHA256SUMS line %d is empty" % line_number)
        match = SUMS_LINE.fullmatch(line)
        if not match:
            fail("SHA256SUMS line %d is malformed: %r" % (line_number, line))
        digest, path = match.groups()
        if path in seen:
            fail("SHA256SUMS lists duplicate path %s" % path)
        seen[path] = digest
        order.append(path)
    expected = {}
    expected["1.0.0/mod.json"] = sha256_bytes(
        read_regular(root / VERSION / "mod.json", "1.0.0/mod.json")
    )
    for item in files:
        expected["1.0.0/" + item["path"]] = item["sha256"]
    missing_sums = sorted(set(expected) - set(seen), key=byte_key)
    if missing_sums:
        fail("SHA256SUMS is missing %s" % missing_sums[0])
    extra_sums = sorted(set(seen) - set(expected), key=byte_key)
    if extra_sums:
        fail("SHA256SUMS lists unexpected path %s" % extra_sums[0])
    for path in sorted(expected, key=byte_key):
        if seen[path] != expected[path]:
            fail("SHA256SUMS sha256 mismatch for %s" % path)
    if order != sorted(order, key=byte_key):
        fail("SHA256SUMS is not in deterministic sorted path order")
    if sums_text != expected_sums(root, files):
        fail("SHA256SUMS does not match the deterministic generated content")
    print(
        "ok: 1.0.0/mod.json ui block and SHA256SUMS match %d files under 1.0.0/ui"
        % len(files)
    )


def self_test():
    def build(directory, extra_files=None):
        package = Path(directory) / "1.0.0"
        ui = package / "ui"
        (ui / "assets").mkdir(parents=True)
        files = {
            "index.html": b"<!doctype html><html></html>",
            "app.js": b"console.log('v1');",
            "assets/style.css": b"body { color: black; }",
        }
        if extra_files:
            files.update(extra_files)
        for relative, data in files.items():
            target = ui / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
        manifest = {"schemaVersion": 5, "ui": {"entry": ENTRY, "files": []}}
        (package / "mod.json").write_text(
            json.dumps(manifest, indent=2) + "\n", encoding="utf-8"
        )
        write_package(Path(directory))
        return Path(directory)

    def expect(root, label, expected_substring):
        try:
            check_package(root)
        except Failure as error:
            if expected_substring not in str(error):
                fail(
                    "self-test %s: rejected with %r, expected %r"
                    % (label, str(error), expected_substring)
                )
            print("  ok: %s rejected -> %s" % (label, error))
            return
        fail("self-test %s: drift was accepted" % label)

    with tempfile.TemporaryDirectory() as directory:
        root = build(directory)
        check_package(root)
        print("  ok: valid temporary package accepted")

    with tempfile.TemporaryDirectory() as directory:
        root = build(directory)
        (root / "1.0.0/ui/extra.js").write_bytes(b"extra")
        expect(root, "unlisted file", "unlisted ui file")

    with tempfile.TemporaryDirectory() as directory:
        root = build(directory)
        (root / "1.0.0/ui/app.js").unlink()
        expect(root, "missing file", "listed ui file is missing")

    with tempfile.TemporaryDirectory() as directory:
        root = build(directory)
        (root / "1.0.0/ui/app.js").write_bytes(b"console.log('v2');")
        expect(root, "wrong sha256", "sha256 drift")

    with tempfile.TemporaryDirectory() as directory:
        root = build(directory)
        manifest_path = root / "1.0.0/mod.json"
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        manifest["ui"]["files"][1]["bytes"] += 1
        manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
        expect(root, "wrong bytes", "bytes drift")

    with tempfile.TemporaryDirectory() as directory:
        root = build(directory)
        manifest_path = root / "1.0.0/mod.json"
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        manifest["ui"]["files"] = [
            item for item in manifest["ui"]["files"] if item["path"] != ENTRY
        ]
        manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
        expect(root, "entry not listed", "not listed in ui.files")

    with tempfile.TemporaryDirectory() as directory:
        root = build(directory)
        sums_path = root / "SHA256SUMS"
        lines = sums_path.read_text(encoding="utf-8").splitlines()
        sums_path.write_text("\n".join(lines[:-1]) + "\n", encoding="utf-8")
        expect(root, "SHA256SUMS missing ui file", "SHA256SUMS is missing")

    print("  ok: ui-manifest-sync self-tests passed")


def main():
    try:
        if MODE == "--write":
            write_package(ROOT)
        elif MODE == "--check":
            check_package(ROOT)
        else:
            self_test()
    except Failure as error:
        print("FAIL: %s" % error, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
PY
