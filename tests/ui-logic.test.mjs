import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const logic = require('../1.0.0/ui/logic.js');

const MOD_ID = 'modora.profile-manager';

test('utf8ByteLength counts actual UTF-8 bytes for multi-byte characters', () => {
	assert.equal(logic.utf8ByteLength('abc'), 3);
	assert.equal(logic.utf8ByteLength('é'), 2);
	assert.equal(logic.utf8ByteLength('😀'), 4);
	assert.equal(logic.utf8ByteLength('aé😀'), 7);
});

test('character-brief accepts exactly 4096 UTF-8 bytes and rejects 4097', () => {
	// 'é' is 2 bytes: 2048 chars = 4096 bytes exactly.
	const atLimit = 'é'.repeat(2048);
	assert.equal(logic.utf8ByteLength(atLimit), 4096);
	const draft = { ...logic.emptyDraft(), 'character-brief': atLimit };
	const ok = logic.prepareSave(draft, {});
	assert.equal(ok.ok, true);
	assert.equal(ok.values['character-brief'], atLimit);

	const over = 'é'.repeat(2048) + 'a';
	assert.equal(logic.utf8ByteLength(over), 4097);
	const bad = logic.prepareSave({ ...logic.emptyDraft(), 'character-brief': over }, {});
	assert.equal(bad.ok, false);
	assert.ok(bad.errors['character-brief']);
	assert.equal(bad.values, null);

	// 4-byte emoji boundary: 1024 emoji = 4096 bytes, one more emoji = 4100.
	const emojiAtLimit = '😀'.repeat(1024);
	assert.equal(logic.utf8ByteLength(emojiAtLimit), 4096);
	assert.equal(logic.prepareSave({ ...logic.emptyDraft(), 'character-brief': emojiAtLimit }, {}).ok, true);
	const emojiOver = '😀'.repeat(1025);
	assert.equal(logic.utf8ByteLength(emojiOver), 4100);
	assert.equal(logic.prepareSave({ ...logic.emptyDraft(), 'character-brief': emojiOver }, {}).ok, false);
});

test('display-name and scalar id limits are enforced in UTF-8 bytes', () => {
	const nameAtLimit = 'ñ'.repeat(24); // 48 bytes
	assert.equal(logic.utf8ByteLength(nameAtLimit), 48);
	assert.equal(logic.prepareSave({ ...logic.emptyDraft(), 'display-name': nameAtLimit }, {}).ok, true);
	assert.equal(logic.prepareSave({ ...logic.emptyDraft(), 'display-name': nameAtLimit + 'x' }, {}).ok, false);

	const voiceAtLimit = 'v'.repeat(64);
	assert.equal(logic.prepareSave({ ...logic.emptyDraft(), 'voice-id': voiceAtLimit }, {}).ok, true);
	assert.equal(logic.prepareSave({ ...logic.emptyDraft(), 'voice-id': voiceAtLimit + 'v' }, {}).ok, false);
});

test('id-set item rules mirror the host: characters, shape, bytes, uniqueness', () => {
	const bounds = { maxItems: 64, maxItemLength: 32 };
	for (const valid of ['a', 'A1', 'idle_1', 'vrma-01', 'pose.one', 'a'.repeat(32)]) {
		assert.equal(logic.idSetItemError(valid, bounds), null, valid);
	}
	assert.equal(logic.idSetItemError('', bounds), 'empty');
	assert.equal(logic.idSetItemError('a'.repeat(33), bounds), 'too-long');
	for (const bad of ['a b', 'a/b', 'a\\b', 'a:b', 'a&b', '<x>', 'ñ', 'a\tb', '../a']) {
		assert.equal(logic.idSetItemError(bad, bounds), 'invalid-characters', bad);
	}
	for (const bad of ['.', '..', '.hidden', 'trail.', 'id..x']) {
		assert.equal(logic.idSetItemError(bad, bounds), 'invalid-shape', bad);
	}
});

test('a valid pending id-set ID is merged on save and cleared from pending', () => {
	const draft = { ...logic.emptyDraft(), 'idle-set': ['idle-1'] };
	const result = logic.prepareSave(draft, { 'idle-set': 'idle_2', 'gesture-set': 'wave-1' });
	assert.equal(result.ok, true);
	assert.deepEqual(result.errors, {});
	assert.deepEqual(result.values['idle-set'], ['idle-1', 'idle_2']);
	assert.deepEqual(result.values['gesture-set'], ['wave-1']);
	assert.deepEqual(result.values['photo-poses'], []);
	// The input draft must not be mutated by the save preparation.
	assert.deepEqual(draft['idle-set'], ['idle-1']);
});

test('an invalid pending id-set ID blocks save with a clear validation error', () => {
	const draft = { ...logic.emptyDraft(), 'idle-set': ['idle-1'] };
	for (const pending of ['bad id', '.hidden', 'id..x', 'x'.repeat(33), 'a/b']) {
		const result = logic.prepareSave(draft, { 'idle-set': pending });
		assert.equal(result.ok, false, pending);
		assert.equal(result.values, null);
		assert.ok(result.errors['idle-set'], pending);
		assert.match(result.errors['idle-set'], /ID/);
	}
});

test('id-set limits are 64 for idle, gesture and photo poses', () => {
	for (const fieldId of ['idle-set', 'gesture-set', 'photo-poses']) {
		assert.equal(logic.LIMITS[fieldId].maxItems, 64, fieldId);
	}
});

test('64 id-set items are accepted and the 65th is rejected for each list', () => {
	for (const fieldId of ['idle-set', 'gesture-set', 'photo-poses']) {
		const atLimit = Array.from({ length: 64 }, (_, i) => `${fieldId}-${i}`);
		assert.equal(logic.prepareSave({ ...logic.emptyDraft(), [fieldId]: atLimit }, {}).ok, true, fieldId);
		assert.deepEqual(
			logic.prepareSave({ ...logic.emptyDraft(), [fieldId]: atLimit }, {}).values[fieldId],
			atLimit,
			fieldId,
		);

		const pendingOverflow = logic.prepareSave(
			{ ...logic.emptyDraft(), [fieldId]: atLimit },
			{ [fieldId]: 'overflow' },
		);
		assert.equal(pendingOverflow.ok, false, fieldId);
		assert.equal(pendingOverflow.values, null, fieldId);
		assert.equal(pendingOverflow.errors[fieldId], 'Up to 64 IDs can be added.', fieldId);

		const listOverflow = logic.prepareSave({ ...logic.emptyDraft(), [fieldId]: [...atLimit, 'overflow'] }, {});
		assert.equal(listOverflow.ok, false, fieldId);
		assert.equal(listOverflow.values, null, fieldId);
		assert.equal(listOverflow.errors[fieldId], 'Up to 64 IDs can be added.', fieldId);

		const toggled = logic.toggleIdSetItem(atLimit, 'overflow', logic.LIMITS[fieldId]);
		assert.deepEqual(toggled.items, atLimit, fieldId);
		assert.equal(toggled.error.code, 'too-many', fieldId);
	}
});

test('countIdSetItems is the shared count for sidebar cards and tab 03', () => {
	assert.equal(logic.countIdSetItems(null), 0);
	assert.equal(logic.countIdSetItems({}), 0);
	assert.equal(logic.countIdSetItems({
		'idle-set': ['idle-1', 'idle-2'],
		'gesture-set': ['wave'],
		'photo-poses': ['pose-1', 'pose-2', 'pose-3'],
	}), 6);
	const full = {
		'idle-set': Array.from({ length: 64 }, (_, i) => `idle-${i}`),
		'gesture-set': Array.from({ length: 64 }, (_, i) => `gesture-${i}`),
		'photo-poses': Array.from({ length: 64 }, (_, i) => `pose-${i}`),
	};
	assert.equal(logic.countIdSetItems(full), 192);
	assert.equal(logic.countIdSetItems({
		'idle-set': 'not-a-list',
		'gesture-set': ['ok', 4, null],
		'photo-poses': null,
	}), 1);
});

