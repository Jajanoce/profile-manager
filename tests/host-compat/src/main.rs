//! Offline compatibility harness for the Profile Manager package.
//! Compiles these seven REAL read-only layout-worktree modules VERBATIM (no copies):
//! `strict_json`, `screen`, `layout`, `manifest`, `import`, `trust`, `companion`.
//! It runs the host's own v4 parser, candidate reader, Screen/Field rules and
//! Companion snapshot serialization/validation against the package manifest.
//!
//! NOT compiled: core `mod_host/host.rs` (it pulls in the wider Tauri/process/
//! record host stack). `build_companion_snapshot`/`role_value` (host.rs
//! ~2180-2206) are MANUALLY MIRRORED below to build the all-default snapshot;
//! a regression in those host.rs functions would NOT fail this harness. The
//! real `companion.rs` still serializes/parses/validates the resulting snapshot.

#![allow(dead_code)]

// Real layout-worktree modules compiled verbatim from ../../../tasks/mod-host-declarative-layout
// relative to repo root (../../../../../../tasks/mod-host-declarative-layout from tests/host-compat/src), read-only. The
// shell check parses these #[path] prefixes and fails on drift from its canonical layout-worktree path.
#[path = "../../../../../../tasks/mod-host-declarative-layout/src-tauri/src/mod_host/strict_json.rs"] mod strict_json;
#[path = "../../../../../../tasks/mod-host-declarative-layout/src-tauri/src/mod_host/screen.rs"] mod screen;
#[path = "../../../../../../tasks/mod-host-declarative-layout/src-tauri/src/mod_host/layout.rs"] mod layout;
#[path = "../../../../../../tasks/mod-host-declarative-layout/src-tauri/src/mod_host/manifest.rs"] mod manifest;
#[path = "../../../../../../tasks/mod-host-declarative-layout/src-tauri/src/mod_host/import.rs"] mod import;
#[path = "../../../../../../tasks/mod-host-declarative-layout/src-tauri/src/mod_host/trust.rs"] mod trust;
#[path = "../../../../../../tasks/mod-host-declarative-layout/src-tauri/src/mod_host/companion.rs"] mod companion;

use companion::{AppliedSnapshot, RoleValue, SnapshotOwner, SnapshotSource};
use import::Candidate;
use manifest::{CompanionRole, ModKind, ParsedManifest, ScreensManifest};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::Path;
use trust::ApprovalKind;

fn fail(message: &str) -> ! {
    eprintln!("FAIL: {message}");
    std::process::exit(1);
}

fn check(condition: bool, message: &str) {
    if !condition { fail(message); }
}

