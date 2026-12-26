#!/bin/sh
# Structural validation for the Profile Manager 1.0.0 package.
#
# This is not a functional test and it is not a build. It checks:
#   1. the package bytes match SHA256SUMS (1.0.0/mod.json);
#   2. 1.0.0/mod.json has the v4 screens + companion + optional layout shape;
#   3. every negative fixture in tests/fixtures/ is rejected for its documented
#      reason (the schema fixtures through the manifest checker and the
#      altered-hash pair through SHA-256 verification).
#
# What it cannot check is anything about behaviour: installing, approving,
# activating or applying a profile requires the Modora Mod Host, and none of
# that has been validated from this repository.
#
# Usage:
#   sh tests/package-validate.sh
#   sh tests/package-validate.sh --manifest PATH
# Exit status: 0 when every check passes, non-zero on the first failure.

set -eu

cd "$(dirname "$0")/.." || {
    printf 'FAIL: cannot enter the repository root\n' >&2
    exit 1
}

fail() {
    printf 'FAIL: %s\n' "$1" >&2
    exit 1
}

VALIDATOR=$(cat <<'PY'
import copy
import glob
import json
import os
import re
import sys
import unicodedata

MAX_BYTES = 64 * 1024
MAX_DEPTH = 8
MAX_KEYS = 297
MAX_STRING_BYTES = 2 * 1024
MAX_FIELDS = 32
MAX_RECORDS = 1000
MAX_TEXT_BYTES = 8192
MAX_LABEL_BYTES = 80
MAX_ACTIONS = 4
MAX_ID_SET_ITEMS = 64
MAX_ID_SET_ITEM_BYTES = 64
MAX_SETTING_STRING_BYTES = 2048
MAX_LAYOUT_TABS = 8
MAX_LAYOUT_SECTIONS = 16
MAX_LAYOUT_FIELDS = 32
LAYOUT_ENTRY_KEY = 1
LAYOUT_KEYS = {"presentation", "tabs", "sections"}
LAYOUT_TAB_KEYS = {"id", "label", "sections"}
LAYOUT_SECTION_KEYS = {"id", "label", "collapsible", "defaultCollapsed", "columns", "fields", "filter", "boundedScroll"}
LAYOUT_OBJECT_KEYS = len(LAYOUT_KEYS) - 1  # tabs and sections are mutually exclusive
LAYOUT_MAX_KEYS = LAYOUT_ENTRY_KEY + LAYOUT_OBJECT_KEYS + MAX_LAYOUT_TABS * len(LAYOUT_TAB_KEYS) + MAX_LAYOUT_TABS * MAX_LAYOUT_SECTIONS * len(LAYOUT_SECTION_KEYS)
EXPECTED_SCHEMA = 4
EXPECTED_KIND = "screens"
EXPECTED_ID = "modora.profile-manager"
EXPECTED_VERSION = "1.0.0"
EXPECTED_HOST_API = {"min": "1.0.0", "max": "1.0.0"}
SCREENS_CAPABILITY = "ui.screens"
COMPANION_CAPABILITY = "companion.profile"
ACTIONS = ("create", "edit", "delete", "select")
COMPANION_ROLES = (
    "name",
    "personality",
    "voice",
    "avatar",
    "animations.idle",
    "animations.thinking",
    "animations.gesture",
    "poses",
)
ROLE_FIELD_TYPES = {
    "name": ("string", "text"),
    "personality": ("string", "text"),
    "voice": ("string", "enum"),
    "avatar": ("string", "enum"),
    "animations.thinking": ("string", "enum"),
    "animations.idle": ("id-set",),
    "animations.gesture": ("id-set",),
    "poses": ("id-set",),
}
SEMVER = re.compile(
    r"^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)"
    r"(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?"
    r"(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$"
)


class Reject(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code
        self.message = message


def reject(code, message):
    raise Reject(code, message)


def is_int(value):
    return type(value) is int


def utf8_length(text, where="string"):
    try:
        data = text.encode("utf-8")
    except UnicodeEncodeError:
        reject("json", "%s contains an invalid Unicode surrogate" % where)
    return len(data)


def check_json_string(text, where):
    if utf8_length(text, where) > MAX_STRING_BYTES:
        reject(
            "string-size",
            "%s exceeds %d decoded bytes" % (where, MAX_STRING_BYTES),
        )


class DuplicateKey(ValueError):
    pass


def no_duplicate_keys(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise DuplicateKey("duplicate JSON key %r" % (key,))
        result[key] = value
    return result


def no_constant(value):
    raise ValueError("non-finite JSON constant %r" % (value,))


def check_tree_limits(document):
    total_keys = 0

    def walk_single_budget_without_layout(value, depth):
        nonlocal total_keys
        if isinstance(value, dict):
            if depth >= MAX_DEPTH:
                reject("depth", "nesting exceeds %d JSON containers" % MAX_DEPTH)
            total_keys += len(value)
            if total_keys > MAX_KEYS:
                reject("keys", "manifest exceeds the %d-key budget" % MAX_KEYS)
            for key, child in value.items():
                check_json_string(key, "object key")
                walk_single_budget_without_layout(child, depth + 1)
        elif isinstance(value, list):
            if depth >= MAX_DEPTH:
                reject("depth", "nesting exceeds %d JSON containers" % MAX_DEPTH)
            for item in value:
                walk_single_budget_without_layout(item, depth + 1)
        elif isinstance(value, str):
            check_json_string(value, "string value")

    if not (isinstance(document, dict) and "layout" in document):
        walk_single_budget_without_layout(document, 0)
        return

    layout_keys = 0

    def walk_layout(value, depth, in_layout=False):
        nonlocal total_keys, layout_keys
        if isinstance(value, dict):
            if depth >= MAX_DEPTH:
                reject("depth", "nesting exceeds %d JSON containers" % MAX_DEPTH)
            for key, child in value.items():
                check_json_string(key, "object key")
                layout_key = in_layout or (depth == 0 and key == "layout")
                if layout_key:
                    layout_keys += 1
                    if layout_keys > LAYOUT_MAX_KEYS:
                        reject(
                            "keys",
                            "layout exceeds the %d-key budget" % LAYOUT_MAX_KEYS,
                        )
                else:
                    total_keys += 1
                    if total_keys > MAX_KEYS:
                        reject("keys", "manifest exceeds the %d-key budget" % MAX_KEYS)
                walk_layout(child, depth + 1, layout_key)
        elif isinstance(value, list):
            if depth >= MAX_DEPTH:
                reject("depth", "nesting exceeds %d JSON containers" % MAX_DEPTH)
            for item in value:
                walk_layout(item, depth + 1, in_layout)
        elif isinstance(value, str):
            check_json_string(value, "string value")

    walk_layout(document, 0)


def parse_manifest_bytes(raw):
    if len(raw) > MAX_BYTES:
        reject("size", "manifest is %d bytes, limit %d" % (len(raw), MAX_BYTES))
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError as error:
        reject("json", "manifest is not valid UTF-8: %s" % (error,))
    try:
        document = json.loads(
            text,
            object_pairs_hook=no_duplicate_keys,
            parse_constant=no_constant,
        )
    except (ValueError, UnicodeError) as error:
        reject("json", "not a single valid JSON document: %s" % (error,))
    check_tree_limits(document)
    return document


def parse_manifest(path):
    try:
        with open(path, "rb") as handle:
            raw = handle.read()
    except OSError as error:
        reject("io", "cannot read manifest: %s" % (error,))
    return parse_manifest_bytes(raw)


def parse_semver(value, where, code="schema"):
    if not isinstance(value, str):
        reject(code, "%s must be a SemVer string" % where)
    match = SEMVER.fullmatch(value)
    if not match:
        reject(code, "%s is not valid SemVer: %r" % (where, value))
    prerelease = match.group(4)
    parts = prerelease.split(".") if prerelease else []
    for part in parts:
        if part.isdigit() and len(part) > 1 and part[0] == "0":
            reject(code, "%s has a leading-zero numeric prerelease" % where)
    return (int(match.group(1)), int(match.group(2)), int(match.group(3)), parts)


def compare_semver(left, right):
    for index in range(3):
        if left[index] != right[index]:
            return -1 if left[index] < right[index] else 1
    left_pre = left[3]
    right_pre = right[3]
    if not left_pre and not right_pre:
        return 0
    if not left_pre:
        return 1
    if not right_pre:
        return -1
    for left_id, right_id in zip(left_pre, right_pre):
        if left_id == right_id:
            continue
        left_numeric = left_id.isdigit()
        right_numeric = right_id.isdigit()
        if left_numeric and right_numeric:
            return -1 if int(left_id) < int(right_id) else 1
        if left_numeric:
            return -1
        if right_numeric:
            return 1
        return -1 if left_id < right_id else 1
    if len(left_pre) == len(right_pre):
        return 0
    return -1 if len(left_pre) < len(right_pre) else 1


def valid_id(value):
    if not isinstance(value, str):
        return False
    try:
        encoded = value.encode("utf-8")
    except UnicodeEncodeError:
        return False
    if len(encoded) > 255 or "." not in value:
        return False

    def alnum(byte):
        return 97 <= byte <= 122 or 48 <= byte <= 57

    for part in value.split("."):
        if not part:
            return False
        part_bytes = part.encode("utf-8")
        if not alnum(part_bytes[0]) or not alnum(part_bytes[-1]):
            return False
        if any(not (alnum(byte) or byte == 45) for byte in part_bytes):
            return False
    return True


def valid_identifier(value):
    if not isinstance(value, str):
        return False
    try:
        encoded = value.encode("utf-8")
    except UnicodeEncodeError:
        return False
    if not encoded or len(encoded) > 32:
        return False
    if not (97 <= encoded[0] <= 122):
        return False
    return all(
        97 <= byte <= 122 or 48 <= byte <= 57 or byte == 45
        for byte in encoded
    )


def valid_label(value):
    if not isinstance(value, str):
        return False
    try:
        encoded = value.encode("utf-8")
    except UnicodeEncodeError:
        return False
    if not encoded or len(encoded) > MAX_LABEL_BYTES:
        return False
    if value.strip() != value:
        return False
    return not any(unicodedata.category(ch) == "Cc" for ch in value)


def check_keys(value, allowed, required, where):
    extras = sorted(set(value) - set(allowed))
    if extras:
        reject("schema", "%s has unknown keys: %s" % (where, ", ".join(extras)))
    missing = sorted(set(required) - set(value))
    if missing:
        reject("schema", "%s is missing keys: %s" % (where, ", ".join(missing)))


def validate_value_shape(obj, kind, where, base_allowed=(), base_required=()):
    allowed = set(base_allowed)
    required = set(base_required)
    if kind == "boolean":
        allowed.update(("type", "default"))
        required.update(("type", "default"))
        check_keys(obj, allowed, required, where)
        if type(obj["default"]) is not bool:
            reject("schema", "%s.default: expected boolean" % where)
    elif kind == "integer":
        allowed.update(("type", "min", "max", "default"))
        required.update(("type", "min", "max", "default"))
        check_keys(obj, allowed, required, where)
        for key in ("min", "max", "default"):
            value = obj[key]
            if not is_int(value) or not (-(2 ** 63) <= value <= 2 ** 63 - 1):
                reject("schema", "%s.%s: expected 64-bit integer" % (where, key))
        if obj["min"] > obj["max"]:
            reject("schema", "%s: integer min exceeds max" % where)
        if not (obj["min"] <= obj["default"] <= obj["max"]):
            reject("schema", "%s.default: integer default is outside min..=max" % where)
    elif kind == "string":
        allowed.update(("type", "maxLength", "default"))
        required.update(("type", "maxLength", "default"))
        check_keys(obj, allowed, required, where)
        max_length = obj["maxLength"]
        if not is_int(max_length) or max_length < 0:
            reject("schema", "%s.maxLength: expected non-negative integer" % where)
        if max_length > MAX_SETTING_STRING_BYTES:
            reject(
                "schema",
                "%s.maxLength: string maxLength %d exceeds %d"
                % (where, max_length, MAX_SETTING_STRING_BYTES),
            )
        default = obj["default"]
        if not isinstance(default, str):
            reject("schema", "%s.default: expected string" % where)
        if utf8_length(default, where + ".default") > max_length:
            reject("schema", "%s.default: string exceeds maxLength %d" % (where, max_length))
    elif kind == "enum":
        allowed.update(("type", "values", "default"))
        required.update(("type", "values", "default"))
        check_keys(obj, allowed, required, where)
        values = obj["values"]
        if not isinstance(values, list) or any(not isinstance(item, str) for item in values):
            reject("schema", "%s.values: expected array of strings" % where)
        if len(set(values)) != len(values):
            reject("schema", "%s.values: enum values must be unique" % where)
        default = obj["default"]
        if not isinstance(default, str):
            reject("schema", "%s.default: expected string" % where)
        if default not in values:
            reject(
                "schema",
                "%s.default: enum default must be one of the declared values" % where,
            )
    else:
        reject("schema", "%s.type: unknown type %r" % (where, kind))


def validate_setting(entry, where):
    if not isinstance(entry, dict):
        reject("schema", "%s: expected object" % where)
    kind = entry.get("type")
    if not isinstance(kind, str):
        reject("schema", "%s.type: expected string" % where)
    validate_value_shape(entry, kind, where)


def validate_field(raw_field, where):
    if not isinstance(raw_field, dict):
        reject("field", "%s: expected object" % where)
    field_id = raw_field.get("id")
    if not isinstance(field_id, str) or not valid_identifier(field_id):
        reject(
            "field-id",
            "%s.id: expected a string matching ^[a-z][a-z0-9-]*$ of at most 32 bytes"
            % where,
        )
    label = raw_field.get("label")
    if not isinstance(label, str) or not valid_label(label):
        reject(
            "label",
            "%s.label: expected non-empty trimmed text of at most %d bytes without controls"
            % (where, MAX_LABEL_BYTES),
        )
    if "required" in raw_field and type(raw_field["required"]) is not bool:
        reject("schema", "%s.required: expected boolean" % where)
    kind = raw_field.get("type")
    if not isinstance(kind, str):
        reject("field", "%s.type: expected string" % where)
    common_allowed = {"id", "label", "required"}
    common_required = {"id", "label"}
    if kind == "text":
        allowed = common_allowed | {"type", "maxLength", "default"}
        required = common_required | {"type", "maxLength", "default"}
        check_keys(raw_field, allowed, required, where)
        max_length = raw_field["maxLength"]
        if not is_int(max_length) or max_length < 0:
            reject("schema", "%s.maxLength: expected non-negative integer" % where)
        if max_length > MAX_TEXT_BYTES:
            reject(
                "schema",
                "%s.maxLength: text maxLength %d exceeds %d"
                % (where, max_length, MAX_TEXT_BYTES),
            )
        default = raw_field["default"]
        if not isinstance(default, str):
            reject("schema", "%s.default: expected string" % where)
        if utf8_length(default, where + ".default") > max_length:
            reject("schema", "%s.default: text exceeds maxLength %d" % (where, max_length))
    elif kind == "id-set":
        allowed = common_allowed | {"type", "maxItems", "maxItemLength", "default"}
        required = common_required | {"type", "maxItems", "maxItemLength", "default"}
        check_keys(raw_field, allowed, required, where)
        max_items = raw_field["maxItems"]
        max_item_length = raw_field["maxItemLength"]
        if not is_int(max_items) or not (1 <= max_items <= MAX_ID_SET_ITEMS):
            reject(
                "schema",
                "%s.maxItems: expected integer in 1..=%d" % (where, MAX_ID_SET_ITEMS),
            )
        if not is_int(max_item_length) or not (
            1 <= max_item_length <= MAX_ID_SET_ITEM_BYTES
        ):
            reject(
                "schema",
                "%s.maxItemLength: expected integer in 1..=%d"
                % (where, MAX_ID_SET_ITEM_BYTES),
            )
        default = raw_field["default"]
        if not isinstance(default, list) or len(default) != 0:
            reject(
                "id-set-default",
                "%s (%s): id-set default must be []" % (where, field_id),
            )
    elif kind in ("boolean", "integer", "string", "enum"):
        validate_value_shape(
            raw_field,
            kind,
            where,
            base_allowed=common_allowed,
            base_required=common_required,
        )
    else:
        reject("field", "%s.type: unknown field type %r" % (where, kind))
    return field_id, kind


def validate_screen(screen):
    if not isinstance(screen, dict):
        reject("screen", "screen must be an object")
    check_keys(
        screen,
        {"id", "title", "titleField", "maxRecords", "fields", "actions"},
        {"id", "title", "titleField", "maxRecords", "fields", "actions"},
        "screen",
    )
    screen_id = screen["id"]
    if not isinstance(screen_id, str) or not valid_identifier(screen_id):
        reject(
            "screen-id",
            "screen.id: expected a string matching ^[a-z][a-z0-9-]*$ of at most 32 bytes",
        )
    title = screen["title"]
    if not isinstance(title, str) or not valid_label(title):
        reject(
            "label",
            "screen.title: expected non-empty trimmed text of at most %d bytes without controls"
            % MAX_LABEL_BYTES,
        )
    max_records = screen["maxRecords"]
    if not is_int(max_records) or not (1 <= max_records <= MAX_RECORDS):
        reject(
            "max-records",
            "screen.maxRecords: expected integer in 1..=%d" % MAX_RECORDS,
        )
    fields = screen["fields"]
    if not isinstance(fields, list):
        reject("fields", "screen.fields: expected array")
    if not (1 <= len(fields) <= MAX_FIELDS):
        reject("fields", "screen.fields: expected 1..=%d fields" % MAX_FIELDS)
    declared = {}
    for index, raw_field in enumerate(fields):
        field_id, kind = validate_field(raw_field, "screen.fields[%d]" % index)
        if field_id in declared:
            reject("field-id", "screen.fields[%d]: duplicate field id %r" % (index, field_id))
        declared[field_id] = kind
    title_field = screen["titleField"]
    if not isinstance(title_field, str):
        reject("title-field", "screen.titleField: expected string")
    if title_field not in declared:
        reject(
            "title-field",
            "screen.titleField %r does not name a declared field" % title_field,
        )
    if declared[title_field] != "string":
        reject(
            "title-field",
            "screen.titleField %r must reference a string field, not %r"
            % (title_field, declared[title_field]),
        )
    actions = screen["actions"]
    if not isinstance(actions, list):
        reject("actions", "screen.actions: expected array")
    if not (1 <= len(actions) <= MAX_ACTIONS):
        reject("actions", "screen.actions: expected 1..=%d actions" % MAX_ACTIONS)
    for action in actions:
        if not isinstance(action, str) or action not in ACTIONS:
            reject("actions", "screen.actions: unknown action %r" % (action,))
    if len(set(actions)) != len(actions):
        reject("actions", "screen.actions: actions must be unique")
    return declared


def validate_companion(companion, declared):
    if not isinstance(companion, dict):
        reject("companion", "companion must be an object mapping roles to field ids")
    for key, value in companion.items():
        if key not in ROLE_FIELD_TYPES:
            reject("companion-role", "unknown companion role %r" % (key,))
        if not isinstance(value, str):
            reject(
                "companion",
                "companion role %r must map to one field id string" % (key,),
            )
    missing = [role for role in COMPANION_ROLES if role not in companion]
    if missing:
        reject(
            "companion",
            "companion must declare all %d roles; missing: %s"
            % (len(COMPANION_ROLES), ", ".join(missing)),
        )
    used = {}
    for role in COMPANION_ROLES:
        field_id = companion[role]
        if field_id not in declared:
            reject(
                "companion",
                "companion role %r references undeclared field %r" % (role, field_id),
            )
        kind = declared[field_id]
        allowed_kinds = ROLE_FIELD_TYPES[role]
        if kind not in allowed_kinds:
            reject(
                "companion-type",
                "companion role %r requires %s field, got %r for %r"
                % (role, " or ".join(allowed_kinds), kind, field_id),
            )
        if field_id in used:
            reject(
                "companion-duplicate",
                "field %r is mapped by both %r and %r"
                % (field_id, used[field_id], role),
            )
        used[field_id] = role


def validate_layout_identity(obj, where, ids, kind):
    item_id = obj["id"]
    if not isinstance(item_id, str) or not valid_identifier(item_id):
        reject(
            "layout-id",
            "%s.id: expected a string matching ^[a-z][a-z0-9-]*$ of at most 32 bytes"
            % where,
        )
    if item_id in ids:
        reject("layout-id", "%s.id: duplicate %s id %r" % (where, kind, item_id))
    ids.add(item_id)
    label = obj["label"]
    if not isinstance(label, str) or not valid_label(label):
        reject(
            "layout-label",
            "%s.label: expected non-empty trimmed text of at most %d bytes without controls"
            % (where, MAX_LABEL_BYTES),
        )


def validate_layout_section(section, where, section_ids, field_ids, declared):
    if not isinstance(section, dict):
        reject("layout", "%s: expected object" % where)
    check_keys(section, LAYOUT_SECTION_KEYS, {"id", "label", "fields"}, where)
    validate_layout_identity(section, where, section_ids, "section")
    for key in ("collapsible", "defaultCollapsed", "filter", "boundedScroll"):
        if key in section and type(section[key]) is not bool:
            reject("layout", "%s.%s: expected boolean" % (where, key))
    if "columns" in section:
        columns = section["columns"]
        if not is_int(columns) or columns not in (1, 2):
            reject("layout-columns", "%s.columns: expected 1 or 2" % where)
    if section.get("defaultCollapsed") is True and section.get("collapsible") is not True:
        reject(
            "layout-collapsible",
            "%s.defaultCollapsed: true requires collapsible: true" % where,
        )
    fields = section["fields"]
    if not isinstance(fields, list):
        reject("layout", "%s.fields: expected array" % where)
    if not (1 <= len(fields) <= MAX_LAYOUT_FIELDS):
        reject(
            "layout-fields",
            "%s.fields: expected 1..=%d fields" % (where, MAX_LAYOUT_FIELDS),
        )
    for field in fields:
        if not isinstance(field, str):
            reject("layout-field", "%s.fields: expected field id strings" % where)
        if field not in declared:
            reject(
                "layout-field",
                "%s.fields: field %r is not declared in screen.fields or settings"
                % (where, field),
            )
        if field in field_ids:
            reject(
                "layout-field",
                "%s.fields: field %r is referenced more than once" % (where, field),
            )
        field_ids.add(field)


def validate_layout_sections(sections, where, section_ids, field_ids, declared):
    if not isinstance(sections, list):
        reject("layout", "%s: expected array" % where)
    if not (1 <= len(sections) <= MAX_LAYOUT_SECTIONS):
        reject(
            "layout-sections",
            "%s: expected 1..=%d sections" % (where, MAX_LAYOUT_SECTIONS),
        )
    for index, section in enumerate(sections):
        validate_layout_section(
            section,
            "%s[%d]" % (where, index),
            section_ids,
            field_ids,
            declared,
        )


def validate_layout(layout, declared):
    if not isinstance(layout, dict):
        reject("layout", "layout must be an object")
    check_keys(layout, LAYOUT_KEYS, set(), "layout")
    has_presentation = "presentation" in layout
    has_tabs = "tabs" in layout
    has_sections = "sections" in layout
    if not (has_presentation or has_tabs or has_sections):
        reject("layout", "layout must declare presentation, tabs or sections")
    if has_tabs and has_sections:
        reject("layout", "layout.tabs and layout.sections are mutually exclusive")
    if has_presentation:
        presentation = layout["presentation"]
        if not isinstance(presentation, str) or presentation not in ("inline", "dedicated"):
            reject(
                "layout",
                "layout.presentation: expected 'inline' or 'dedicated'",
            )
    section_ids = set()
    field_ids = set()
    if has_tabs:
        tabs = layout["tabs"]
        if not isinstance(tabs, list):
            reject("layout", "layout.tabs: expected array")
        if not (1 <= len(tabs) <= MAX_LAYOUT_TABS):
            reject(
                "layout-tabs",
                "layout.tabs: expected 1..=%d tabs" % MAX_LAYOUT_TABS,
            )
        tab_ids = set()
        for index, tab in enumerate(tabs):
            where = "layout.tabs[%d]" % index
            if not isinstance(tab, dict):
                reject("layout", "%s: expected object" % where)
            check_keys(tab, LAYOUT_TAB_KEYS, LAYOUT_TAB_KEYS, where)
            validate_layout_identity(tab, where, tab_ids, "tab")
            validate_layout_sections(
                tab["sections"],
                where + ".sections",
                section_ids,
                field_ids,
                declared,
            )
    elif has_sections:
        validate_layout_sections(
            layout["sections"],
            "layout.sections",
            section_ids,
            field_ids,
            declared,
        )


def validate_manifest(document):
    if not isinstance(document, dict):
        reject("schema", "manifest root must be a JSON object")
    root_allowed = {
        "schemaVersion",
        "kind",
        "id",
        "version",
        "hostApi",
        "capabilities",
        "settings",
        "companion",
        "screen",
        "layout",
    }
    root_required = root_allowed - {"companion", "layout"}
    check_keys(document, root_allowed, root_required, "manifest")
    schema_version = document["schemaVersion"]
    if not is_int(schema_version) or schema_version != EXPECTED_SCHEMA:
        reject(
            "schema-version",
            "schemaVersion must be %d, got %r" % (EXPECTED_SCHEMA, schema_version),
        )
    if document["kind"] != EXPECTED_KIND:
        reject("kind", "kind must be %r, got %r" % (EXPECTED_KIND, document["kind"]))
    manifest_id = document["id"]
    if not isinstance(manifest_id, str) or not valid_id(manifest_id):
        reject("id", "id is not a valid lowercase package id")
    if manifest_id != EXPECTED_ID:
        reject("id", "id must be %r, got %r" % (EXPECTED_ID, manifest_id))
    version_value = document["version"]
    parse_semver(version_value, "version", code="version")
    if version_value != EXPECTED_VERSION:
        reject("version", "version must be %r, got %r" % (EXPECTED_VERSION, version_value))
    host_api = document["hostApi"]
    if not isinstance(host_api, dict):
        reject("host-api", "hostApi must be an object")
    check_keys(host_api, {"min", "max"}, {"min", "max"}, "hostApi")
    host_min = parse_semver(host_api["min"], "hostApi.min", code="host-api")
    host_max = parse_semver(host_api["max"], "hostApi.max", code="host-api")
    if compare_semver(host_min, host_max) > 0:
        reject("host-api", "hostApi.min must not exceed hostApi.max")
    supported = (1, 0, 0, [])
    compatible = (
        host_min[0] == 1
        and host_max[0] == 1
        and compare_semver(host_min, supported) <= 0
        and compare_semver(host_max, supported) >= 0
    )
    if not compatible:
        reject("host-api", "hostApi does not span supported host API 1.0.0")
    if (
        host_api["min"] != EXPECTED_HOST_API["min"]
        or host_api["max"] != EXPECTED_HOST_API["max"]
    ):
        reject("host-api", "hostApi must be exactly 1.0.0..1.0.0 for this package")
    capabilities = document["capabilities"]
    if not isinstance(capabilities, list) or any(
        not isinstance(capability, str) for capability in capabilities
    ):
        reject("capabilities", "capabilities must be an array of strings")
    if (
        len(capabilities) != 2
        or len(set(capabilities)) != 2
        or set(capabilities) != {SCREENS_CAPABILITY, COMPANION_CAPABILITY}
    ):
        reject(
            "capabilities",
            "capabilities must be exactly [%r, %r], got %r"
            % (SCREENS_CAPABILITY, COMPANION_CAPABILITY, capabilities),
        )
    settings = document["settings"]
    if not isinstance(settings, dict):
        reject("settings", "settings must be an object")
    for name, entry in settings.items():
        validate_setting(entry, "settings.%s" % name)
    declared = validate_screen(document["screen"])
    if "companion" not in document:
        reject("companion", "companion object with all eight roles is required")
    validate_companion(document["companion"], declared)
    if "layout" in document:
        validate_layout(document["layout"], set(settings) | set(declared))


def describe(path, error):
    return "FAIL: %s: [%s] %s" % (path, error.code, error.message)


FIXTURES = [
    ("unknown-role.json", "companion-role"),
    ("duplicate-role-field.json", "companion-duplicate"),
    ("missing-capability.json", "capabilities"),
    ("id-set-non-empty-default.json", "id-set-default"),
    ("wrong-schema-version.json", "schema-version"),
    ("screen-id-too-long.json", "screen-id"),
    ("label-too-long.json", "label"),
    ("deep-nesting.json", "depth"),
    ("too-many-keys.json", "keys"),
    ("string-too-long.json", "string-size"),
]


def run_manifest(path):
    try:
        document = parse_manifest(path)
        validate_manifest(document)
    except Reject as error:
        sys.stderr.write(describe(path, error) + "\n")
        return False
    print("  ok: %s matches the v4 screens + companion contract" % path)
    return True


def parse_layout_fixture(path):
    try:
        with open(path, "rb") as handle:
            raw = handle.read()
    except OSError as error:
        reject("io", "cannot read layout fixture: %s" % (error,))
    try:
        case = json.loads(
            raw.decode("utf-8"),
            object_pairs_hook=no_duplicate_keys,
            parse_constant=no_constant,
        )
    except (ValueError, UnicodeError) as error:
        reject("fixture", "not a valid layout fixture: %s" % (error,))
    if not isinstance(case, dict):
        reject("fixture", "layout fixture must be an object")
    check_keys(
        case,
        {"expected", "layout", "settings", "generate"},
        {"expected"},
        "layout fixture",
    )
    if not isinstance(case["expected"], str):
        reject("fixture", "layout fixture expected must be a string")
    if ("layout" in case) == ("generate" in case):
        reject("fixture", "layout fixture must declare exactly one of layout or generate")
    return case


def build_layout_case(case, base, screen_fields):
    document = copy.deepcopy(base)
    if "settings" in case:
        document["settings"] = copy.deepcopy(case["settings"])
    if "layout" in case:
        document["layout"] = copy.deepcopy(case["layout"])
        return document
    generate = case["generate"]
    if generate == "too-many-tabs":
        document["layout"] = {
            "presentation": "dedicated",
            "tabs": [
                {
                    "id": "t%d" % index,
                    "label": "Tab",
                    "sections": [
                        {
                            "id": "s%d" % index,
                            "label": "Section",
                            "fields": [field],
                        }
                    ],
                }
                for index, field in enumerate(screen_fields)
            ],
        }
    elif generate == "too-many-sections":
        settings = {
            "s%d" % index: {"type": "boolean", "default": False}
            for index in range(8)
        }
        document["settings"] = settings
        fields = screen_fields + ["s%d" % index for index in range(8)]
        document["layout"] = {
            "presentation": "dedicated",
            "sections": [
                {"id": "s%d" % index, "label": "Section", "fields": [field]}
                for index, field in enumerate(fields)
            ],
        }
    elif generate == "too-many-fields":
        settings = {
            "s%d" % index: {"type": "boolean", "default": False}
            for index in range(24)
        }
        document["settings"] = settings
        fields = screen_fields + ["s%d" % index for index in range(24)]
        document["layout"] = {
            "presentation": "dedicated",
            "sections": [{"id": "main", "label": "Main", "fields": fields}],
        }
    elif generate == "too-many-keys":
        tabs = []
        for tab_index in range(8):
            sections = []
            for section_index in range(16):
                section = {
                    "id": "s%d-%d" % (tab_index, section_index),
                    "label": "Section",
                    "collapsible": True,
                    "defaultCollapsed": False,
                    "columns": 1,
                    "fields": ["display-name"],
                    "filter": False,
                    "boundedScroll": False,
                }
                if tab_index == 0 and section_index == 0:
                    section["extra"] = True
                sections.append(section)
            tabs.append(
                {
                    "id": "t%d" % tab_index,
                    "label": "Tab",
                    "sections": sections,
                }
            )
        document["layout"] = {"presentation": "dedicated", "tabs": tabs}
    else:
        reject("fixture", "unknown generated layout case %r" % (generate,))
    return document


def run_layout_fixtures():
    with open(os.path.join("1.0.0", "mod.json"), "rb") as handle:
        base = parse_manifest_bytes(handle.read())
    base.pop("layout", None)
    screen_fields = [field["id"] for field in base["screen"]["fields"]]
    paths = sorted(glob.glob(os.path.join("tests", "fixtures", "layout-*.json")))
    failures = 0
    for path in paths:
        try:
            case = parse_layout_fixture(path)
        except Reject as error:
            print(
                "  FAIL: %s is not a valid layout fixture: %s"
                % (path, error.message)
            )
            failures += 1
            continue
        try:
            document = build_layout_case(case, base, screen_fields)
            check_tree_limits(document)
            validate_manifest(document)
        except Reject as error:
            if error.code == case["expected"]:
                print("  rejected %s -> %s" % (path, describe(path, error)))
            else:
                print(
                    "  FAIL: %s rejected with [%s] instead of intended [%s]: %s"
                    % (path, error.code, case["expected"], error.message)
                )
                failures += 1
        else:
            print(
                "  FAIL: %s was accepted; intended rejection [%s]"
                % (path, case["expected"])
            )
            failures += 1
    if failures:
        return False
    print(
        "  ok: %d layout fixtures rejected for their intended reasons" % len(paths)
    )
    return True


def run_fixtures():
    failures = 0
    for name, expected_code in FIXTURES:
        path = os.path.join("tests", "fixtures", name)
        try:
            document = parse_manifest(path)
            validate_manifest(document)
        except Reject as error:
            if error.code == expected_code:
                print("  rejected %s -> %s" % (path, describe(path, error)))
            else:
                print(
                    "  FAIL: %s rejected with [%s] instead of intended [%s]: %s"
                    % (path, error.code, expected_code, error.message)
                )
                failures += 1
        else:
            print(
                "  FAIL: %s was accepted; intended rejection [%s]"
                % (path, expected_code)
            )
            failures += 1
    if failures:
        return False
    print(
        "  ok: %d negative fixtures rejected for their intended reasons"
        % len(FIXTURES)
    )
    return run_layout_fixtures()


def run_size_limit():
    with open(os.path.join("1.0.0", "mod.json"), "rb") as handle:
        base = handle.read()
    if len(base) > MAX_BYTES:
        print("  FAIL: 1.0.0/mod.json is already over the %d-byte limit" % MAX_BYTES)
        return False
    boundary = base + b" " * (MAX_BYTES - len(base))
    oversized = boundary + b" "
    try:
        document = parse_manifest_bytes(boundary)
        validate_manifest(document)
    except Reject as error:
        print(
            "  FAIL: %d-byte manifest rejected with [%s]: %s"
            % (len(boundary), error.code, error.message)
        )
        return False
    print(
        "  ok: %d-byte manifest (exact 64 KiB boundary) matches the v4 contract"
        % len(boundary)
    )
    try:
        parse_manifest_bytes(oversized)
    except Reject as error:
        expected = "manifest is %d bytes, limit %d" % (len(oversized), MAX_BYTES)
        if error.code != "size" or error.message != expected:
            print(
                "  FAIL: %d-byte manifest rejected with [%s] %s; intended [size] %s"
                % (len(oversized), error.code, error.message, expected)
            )
            return False
        print(
            "  ok: %d-byte manifest rejected with [%s] %s"
            % (len(oversized), error.code, error.message)
        )
        return True
    print(
        "  FAIL: %d-byte manifest was accepted; intended rejection [size]"
        % len(oversized)
    )
    return False


def main(argv):
    if len(argv) == 3 and argv[1] == "--manifest":
        return 0 if run_manifest(argv[2]) else 1
    if len(argv) == 2 and argv[1] == "--fixtures":
        return 0 if run_fixtures() else 1
    if len(argv) == 2 and argv[1] == "--size-limit":
        return 0 if run_size_limit() else 1
    sys.stderr.write(
        "FAIL: usage: package-validate [--manifest PATH | --fixtures | --size-limit]\n"
    )
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
PY
)

if [ "${1:-}" = "--manifest" ]; then
    [ "$#" -eq 2 ] || fail "usage: sh tests/package-validate.sh [--manifest PATH]"
    python3 -c "$VALIDATOR" --manifest "$2"
    exit 0
fi
[ "$#" -eq 0 ] || fail "usage: sh tests/package-validate.sh [--manifest PATH]"

printf '== byte integrity: SHA256SUMS ==\n'
LC_ALL=C sha256sum -c SHA256SUMS || fail "the package bytes do not match SHA256SUMS"

printf '== manifest shape: 1.0.0/mod.json ==\n'
if ! python3 -c "$VALIDATOR" --manifest 1.0.0/mod.json; then
    fail "1.0.0/mod.json does not have the expected v4 screens shape"
fi

printf '== negative fixtures (each must be rejected) ==\n'
if ! python3 -c "$VALIDATOR" --fixtures; then
    fail "one or more negative fixtures were not rejected for the intended reason"
fi

printf '== manifest parser: 64 KiB limit boundary ==\n'
if ! python3 -c "$VALIDATOR" --size-limit; then
    fail "the 64 KiB manifest size limit is not enforced exactly"
fi

printf '== negative fixture: altered hash ==\n'
if out=$(LC_ALL=C sha256sum -c tests/fixtures/altered-hash.sums 2>&1); then
    fail "tests/fixtures/altered-hash.json was accepted against tampered sums"
fi
case "$out" in
    *": FAILED"*)
        first_line=$(printf '%s\n' "$out" | head -n 1)
        printf '  rejected tests/fixtures/altered-hash.json -> FAIL: [integrity] %s\n' \
            "$first_line"
        ;;
    *)
        fail "altered-hash fixture failed for an unexpected reason: $out"
        ;;
esac

printf 'OK: package bytes, v4 manifest shape, 64 KiB limit and all negative fixtures are consistent\n'