test('duplicates block save and chip toggle', () => {
	const draft = { ...logic.emptyDraft(), 'idle-set': ['idle-1'] };
	const duplicatePending = logic.prepareSave(draft, { 'idle-set': 'idle-1' });
	assert.equal(duplicatePending.ok, false);
	assert.ok(duplicatePending.errors['idle-set']);
	assert.match(duplicatePending.errors['idle-set'], /already/i);

	const duplicateList = logic.prepareSave({ ...logic.emptyDraft(), 'idle-set': ['a', 'a'] }, {});
	assert.equal(duplicateList.ok, false);
	assert.ok(duplicateList.errors['idle-set']);

	const bounds = { maxItems: 64, maxItemLength: 32 };
	assert.deepEqual(logic.toggleIdSetItem(['a', 'b'], 'b', bounds), { items: ['a'], error: null });
	assert.deepEqual(logic.toggleIdSetItem(['a'], 'c', bounds), { items: ['a', 'c'], error: null });
	const dup = logic.toggleIdSetItem(['a'], 'a', bounds);
	assert.deepEqual(dup, { items: [], error: null });
	const fullList = Array.from({ length: 64 }, (_, i) => `id-${i}`);
	const full = logic.toggleIdSetItem(fullList, 'overflow', bounds);
	assert.deepEqual(full.items, fullList);
	assert.ok(full.error);
});

test('mergeCatalogOptions keeps a saved ID missing from the catalog as a fallback', () => {
	const catalog = [
		{ id: 'v1', label: 'Voice One', category: 'static', available: true },
		{ id: 'v2', label: 'Voice Two', category: 'dynamic', available: false },
	];
	const missing = logic.mergeCatalogOptions(catalog, 'saved-voice');
	assert.equal(missing.options.length, 3);
	assert.deepEqual(missing.options[0], { id: 'v1', label: 'Voice One', available: true, missing: false });
	assert.equal(missing.fallback.id, 'saved-voice');
	assert.equal(missing.fallback.missing, true);
	assert.equal(missing.options[2].id, 'saved-voice');
	assert.equal(missing.options[2].missing, true);

	const present = logic.mergeCatalogOptions(catalog, 'v2');
	assert.equal(present.options.length, 2);
	assert.equal(present.fallback, null);

	const emptyCatalog = logic.mergeCatalogOptions([], 'saved-voice');
	assert.equal(emptyCatalog.options.length, 1);
	assert.equal(emptyCatalog.options[0].id, 'saved-voice');
	assert.equal(emptyCatalog.fallback.id, 'saved-voice');

	const blank = logic.mergeCatalogOptions([], '');
	assert.equal(blank.options.length, 0);
	assert.equal(blank.fallback, null);
});

test('empty voice means text only and saves no voice id', () => {
	const catalog = [{ id: 'v1', label: 'Voice One', available: true }];
	const options = logic.voiceCatalogOptions(catalog, '');
	assert.equal(options.options[0].id, '');
	assert.equal(options.options[0].label, 'Text only (no voice)');
	assert.equal(options.options[0].missing, false);
	assert.equal(options.fallback, null);

	const draft = { ...logic.emptyDraft(), 'voice-id': '' };
	const saved = logic.prepareSave(draft, {});
	assert.equal(saved.ok, true);
	assert.equal(Object.hasOwn(saved.values, 'voice-id'), false);

	const withVoice = logic.prepareSave({ ...logic.emptyDraft(), 'voice-id': 'v1' }, {});
	assert.equal(withVoice.values['voice-id'], 'v1');

	// A saved voice missing from an empty catalog stays editable/selectable.
	const fallbackOptions = logic.voiceCatalogOptions([], 'missing-voice');
	assert.equal(fallbackOptions.options[0].id, '');
	assert.equal(fallbackOptions.options.length, 2);
	assert.equal(fallbackOptions.options[1].id, 'missing-voice');
	assert.equal(fallbackOptions.options[1].missing, true);
});

test('prepareSave omits cleared scalar text, keeps enabled and empty id-sets', () => {
	const saved = logic.prepareSave(logic.emptyDraft(), {});
	assert.equal(saved.ok, true);
	assert.deepEqual(saved.values, {
		'enabled': false,
		'idle-set': [],
		'gesture-set': [],
		'photo-poses': [],
	});
	assert.equal(Object.hasOwn(saved.values, 'display-name'), false);
	assert.equal(Object.hasOwn(saved.values, 'character-brief'), false);
	assert.equal(Object.hasOwn(saved.values, 'thinking-clip'), false);
});

test('draftDirty detects value changes, id-set edits and non-empty pending inputs', () => {
	const baseline = logic.emptyDraft();
	assert.equal(logic.draftDirty(logic.emptyDraft(), {}, baseline), false);
	assert.equal(logic.draftDirty({ ...logic.emptyDraft(), 'display-name': 'Aki' }, {}, baseline), true);
	assert.equal(logic.draftDirty({ ...logic.emptyDraft(), 'idle-set': ['idle-1'] }, {}, baseline), true);
	assert.equal(logic.draftDirty(logic.emptyDraft(), { 'idle-set': 'idle-1' }, baseline), true);
	const record = { id: 'r1', values: { 'display-name': 'Aki', 'idle-set': ['idle-1'], enabled: true } };
	const fromRecord = logic.draftFromRecord(record.values);
	assert.equal(logic.draftDirty(fromRecord, {}, fromRecord), false);
	assert.deepEqual(fromRecord['idle-set'], ['idle-1']);
	assert.equal(fromRecord['enabled'], true);
	assert.equal(fromRecord['voice-id'], '');
});

test('companionStatus distinguishes applied, free and owned by another mod', () => {
	const applied = logic.companionStatus(
		{ owner: MOD_ID, status: { applied: true, pending: null }, roles: { name: 'Aki' }, warnings: [] },
		MOD_ID,
	);
	assert.equal(applied.kind, 'applied');
	assert.equal(applied.owner, MOD_ID);

	const free = logic.companionStatus(
		{ owner: null, status: { applied: false, pending: null }, roles: null, warnings: [] },
		MOD_ID,
	);
	assert.equal(free.kind, 'free');

	const other = logic.companionStatus(
		{ owner: 'other.mod', status: { applied: true, pending: 'apply' }, roles: null, warnings: [] },
		MOD_ID,
	);
	assert.equal(other.kind, 'other');
	assert.equal(other.owner, 'other.mod');
	assert.equal(other.pending, 'apply');
});

test('recordMatchesAppliedRoles identifies the applied record from projected roles', () => {
	const record = {
		'display-name': 'Aki',
		'character-brief': 'Calm',
		'voice-id': '',
		'avatar-id': 'default-vita',
		'idle-set': ['idle-1'],
		'thinking-clip': '',
		'gesture-set': [],
		'photo-poses': ['wave'],
		enabled: true,
	};
	const roles = {
		name: 'Aki',
		personality: 'Calm',
		voice: null,
		avatar: 'default-vita',
		'animations.idle': ['idle-1'],
		'animations.thinking': null,
		'animations.gesture': [],
		poses: ['wave'],
	};
	assert.equal(logic.recordMatchesAppliedRoles(record, roles), true);
	assert.equal(logic.recordMatchesAppliedRoles(record, { ...roles, name: 'Yuki' }), false);
	assert.equal(logic.recordMatchesAppliedRoles(record, null), false);
});

