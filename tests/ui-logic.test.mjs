import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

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