fn main() {
    let path = std::env::args().nth(1).unwrap_or_else(|| "1.0.0/mod.json".to_owned());
    let path = Path::new(&path);
    let original = std::fs::read(path)
        .unwrap_or_else(|error| fail(&format!("cannot read {}: {error}", path.display())));

    // Real host import entry point: bounded read + validate_candidate + SHA-256.
    let candidate = Candidate::read(path)
        .unwrap_or_else(|code| fail(&format!("core host rejected {}: {code}", path.display())));
    check(candidate.bytes == original, "candidate bytes differ from file bytes");
    check(candidate.manifest.kind() == ModKind::Screens, "manifest kind is not screens");
    check(candidate.manifest.id() == "modora.profile-manager", "unexpected manifest id");
    check(candidate.manifest.version().to_string() == "1.0.0", "unexpected manifest version");
    let caps: Vec<&str> = candidate.manifest.capabilities().iter().map(String::as_str).collect();
    check(caps == ["ui.screens", "companion.profile"], "capabilities must be exactly [ui.screens, companion.profile]");
    let screens: &ScreensManifest = match &candidate.manifest {
        ParsedManifest::Screens(screens) => screens,
        _ => fail("ParsedManifest is not Screens"),
    };

    let document: Value = serde_json::from_slice(&original)
        .unwrap_or_else(|error| fail(&format!("re-parse manifest JSON: {error}")));
    check(document.get("schemaVersion") == Some(&json!(4)), "schemaVersion must be 4");
    check(document.get("kind") == Some(&json!("screens")), "kind must be screens");
    check(
        document.get("hostApi") == Some(&json!({"min": "1.0.0", "max": "1.0.0"})),
        "hostApi must be exactly {min: 1.0.0, max: 1.0.0}",
    );
    println!("  ok: core strict_json + manifest v4 parser accepts the exact package bytes");
    println!("  ok: schemaVersion=4, kind=screens, id=modora.profile-manager, version=1.0.0");
    println!("  ok: hostApi is exactly 1.0.0..1.0.0 and capabilities are exactly [ui.screens, companion.profile]");

    let companion = screens.companion.as_ref()
        .unwrap_or_else(|| fail("companion declaration is missing"));
    let expected_roles = [
        (CompanionRole::Name, "display-name"),
        (CompanionRole::Personality, "character-brief"),
        (CompanionRole::Voice, "voice-id"),
        (CompanionRole::Avatar, "avatar-id"),
        (CompanionRole::AnimationsIdle, "idle-set"),
        (CompanionRole::AnimationsThinking, "thinking-clip"),
        (CompanionRole::AnimationsGesture, "gesture-set"),
        (CompanionRole::Poses, "photo-poses"),
    ];
    check(companion.roles.len() == 8, "companion must declare all 8 roles");
    for (role, field) in expected_roles {
        check(
            companion.roles.get(&role).map(String::as_str) == Some(field),
            &format!("companion role {role:?} must map to {field}"),
        );
    }
    println!("  ok: all 8 companion roles are declared, including avatar, with distinct accepted field types");

    let screen = &screens.screen;
    check(screen.id() == "profiles", "screen.id must be profiles");
    check(screen.max_records() == 50, "screen.maxRecords must be 50");
    for action in [screen::Action::Create, screen::Action::Edit, screen::Action::Delete, screen::Action::Select] {
        check(screen.allows(action), &format!("screen must allow {action:?}"));
    }
    let defaults = screen.defaults();
    let expected_defaults = BTreeMap::from([
        ("display-name".to_owned(), json!("")),
        ("character-brief".to_owned(), json!("")),
        ("voice-id".to_owned(), json!("")),
        ("avatar-id".to_owned(), json!("")),
        ("idle-set".to_owned(), json!([])),
        ("thinking-clip".to_owned(), json!("")),
        ("gesture-set".to_owned(), json!([])),
        ("photo-poses".to_owned(), json!([])),
        ("enabled".to_owned(), json!(false)),
    ]);
    check(defaults == expected_defaults, "screen field defaults are not the expected empty/false defaults");
    for (field_id, value) in &defaults {
        let field = screen.field(field_id).unwrap_or_else(|| fail(&format!("field {field_id} is not declared")));
        check(field.accepts(value), &format!("field {field_id} must accept its default {value}"));
    }
    println!("  ok: empty defaults (name/personality/voice/avatar/thinking \"\", idle/gesture/poses []) are declared and accepted by real Field::accepts");

    // MANUAL MIRROR (not compiled host.rs code) of core host.rs
    // build_companion_snapshot/role_value (~2180-2206): blank scalar -> unset
    // (None), id-set array -> Some(IdSet). host.rs cannot be compiled in this
    // offline harness because it depends on the Tauri/process/record host
    // stack; therefore a host.rs regression here is NOT detected. The real
    // companion.rs serializer/parser/validator checks the resulting roles below.
    let mut roles: BTreeMap<CompanionRole, Option<RoleValue>> = BTreeMap::new();
    for (role, field_id) in &companion.roles {
        let raw = defaults.get(field_id)
            .unwrap_or_else(|| fail(&format!("role {role:?} field {field_id} has no default")));
        let is_set = matches!(role, CompanionRole::AnimationsIdle | CompanionRole::AnimationsGesture | CompanionRole::Poses);
        let empty_shape = if is_set {
            raw.as_array().is_some_and(Vec::is_empty)
        } else {
            raw.as_str().is_some_and(|text| text.trim().is_empty())
        };
        check(empty_shape, &format!("role {role:?} default does not have the empty contract shape"));
        let value = if is_set {
            Some(RoleValue::IdSet(Vec::new()))
        } else {
            None // default scalar text is blank, so the host projection leaves it unset
        };
        roles.insert(*role, value);
    }
    let snapshot = AppliedSnapshot {
        schema: companion::SCHEMA_VERSION,
        owner: SnapshotOwner {
            id: screens.id.clone(),
            digest: candidate.digest.clone(),
            capabilities: screens.capabilities.clone(),
            provenance: ApprovalKind::LocalApproval,
        },
        source: SnapshotSource { screen: screen.id().to_owned(), record: "r1".to_owned(), revision: 1 },
        applied_revision: 0,
        roles,
    };
    let encoded = companion::serialize(&snapshot)
        .unwrap_or_else(|code| fail(&format!("companion snapshot rejected: {code}")));
    let round_trip = companion::parse(&encoded)
        .unwrap_or_else(|code| fail(&format!("companion snapshot parse rejected: {code}")));
    check(round_trip == snapshot, "companion snapshot round trip changed roles");
    let view = serde_json::to_value(&snapshot)
        .unwrap_or_else(|error| fail(&format!("serialize companion snapshot: {error}")));
    let expected_roles = json!({
        "name": null, "personality": null, "voice": null, "avatar": null,
        "animations.thinking": null, "animations.idle": [],
        "animations.gesture": [], "poses": []
    });
    check(view.get("roles") == Some(&expected_roles), "all-default projection must be unset null for scalars and [] for sets");
    check(view.get("warnings").is_none(), "companion snapshot must carry no warning or fallback field");
    println!("  ok: all-default projection -> scalars null (blank voice=unset, not an unresolved id; no warning field or global fallback), sets []");
    println!("manifest: {} ({} bytes)", path.display(), original.len());
    println!("manifest SHA-256: {}", candidate.digest);
    println!("OK: host-compat harness passed");
}