test('error messages are clear for E_TAKEOVER, E_OWNER and revision conflicts', () => {
	assert.match(logic.describeError('E_TAKEOVER'), /Mod Host settings/i);
	assert.match(logic.describeError('E_OWNER'), /another mod/i);
	assert.match(logic.describeError('E_REVISION'), /reload/i);
	assert.match(logic.describeError('E_SAFE_MODE'), /safe mode/i);
	assert.ok(logic.describeError('E_SOMETHING_ELSE').length > 0);
});

function sampleCatalog() {
	return {
		avatars: [
			{ id: 'tsuki', name: 'Tsuki', isCustom: false, previewUrl: null },
			{ id: 'neko', name: 'Custom — Neko', isCustom: true, previewUrl: 'data:image/png;base64,xx' },
		],
		ttsProviders: [
			{
				id: 'fish',
				label: 'Fish Audio',
				configured: true,
				models: [{ id: 'speech-1.6', label: 'speech-1.6' }],
				defaultModel: 'speech-1.6',
			},
		],
		animations: {
			idleCandidates: [
				{ id: 'idle_1', name: 'Idle 1', kind: 'idle', isCustom: false, description: '', enabled: true },
				{ id: 'idle_2', name: 'Idle 2', kind: 'idle', isCustom: false, description: '', enabled: true },
			],
			thinkingOptions: [
				{ id: 'idle_3', name: 'Idle 3', kind: 'idle', isCustom: false, description: '', enabled: true },
			],
			emotes: [
				{ id: 'vrma_01', name: 'Greeting', kind: 'emote', isCustom: false, description: 'Wave', enabled: true },
				{ id: 'wave', name: 'Wave', kind: 'custom', isCustom: true, description: 'Custom', enabled: true },
			],
		},
	};
}

function sampleProfile() {
	return {
		companionName: 'Tsuki',
		personality: 'Cheerful',
		systemPrompt: '',
		avatarId: 'tsuki',
		tts: { providerId: 'fish', model: 'speech-1.6', voiceId: 'abc' },
		animations: { idlePool: ['idle_1'], thinkingId: 'idle_3', enabledEmotes: ['vrma_01'] },
	};
}

function catalogWithIds(idleIds, emoteIds) {
	const catalog = sampleCatalog();
	catalog.animations.idleCandidates = idleIds.map((id) => ({
		id, name: id, kind: 'idle', isCustom: false, description: '', enabled: true,
	}));
	catalog.animations.emotes = emoteIds.map((id) => ({
		id, name: id, kind: 'emote', isCustom: false, description: '', enabled: true,
	}));
	catalog.animations.thinkingOptions = [{ id: 'idle_3', name: 'Idle 3', kind: 'idle', isCustom: false, description: '', enabled: true }];
	return catalog;
}

test('migration maps old fields onto missing new fields and keeps every old field', () => {
	const old = {
		'display-name': 'Tsuki — Daily',
		'character-brief': 'Cheerful',
		'voice-id': 'voice-1',
		'avatar-id': 'avatar-1',
		'idle-set': ['idle-1'],
		'thinking-clip': 'think-1',
		'gesture-set': ['wave'],
		'photo-poses': ['pose-1'],
		enabled: true,
	};
	const migrated = logic.migrateRecordValues(old);
	assert.equal(migrated['companion-name'], 'Tsuki — Daily');
	assert.equal(migrated.notes, '');
	assert.equal(migrated.personality, 'Cheerful');
	assert.equal(migrated['system-prompt'], '');
	assert.equal(migrated['tts-provider'], '');
	assert.equal(migrated['tts-model'], '');
	assert.equal(migrated['tts-voice'], 'voice-1');
	assert.equal(migrated['avatar-ref'], 'avatar-1');
	assert.deepEqual(migrated['idle-pool'], ['idle-1']);
	assert.equal(migrated['thinking-id'], 'think-1');
	assert.deepEqual(migrated['enabled-emotes'], ['wave']);
	assert.equal(migrated['display-name'], 'Tsuki — Daily');
	assert.equal(migrated['character-brief'], 'Cheerful');
	assert.equal(migrated['voice-id'], 'voice-1');
	assert.equal(migrated['avatar-id'], 'avatar-1');
	assert.deepEqual(migrated['idle-set'], ['idle-1']);
	assert.equal(migrated['thinking-clip'], 'think-1');
	assert.deepEqual(migrated['gesture-set'], ['wave']);
	assert.deepEqual(migrated['photo-poses'], ['pose-1']);
	assert.equal(migrated.enabled, true);
	assert.deepEqual(old['idle-set'], ['idle-1']);
	migrated['idle-pool'].push('later');
	assert.deepEqual(old['idle-set'], ['idle-1']);
});

test('migration does not overwrite a present new field, including an empty one', () => {
	const values = {
		'display-name': 'Old name',
		'character-brief': 'Stale brief',
		'voice-id': 'old-voice',
		'avatar-id': 'old-avatar',
		'idle-set': ['old-idle'],
		'thinking-clip': 'old-think',
		'gesture-set': ['old-gesture'],
		'companion-name': '',
		notes: 'Kept notes',
		personality: 'Kept personality',
		'system-prompt': '',
		'tts-provider': 'fish',
		'tts-model': '',
		'tts-voice': '',
		'avatar-ref': 'tsuki',
		'idle-pool': [],
		'thinking-id': '',
		'enabled-emotes': ['vrma_01'],
		'photo-poses': ['pose-9'],
		enabled: false,
	};
	const migrated = logic.migrateRecordValues(values);
	assert.equal(migrated['companion-name'], '');
	assert.equal(migrated.notes, 'Kept notes');
	assert.equal(migrated.personality, 'Kept personality');
	assert.equal(migrated['system-prompt'], '');
	assert.equal(migrated['tts-voice'], '');
	assert.equal(migrated['avatar-ref'], 'tsuki');
	assert.deepEqual(migrated['idle-pool'], []);
	assert.equal(migrated['thinking-id'], '');
	assert.deepEqual(migrated['enabled-emotes'], ['vrma_01']);
	assert.deepEqual(migrated['photo-poses'], ['pose-9']);
	assert.equal(migrated.enabled, false);
	assert.equal(migrated['display-name'], 'Old name');
});

test('prepareProfileRecord writes the new fields and does not drop photo poses or enabled', () => {
	const longPersonality = 'é'.repeat(2049);
	assert.equal(logic.utf8ByteLength(longPersonality), 4098);
	const saved = logic.prepareProfileRecord({
		'display-name': 'Tsuki — Daily',
		'companion-name': 'Tsuki',
		notes: 'Everyday',
		personality: longPersonality,
		'system-prompt': 'You are Tsuki.',
		'tts-provider': 'fish',
		'tts-model': 'speech-1.6',
		'tts-voice': 'voice-1',
		'avatar-ref': 'tsuki',
		'idle-pool': ['idle_1'],
		'thinking-id': 'idle_3',
		'enabled-emotes': ['vrma_01'],
		'character-brief': 'kept brief',
		'voice-id': 'old-voice',
		'avatar-id': 'old-avatar',
		'idle-set': ['old-idle'],
		'thinking-clip': 'old-think',
		'gesture-set': ['old-gesture'],
		'photo-poses': ['pose-1'],
		enabled: true,
	});
	assert.equal(saved.ok, true);
	assert.equal(saved.values.personality, longPersonality);
	assert.equal(saved.values['character-brief'], 'kept brief');
	assert.equal(saved.values['companion-name'], 'Tsuki');
	assert.equal(saved.values.notes, 'Everyday');
	assert.equal(saved.values['system-prompt'], 'You are Tsuki.');
	assert.deepEqual(saved.values['photo-poses'], ['pose-1']);
	assert.equal(saved.values.enabled, true);
	assert.equal(saved.values['display-name'], 'Tsuki — Daily');
	assert.equal(saved.values['voice-id'], 'voice-1');
	assert.deepEqual(saved.values['idle-pool'], ['idle_1']);
	assert.deepEqual(saved.values['enabled-emotes'], ['vrma_01']);
});

