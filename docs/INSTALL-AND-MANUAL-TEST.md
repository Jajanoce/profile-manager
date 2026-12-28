# Install and manual test guide — Profile Manager

Documentation based on the task specification and read-only inspection of the
host reference at `8d3678049bccc198cf7d4253fca5799338c44cba`
(`tasks/mod-host-custom-ui`, branch `feat/mod-host-custom-ui`). **No desktop UI
step here was executed by this repository**: `node --test
tests/ui-logic.test.mjs` exercises the pure UI logic, `tests/package-validate.sh`
is structural and `tests/host-compat-check.sh` is an offline contract harness;
none of them installs, approves, activates, applies a profile or runs the
full UI runtime. Every "Expected" line states code/design/spec behavior, not an
observed result.

Package `1.0.0/mod.json`: schemaVersion 5 `screens`, id
`modora.profile-manager`, version `1.0.0`, host API `1.0.0..1.0.0`,
capabilities `ui.screens` and `companion.profile`, plus the required `ui`
block (`entry: "ui/index.html"` and every file under `1.0.0/ui/**` with
lowercase SHA-256 and exact bytes). Its manifest SHA-256 is the digest recorded
for `1.0.0/mod.json` in `SHA256SUMS`; `SHA256SUMS` covers the manifest and all
UI files. Keep the package bytes and `1.0.0/ui/**` byte-identical to the
approved package; run `sh tests/ui-manifest-sync.sh --check` after edits and
`--write` to regenerate the deterministic `ui.files`/`SHA256SUMS` after an
intentional UI change.

## 1. Prerequisites

- Desktop Modora host build at commit
  `8d3678049bccc198cf7d4253fca5799338c44cba` (v5 manifest parser,
  `modora-mod://` UI protocol, `modora-mod-ui` v1 postMessage bridge).
- Isolated Modora profile; `1.0.0/mod.json`, `1.0.0/ui/**` and `SHA256SUMS`
  unmodified (reformatting changes the manifest digest).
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
   the manifest digest from `SHA256SUMS`. Inspecting changes no state.
