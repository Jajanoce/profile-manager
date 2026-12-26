# Install and manual test guide — Profile Manager

Documentation based on `investigaciones/003-profile-manager-y-extension-de-mod-host.md`
and read-only inspection of the 1.0.0 compatibility target, the layout worktree
`feat/mod-host-declarative-layout` at `9f3c300`, plus historical
`core/develop` at `fc16662`. The historical
`core@fc16662` frontend lacked the `id-set` control; later Mod Host commits
(`e5079d2`, `8b03172`, `22d7a4b`) added it, so the old label-only limitation no
longer applies to current `core/develop` builds. **No desktop UI step here was
executed by this repository**: `tests/package-validate.sh` is structural and
`tests/host-compat-check.sh` is an offline contract harness; neither installs,
approves, activates or applies a profile. Every "Expected" line states
code/design behavior, not an observed result.

Package `1.0.0/mod.json`: v4 `screens`, id `modora.profile-manager`, version
`1.0.0`, host API `1.0.0..1.0.0`, capabilities `ui.screens` and
`companion.profile`, and optional declarative `layout` (`presentation:
dedicated`, 3 tabs). Keep it byte-identical; its SHA-256 is
`50c641ef7bd734157698974122c4fd182f20862272c977f81617066cc1c6e33b`, the value
in `SHA256SUMS`.

## 1. Prerequisites

- Desktop Modora build targeting the layout-support core
  (`feat/mod-host-declarative-layout` at `9f3c300`) to render the 3-tab layout.
  Historical `core@fc16662` predates `layout` and rejects the package with `E_SCHEMA`.
  Recovery: if importing `1.0.0` on an older pre-layout host fails with
  `E_SCHEMA`, update the Modora host to a layout-capable build first, then
  import the package again. Do not retry the same import on the old host.
- The historical `core@fc16662` frontend had no `id-set` control; current
  `core/develop` builds include the id-set chip control (`e5079d2`, `8b03172`,
  `22d7a4b`).
- Isolated Modora profile; `1.0.0/mod.json` unmodified (reformatting changes the
  digest).