test('selecting a profile does not activate it or mutate records', () => {
	const session = { selectedId: 'a', activeId: 'a' };
	const next = logic.selectProfile(session, 'b');
	assert.equal(next.selectedId, 'b');
	assert.equal(next.activeId, 'a');
	assert.equal(next.activated, false);
	assert.equal(next.recordsMutation, null);
	assert.equal(next.companionClear, false);
	assert.equal(session.activeId, 'a');
	assert.equal(session.selectedId, 'a');
});

test('activate builds a settings.apply payload and does not write a record or clear the companion', () => {
	const session = { selectedId: 'a', activeId: null };
	const profile = sampleProfile();
	const result = logic.activateProfile(session, 'b', profile, sampleCatalog());
	assert.equal(result.ok, true);
	assert.equal(result.session.selectedId, 'a');
	assert.equal(result.session.activeId, 'b');
	assert.equal(result.recordsMutation, null);
	assert.equal(result.companionClear, false);
	assert.equal(result.standby, false);
	assert.equal(result.manualStrip, false);
	assert.deepEqual(Object.keys(result.payload).sort(), [
		'animations', 'avatarId', 'companionName', 'personality', 'systemPrompt', 'tts',
	]);
	assert.deepEqual(result.payload, {
		companionName: 'Tsuki',
		personality: 'Cheerful',
		systemPrompt: '',
		avatarId: 'tsuki',
		tts: { providerId: 'fish', model: 'speech-1.6', voiceId: 'abc' },
		animations: { idlePool: ['idle_1'], thinkingId: 'idle_3', enabledEmotes: ['vrma_01'] },
	});
	assert.equal(session.activeId, null);
	assert.deepEqual(profile.animations.idlePool, ['idle_1']);
});

test('settings.apply payload clears text-only TTS and None thinking, and rejects an unknown avatar', () => {
	const none = logic.buildSettingsApplyPayload({
		...sampleProfile(),
		tts: { providerId: ' NONE ', model: 'speech-1.6', voiceId: 'abc' },
		animations: { idlePool: ['idle_1'], thinkingId: 'none', enabledEmotes: [] },
	}, sampleCatalog());
	assert.equal(none.ok, true);
	assert.deepEqual(none.payload.tts, { providerId: '', model: '', voiceId: '' });
	assert.equal(none.payload.animations.thinkingId, null);

	const missing = logic.buildSettingsApplyPayload({
		...sampleProfile(),
		avatarId: 'missing-avatar',
	}, sampleCatalog());
	assert.equal(missing.ok, false);
	assert.equal(missing.payload, null);
	assert.match(missing.errors.avatarId, /missing-avatar/);

	const blankName = sampleProfile();
	blankName.companionName = '   ';
	const rejected = logic.activateProfile({ selectedId: 'a', activeId: null }, 'b', blankName, sampleCatalog());
	assert.equal(rejected.ok, false);
	assert.equal(rejected.payload, null);
	assert.equal(rejected.session.activeId, null);
	assert.equal(rejected.recordsMutation, null);
	assert.equal(rejected.companionClear, false);
	assert.equal(blankName.companionName, '   ');
});

test('deactivate clears the active profile without editing a record or calling companion.clear', () => {
	const session = { selectedId: 'a', activeId: 'a' };
	const result = logic.deactivateProfile(session);
	assert.equal(result.selectedId, 'a');
	assert.equal(result.activeId, null);
	assert.equal(result.standby, true);
	assert.equal(result.manualStrip, false);
	assert.equal(result.recordsMutation, null);
	assert.equal(result.companionClear, false);
	assert.equal(session.activeId, 'a');
});

test('standby.changed clears the active profile on standby or manualOverride and does not touch records', () => {
	const session = { selectedId: 'a', activeId: 'a' };
	for (const standby of [
		{ active: false, standby: true, manualOverride: false, revision: 2, updatedAt: 10 },
		{ active: false, standby: false, manualOverride: true, revision: 3, updatedAt: 11 },
		{ active: false, standby: true, manualOverride: true, revision: 4, updatedAt: 12 },
	]) {
		const cleared = logic.applyStandbyChange(session, standby);
		assert.equal(cleared.activeId, null, JSON.stringify(standby));
		assert.equal(cleared.selectedId, 'a');
		assert.equal(cleared.manualStrip, true);
		assert.equal(cleared.recordsMutation, null);
		assert.equal(cleared.companionClear, false);
		assert.equal(
			cleared.stripMessage,
			'Manual change detected in Modora Settings. Your saved profiles were not modified.',
		);
	}
	const kept = logic.applyStandbyChange(session, {
		active: true, standby: false, manualOverride: false, revision: 1, updatedAt: 1,
	});
	assert.equal(kept.activeId, 'a');
	assert.equal(kept.manualStrip, false);
	assert.equal(kept.recordsMutation, null);
	assert.equal(kept.companionClear, false);
	assert.equal(session.activeId, 'a');
});

test('idle pool and emotes stop at 64 and idle keeps at least one selected', () => {
	const idleIds = Array.from({ length: 65 }, (_, index) => `idle_${index}`);
	const emoteIds = Array.from({ length: 65 }, (_, index) => `emote_${index}`);
	const atIdle = idleIds.slice(0, 64);
	const atEmotes = emoteIds.slice(0, 64);
	const catalog = catalogWithIds(idleIds, emoteIds);
	const accepted = logic.buildSettingsApplyPayload({
		...sampleProfile(),
		animations: { idlePool: atIdle, thinkingId: null, enabledEmotes: atEmotes },
	}, catalog);
	assert.equal(accepted.ok, true);
	assert.equal(accepted.payload.animations.idlePool.length, 64);
	assert.equal(accepted.payload.animations.enabledEmotes.length, 64);

	const idleOverflow = logic.buildSettingsApplyPayload({
		...sampleProfile(),
		animations: { idlePool: idleIds, thinkingId: null, enabledEmotes: [] },
	}, catalog);
	assert.equal(idleOverflow.ok, false);
	assert.equal(idleOverflow.payload, null);
	assert.match(idleOverflow.errors.idlePool, /64/);

	const emoteOverflow = logic.buildSettingsApplyPayload({
		...sampleProfile(),
		animations: { idlePool: ['idle_0'], thinkingId: null, enabledEmotes: emoteIds },
	}, catalog);
	assert.equal(emoteOverflow.ok, false);
	assert.equal(emoteOverflow.payload, null);
	assert.match(emoteOverflow.errors.enabledEmotes, /64/);

	const duplicate = logic.buildSettingsApplyPayload({
		...sampleProfile(),
		animations: { idlePool: ['idle_0', 'idle_0'], thinkingId: null, enabledEmotes: [] },
	}, catalog);
	assert.equal(duplicate.ok, false);
	assert.match(duplicate.errors.idlePool, /Duplicate/);

	const added = logic.toggleBoundedSet(atIdle, 'idle_64', { max: 64, min: 1 });
	assert.deepEqual(added.items, atIdle);
	assert.equal(added.error.code, 'too-many');
	const kept = logic.toggleBoundedSet(['idle_1'], 'idle_1', { max: 64, min: 1 });
	assert.deepEqual(kept.items, ['idle_1']);
	assert.equal(kept.error.code, 'keep-one');
	const cleared = logic.toggleBoundedSet(['vrma_01'], 'vrma_01', { max: 64, min: 0 });
	assert.deepEqual(cleared.items, []);
	assert.equal(cleared.error, null);
	const recordOverflow = logic.prepareProfileRecord({
		'display-name': 'Full',
		'companion-name': 'Full',
		'idle-pool': idleIds,
		'enabled-emotes': [],
		enabled: false,
	});
	assert.equal(recordOverflow.ok, false);
	assert.equal(recordOverflow.values, null);
	assert.match(recordOverflow.errors['idle-pool'], /64/);
});