4. **Approve and install**. Expected card: `v1.0.0`, kind `screens`, **Inactive**,
   **Source** `local-import`, **Approval** `local`, same digest. Installing
   without approval gives `E_TRUST` (*"Approve this exact package before
   installing or updating it."*).
5. Activate explicitly: click the **Mod activation** switch (**Inactive** →
   **Active**). Before it, the card shows *"Activate this mod to open its
   screen."*; after it, for this v5 package with `ui.entry`, the **Open Screen
   →** button appears. Clicking it opens the mod UI route with the package's
   iframe (`sandbox="allow-scripts"`) served read-only by `modora-mod://` under
   the strict CSP. Activating alone does not create or apply a profile.

## 3. Own UI and host protocol

The UI is served from `1.0.0/ui/**` through the host's read-only v5 protocol
(`modora-mod://localhost/<mod_id>/<version>/<ui-relative-path>` or the Windows
form `http://modora-mod.localhost/...`). Every response carries the strict CSP:
`default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'`.
The UI must not use inline scripts, `eval`, `fetch`, XHR or external network
resources; all JS and CSS belong in files under `1.0.0/ui/` listed in
`ui.files`.

The iframe uses the `modora-mod-ui` v1 postMessage bridge. The screen
calls `records.load`, `records.create`, `records.edit`, `records.delete`,
`records.select`, `settings.get`, `settings.catalog`, `settings.apply`,
`settings.standby`, `settings.setStandby`, `animations.preview`, `theme.get`
and `ui.reload`. It listens for `theme.changed`, `settings.changed` and
`standby.changed`. Record writes carry `expectedRevision`. `settings.apply`
params are the profile object itself, not a wrapper. `settings.setStandby`
params are exactly `{ standby: boolean }`. `animations.preview` params are
exactly `{ id: string }`. The screen does not call `companion.clear` for
Deactivate and does not call `companion.apply`.

Expected UI (approved SEÑAL / V3 screen; the host already draws the top bar,
so the mod does not repeat it):

- Heading `Profile Manager · <selected profile>`, Active badge or
  `Standby — No active profile`, subtitle, and header actions with **Reload**
  immediately left of **Deactivate** (selected profile is the active one) or
  **Activate <Profile>** (otherwise). No "Mod screen · Profiles" eyebrow and no
  summary block above the sidebar footer.
- Left list: `Profiles (N)`, **+ New**, search, rows (`name`, meta
  `companion · TTS provider`, Active on the active profile / Selected in
  standby), footer `N profiles` / `50 max`. A row click only selects. It does
  not activate.
- Tabs **01 Identity & Prompts**, **02 Appearance & Voice**, **03 Animations**.
  Identity: profile name, companion name, notes, personality, system prompt
  with **Start from default**. Appearance: avatar grid from `settings.catalog`
  (`previewUrl` thumbnail, silhouette on null or image error, VRM/Custom tag,
  orange border and check on the selected avatar; no raw avatar id field) and
  TTS provider / model / voice. Animations: idle checkboxes (at most 64, keep
  at least one checked), thinking dropdown, emote ON/OFF toggles (at most 64).
  No manual Add box and no chip list.
- **Save profile** writes the record only. Personality help reads "Saved when
  you press Save profile." **Activate** calls `settings.apply` with that saved
  profile's six blocks; the host clears standby on apply. **Deactivate** calls
  `settings.setStandby` with `{ standby: true }`, shows Standby, and does not
  create, edit or delete a profile or call `settings.apply` / `companion.clear`.
  Reload keeps that Standby because the host persists it. An older host that
  answers `E_METHOD` falls back to the session-only `localStorage` attempt,
  which the sandboxed iframe rejects, so Deactivate may not survive Reload
  there.
- **Play** on an emote calls `animations.preview` with that emote's `{ id }`.
  The host plays it and navigates to the companion view. A rejection shows a
  dismissible notice and does not navigate from this screen. `E_METHOD`
  disables Play and sets the tooltip "Preview is not available on this Mod Host."
- When the host reports `standby` or `manualOverride`, the active state clears
  and the info strip reads "Manual change detected in Modora Settings. Your
  saved profiles were not modified." This screen's own Deactivate echo does
  not show that strip; a later Reload of a persisted host standby does, because
  the host state does not distinguish this screen's Deactivate from a Settings
  edit.
- Theme: `theme.get` plus `theme.changed`. Light and dark both use the SEÑAL
  tokens, with the prototype fallbacks when a host token is missing.

Host-level screen data: screen id `profiles`, maxRecords 50. The original nine
fields and their empty defaults remain, including `enabled`. Eleven optional
fields were added with empty defaults: `companion-name` (string 255), `notes`
(string 2048), `personality` (text 8192), `system-prompt` (text 8192),
`tts-provider` / `tts-model` / `tts-voice` / `avatar-ref` / `thinking-id`
(string 2048), `idle-pool` and `enabled-emotes` (id-set 64/64). Companion role
mappings are unchanged. Active-profile id is not a field. On a host that
returns `settings.standby`, that host state is the source of truth and the old
`localStorage` key is cleared after a successful `settings.setStandby`. The
sandboxed `localStorage` attempt remains only the `E_METHOD` fallback; see the
README.

The manual cases in §4 below were written for the earlier companion-projection
screen (`companion.apply` / `companion.clear`, catalog.voices chips). They are
historical host-projection notes, not the M1 screen's Activate/Deactivate
path. This repository still does not install or run that UI.

## 4. Manual edge-case tests

### 4.1 Draft create, edit, cancel

1. Open **Open Screen →** for the active mod, then **+ New profile**: General
   fields empty, Enabled unchecked, byte counter `0 / 4096 bytes`. **Cancel**:
   no record appears.
2. **+ New profile**, fill Name `Aki`, Personality `Calm and concise`, tick
   Enabled, **Save**: the profile appears in the left list and is selectable;
   the companion status is still not applied/free unless applied explicitly.
3. Open that profile, rename it to `Aki Two`, clear Personality, **Save**: the
   left list updates to `Aki Two`.

### 4.2 Companion projection and ownership

1. Select `Aki Two`, click **Apply to companion**: status shows applied; the
   left row can show **Active on companion**.
2. **Clear projection**: status shows free/not applied; the record remains.
3. If another mod owns the active projection, the status shows it belongs to
   another mod. **companion.clear** must surface `E_OWNER` (the bridge refuses
   to clear another owner's projection); takeover is only available from Mod
   Host **Settings**, and `companion.apply` with takeover from this UI answers
   `E_TAKEOVER`.

### 4.3 Eight companion roles including 3D avatar

`1.0.0/mod.json` maps all eight: `name`←`display-name`, `personality`←
`character-brief`, `voice`←`voice-id`, `avatar`←`avatar-id`,
`animations.idle`←`idle-set`, `animations.thinking`←`thinking-clip`,
`animations.gesture`←`gesture-set`, `poses`←`photo-poses`.

1. Save/Select/Apply with `display-name` `Aki`, `character-brief` `Calm and
   concise`, a Voice id from `catalog.voices`, and `avatar-id` an existing VRM
   gallery id from `catalog.avatars`; send a message. Expected: prompt uses
   `Aki`/`Calm and concise`; profile avatar overlays the gallery model without
   changing gallery selection; matching voice is used. Blank `display-name`
   leaves projected name unset; blank `character-brief` omits the character
   layer (base rules only).
2. Set `avatar-id` to an unknown id (`no-such-avatar`), Save/Select/Apply, open
   the chat/avatar view: **"The profile avatar is missing. The base model stays
   visible."**; base model remains. Blank Avatar keeps base model with no
   warning.
3. Animations/poses: exact catalog ids resolve; unavailable ids are dropped with
   **"Some profile animations are unavailable and were skipped."** or **"Some
   profile poses are unavailable and were skipped."** Idle excludes one-shot
   emotes; Gesture uses only LLM-enabled non-idle clips; empty/unset contributes
   nothing, no warning.

### 4.4 Blank voice vs missing voice (`voice-id`)

1. Leave Voice empty (select the empty/text-only option), Save/Select/Apply
   (TTS enabled/configured), send a message: text-only reply, **no
   warning/hint**; no global voice fallback.
2. Set Voice to an id not in the active provider catalog (`missing-voice`),
   Save/Select/Apply, send a message: text-only reply plus hint **"The profile
   voice is unavailable. Replies will use text only."** at turn start; no
   fallback to the global voice (no TTS options are built, no speech starts).
3. If a saved Voice or Avatar ID is absent from its catalog (or the catalog is
   empty), the UI keeps an editable fallback containing that ID instead of
   losing it.

### 4.5 Empty animation and pose sets (`idle-set`, `gesture-set`, `photo-poses`)

1. In **Animations & Poses**, add catalog items or valid manual IDs to each
   `id-set` field; remove them with the chip controls. Try a quick filter in
   each field. Each list accepts up to 64 items; its counter shows `N / 64
   items` and adding a 65th item is rejected with a validation error.
2. Type a valid manual ID in a field and click **Save** without pressing add:
   the ID is included automatically. Type an invalid ID and click **Save**:
   saving is blocked with a clear validation error and the stored record is
   unchanged.
3. Save/apply explicit empty sets or unset sets: host/resolver treats `[]`
   like unset for projection (no profile idle/gesture/poses, no warning); photo
   mode stays available with no profile poses (pose catalog replaced). Empty
   and unset contribute nothing.

### 4.6 Change with a turn in progress (turn boundary)

1. Apply profile A, send a message, wait until the reply streams.
2. While it streams, select record B and click **Apply to companion**: the
   host reports pending apply; the in-progress reply keeps A (one immutable
   snapshot at turn start). **Clear projection** shows pending clear; newest
   pending wins.
3. Reply ends: host commits at the last active turn end; status shows applied;
   next turn uses B. Pending choices live only in host memory.

### 4.7 Restart restores the last applied profile

1. Apply B, wait for applied status (not pending), exit Modora normally (clean
   shutdown), relaunch the same profile, open the mod UI.
2. Expected: mod still **Active**; companion projection shows applied using
   B's roles. Restore is revalidated on read/startup and needs the mod active
   with valid package, approval and both capabilities; a queued pending apply
   is never restored.

### 4.8 Deactivation

1. With a profile applied and mod **Active**, click **Mod activation**
   (**Active** → **Inactive**).
2. Expected: the mod's applied snapshot is cleared; card shows **Inactive** and
   *"Activate this mod to open its screen."*; companion returns to base
   behavior. Stored records survive; reactivating shows not applied and needs
   Select/Apply again.

### 4.9 Safe mode

1. Quit and relaunch with `--mod-safe-mode` (also automatic after 2+ unclean
   starts until a clean shutdown).
2. Expected: applied snapshot cleared at open; card shows **Inactive**
   (requested activation preserved); clicking the activation switch answers
   **"The Mod Host is in safe mode. Refresh the list to confirm the current
   state."** (`E_SAFE_MODE`, which also refuses screen/companion mutations);
   companion runs base behavior with no roles and no snapshot warning.
3. Restart without the flag and exit cleanly: Active returns, profile does not
   (snapshot cleared); Select/Apply again.

### 4.10 Restore mismatch

1. Apply a profile, confirm applied, exit Modora.
2. While closed, edit `<app-data>/mods/v1/companion/snapshot.json`:
   `owner.digest` → another 64-char hex value (wrong digest), or corrupt the file
   with invalid JSON. Leave the installed package untouched.
3. Relaunch, open the mod UI. Expected: not applied with **"The saved companion
   profile could not be restored. Base app behavior is active."** for wrong
   digest (`E_SNAPSHOT_STALE`, snapshot cleared) or **"The saved companion
   profile could not be read. Base app behavior is active."** for corrupt JSON
   (unreadable file left as is). The stale warning stays visible until the next
   explicit change. (Altering
   `<app-data>/mods/v1/packages/modora.profile-manager/1.0.0/mod.json` instead
   marks the mod **Disabled** with the bytes-changed message.)

## Sources (host@8d36780, read-only)

- `src-tauri/src/mod_host/manifest.rs` — v5 manifest parser, `UiSpec`/`UiFile`
  validation (entry `.html` under `ui/`, allowed lowercase extensions, sorted
  unique files, lowercase SHA-256 hex, exact bytes, 64 files, 2 MiB/file, 8 MiB
  total, 492-key budget).
- `src-tauri/src/mod_host/import.rs` — `Candidate::read` and
  `verify_ui_bundle` (declared file lengths/digests, no symlinks, no undeclared
  files/directories under `ui/`).
- `src-tauri/src/mod_host/ui_protocol.rs` — read-only `modora-mod` protocol,
  URL mapping, strict CSP and response headers.
- `src/lib/services/mod-host/ui-bridge.ts`,
  `src/lib/services/mod-host/ui-bridge-deps.ts`,
  `animation-preview.ts`, `profile-standby.ts` and
  `profile-settings-service.ts` — `modora-mod-ui` v1 methods, including
  `settings.setStandby` and `animations.preview`, theme/catalog wiring,
  `theme.changed`, `standby.changed`, `E_TAKEOVER`/`E_OWNER` and revision
  checks.
- `src/routes/app/settings/mods/+page.svelte`,
  `src/routes/app/settings/mods/screen-entry.ts`,
  `src/routes/app/settings/mods/[id]/+page.svelte` — **Open Screen →** route
  and sandboxed iframe with Back/Reload bar.
- `messages/en.json` — exact host error/status/warning texts.
- `src-tauri/src/mod_host/host.rs`, `records.rs`, `screen.rs`, `companion.rs`,
  `runtime.rs`, `store.rs` — safe mode, record/selection CRUD, companion
  apply/clear, restore warnings, activation/deactivation, snapshot roles.
- `src/lib/services/tts/companion-voice.ts`,
  `src/lib/services/chat/companion-chat.ts`,
  `src/lib/services/chat/companion-turn-snapshot.ts`,
  `src/lib/ai/prompt-builder.ts`,
  `src/lib/services/animation-projection.ts`,
  `src/lib/services/avatar-projection.ts` — voice/animation/avatar/pose
  projection and warnings.