- **Settings → Developer** (heading **Developer Tools**), section **MODS**:
  enable **Enable Mods administration** (*"Shows the experimental Mods settings
  for this profile."*); **Mods** then appears in Settings navigation. Stored
  per profile (`modora-mods-developer-mode` local storage).
- Administration is main-window-only (desktop label `main`); other windows and
  web builds show *"Mods administration is available only in the main desktop
  window."* and no controls; other windows' mutations answer `E_UNAUTHORIZED`
  (*"This window or action is not authorized to manage mods."*).
- `SHA256SUMS` is for this repo's `sha256sum --check`; the host does not read
  it. Trust is local approval bound to the exact package digest.

## 2. Install, inspect, approve, activate

1. **Settings → Mods** (heading **Mods**, *"Manage local mod packages and
   inspect their provenance."*).
2. **Import package** opens **Import local package** with *"Enter the local path
   to a JSON package."*. In **Package path** enter the full path to
   `1.0.0/mod.json` (regular file, not its directory; a directory/symlink is
   refused with `E_SCHEMA`, *"The package or settings are invalid."*).
3. **Inspect package** preview must show `modora.profile-manager`, **Version**
   `1.0.0`, **Capabilities** `ui.screens, companion.profile`, **Exclusive
   capability** `No`, and **Integrity of the exact bytes you approved** with
   digest `50c641ef…6cc1c6e33b`. Inspecting changes no state.
4. **Approve and install**. Expected card: `v1.0.0`, kind `screens`, **Inactive**,
   **Source** `local-import`, **Approval** `local`, same digest. Installing
   without approval gives `E_TRUST` (*"Approve this exact package before
   installing or updating it."*).
5. Activate explicitly: click the **Mod activation** switch (**Inactive** →
   **Active**). Before it, the card shows *"Activate this mod to open its
   screen."*; after it, the **Screen** section appears. Activating alone does
   not create or apply a profile.

## 3. Profiles screen, drafts and explicit apply

With declarative layout support, the screen is presented as three tabs:
**General** (`display-name`, `enabled`, `character-brief`), **Voice & Avatar**
(`voice-id`, `avatar-id` in a two-column section), and **Animations & Poses**
(`thinking-clip`, `idle-set`, `gesture-set`, `photo-poses` in a section with
filter and bounded scroll). Each tab places its fields inside `sections`; all
nine screen fields are referenced once, and the layout references only
`screen.fields` ids, not companion roles. A Mod Host without layout support
(such as `core@fc16662`) rejects the package with `E_SCHEMA`.

Open **Screen**: screen title **Profiles**, empty list `No records yet.`. Row
label is `display-name` or the record id (`r1`, …) when empty. Fields (id /
label): `display-name`/Name, `character-brief`/Personality, `voice-id`/Voice,
`avatar-id`/Avatar, `idle-set`/Idle, `thinking-clip`/Thinking,
`gesture-set`/Gesture, `photo-poses`/Photo poses, `enabled`/Enabled. String and
text fields show `{used} / {max} bytes`.

- **New** seeds the editor from manifest defaults (not saved records or global
  preferences). **Cancel** writes nothing; **Save** creates a record (`r1`, …)
  with non-empty text fields plus `enabled` (required boolean, default false,
  always stored). Clearing a text field on **Edit** omits it (stays unset, not
  reset to defaults/globals). Save/Edit/Select never change the applied
  projection; **Apply** is separate.
- Row actions: **Edit**, **Select** (stores selection, shows **Selected**),
  **Delete** (`Delete {label}?` → **Cancel**/**Confirm delete**).
- **Companion projection**: *"Apply the selected record to the companion, or
  clear the active profile."*; **Not applied**/**Applied**; **Apply** needs a
  selection; **Clear projection** clears the applied profile without deleting
  records. Another mod's ownership prompts *"{owner} owns the active companion
  projection. Replace it?"* → **Confirm takeover**.
- `enabled` is stored but is not a `companion` role; core@fc16662 has no special
  handling of that field id (not found in fc16662) and it does not gate Apply or
  activation.

**Historical note (core@fc16662):** `idle-set`, `gesture-set` and
`photo-poses` are `id-set` fields. The Rust backend (`screen.rs`) supported
`id-set`, but the core@fc16662 frontend rendered no `id-set` control:
`ScreenRecordForm.svelte` implemented boolean, integer, string, enum and text
only, and `ModSettingsForm.svelte` rendered only mod `settings`
(boolean/integer/string/enum). **Idle**, **Gesture** and **Photo poses** showed
labels without inputs; Save omitted them, so the snapshot stored them unset
(`null`). Later Mod Host commits (`e5079d2`, `8b03172`, `22d7a4b`) added the
accessible id-set chip control, so current `core/develop` builds can edit, save
and clear these fields; the old label-only limitation no longer applies.
Host/resolver accept `[]` and id arrays (`[]`/unset contribute no animation or
pose, no warning).

## 4. Manual edge-case tests

### 4.1 Draft create, edit, cancel
1. **New**: Name/Personality/Voice/Avatar/Thinking empty, Enabled unchecked,
   byte hints `0 / 48 bytes`, `0 / 4096 bytes`, …; Idle/Gesture/Photo poses
   empty (current builds expose the id-set chip control; core@fc16662 showed
   labels only). **Cancel**: no record appears. **New**, fill Name
   `Aki`, Personality `Calm and concise`, tick Enabled, **Save**: row `Aki`
   appears (empty Name shows `r1`), **Not applied**.
2. **Edit** `Aki` → Name `Aki Two`, clear Personality, **Save**: row `Aki Two`;
   the cleared field is omitted, not reset to a default/global.

### 4.2 Explicit activation and apply
1. **Select** `Aki Two`: row shows **Selected**, status stays **Not applied**
   (Select/Edit/Save never auto-apply). **Apply**: status **Applied**.
2. **Clear projection**: status **Not applied**, base behavior; record remains.

### 4.3 Eight companion roles including 3D avatar
`1.0.0/mod.json` maps all eight: `name`←`display-name`, `personality`←
`character-brief`, `voice`←`voice-id`, `avatar`←`avatar-id`,
`animations.idle`←`idle-set`, `animations.thinking`←`thinking-clip`,
`animations.gesture`←`gesture-set`, `poses`←`photo-poses`.
1. Save/Select/Apply with `display-name` `Aki`, `character-brief` `Calm and
   concise`, a Voice id from the active TTS provider, and `avatar-id` an existing
   VRM gallery id (e.g. `default-vita`); send a message. Expected: prompt uses
   `Aki`/`Calm and concise`; the profile avatar overlays the gallery model
   without changing gallery selection; matching voice is used. Blank
   `display-name` leaves the projected name unset; blank `character-brief`
   omits the character layer (base rules only).
2. Set `avatar-id` to an unknown id (`no-such-avatar`), Save/Select/Apply and
   open the chat/avatar view: **"The profile avatar is missing. The base model
   stays visible."**; base model remains. Blank Avatar keeps the base model with
   no warning.
3. Animations/poses: exact catalog ids resolve; unavailable ids are dropped with
   **"Some profile animations are unavailable and were skipped."** or **"Some
   profile poses are unavailable and were skipped."** Idle excludes one-shot
   emotes; Gesture uses only LLM-enabled non-idle clips; empty/unset contributes
   nothing, no warning. In builds with the id-set chip control, set or clear
   `idle-set`/`gesture-set`/`photo-poses` through the desktop UI; at
   core@fc16662 they could only be tested unset.

### 4.4 Blank voice vs missing voice (`voice-id`)
1. Leave Voice empty, Save/Select/Apply (TTS enabled/configured), send a
   message: text-only reply, **no warning/hint**; no global voice fallback.
2. Set Voice to an id not in the active provider catalog (`missing-voice`),
   Save/Select/Apply, send a message: text-only reply plus hint **"The profile
   voice is unavailable. Replies will use text only."** at turn start; no
   fallback to the global voice (no TTS options are built, no speech starts).

### 4.5 Empty animation sets `[]` (`idle-set`, `gesture-set`, `photo-poses`)
Expected host/resolver: `[]` is an explicit empty set handled like unset — no
profile idle/gesture/poses, no warning; photo mode stays available with no
profile poses (pose catalog replaced). **Historical UI limitation
(core@fc16662):** core@fc16662 could not enter or clear `id-set` values, so UI
saves omitted them (unset `null`). Later builds with the id-set chip control
can enter and clear them, so the `[]` path is drivable from the desktop UI; the
host/resolver behavior above is unchanged.

### 4.6 Change with a turn in progress (turn boundary)
1. Apply profile A, send a message, wait until the reply streams.
2. While it streams, select record B and click **Apply**: **Pending apply**
   appears; the in-progress reply keeps A (one immutable snapshot at turn
   start). **Clear projection** shows **Pending clear**; newest pending wins.
3. Reply ends: host commits at the last active turn end; status **Applied**;
   next turn uses B. Pending choices live only in host memory.

### 4.7 Restart restores the last applied profile
1. Apply B, wait for **Applied** (not **Pending apply**), exit Modora normally
   (clean shutdown), relaunch the same profile, open **Settings → Mods** →
   **Screen**.
2. Expected: mod still **Active**; **Companion projection** **Applied** using
   B's roles. Restore is revalidated on read/startup and needs the mod active
   with valid package, approval and both capabilities; a queued pending apply is
   never restored.

### 4.8 Deactivation
1. With a profile **Applied** and mod **Active**, click **Mod activation**
   (**Active** → **Inactive**).
2. Expected: the mod's applied snapshot is cleared; card shows **Inactive** and
   *"Activate this mod to open its screen."*; companion returns to base
   behavior. Stored records survive; reactivating shows **Not applied** and
   needs Select/Apply again.

### 4.9 Safe mode
1. Quit and relaunch with `--mod-safe-mode` (also automatic after 2+ unclean
   starts until a clean shutdown).
2. Expected: applied snapshot cleared at open; card shows **Inactive** (requested
   activation preserved); clicking the activation switch answers **"The Mod Host
   is in safe mode. Refresh the list to confirm the current state."**
   (`E_SAFE_MODE`, which also refuses screen/companion mutations); companion
   runs base behavior with no roles and no snapshot warning.
3. Restart without the flag and exit cleanly: Active returns, profile does not
   (snapshot cleared); Select/Apply again.

### 4.10 Restore mismatch
1. Apply a profile, confirm **Applied**, exit Modora.
2. While closed, edit `<app-data>/mods/v1/companion/snapshot.json`:
   `owner.digest` → another 64-char hex value (wrong digest), or corrupt the file
   with invalid JSON. Leave the installed package untouched.
3. Relaunch, open **Settings → Mods** → **Screen**. Expected: **Not applied**
   with **"The saved companion profile could not be restored. Base app behavior
   is active."** for wrong digest (`E_SNAPSHOT_STALE`, snapshot cleared) or
   **"The saved companion profile could not be read. Base app behavior is
   active."** for corrupt JSON (unreadable file left as is). The stale warning
   stays visible until the next explicit change. (Altering
   `<app-data>/mods/v1/packages/modora.profile-manager/1.0.0/mod.json` instead
   marks the mod **Disabled** with the bytes-changed message.)

## Sources (read-only)

The first entry is this repository's `1.0.0` package, which includes the declarative `layout`. The second entry is the layout worktree `feat/mod-host-declarative-layout` at `9f3c300`. The remaining entries are historical `core@fc16662` sources.

- `mods/profile-manager/main/1.0.0/mod.json:1-158` (id, version, fields, labels, defaults, 8 `companion` mappings, `id-set` declarations, 3-tab `layout`); digest matches `mods/profile-manager/main/SHA256SUMS:1`.
- `tasks/mod-host-declarative-layout/src-tauri/src/mod_host/layout.rs`; `manifest.rs` (layout validation); `src/lib/services/mod-host/types.ts`; `src/lib/services/mod-host/layout.ts` — declarative layout contract (read-only worktree at `9f3c300`).
- `core/src/routes/app/settings/mods/+page.svelte:46,253-277,279-315,332-375,381-401`; `core/src/routes/app/settings/developer/+page.svelte:268-278`; `core/src/routes/app/settings/+layout.svelte:25-26`; `core/src/lib/stores/mods-developer-mode.svelte.ts:3-25`; `core/src/lib/db/storage-inventory.ts:14` — gates, labels, activation, nav, storage key.
- `core/src/lib/components/mod-host/ImportDialog.svelte:43-77`; `core/src/lib/components/mod-host/ScreenPanel.svelte:224-289`; `core/src/lib/components/mod-host/ScreenRecordForm.svelte:56-111`; `core/src/lib/components/mod-host/ModSettingsForm.svelte:46-63` — import/preview, screen actions/labels, field types at core@fc16662 (no `id-set` in either form; `ModSettingsForm` renders `settings` only), byte hint. Later commits `e5079d2`, `8b03172`, `22d7a4b` add the id-set chip control.
- `core/src/lib/components/mod-host/CompanionProjectionControls.svelte:25-28,89-122`; `core/messages/en.json:10-24,71-104` — projection UI/statuses/takeover/warnings and exact English texts.
- `core/src/lib/services/mod-host/screens.ts:28-31,50-51,96-111,172-192`; `core/src-tauri/src/mod_host/records.rs:207-275`; `core/src-tauri/src/mod_host/screen.rs:131-147,354-377` — row fallback, cleared-field omission, optional id-set, warning mapping, CRUD, draft defaults, id-set bounds.
- `core/src-tauri/src/mod_host/host.rs:48,556-591,704-755,1082-1225,1234-1285,1326-1395,1455-1469,1828-1900,2180-2206` — safe mode, boundary commit, apply/clear, restore warnings, activation/deactivation, snapshot roles.
- `core/src-tauri/src/lib.rs:21-24,150`; `core/src-tauri/src/mod_host/runtime.rs:1151-1175,1266-1295,1960-1962,6795-6825`; `core/src-tauri/src/mod_host/store.rs:23-24,139-145,373-375` — safe-mode flag, window gates, app-data paths, no-auto-apply test.
- `core/src/lib/services/tts/companion-voice.ts:69-78,113-139,177-190`; `core/src/lib/services/chat/companion-chat.ts:203-234,347-356,522-532,550-554`; `core/src/lib/services/chat/companion-turn-snapshot.ts:25-59`; `core/src/lib/ai/prompt-builder.ts:229-235,378-382` — voice states, turn snapshot/hints/no speech, persona/name/personality layering.
- `core/src/lib/services/animation-projection.ts:26-62,65-100`; `core/src/lib/components/vrm/VrmModel.svelte:276-300`; `core/src/lib/components/photomode/PhotoModeDock.svelte:99-114`; `core/src/lib/services/avatar-projection.ts:27-64`; `core/src/lib/stores/vrm.svelte.ts:36-53,218-228`; `core/src/lib/components/vrm/Scene.svelte:75-98` — asset roles, empty/unset, avatar resolution/base fallback, warnings.
- `core/src/lib/stores/mod-host.svelte.ts:49-69`; `core/src/routes/app/+page.svelte:221`; `core/src/lib/stores/companion-projection.ts:70-85` — companion projection read at mount/restart.