test('active-profile persistence is guarded storage, and a sandbox failure does not throw', () => {
	const mem = { store: {} };
	const storage = {
		boom: false,
		getItem(key) {
			if (this.boom) throw new Error('opaque sandbox');
			return Object.prototype.hasOwnProperty.call(mem.store, key) ? mem.store[key] : null;
		},
		setItem(key, value) {
			if (this.boom) throw new Error('opaque sandbox');
			mem.store[key] = String(value);
		},
		removeItem(key) {
			if (this.boom) throw new Error('opaque sandbox');
			delete mem.store[key];
		},
	};
	assert.equal(logic.writeActiveProfileState(storage, { id: 'r1', explicit: 'active' }), true);
	assert.deepEqual(logic.readActiveProfileState(storage), { available: true, id: 'r1', explicit: 'active' });
	assert.equal(logic.writeActiveProfileState(storage, { id: null, explicit: 'standby' }), true);
	assert.deepEqual(logic.readActiveProfileState(storage), { available: true, id: null, explicit: 'standby' });
	storage.boom = true;
	assert.deepEqual(logic.readActiveProfileState(storage), { available: false, id: null, explicit: null });
	var before = mem.store[logic.ACTIVE_STORAGE_KEY];
	assert.equal(typeof before, 'string');
	assert.equal(logic.writeActiveProfileState(storage, { id: 'r1', explicit: 'active' }), false);
	assert.equal(mem.store[logic.ACTIVE_STORAGE_KEY], before);
});

test('resolveActiveProfile trusts stored standby, matches settings when storage is unavailable, and never mutates records', () => {
	const values = logic.migrateRecordValues({
		'display-name': 'Tsuki — Daily',
		'companion-name': 'Tsuki',
		personality: 'Cheerful',
		'system-prompt': '',
		'avatar-ref': 'tsuki',
		'tts-provider': 'fish',
		'tts-model': 'speech-1.6',
		'tts-voice': 'abc',
		'idle-pool': ['idle_1'],
		'thinking-id': 'idle_3',
		'enabled-emotes': ['vrma_01'],
		enabled: false,
	});
	const records = [
		{ id: 'a', values },
		{ id: 'b', values: { ...values, 'companion-name': 'Yuki', 'display-name': 'Yuki' } },
	];
	const settings = {
		companionName: 'Tsuki',
		personality: 'Cheerful',
		systemPrompt: '',
		defaultSystemPrompt: 'host default',
		avatarId: 'tsuki',
		tts: { providerId: 'fish', model: 'speech-1.6', voiceId: 'abc' },
		animations: { idlePool: ['idle_1'], thinkingId: 'idle_3', enabledEmotes: ['vrma_01'] },
	};
	const storedStandby = logic.resolveActiveProfile({
		stored: { available: true, id: 'a', explicit: 'standby' },
		records,
		settings,
		standby: { active: true, standby: false, manualOverride: false, revision: 1, updatedAt: 1 },
	});
	assert.equal(storedStandby.activeId, null);

	const emptyStored = logic.resolveActiveProfile({
		stored: { available: true, id: null, explicit: null },
		records,
		settings,
		standby: { active: true, standby: false, manualOverride: false, revision: 1, updatedAt: 1 },
	});
	assert.equal(emptyStored.activeId, 'a');
	assert.equal(emptyStored.recordsMutation, null);
	assert.equal(emptyStored.companionClear, false);
	assert.equal(storedStandby.manualStrip, false);
	assert.equal(storedStandby.recordsMutation, null);
	assert.equal(storedStandby.companionClear, false);

	const matched = logic.resolveActiveProfile({
		stored: { available: false, id: null, explicit: null },
		records,
		settings,
		standby: { active: true, standby: false, manualOverride: false, revision: 1, updatedAt: 1 },
	});
	assert.equal(matched.activeId, 'a');
	assert.equal(matched.manualStrip, false);
	assert.equal(matched.recordsMutation, null);

	const ambiguous = logic.resolveActiveProfile({
		stored: { available: false, id: null, explicit: null },
		records: [{ id: 'a', values }, { id: 'c', values: { ...values } }],
		settings,
		standby: { active: true, standby: false, manualOverride: false, revision: 1, updatedAt: 1 },
	});
	assert.equal(ambiguous.activeId, null);

	const manual = logic.resolveActiveProfile({
		stored: { available: true, id: 'a', explicit: 'active' },
		records,
		settings,
		standby: { active: false, standby: true, manualOverride: true, revision: 4, updatedAt: 9 },
	});
	assert.equal(manual.activeId, null);
	assert.equal(manual.manualStrip, true);
	assert.equal(manual.recordsMutation, null);
	assert.equal(manual.companionClear, false);
	assert.equal(records[0].values['companion-name'], 'Tsuki');
});

function standbyFixture() {
	const values = logic.migrateRecordValues({
		'display-name': 'Tsuki — Daily',
		'companion-name': 'Tsuki',
		personality: 'Cheerful',
		'system-prompt': '',
		'avatar-ref': 'tsuki',
		'tts-provider': 'fish',
		'tts-model': 'speech-1.6',
		'tts-voice': 'abc',
		'idle-pool': ['idle_1'],
		'thinking-id': 'idle_3',
		'enabled-emotes': ['vrma_01'],
		enabled: false,
	});
	return {
		values,
		records: [
			{ id: 'a', values },
			{ id: 'b', values: { ...values, 'companion-name': 'Yuki', 'display-name': 'Yuki' } },
		],
		settings: {
			companionName: 'Tsuki',
			personality: 'Cheerful',
			systemPrompt: '',
			defaultSystemPrompt: 'host default',
			avatarId: 'tsuki',
			tts: { providerId: 'fish', model: 'speech-1.6', voiceId: 'abc' },
			animations: { idlePool: ['idle_1'], thinkingId: 'idle_3', enabledEmotes: ['vrma_01'] },
		},
	};
}

function hostStandby(overrides) {
	return {
		active: false,
		standby: true,
		manualOverride: true,
		revision: 4,
		updatedAt: 20,
		...overrides,
	};
}

test('activateProfile still applies through settings payload and does not request setStandby', () => {
	const profile = sampleProfile();
	const before = JSON.parse(JSON.stringify(profile));
	const result = logic.activateProfile({ selectedId: 'a', activeId: null }, 'a', profile, sampleCatalog());
	assert.equal(result.ok, true);
	assert.equal(result.standby, false);
	assert.equal(result.session.activeId, 'a');
	assert.equal(result.recordsMutation, null);
	assert.equal(result.companionClear, false);
	assert.equal(result.method, undefined);
	assert.equal(result.settingsApply, undefined);
	assert.deepEqual(profile, before);
});

test('settings.setStandby persists a manual Deactivate across reload and retires stale localStorage', () => {
	const fixture = standbyFixture();
	const session = { selectedId: 'a', activeId: 'a' };
	const before = { ...session };
	const planned = logic.planDeactivate(session);
	assert.equal(planned.method, 'settings.setStandby');
	assert.deepEqual(planned.params, { standby: true });
	assert.deepEqual(Object.keys(planned.params), ['standby']);
	assert.equal(planned.session.selectedId, 'a');
	assert.equal(planned.session.activeId, null);
	assert.equal(planned.session.standby, true);
	assert.equal(planned.session.manualStrip, false);
	assert.equal(planned.recordsMutation, null);
	assert.equal(planned.companionClear, false);
	assert.equal(planned.settingsApply, false);
	assert.deepEqual(session, before);
	assert.equal(fixture.records[0].values['companion-name'], 'Tsuki');

	const accepted = logic.acceptSetStandbyResult(session, {
		active: false,
		standby: true,
		manualOverride: true,
		revision: 4,
		updatedAt: 20,
		fingerprint: 'hidden',
	});
	assert.equal(accepted.ok, true);
	assert.equal(accepted.activeId, null);
	assert.equal(accepted.manualStrip, false);
	assert.equal(accepted.localStorageAction, 'clear');
	assert.equal(accepted.ownRevision, 4);
	assert.equal(accepted.notice, 'Standby. Current Modora settings were left unchanged.');
	assert.deepEqual(accepted.standby, {
		active: false,
		standby: true,
		manualOverride: true,
		revision: 4,
		updatedAt: 20,
	});
	assert.equal(accepted.recordsMutation, null);
	assert.equal(accepted.companionClear, false);
	assert.equal(accepted.settingsApply, false);
	assert.equal(session.activeId, 'a');

	const reloaded = logic.reconcileStandby({
		hostSupported: true,
		stored: { available: false, id: null, explicit: null },
		records: fixture.records,
		settings: fixture.settings,
		standby: accepted.standby,
	});
	assert.equal(reloaded.activeId, null);
	assert.equal(reloaded.manualStrip, true);
	assert.equal(reloaded.source, 'host-standby');
	assert.equal(reloaded.hostAuthoritative, true);
	assert.equal(reloaded.localStorageAction, 'none');
	assert.equal(reloaded.recordsMutation, null);
	assert.equal(reloaded.companionClear, false);
	assert.equal(reloaded.settingsApply, false);

	const staleActive = logic.reconcileStandby({
		hostSupported: true,
		stored: { available: true, id: 'a', explicit: 'active' },
		records: fixture.records,
		settings: fixture.settings,
		standby: accepted.standby,
	});
	assert.equal(staleActive.activeId, null);
	assert.equal(staleActive.source, 'host-standby');

	const hostActive = logic.reconcileStandby({
		hostSupported: true,
		stored: { available: true, id: null, explicit: 'standby' },
		records: fixture.records,
		settings: fixture.settings,
		standby: hostStandby({ active: true, standby: false, manualOverride: false, revision: 5, updatedAt: 21 }),
	});
	assert.equal(hostActive.activeId, 'a');
	assert.equal(hostActive.manualStrip, false);
	assert.equal(hostActive.localStorageAction, 'none');
	assert.equal(hostActive.recordsMutation, null);
	assert.equal(hostActive.companionClear, false);
	assert.equal(hostActive.settingsApply, false);
	assert.equal(fixture.records[0].values['companion-name'], 'Tsuki');

	const disambiguated = logic.reconcileStandby({
		hostSupported: true,
		stored: { available: true, id: 'c', explicit: 'active' },
		records: [{ id: 'a', values: fixture.values }, { id: 'c', values: { ...fixture.values } }],
		settings: fixture.settings,
		standby: hostStandby({ active: true, standby: false, manualOverride: false, revision: 2, updatedAt: 2 }),
	});
	assert.equal(disambiguated.activeId, 'c');

	const staleId = logic.reconcileStandby({
		hostSupported: true,
		stored: { available: true, id: 'b', explicit: 'active' },
		records: fixture.records,
		settings: fixture.settings,
		standby: hostStandby({ active: true, standby: false, manualOverride: false, revision: 2, updatedAt: 2 }),
	});
	assert.equal(staleId.activeId, 'a');

	const malformed = logic.acceptSetStandbyResult(session, { standby: true, extra: true });
	assert.equal(malformed.ok, false);
	assert.equal(malformed.clearActive, false);
	assert.equal(malformed.activeId, 'a');
	assert.equal(malformed.localStorageAction, 'none');
	assert.equal(malformed.recordsMutation, null);
	assert.equal(malformed.companionClear, false);
	assert.equal(malformed.settingsApply, false);
});

test('E_METHOD on settings.setStandby falls back to session-only standby and other errors leave the active profile', () => {
	const fixture = standbyFixture();
	const decision = logic.standbyMethodDecision({ code: 'E_METHOD', message: 'Unknown bridge method' });
	assert.equal(decision.supported, false);
	assert.equal(decision.fallback, 'session-only');
	assert.equal(decision.clearActive, true);
	assert.equal(decision.manualStrip, false);
	assert.equal(decision.localStorageAction, 'write-standby');
	assert.equal(decision.notice, 'Standby. Current Modora settings were left unchanged.');
	assert.equal(decision.recordsMutation, null);
	assert.equal(decision.companionClear, false);
	assert.equal(decision.settingsApply, false);

	for (const code of ['E_PARAMS', 'E_PROFILE_INVALID', 'E_PERMISSION', 'E_UNAVAILABLE', 'E_INTERNAL', 'E_TIMEOUT']) {
		const rejected = logic.standbyMethodDecision({ code, message: 'nope' });
		assert.equal(rejected.supported, true, code);
		assert.equal(rejected.fallback, null, code);
		assert.equal(rejected.clearActive, false, code);
		assert.equal(rejected.localStorageAction, 'none', code);
		assert.equal(rejected.recordsMutation, null, code);
		assert.equal(rejected.companionClear, false, code);
		assert.equal(rejected.settingsApply, false, code);
	}

	const stored = { available: true, id: 'a', explicit: 'standby' };
	const standby = hostStandby({ active: true, standby: false, manualOverride: false, revision: 1, updatedAt: 1 });
	const sessionOnly = logic.reconcileStandby({
		hostSupported: false,
		stored,
		records: fixture.records,
		settings: fixture.settings,
		standby,
	});
	const legacy = logic.resolveActiveProfile({
		stored,
		records: fixture.records,
		settings: fixture.settings,
		standby,
	});
	assert.equal(sessionOnly.activeId, null);
	assert.equal(sessionOnly.activeId, legacy.activeId);
	assert.equal(sessionOnly.hostAuthoritative, false);
	assert.equal(sessionOnly.recordsMutation, null);
	assert.equal(sessionOnly.companionClear, false);
	assert.equal(sessionOnly.settingsApply, false);
	assert.equal(fixture.records[0].values['companion-name'], 'Tsuki');

	const own = logic.classifyStandbySignal(hostStandby(), {
		ownRequest: true,
		activeId: 'a',
		hostSupported: true,
	});
	assert.equal(own.kind, 'own-deactivate');
	assert.equal(own.activeId, null);
	assert.equal(own.manualStrip, false);
	assert.equal(own.localStorageAction, 'none');
	assert.equal(own.ownRevision, 4);
	assert.equal(own.recordsMutation, null);
	assert.equal(own.companionClear, false);
	assert.equal(own.settingsApply, false);

	const echo = logic.classifyStandbySignal(hostStandby(), {
		ownRequest: false,
		ownRevision: 4,
		activeId: null,
		hostSupported: true,
	});
	assert.equal(echo.kind, 'own-deactivate');
	assert.equal(echo.manualStrip, false);

	const external = logic.classifyStandbySignal(hostStandby({ revision: 9, updatedAt: 30 }), {
		ownRequest: false,
		ownRevision: 4,
		activeId: 'a',
		hostSupported: true,
	});
	assert.equal(external.kind, 'external');
	assert.equal(external.activeId, null);
	assert.equal(external.manualStrip, true);
	assert.equal(external.localStorageAction, 'none');
	assert.equal(external.stripMessage, logic.MANUAL_STRIP_MESSAGE);
	assert.equal(external.recordsMutation, null);
	assert.equal(external.companionClear, false);
	assert.equal(external.settingsApply, false);

	const externalLegacy = logic.classifyStandbySignal(hostStandby({ revision: 9, updatedAt: 30 }), {
		ownRequest: false,
		activeId: 'a',
		hostSupported: false,
	});
	assert.equal(externalLegacy.kind, 'external');
	assert.equal(externalLegacy.localStorageAction, 'write-standby');

	const keep = logic.classifyStandbySignal(
		hostStandby({ active: true, standby: false, manualOverride: false, revision: 1, updatedAt: 1 }),
		{ ownRequest: false, activeId: 'a', hostSupported: true },
	);
	assert.equal(keep.kind, 'keep');
	assert.equal(keep.manualStrip, false);
	assert.equal(keep.activeId, 'a');
	assert.equal(keep.recordsMutation, null);
	assert.equal(keep.companionClear, false);
	assert.equal(keep.settingsApply, false);
});

test('animations.preview plans a play request and maps success, rejection and E_METHOD', () => {
	const planned = logic.planAnimationPreview('vrma_01');
	assert.equal(planned.ok, true);
	assert.equal(planned.method, 'animations.preview');
	assert.deepEqual(planned.params, { id: 'vrma_01' });
	assert.deepEqual(Object.keys(planned.params), ['id']);
	assert.equal(planned.recordsMutation, null);
	assert.equal(planned.companionClear, false);
	assert.equal(planned.settingsApply, false);

	const accepted = logic.acceptPreviewResult({ id: 'vrma_01', url: 'blob:secret', path: '/secret.vrma' });
	assert.equal(accepted.ok, true);
	assert.equal(accepted.id, 'vrma_01');
	assert.equal(accepted.navigate, false);
	assert.equal(Object.prototype.hasOwnProperty.call(accepted, 'url'), false);
	assert.equal(accepted.recordsMutation, null);
	assert.equal(accepted.companionClear, false);
	assert.equal(accepted.settingsApply, false);

	for (const id of ['', 'bad\nid', 'a'.repeat(256), 1, null]) {
		const rejected = logic.planAnimationPreview(id);
		assert.equal(rejected.ok, false, String(id));
		assert.equal(rejected.method, null, String(id));
		assert.equal(rejected.params, null, String(id));
		assert.equal(rejected.code, 'E_PARAMS', String(id));
		assert.equal(rejected.recordsMutation, null, String(id));
		assert.equal(rejected.companionClear, false, String(id));
		assert.equal(rejected.settingsApply, false, String(id));
	}

	const methodMissing = logic.previewErrorDecision({ code: 'E_METHOD', message: 'Unknown bridge method' });
	assert.equal(methodMissing.supported, false);
	assert.equal(methodMissing.disable, true);
	assert.equal(methodMissing.tooltip, 'Preview is not available on this Mod Host.');
	assert.equal(methodMissing.tooltip, logic.PREVIEW_UNSUPPORTED_TOOLTIP);
	assert.equal(methodMissing.notice, methodMissing.tooltip);
	assert.equal(methodMissing.recordsMutation, null);
	assert.equal(methodMissing.companionClear, false);
	assert.equal(methodMissing.settingsApply, false);

	const cases = [
		['E_PROFILE_INVALID', 'Unknown animation id: ghost', 'Unknown animation id: ghost'],
		['E_PERMISSION', 'Companion profile permission is required', logic.describeError('E_PERMISSION')],
		['E_UNAVAILABLE', 'Mod Host is unavailable', logic.describeError('E_UNAVAILABLE')],
		['E_TIMEOUT', 'The Mod Host did not respond.', 'The Mod Host did not respond in time. Try again.'],
		['E_INTERNAL', 'Bridge request failed', logic.describeError('E_INTERNAL')],
	];
	for (const [code, message, expected] of cases) {
		const decision = logic.previewErrorDecision({ code, message });
		assert.equal(decision.supported, true, code);
		assert.equal(decision.disable, false, code);
		assert.equal(decision.tooltip, '', code);
		assert.equal(decision.notice, expected, code);
		assert.equal(decision.notice, logic.bridgeErrorText({ code, message }), code);
		assert.equal(decision.recordsMutation, null, code);
		assert.equal(decision.companionClear, false, code);
		assert.equal(decision.settingsApply, false, code);
	}

	const malformed = logic.acceptPreviewResult({ id: 'not a library id' });
	assert.equal(malformed.ok, false);
	assert.equal(malformed.navigate, false);
	assert.equal(malformed.recordsMutation, null);
	assert.equal(malformed.settingsApply, false);
	assert.equal(malformed.companionClear, false);
});

test('personality hint says changes are saved with Save profile', () => {
	assert.equal(logic.PERSONALITY_HINT, 'Saved when you press Save profile.');
	assert.equal(logic.PERSONALITY_HINT.includes('leave the field'), false);
});

function cssBlock(css, selector) {
	const start = css.indexOf(selector);
	assert.notEqual(start, -1, selector);
	const open = css.indexOf('{', start);
	assert.notEqual(open, -1, selector);
	let depth = 0;
	for (let i = open; i < css.length; i++) {
		if (css[i] === '{') depth += 1;
		else if (css[i] === '}') {
			depth -= 1;
			if (depth === 0) return css.slice(open + 1, i);
		}
	}
	assert.fail(`unclosed ${selector}`);
}

function cssToken(block, name) {
	const match = block.match(new RegExp(`${name}\\s*:\\s*([^;]+);`));
	assert.ok(match, `${name} missing`);
	return match[1].trim();
}

function cssProp(block, name) {
	const match = block.match(new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;}]+)`));
	assert.ok(match, `${name} missing`);
	return match[1].trim();
}

test('day and night shadows follow the Modora V3 contract', () => {
	const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../1.0.0/ui/styles.css'), 'utf8');
	const root = cssBlock(css, ':root');
	const dark = cssBlock(css, 'html[data-theme="dark"]');

	assert.equal(cssToken(root, '--sh-card'), '5px 5px 0 0 var(--plate), 6px 6px 0 0 var(--seam)');
	assert.equal(cssToken(root, '--sh-btn'), '3px 3px 0 0 var(--plate), 4px 4px 0 0 var(--seam)');
	assert.equal(cssToken(root, '--act-edge'), '#161615');

	assert.equal(cssToken(dark, '--sh-btn'), '3px 3px 0 0 var(--plate)');
	assert.equal(cssToken(dark, '--sh-card'), '5px 5px 0 0 var(--plate)');
	assert.equal(cssToken(dark, '--act-edge'), '#FF5A1F');
	assert.equal(cssToken(dark, '--edge'), '#3C3B36');
	assert.equal(cssToken(dark, '--in-edge'), 'rgba(236,234,228,.16)');
	const darkShadows = [...dark.matchAll(/--sh-[a-z]+\s*:\s*([^;]+);/g)];
	assert.ok(darkShadows.length >= 2);
	for (const shadow of darkShadows) {
		assert.equal(shadow[1].includes('--seam'), false, shadow[0]);
		assert.equal(shadow[1].includes('inset'), false, shadow[0]);
	}

	const primary = css.match(/\.btn-primary\{([^}]+)\}/);
	assert.ok(primary);
	assert.match(primary[1], /border:\s*1px solid var\(--act-edge\)/);
	assert.equal(css.includes('inset 0 1px 0'), false);
	assert.equal(/#fff(?:fff)?|\bwhite\b/i.test(dark), false);

	const thumb = css.match(/\.acard \.thumb\{([^}]+)\}/);
	const thumbImg = css.match(/\.acard \.thumb img\{([^}]+)\}/);
	assert.ok(thumb);
	assert.ok(thumbImg);
	assert.match(thumb[1], /aspect-ratio:\s*1\s*\/\s*1/);
	assert.match(thumbImg[1], /object-fit:\s*cover/);
	assert.match(thumbImg[1], /object-position:\s*center/);
});

function extractedFunction(source, name) {
	const marker = `function ${name}(`;
	const start = source.indexOf(marker);
	assert.notEqual(start, -1, name);
	const open = source.indexOf('{', start);
	assert.notEqual(open, -1, name);
	let depth = 0;
	for (let i = open; i < source.length; i++) {
		if (source[i] === '{') depth += 1;
		else if (source[i] === '}') {
			depth -= 1;
			if (depth === 0) return source.slice(open + 1, i);
		}
	}
	assert.fail(`unclosed ${name}`);
}

test('layout caps content width and uses content-hugging work and sidebar', () => {
	const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../1.0.0/ui/styles.css'), 'utf8');
	const mod = cssBlock(css, '.mod{');
	assert.equal(cssProp(mod, 'max-width'), '1320px');
	assert.equal(cssProp(mod, 'margin-inline'), 'auto');
	assert.equal(cssProp(mod, 'width'), '100%');

	const work = cssBlock(css, '.work{');
	assert.equal(cssProp(work, 'align-items'), 'start');
	assert.match(cssProp(work, 'grid-template-columns'), /minmax\(0,\s*1fr\)/);

	const aside = cssBlock(css, 'aside.panel{');
	assert.equal(cssProp(aside, 'align-self'), 'start');
	assert.equal(cssProp(aside, 'max-height'), '100%');
	assert.equal(cssProp(cssBlock(css, '.plist{'), 'overflow'), 'auto');
});

test('detail canvas uses modular cards, underlined tabs and a sticky action bar', () => {
	const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../1.0.0/ui/styles.css'), 'utf8');
	const detail = cssBlock(css, '#detail{');
	assert.equal(cssProp(detail, 'border'), '0');
	assert.equal(cssProp(detail, 'background'), 'transparent');
	assert.equal(cssProp(detail, 'box-shadow'), 'none');

	const tabs = cssBlock(css, '.tabs{');
	assert.equal(cssProp(tabs, 'border-bottom'), '1px solid var(--hairline)');
	assert.equal(cssProp(tabs, 'background'), 'transparent');

	const two = cssBlock(css, '.two{');
	assert.equal(cssProp(two, 'align-items'), 'start');
	assert.equal(/height\s*:\s*100%/.test(two), false);

	const card = cssBlock(css, '.card{');
	assert.equal(cssProp(card, 'height'), 'auto');
	assert.equal(cssProp(card, 'align-self'), 'start');
	assert.equal(cssProp(card, 'border'), '1px solid var(--edge)');
	assert.equal(cssProp(card, 'box-shadow'), 'var(--sh-card)');

	const foot = cssBlock(css, '.foot{');
	assert.equal(cssProp(foot, 'position'), 'sticky');
	assert.equal(cssProp(foot, 'bottom'), '0');
	assert.equal(['transparent', 'none'].includes(cssProp(foot, 'background')), false);

	const agrid = cssBlock(css, '.agrid{');
	assert.equal(cssProp(agrid, 'grid-template-columns'), 'repeat(auto-fill, minmax(136px, 152px))');

	const stateView = cssBlock(css, '.state-view{');
	assert.equal(cssProp(stateView, 'display'), 'flex');
	assert.equal(cssProp(stateView, 'align-items'), 'center');
	assert.equal(cssProp(stateView, 'justify-content'), 'center');
	assert.equal(cssProp(stateView, 'text-align'), 'center');
	assert.match(cssProp(cssBlock(css, '.dialog-layer{'), 'place-items'), /center/);
});

test('header title stays on one line and tightens below 1100px', () => {
	const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../1.0.0/ui/styles.css'), 'utf8');
	const h1 = cssBlock(css, 'h1{');
	assert.equal(cssProp(h1, 'white-space'), 'nowrap');
	assert.equal(cssProp(cssBlock(css, '.head>div:first-child{'), 'min-width'), '0');

	const half = cssBlock(css, '@media (max-width: 1100px)');
	assert.equal(cssProp(cssBlock(half, '.head{'), 'gap'), '12px');
	assert.equal(cssProp(cssBlock(half, 'h1{'), 'font-size'), '23px');
	assert.equal(cssProp(cssBlock(half, 'h1 .sep{'), 'margin'), '0 6px 0 4px');
	assert.equal(cssProp(cssBlock(half, '.badge{'), 'margin-left'), '10px');
});

test('tabs, body and foot align to the card left edge and clear the card shadow', () => {
	const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../1.0.0/ui/styles.css'), 'utf8');
	assert.equal(cssProp(cssBlock(css, '.tabs{'), 'padding'), '0 8px 0 0');
	assert.equal(cssProp(cssBlock(css, '.body{'), 'padding'), '18px 8px 18px 0');
	assert.equal(cssProp(cssBlock(css, '.foot{'), 'padding'), '10px 8px 12px 0');

	const half = cssBlock(css, '@media (max-width: 1100px)');
	assert.equal(cssProp(cssBlock(half, '.work{'), 'gap'), '18px');

	const small = cssBlock(css, '@media (max-width: 760px)');
	assert.equal(cssProp(cssBlock(small, '.tabs{'), 'padding'), '0 8px 0 0');

	const compact = cssBlock(css, '@media (max-height: 700px)');
	assert.equal(cssProp(cssBlock(compact, '.body{'), 'padding-bottom'), '14px');
	assert.equal(cssProp(cssBlock(compact, '.mod{'), 'padding-bottom'), '14px');
});

test('orange active controls use the 1px act-edge border in Day and Night', () => {
	const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../1.0.0/ui/styles.css'), 'utf8');
	assert.equal(cssProp(cssBlock(css, '.toggle{'), 'border'), '1px solid var(--act-edge)');
	assert.equal(cssProp(cssBlock(css, '.ck.on .box{'), 'border-color'), 'var(--act-edge)');
	assert.equal(cssProp(cssBlock(css, '.sw.off .toggle{'), 'border-color'), 'var(--in-edge)');
});

test('responsive layout uses container query, compact breakpoint and below-760 stacking', () => {
	const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../1.0.0/ui/styles.css'), 'utf8');
	const half = cssBlock(css, '@media (max-width: 1100px)');
	assert.match(half, /\.work\{[^}]*220px/);
	const small = cssBlock(css, '@media (max-width: 760px)');
	assert.match(small, /\.work\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
	const compact = cssBlock(css, '@media (max-height: 700px)');
	assert.match(compact, /\.mod\{[^}]*padding/);
	assert.match(compact, /h1\{[^}]*font-size/);
	const narrow = cssBlock(css, '@container detail (max-width: 720px)');
	assert.match(narrow, /\.two\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
});

test('app.js wraps every numbered section in its own card', () => {
	const app = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../1.0.0/ui/app.js'), 'utf8');
	const cardPattern = /h\('section',\s*\{\s*className:\s*'card'\s*\}\)/g;

	const identity = extractedFunction(app, 'buildIdentity');
	assert.equal((identity.match(cardPattern) || []).length, 3);
	assert.match(identity, /Profile & Identity/);
	assert.match(identity, /Personality/);
	assert.match(identity, /System Prompt/);
	assert.match(identity, /Start from default/);

	const appearance = extractedFunction(app, 'buildAppearance');
	assert.equal((appearance.match(cardPattern) || []).length, 2);
	assert.match(appearance, /Appearance/);
	assert.match(appearance, /Voice \/ TTS/);

	const idle = extractedFunction(app, 'buildIdleColumn');
	assert.equal((idle.match(cardPattern) || []).length, 1);
	assert.match(idle, /Base Behavior/);

	const emote = extractedFunction(app, 'buildEmoteColumn');
	assert.equal((emote.match(cardPattern) || []).length, 1);
	assert.match(emote, /Emotes/);
});
