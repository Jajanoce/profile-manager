// Pure validation, normalization and merge rules for the Profile Manager UI.
// Loadable as a classic browser script (globalThis.ProfileManagerLogic) and as
// a CommonJS module under Node (tests/ui-logic.test.mjs).
(function (root, factory) {
	'use strict';
	var api = factory();
	if (typeof module === 'object' && module !== null && module.exports) {
		module.exports = api;
	}
	root.ProfileManagerLogic = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
	'use strict';

	var STRING_FIELDS = ['display-name', 'character-brief', 'voice-id', 'avatar-id', 'thinking-clip'];
	var ID_SET_FIELDS = ['idle-set', 'gesture-set', 'photo-poses'];
	var FIELD_LABELS = {
		'display-name': 'Name',
		'character-brief': 'Personality',
		'voice-id': 'Voice',
		'avatar-id': 'Avatar',
		'idle-set': 'Idle',
		'thinking-clip': 'Thinking',
		'gesture-set': 'Gesture',
		'photo-poses': 'Photo poses',
		'enabled': 'Enabled',
	};
	var LIMITS = {
		maxRecords: 50,
		'display-name': { kind: 'string', maxBytes: 48 },
		'character-brief': { kind: 'text', maxBytes: 4096 },
		'voice-id': { kind: 'string', maxBytes: 64 },
		'avatar-id': { kind: 'string', maxBytes: 64 },
		'thinking-clip': { kind: 'string', maxBytes: 64 },
		'idle-set': { kind: 'id-set', maxItems: 64, maxItemLength: 32 },
		'gesture-set': { kind: 'id-set', maxItems: 64, maxItemLength: 32 },
		'photo-poses': { kind: 'id-set', maxItems: 64, maxItemLength: 32 },
		'enabled': { kind: 'boolean' },
	};
	var ERROR_MESSAGES = {
		E_TAKEOVER: 'Companion takeover is only available from Mod Host settings.',
		E_OWNER: 'The companion projection is owned by another mod. It can only be changed from Mod Host settings.',
		E_REVISION: 'Another change happened first (revision conflict). Reload the latest data and try again.',
		E_CONFLICT: 'The companion projection belongs to another mod or changed elsewhere. Reload and review before applying.',
		E_RECORD_SELECTION: 'Select the saved profile before applying it to the companion.',
		E_RECORD_MISSING: 'That profile no longer exists. Reload the list.',
		E_RECORD_LIMIT: 'The profile limit was reached or the stored data is too large.',
		E_RECORD_VALUE: 'A field value is outside the allowed limits.',
		E_RECORD_REQUIRED: 'A required field is missing.',
		E_RECORD_FIELD: 'The profile contains an unknown field.',
		E_RECORD_ID: 'The Mod Host could not allocate a new profile id.',
		E_ACTION_UNDECLARED: 'This action is not available for the profiles screen.',
		E_SAFE_MODE: 'The Mod Host is in safe mode. Restart it without safe mode to edit profiles.',
		E_UNAVAILABLE: 'Mod Host is unavailable. Reopen the screen to try again.',
		E_ENVELOPE: 'The request envelope was rejected by the Mod Host.',
		E_METHOD: 'The request method is not supported by the Mod Host.',
		E_PARAMS: 'The request parameters were rejected by the Mod Host.',
		E_INTERNAL: 'The Mod Host reported an internal error.',
		E_PERMISSION: 'This mod is not allowed to change companion profile settings.',
		E_PROFILE_INVALID: 'The profile settings were rejected. Check the companion name, avatar, voice and animations.',
		UNKNOWN: 'The Mod Host rejected the request.',
	};

	var encoder = new TextEncoder();

	function utf8ByteLength(value) {
		return encoder.encode(String(value)).length;
	}

	function idSetErrorMessage(code, bounds) {
		switch (code) {
			case 'empty':
				return 'Enter an ID.';
			case 'too-long':
				return 'IDs must be at most ' + bounds.maxItemLength + ' bytes.';
			case 'invalid-characters':
				return 'IDs may use only letters, digits, ".", "_" and "-".';
			case 'invalid-shape':
				return 'IDs cannot start or end with "." or contain "..".';
			case 'duplicate':
				return 'This ID is already in the list.';
			case 'too-many':
				return 'Up to ' + bounds.maxItems + ' IDs can be added.';
			case 'not-array':
				return 'Expected a list of IDs.';
			default:
				return 'Invalid ID.';
		}
	}

	function idSetItemError(id, bounds) {
		if (typeof id !== 'string' || id === '') return 'empty';
		if (utf8ByteLength(id) > bounds.maxItemLength) return 'too-long';
		if (!/^[A-Za-z0-9._-]+$/.test(id)) return 'invalid-characters';
		if (id.startsWith('.') || id.endsWith('.') || id.includes('..')) return 'invalid-shape';
		return null;
	}

	function validateIdSet(items, bounds) {
		if (!Array.isArray(items)) return { code: 'not-array', message: idSetErrorMessage('not-array', bounds) };
		if (items.length > bounds.maxItems) {
			return { code: 'too-many', message: idSetErrorMessage('too-many', bounds) };
		}
		var seen = new Set();
		for (var index = 0; index < items.length; index += 1) {
			var item = items[index];
			if (typeof item !== 'string') {
				return { code: 'invalid-characters', message: idSetErrorMessage('invalid-characters', bounds) };
			}
			var code = idSetItemError(item, bounds);
			if (code !== null) return { code: code, message: idSetErrorMessage(code, bounds) };
			if (seen.has(item)) return { code: 'duplicate', message: idSetErrorMessage('duplicate', bounds) };
			seen.add(item);
		}
		return null;
	}

	function mergePendingIdSet(items, pending, bounds) {
		var current = Array.isArray(items) ? items.slice() : [];
		if (typeof pending !== 'string' || pending === '') {
			return { items: current, error: null };
		}
		var code = idSetItemError(pending, bounds);
		if (code !== null) {
			return { items: current, error: { code: code, message: idSetErrorMessage(code, bounds) } };
		}
		if (current.includes(pending)) {
			return { items: current, error: { code: 'duplicate', message: idSetErrorMessage('duplicate', bounds) } };
		}
		if (current.length >= bounds.maxItems) {
			return { items: current, error: { code: 'too-many', message: idSetErrorMessage('too-many', bounds) } };
		}
		current.push(pending);
		return { items: current, error: null };
	}

	function toggleIdSetItem(items, id, bounds) {
		var current = Array.isArray(items) ? items.slice() : [];
		var existing = current.indexOf(id);
		if (existing !== -1) {
			current.splice(existing, 1);
			return { items: current, error: null };
		}
		return mergePendingIdSet(current, id, bounds);
	}

	function emptyDraft() {
		return {
			'display-name': '',
			'character-brief': '',
			'voice-id': '',
			'avatar-id': '',
			'idle-set': [],
			'thinking-clip': '',
			'gesture-set': [],
			'photo-poses': [],
			'enabled': false,
		};
	}

	function normalizeDraft(source) {
		var values = source && typeof source === 'object' ? source : {};
		var draft = emptyDraft();
		STRING_FIELDS.forEach(function (fieldId) {
			draft[fieldId] = typeof values[fieldId] === 'string' ? values[fieldId] : '';
		});
		ID_SET_FIELDS.forEach(function (fieldId) {
			var raw = values[fieldId];
			draft[fieldId] = Array.isArray(raw)
				? raw.filter(function (item) { return typeof item === 'string'; })
				: [];
		});
		draft.enabled = values.enabled === true;
		return draft;
	}

	function draftFromRecord(values) {
		return normalizeDraft(values);
	}

	function arraysEqual(left, right) {
		if (left.length !== right.length) return false;
		for (var index = 0; index < left.length; index += 1) {
			if (left[index] !== right[index]) return false;
		}
		return true;
	}

	function draftDirty(draft, pendingIds, baseline) {
		var next = normalizeDraft(draft);
		var base = normalizeDraft(baseline);
		var pending = pendingIds && typeof pendingIds === 'object' ? pendingIds : {};
		for (var i = 0; i < STRING_FIELDS.length; i += 1) {
			var fieldId = STRING_FIELDS[i];
			if (next[fieldId] !== base[fieldId]) return true;
		}
		for (var j = 0; j < ID_SET_FIELDS.length; j += 1) {
			var setId = ID_SET_FIELDS[j];
			if (!arraysEqual(next[setId], base[setId])) return true;
			if (typeof pending[setId] === 'string' && pending[setId] !== '') return true;
		}
		return next.enabled !== base.enabled;
	}

	function validateScalar(fieldId, value, limits) {
		var specification = limits[fieldId];
		if (typeof value !== 'string') return FIELD_LABELS[fieldId] + ' must be text.';
		var bytes = utf8ByteLength(value);
		if (bytes > specification.maxBytes) {
			return FIELD_LABELS[fieldId] + ' is too long (' + bytes + ' / ' + specification.maxBytes + ' bytes).';
		}
		return null;
	}

	function prepareSave(draft, pendingIds, limits) {
		var activeLimits = limits || LIMITS;
		var normalized = normalizeDraft(draft);
		var pending = pendingIds && typeof pendingIds === 'object' ? pendingIds : {};
		var errors = {};
		var mergedSets = {};

		ID_SET_FIELDS.forEach(function (fieldId) {
			var bounds = activeLimits[fieldId];
			var current = normalized[fieldId].slice();
			var rawPending = typeof pending[fieldId] === 'string' ? pending[fieldId] : '';
			if (rawPending === '') {
				mergedSets[fieldId] = current;
				return;
			}
			var merged = mergePendingIdSet(current, rawPending, bounds);
			if (merged.error) {
				errors[fieldId] = merged.error.message;
				mergedSets[fieldId] = current;
			} else {
				mergedSets[fieldId] = merged.items;
			}
		});

		var values = {};
		STRING_FIELDS.forEach(function (fieldId) {
			var raw = normalized[fieldId];
			var message = validateScalar(fieldId, raw, activeLimits);
			if (message) {
				if (!errors[fieldId]) errors[fieldId] = message;
				return;
			}
			if (raw !== '') values[fieldId] = raw;
		});

		if (typeof normalized.enabled !== 'boolean') {
			errors.enabled = 'Enabled must be true or false.';
		} else {
			values.enabled = normalized.enabled;
		}

		ID_SET_FIELDS.forEach(function (fieldId) {
			var bounds = activeLimits[fieldId];
			var items = mergedSets[fieldId];
			var issue = validateIdSet(items, bounds);
			if (issue && !errors[fieldId]) errors[fieldId] = issue.message;
			values[fieldId] = items.slice();
		});

		if (Object.keys(errors).length > 0) {
			return { ok: false, errors: errors, values: null };
		}
		return { ok: true, errors: {}, values: values };
	}

	function mergeCatalogOptions(catalog, currentId) {
		var options = [];
		var seen = new Set();
		if (Array.isArray(catalog)) {
			catalog.forEach(function (entry) {
				if (!entry || typeof entry !== 'object') return;
				if (typeof entry.id !== 'string' || entry.id.length === 0) return;
				if (seen.has(entry.id)) return;
				seen.add(entry.id);
				var option = {
					id: entry.id,
					label: typeof entry.label === 'string' && entry.label.length > 0 ? entry.label : entry.id,
					missing: false,
				};
				if (typeof entry.available === 'boolean') option.available = entry.available;
				options.push(option);
			});
		}
		var current = typeof currentId === 'string' ? currentId : '';
		var fallback = null;
		if (current !== '' && !seen.has(current)) {
			fallback = { id: current, label: current, missing: true };
			options.push(fallback);
		}
		return { options: options, fallback: fallback };
	}

	function voiceCatalogOptions(catalog, currentId) {
		var merged = mergeCatalogOptions(catalog, currentId);
		var emptyOption = { id: '', label: 'Text only (no voice)', missing: false };
		return {
			options: [emptyOption].concat(merged.options),
			fallback: merged.fallback,
		};
	}

	function countIdSetItems(values) {
		var source = values && typeof values === 'object' ? values : {};
		var total = 0;
		ID_SET_FIELDS.forEach(function (fieldId) {
			var items = source[fieldId];
			if (!Array.isArray(items)) return;
			items.forEach(function (item) {
				if (typeof item === 'string') total += 1;
			});
		});
		return total;
	}

	function recordLabel(record) {
		if (!record || typeof record !== 'object') return '';
		var values = record.values && typeof record.values === 'object' ? record.values : {};
		var title = values['display-name'];
		if (typeof title === 'string' && title.length > 0) return title;
		return typeof record.id === 'string' ? record.id : '';
	}

	function recordSearchMatch(record, query) {
		var needle = typeof query === 'string' ? query.trim().toLowerCase() : '';
		if (needle === '') return true;
		var label = recordLabel(record).toLowerCase();
		var id = record && typeof record.id === 'string' ? record.id.toLowerCase() : '';
		return label.includes(needle) || id.includes(needle);
	}

	function companionStatus(view, modId) {
		if (!view || typeof view !== 'object') {
			return { kind: 'free', owner: null, pending: null };
		}
		var owner = typeof view.owner === 'string' && view.owner.length > 0 ? view.owner : null;
		var status = view.status && typeof view.status === 'object' ? view.status : null;
		var pending = status && (status.pending === 'apply' || status.pending === 'clear') ? status.pending : null;
		if (owner !== null && owner !== modId) {
			return { kind: 'other', owner: owner, pending: pending };
		}
		var applied = status && typeof status.applied === 'boolean' ? status.applied : owner === modId;
		if (owner === modId || applied) {
			return { kind: 'applied', owner: owner, pending: pending };
		}
		return { kind: 'free', owner: null, pending: pending };
	}

	function projectRecordRoles(values) {
		var draft = normalizeDraft(values);
		function scalar(value) {
			return value.trim() === '' ? null : value;
		}
		return {
			name: scalar(draft['display-name']),
			personality: scalar(draft['character-brief']),
			voice: scalar(draft['voice-id']),
			avatar: scalar(draft['avatar-id']),
			'animations.idle': draft['idle-set'].slice(),
			'animations.thinking': scalar(draft['thinking-clip']),
			'animations.gesture': draft['gesture-set'].slice(),
			poses: draft['photo-poses'].slice(),
		};
	}

	function recordMatchesAppliedRoles(recordValues, roles) {
		if (!roles || typeof roles !== 'object') return false;
		var projected = projectRecordRoles(recordValues);
		var scalarRoles = ['name', 'personality', 'voice', 'avatar', 'animations.thinking'];
		for (var index = 0; index < scalarRoles.length; index += 1) {
			var role = scalarRoles[index];
			var expected = roles[role] === undefined ? null : roles[role];
			if (expected !== null && typeof expected !== 'string') return false;
			if (projected[role] !== expected) return false;
		}
		var setRoles = ['animations.idle', 'animations.gesture', 'poses'];
		for (var setIndex = 0; setIndex < setRoles.length; setIndex += 1) {
			var setName = setRoles[setIndex];
			var actual = roles[setName];
			if (actual === undefined || actual === null) {
				if (projected[setName].length !== 0) return false;
				continue;
			}
			if (!Array.isArray(actual)) return false;
			if (!arraysEqual(projected[setName], actual.filter(function (item) { return typeof item === 'string'; }))) {
				return false;
			}
		}
		return true;
	}

	function findActiveRecordId(records, view, modId) {
		if (!Array.isArray(records)) return null;
		var status = companionStatus(view, modId);
		if (status.kind !== 'applied' || !view || !view.roles || typeof view.roles !== 'object') return null;
		for (var index = 0; index < records.length; index += 1) {
			var record = records[index];
			if (record && record.values && recordMatchesAppliedRoles(record.values, view.roles)) {
				return record.id;
			}
		}
		return null;
	}

	function describeError(code) {
		if (typeof code === 'string' && Object.prototype.hasOwnProperty.call(ERROR_MESSAGES, code)) {
			return ERROR_MESSAGES[code];
		}
		return ERROR_MESSAGES.UNKNOWN;
	}

	var NEW_RECORD_FIELDS = [
		'companion-name', 'notes', 'personality', 'system-prompt',
		'tts-provider', 'tts-model', 'tts-voice', 'avatar-ref',
		'idle-pool', 'thinking-id', 'enabled-emotes',
	];
	var PROFILE_EDIT_FIELDS = ['display-name'].concat(NEW_RECORD_FIELDS);
	var APPLY_LIMITS = {
		companionName: 255,
		text: 8192,
		id: 2048,
		idlePool: 64,
		enabledEmotes: 64,
	};
	var RECORD_STRING_LIMITS = {
		'display-name': 48,
		'companion-name': 255,
		notes: 2048,
		'tts-provider': 2048,
		'tts-model': 2048,
		'tts-voice': 2048,
		'avatar-ref': 2048,
		'thinking-id': 2048,
		'voice-id': 64,
		'avatar-id': 64,
		'thinking-clip': 64,
	};
	var RECORD_TEXT_LIMITS = {
		personality: 8192,
		'system-prompt': 8192,
		'character-brief': 4096,
	};
	var RECORD_ID_SET_LIMITS = {
		'idle-pool': { maxItems: 64, maxItemLength: 64 },
		'enabled-emotes': { maxItems: 64, maxItemLength: 64 },
		'idle-set': { maxItems: 64, maxItemLength: 32 },
		'gesture-set': { maxItems: 64, maxItemLength: 32 },
		'photo-poses': { maxItems: 64, maxItemLength: 32 },
	};
	var ACTIVE_STORAGE_KEY = 'modora.profile-manager.active-profile';
	var MANUAL_STRIP_MESSAGE = 'Manual change detected in Modora Settings. Your saved profiles were not modified.';
	var CONTROL_EXCEPT_TEXT = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/;
	var CONTROL_CHARS = /[\u0000-\u001F\u007F-\u009F]/;

	function copyStringList(value) {
		if (!Array.isArray(value)) return [];
		return value.filter(function (item) { return typeof item === 'string'; }).slice();
	}

	function stringOrEmpty(value) {
		return typeof value === 'string' ? value : '';
	}

	function hasOwn(object, key) {
		return !!object && Object.prototype.hasOwnProperty.call(object, key);
	}

	function migrateRecordValues(values) {
		var source = values && typeof values === 'object' ? values : {};
		var next = {};
		STRING_FIELDS.forEach(function (fieldId) {
			next[fieldId] = stringOrEmpty(source[fieldId]);
		});
		ID_SET_FIELDS.forEach(function (fieldId) {
			next[fieldId] = copyStringList(source[fieldId]);
		});
		next.enabled = source.enabled === true;
		next['companion-name'] = hasOwn(source, 'companion-name') ? stringOrEmpty(source['companion-name']) : next['display-name'];
		next.notes = hasOwn(source, 'notes') ? stringOrEmpty(source.notes) : '';
		next.personality = hasOwn(source, 'personality') ? stringOrEmpty(source.personality) : next['character-brief'];
		next['system-prompt'] = hasOwn(source, 'system-prompt') ? stringOrEmpty(source['system-prompt']) : '';
		next['tts-provider'] = hasOwn(source, 'tts-provider') ? stringOrEmpty(source['tts-provider']) : '';
		next['tts-model'] = hasOwn(source, 'tts-model') ? stringOrEmpty(source['tts-model']) : '';
		next['tts-voice'] = hasOwn(source, 'tts-voice') ? stringOrEmpty(source['tts-voice']) : next['voice-id'];
		next['avatar-ref'] = hasOwn(source, 'avatar-ref') ? stringOrEmpty(source['avatar-ref']) : next['avatar-id'];
		next['idle-pool'] = hasOwn(source, 'idle-pool') ? copyStringList(source['idle-pool']) : next['idle-set'].slice();
		next['thinking-id'] = hasOwn(source, 'thinking-id') ? stringOrEmpty(source['thinking-id']) : next['thinking-clip'];
		next['enabled-emotes'] = hasOwn(source, 'enabled-emotes') ? copyStringList(source['enabled-emotes']) : next['gesture-set'].slice();
		return next;
	};

	function fitsBytes(value, maxBytes) {
		return typeof value === 'string' && utf8ByteLength(value) <= maxBytes;
	}

	function mirrorScalar(nextValue, previous, maxBytes) {
		if (fitsBytes(nextValue, maxBytes)) return nextValue;
		if (fitsBytes(previous, maxBytes)) return previous;
		return '';
	}

	function mirrorIdSet(items, bounds) {
		var out = [];
		copyStringList(items).forEach(function (item) {
			if (out.length >= bounds.maxItems) return;
			if (idSetItemError(item, bounds) !== null) return;
			if (out.indexOf(item) !== -1) return;
			out.push(item);
		});
		return out;
	}

	function prepareProfileRecord(draft) {
		var source = migrateRecordValues(draft);
		var errors = {};
		Object.keys(RECORD_STRING_LIMITS).forEach(function (fieldId) {
			if (!hasOwn(source, fieldId)) return;
			if (fieldId === 'voice-id' || fieldId === 'avatar-id' || fieldId === 'thinking-clip') return;
			var limit = RECORD_STRING_LIMITS[fieldId];
			if (!fitsBytes(source[fieldId], limit)) {
				errors[fieldId] = fieldId + ' is too long (' + utf8ByteLength(source[fieldId]) + ' / ' + limit + ' bytes).';
			}
		});
		Object.keys(RECORD_TEXT_LIMITS).forEach(function (fieldId) {
			if (fieldId === 'character-brief') return;
			var textLimit = RECORD_TEXT_LIMITS[fieldId];
			if (!fitsBytes(source[fieldId], textLimit)) {
				errors[fieldId] = fieldId + ' is too long (' + utf8ByteLength(source[fieldId]) + ' / ' + textLimit + ' bytes).';
			}
		});
		['idle-pool', 'enabled-emotes'].forEach(function (fieldId) {
			var issue = validateIdSet(source[fieldId], RECORD_ID_SET_LIMITS[fieldId]);
			if (issue) errors[fieldId] = issue.message;
		});
		if (Object.keys(errors).length > 0) return { ok: false, errors: errors, values: null };

		var values = {};
		values['display-name'] = source['display-name'];
		values['companion-name'] = source['companion-name'];
		values.notes = source.notes;
		values.personality = source.personality;
		values['system-prompt'] = source['system-prompt'];
		values['tts-provider'] = source['tts-provider'];
		values['tts-model'] = source['tts-model'];
		values['tts-voice'] = source['tts-voice'];
		values['avatar-ref'] = source['avatar-ref'];
		values['idle-pool'] = source['idle-pool'].slice();
		values['thinking-id'] = source['thinking-id'];
		values['enabled-emotes'] = source['enabled-emotes'].slice();
		values['character-brief'] = mirrorScalar(source.personality, source['character-brief'], RECORD_TEXT_LIMITS['character-brief']);
		values['voice-id'] = mirrorScalar(source['tts-voice'], source['voice-id'], RECORD_STRING_LIMITS['voice-id']);
		values['avatar-id'] = mirrorScalar(source['avatar-ref'], source['avatar-id'], RECORD_STRING_LIMITS['avatar-id']);
		values['idle-set'] = mirrorIdSet(source['idle-pool'], RECORD_ID_SET_LIMITS['idle-set']);
		values['thinking-clip'] = mirrorScalar(source['thinking-id'], source['thinking-clip'], RECORD_STRING_LIMITS['thinking-clip']);
		values['gesture-set'] = mirrorIdSet(source['enabled-emotes'], RECORD_ID_SET_LIMITS['gesture-set']);
		values['photo-poses'] = mirrorIdSet(source['photo-poses'], RECORD_ID_SET_LIMITS['photo-poses']);
		values.enabled = source.enabled === true;
		return { ok: true, errors: {}, values: values };
	}

	function selectProfile(session, recordId) {
		var current = session && typeof session === 'object' ? session : {};
		return {
			selectedId: recordId,
			activeId: current.activeId == null ? null : current.activeId,
			activated: false,
			recordsMutation: null,
			companionClear: false,
		};
	}

	function indexCatalog(catalog) {
		var source = catalog && typeof catalog === 'object' ? catalog : {};
		var animations = source.animations && typeof source.animations === 'object' ? source.animations : {};
		function ids(list) {
			var out = [];
			if (!Array.isArray(list)) return out;
			list.forEach(function (entry) {
				var id = entry && typeof entry === 'object' ? entry.id : entry;
				if (typeof id === 'string' && id.length > 0 && out.indexOf(id) === -1) out.push(id);
			});
			return out;
		}
		return {
			avatarIds: ids(source.avatars),
			ttsProviderIds: ids(source.ttsProviders),
			idleIds: ids(animations.idleCandidates),
			thinkingIds: ids(animations.thinkingOptions),
			emoteIds: ids(animations.emotes),
		};
	}

	function isApplyText(value) {
		return typeof value === 'string' && !CONTROL_EXCEPT_TEXT.test(value);
	}

	function normalizeThinking(value) {
		if (value == null) return null;
		if (typeof value !== 'string') return { error: 'Thinking animation id must be a string or null' };
		var trimmed = value.trim();
		if (CONTROL_CHARS.test(trimmed)) return { error: 'Thinking animation id is invalid' };
		if (trimmed === '' || trimmed.toLowerCase() === 'none') return null;
		if (trimmed.length > APPLY_LIMITS.id) return { error: 'Thinking animation id is too long' };
		return trimmed;
	}

	function normalizeIdList(items, label, max, catalogIds) {
		if (!Array.isArray(items)) return { error: label + ' must be a list' };
		if (items.length > max) return { error: label + ' supports at most 64 items' };
		var out = [];
		var seen = {};
		for (var index = 0; index < items.length; index += 1) {
			var item = items[index];
			if (typeof item !== 'string') return { error: label + ' entries must be strings' };
			var id = item.trim();
			if (id === '') return { error: label + ' entries must not be empty' };
			if (id.length > APPLY_LIMITS.id) return { error: 'Animation id is too long' };
			if (CONTROL_CHARS.test(id)) return { error: 'Invalid animation id: ' + id };
			if (seen[id]) return { error: 'Duplicate animation id: ' + id };
			seen[id] = true;
			if (catalogIds.indexOf(id) === -1) return { error: 'Unknown animation id: ' + id };
			out.push(id);
		}
		return { value: out };
	}

	function buildSettingsApplyPayload(profile, catalog) {
		var input = profile && typeof profile === 'object' ? profile : {};
		var index = indexCatalog(catalog);
		var errors = {};
		var companionName = typeof input.companionName === 'string' ? input.companionName.trim() : '';
		if (companionName === '') errors.companionName = 'Companion name is required';
		else if (companionName.length > APPLY_LIMITS.companionName) errors.companionName = 'Companion name is too long';
		else if (!isApplyText(companionName)) errors.companionName = 'Companion name contains invalid characters';

		var personality = typeof input.personality === 'string' ? input.personality : '';
		if (typeof input.personality !== 'string') errors.personality = 'Personality must be a string';
		else if (personality.length > APPLY_LIMITS.text) errors.personality = 'Personality is too long';
		else if (!isApplyText(personality)) errors.personality = 'Personality contains invalid characters';

		var systemPrompt = typeof input.systemPrompt === 'string' ? input.systemPrompt : '';
		if (typeof input.systemPrompt !== 'string') errors.systemPrompt = 'System prompt must be a string';
		else if (systemPrompt.length > APPLY_LIMITS.text) errors.systemPrompt = 'System prompt is too long';
		else if (!isApplyText(systemPrompt)) errors.systemPrompt = 'System prompt contains invalid characters';

		var avatarId = typeof input.avatarId === 'string' ? input.avatarId.trim() : '';
		if (avatarId === '') errors.avatarId = 'Avatar id is required';
		else if (avatarId.length > APPLY_LIMITS.id) errors.avatarId = 'Avatar id is too long';
		else if (CONTROL_CHARS.test(avatarId)) errors.avatarId = 'Avatar id is invalid';
		else if (index.avatarIds.indexOf(avatarId) === -1) errors.avatarId = 'Unknown avatar id: ' + avatarId;

		var tts = input.tts && typeof input.tts === 'object' ? input.tts : {};
		var providerRaw = typeof tts.providerId === 'string' ? tts.providerId.trim() : '';
		var providerId = providerRaw.toLowerCase() === 'none' ? '' : providerRaw;
		if (providerRaw.length > APPLY_LIMITS.id) errors.providerId = 'TTS provider id is too long';
		else if (CONTROL_CHARS.test(providerRaw)) errors.providerId = 'TTS provider id is invalid';
		else if (providerId !== '' && index.ttsProviderIds.indexOf(providerId) === -1) {
			errors.providerId = 'Unknown TTS provider id: ' + providerRaw;
		}
		var model = typeof tts.model === 'string' ? tts.model.trim() : '';
		var voiceId = typeof tts.voiceId === 'string' ? tts.voiceId.trim() : '';
		if (providerId === '') {
			model = '';
			voiceId = '';
		} else {
			if (model.length > APPLY_LIMITS.id) errors.model = 'TTS model is too long';
			else if (CONTROL_CHARS.test(model)) errors.model = 'TTS model is invalid';
			if (voiceId.length > APPLY_LIMITS.id) errors.voiceId = 'TTS voice id is too long';
			else if (CONTROL_CHARS.test(voiceId)) errors.voiceId = 'TTS voice id is invalid';
		}

		var animations = input.animations && typeof input.animations === 'object' ? input.animations : {};
		var idle = normalizeIdList(animations.idlePool, 'idlePool', APPLY_LIMITS.idlePool, index.idleIds);
		if (idle.error) errors.idlePool = idle.error;
		var emotes = normalizeIdList(animations.enabledEmotes, 'enabledEmotes', APPLY_LIMITS.enabledEmotes, index.emoteIds);
		if (emotes.error) errors.enabledEmotes = emotes.error;
		var thinking = normalizeThinking(animations.thinkingId);
		var thinkingId = null;
		if (thinking && typeof thinking === 'object' && thinking.error) errors.thinkingId = thinking.error;
		else {
			thinkingId = thinking;
			if (thinkingId !== null && index.thinkingIds.indexOf(thinkingId) === -1) {
				errors.thinkingId = 'Unknown animation id: ' + thinkingId;
			}
		}

		if (Object.keys(errors).length > 0) return { ok: false, errors: errors, payload: null };
		return {
			ok: true,
			errors: {},
			payload: {
				companionName: companionName,
				personality: personality,
				systemPrompt: systemPrompt,
				avatarId: avatarId,
				tts: { providerId: providerId, model: model, voiceId: voiceId },
				animations: {
					idlePool: idle.value,
					thinkingId: thinkingId,
					enabledEmotes: emotes.value,
				},
			},
		};
	}

	function profileFromDraft(draft) {
		var values = migrateRecordValues(draft);
		return {
			companionName: values['companion-name'],
			personality: values.personality,
			systemPrompt: values['system-prompt'],
			avatarId: values['avatar-ref'],
			tts: {
				providerId: values['tts-provider'],
				model: values['tts-model'],
				voiceId: values['tts-voice'],
			},
			animations: {
				idlePool: values['idle-pool'].slice(),
				thinkingId: values['thinking-id'],
				enabledEmotes: values['enabled-emotes'].slice(),
			},
		};
	}

	function activateProfile(session, recordId, profile, catalog) {
		var current = session && typeof session === 'object' ? session : {};
		var built = buildSettingsApplyPayload(profile, catalog);
		if (!built.ok) {
			return {
				ok: false,
				errors: built.errors,
				payload: null,
				session: {
					selectedId: current.selectedId == null ? null : current.selectedId,
					activeId: current.activeId == null ? null : current.activeId,
				},
				recordsMutation: null,
				companionClear: false,
			};
		}
		return {
			ok: true,
			errors: {},
			payload: built.payload,
			session: {
				selectedId: current.selectedId == null ? null : current.selectedId,
				activeId: recordId,
			},
			recordsMutation: null,
			companionClear: false,
			standby: false,
			manualStrip: false,
		};
	}

	function deactivateProfile(session) {
		var current = session && typeof session === 'object' ? session : {};
		return {
			selectedId: current.selectedId == null ? null : current.selectedId,
			activeId: null,
			standby: true,
			manualStrip: false,
			recordsMutation: null,
			companionClear: false,
		};
	}

	function applyStandbyChange(session, standby) {
		var current = session && typeof session === 'object' ? session : {};
		var state = standby && typeof standby === 'object' ? standby : {};
		var manual = state.standby === true || state.manualOverride === true;
		return {
			selectedId: current.selectedId == null ? null : current.selectedId,
			activeId: manual ? null : (current.activeId == null ? null : current.activeId),
			manualStrip: manual,
			stripMessage: manual ? MANUAL_STRIP_MESSAGE : '',
			recordsMutation: null,
			companionClear: false,
		};
	}

	function toggleBoundedSet(items, id, options) {
		var opts = options && typeof options === 'object' ? options : {};
		var max = typeof opts.max === 'number' ? opts.max : 64;
		var min = typeof opts.min === 'number' ? opts.min : 0;
		var current = copyStringList(items);
		var existing = current.indexOf(id);
		if (existing !== -1) {
			if (current.length <= min) {
				return { items: current, error: { code: 'keep-one', message: 'Keep at least 1 selected.' } };
			}
			current.splice(existing, 1);
			return { items: current, error: null };
		}
		if (current.length >= max) {
			return { items: current, error: { code: 'too-many', message: 'Up to ' + max + ' items can be selected.' } };
		}
		if (typeof id !== 'string' || id === '') {
			return { items: current, error: { code: 'empty', message: 'Enter an ID.' } };
		}
		current.push(id);
		return { items: current, error: null };
	}

	function readActiveProfileState(storage) {
		try {
			if (!storage || typeof storage.getItem !== 'function') {
				return { available: false, id: null, explicit: null };
			}
			var raw = storage.getItem(ACTIVE_STORAGE_KEY);
			if (raw == null || raw === '') return { available: true, id: null, explicit: null };
			var parsed = JSON.parse(raw);
			if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
				return { available: true, id: null, explicit: null };
			}
			var id = typeof parsed.id === 'string' && parsed.id.length > 0 ? parsed.id : null;
			var explicit = parsed.explicit === 'active' || parsed.explicit === 'standby' ? parsed.explicit : null;
			return { available: true, id: id, explicit: explicit };
		} catch (error) {
			return { available: false, id: null, explicit: null };
		}
	}

	function writeActiveProfileState(storage, state) {
		try {
			if (!storage || typeof storage.setItem !== 'function') return false;
			var explicit = state && (state.explicit === 'active' || state.explicit === 'standby') ? state.explicit : null;
			if (!explicit) {
				if (typeof storage.removeItem === 'function') storage.removeItem(ACTIVE_STORAGE_KEY);
				else storage.setItem(ACTIVE_STORAGE_KEY, '');
				return true;
			}
			var id = explicit === 'active' && state && typeof state.id === 'string' && state.id.length > 0 ? state.id : null;
			storage.setItem(ACTIVE_STORAGE_KEY, JSON.stringify({ id: id, explicit: explicit }));
			return true;
		} catch (error) {
			return false;
		}
	}

	function canonicalSettings(profile) {
		var input = profile && typeof profile === 'object' ? profile : {};
		var tts = input.tts && typeof input.tts === 'object' ? input.tts : {};
		var animations = input.animations && typeof input.animations === 'object' ? input.animations : {};
		var provider = typeof tts.providerId === 'string' ? tts.providerId.trim() : '';
		if (provider.toLowerCase() === 'none') provider = '';
		var model = provider === '' ? '' : (typeof tts.model === 'string' ? tts.model.trim() : '');
		var voiceId = provider === '' ? '' : (typeof tts.voiceId === 'string' ? tts.voiceId.trim() : '');
		var thinking = normalizeThinking(animations.thinkingId);
		var thinkingId = thinking && typeof thinking === 'object' ? null : thinking;
		function sorted(items) {
			return copyStringList(items).map(function (item) { return item.trim(); }).filter(function (item) {
				return item !== '';
			}).sort();
		}
		return {
			companionName: typeof input.companionName === 'string' ? input.companionName.trim() : '',
			personality: typeof input.personality === 'string' ? input.personality : '',
			systemPrompt: typeof input.systemPrompt === 'string' ? input.systemPrompt : '',
			avatarId: typeof input.avatarId === 'string' ? input.avatarId.trim() : '',
			tts: { providerId: provider, model: model, voiceId: voiceId },
			animations: {
				idlePool: sorted(animations.idlePool),
				thinkingId: thinkingId,
				enabledEmotes: sorted(animations.enabledEmotes),
			},
		};
	}

	function settingsEqual(left, right) {
		return JSON.stringify(left) === JSON.stringify(right);
	}

	function findProfileMatchingSettings(records, settings) {
		if (!Array.isArray(records) || !settings || typeof settings !== 'object') return null;
		var target = canonicalSettings(settings);
		var found = null;
		for (var index = 0; index < records.length; index += 1) {
			var record = records[index];
			if (!record || typeof record.id !== 'string') continue;
			var view = canonicalSettings(profileFromDraft(record.values));
			if (!settingsEqual(view, target)) continue;
			if (found !== null) return null;
			found = record.id;
		}
		return found;
	}

	function resolveActiveProfile(options) {
		var opts = options && typeof options === 'object' ? options : {};
		var standby = applyStandbyChange({ selectedId: null, activeId: null }, opts.standby);
		if (standby.manualStrip) {
			return {
				activeId: null,
				manualStrip: true,
				stripMessage: standby.stripMessage,
				recordsMutation: null,
				companionClear: false,
				source: 'host-standby',
			};
		}
		var stored = opts.stored && typeof opts.stored === 'object'
			? opts.stored
			: { available: false, id: null, explicit: null };
		if (stored.available && stored.explicit === 'standby') {
			return { activeId: null, manualStrip: false, recordsMutation: null, companionClear: false, source: 'stored-standby' };
		}
		if (stored.available && stored.explicit === 'active' && typeof stored.id === 'string') {
			var exists = Array.isArray(opts.records) && opts.records.some(function (record) {
				return record && record.id === stored.id;
			});
			if (exists) {
				return { activeId: stored.id, manualStrip: false, recordsMutation: null, companionClear: false, source: 'stored-active' };
			}
		}
		var host = opts.standby && typeof opts.standby === 'object' ? opts.standby : {};
		if (host.active === true) {
			var matched = findProfileMatchingSettings(opts.records, opts.settings);
			if (matched) {
				return { activeId: matched, manualStrip: false, recordsMutation: null, companionClear: false, source: 'settings-match' };
			}
		}
		return { activeId: null, manualStrip: false, recordsMutation: null, companionClear: false, source: 'none' };
	}

	function profileRowMeta(values, providers) {
		var source = values && typeof values === 'object' ? values : {};
		var companion = stringOrEmpty(source['companion-name']).trim();
		if (companion === '') companion = stringOrEmpty(source['display-name']).trim();
		if (companion === '') companion = 'Untitled';
		var providerId = stringOrEmpty(source['tts-provider']).trim();
		var providerLabel = 'Text-only';
		if (providerId !== '' && providerId.toLowerCase() !== 'none' && Array.isArray(providers)) {
			var found = null;
			providers.forEach(function (entry) {
				if (found) return;
				if (entry && entry.id === providerId) found = entry;
			});
			providerLabel = found && typeof found.label === 'string' && found.label.length > 0 ? found.label : providerId;
		}
		return companion + ' \u00B7 ' + providerLabel;
	}

	function profileDirty(draft, baseline) {
		var next = migrateRecordValues(draft);
		var base = migrateRecordValues(baseline);
		for (var index = 0; index < PROFILE_EDIT_FIELDS.length; index += 1) {
			var fieldId = PROFILE_EDIT_FIELDS[index];
			var left = next[fieldId];
			var right = base[fieldId];
			if (Array.isArray(left) || Array.isArray(right)) {
				if (!arraysEqual(copyStringList(left), copyStringList(right))) return true;
			} else if (left !== right) return true;
		}
		return false;
	}

	var PERSONALITY_HINT = 'Saved when you press Save profile.';
	var PREVIEW_UNSUPPORTED_TOOLTIP = 'Preview is not available on this Mod Host.';
	var STANDBY_DEACTIVATE_NOTICE = 'Standby. Current Modora settings were left unchanged.';
	var PREVIEW_ID_PATTERN = /^[a-z0-9_-]{1,64}$/i;
	var MAX_PREVIEW_ID_LENGTH = 255;

	function isSafeRevision(value) {
		return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
	}

	function isUpdatedAt(value) {
		return typeof value === 'number' && Number.isFinite(value) && value >= 0;
	}

	function standbySnapshot(value) {
		if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
		if (typeof value.active !== 'boolean' || typeof value.standby !== 'boolean' || typeof value.manualOverride !== 'boolean') {
			return null;
		}
		if (!isSafeRevision(value.revision) || !isUpdatedAt(value.updatedAt)) return null;
		return {
			active: value.active,
			standby: value.standby,
			manualOverride: value.manualOverride,
			revision: value.revision,
			updatedAt: value.updatedAt,
		};
	}

	function planDeactivate(session) {
		var next = deactivateProfile(session);
		return {
			method: 'settings.setStandby',
			params: { standby: true },
			session: next,
			recordsMutation: null,
			companionClear: false,
			settingsApply: false,
		};
	}

	function acceptSetStandbyResult(session, result) {
		var current = session && typeof session === 'object' ? session : {};
		var state = standbySnapshot(result);
		if (!state) {
			return {
				ok: false,
				code: 'E_INTERNAL',
				clearActive: false,
				activeId: current.activeId == null ? null : current.activeId,
				manualStrip: false,
				localStorageAction: 'none',
				ownRevision: null,
				notice: null,
				standby: null,
				recordsMutation: null,
				companionClear: false,
				settingsApply: false,
			};
		}
		return {
			ok: true,
			clearActive: state.active !== true,
			activeId: state.active === true ? (current.activeId == null ? null : current.activeId) : null,
			manualStrip: false,
			localStorageAction: 'clear',
			ownRevision: state.revision,
			notice: STANDBY_DEACTIVATE_NOTICE,
			standby: state,
			recordsMutation: null,
			companionClear: false,
			settingsApply: false,
		};
	}

	function standbyMethodDecision(error) {
		var code = error && typeof error.code === 'string' ? error.code : 'UNKNOWN';
		if (code === 'E_METHOD') {
			return {
				supported: false,
				fallback: 'session-only',
				clearActive: true,
				manualStrip: false,
				localStorageAction: 'write-standby',
				notice: STANDBY_DEACTIVATE_NOTICE,
				code: code,
				recordsMutation: null,
				companionClear: false,
				settingsApply: false,
			};
		}
		return {
			supported: true,
			fallback: null,
			clearActive: false,
			manualStrip: false,
			localStorageAction: 'none',
			notice: null,
			code: code,
			recordsMutation: null,
			companionClear: false,
			settingsApply: false,
		};
	}

	function reconcileStandby(options) {
		var opts = options && typeof options === 'object' ? options : {};
		var host = standbySnapshot(opts.standby);
		if (opts.hostSupported !== true || host === null) {
			var legacy = resolveActiveProfile(opts);
			return {
				activeId: legacy.activeId == null ? null : legacy.activeId,
				manualStrip: legacy.manualStrip === true,
				stripMessage: legacy.stripMessage || '',
				recordsMutation: null,
				companionClear: false,
				settingsApply: false,
				source: legacy.source || 'none',
				hostAuthoritative: false,
				localStorageAction: 'none',
			};
		}
		if (host.standby === true || host.manualOverride === true) {
			return {
				activeId: null,
				manualStrip: true,
				stripMessage: MANUAL_STRIP_MESSAGE,
				recordsMutation: null,
				companionClear: false,
				settingsApply: false,
				source: 'host-standby',
				hostAuthoritative: true,
				localStorageAction: 'none',
			};
		}
		if (host.active === true) {
			var stored = opts.stored && typeof opts.stored === 'object'
				? opts.stored
				: { available: false, id: null, explicit: null };
			if (stored.available && stored.explicit === 'active' && typeof stored.id === 'string') {
				var onlyStored = Array.isArray(opts.records)
					? opts.records.filter(function (record) { return record && record.id === stored.id; })
					: [];
				if (findProfileMatchingSettings(onlyStored, opts.settings) === stored.id) {
					return {
						activeId: stored.id,
						manualStrip: false,
						stripMessage: '',
						recordsMutation: null,
						companionClear: false,
						settingsApply: false,
						source: 'host-active-stored',
						hostAuthoritative: true,
						localStorageAction: 'none',
					};
				}
			}
			var matched = findProfileMatchingSettings(opts.records, opts.settings);
			return {
				activeId: matched,
				manualStrip: false,
				stripMessage: '',
				recordsMutation: null,
				companionClear: false,
				settingsApply: false,
				source: matched ? 'settings-match' : 'none',
				hostAuthoritative: true,
				localStorageAction: 'none',
			};
		}
		return {
			activeId: null,
			manualStrip: false,
			stripMessage: '',
			recordsMutation: null,
			companionClear: false,
			settingsApply: false,
			source: 'host-inactive',
			hostAuthoritative: true,
			localStorageAction: 'none',
		};
	}

	function classifyStandbySignal(standby, context) {
		var ctx = context && typeof context === 'object' ? context : {};
		var state = standbySnapshot(standby);
		if (!state) {
			return {
				kind: 'ignore',
				activeId: ctx.activeId == null ? null : ctx.activeId,
				manualStrip: false,
				localStorageAction: 'none',
				ownRevision: null,
				recordsMutation: null,
				companionClear: false,
				settingsApply: false,
			};
		}
		var own = ctx.ownRequest === true
			|| (ctx.ownRevision != null && state.revision === ctx.ownRevision && state.standby === true);
		if (own) {
			return {
				kind: 'own-deactivate',
				activeId: state.active === true ? (ctx.activeId == null ? null : ctx.activeId) : null,
				manualStrip: false,
				localStorageAction: 'none',
				ownRevision: state.revision,
				standby: state,
				recordsMutation: null,
				companionClear: false,
				settingsApply: false,
			};
		}
		var applied = applyStandbyChange({
			selectedId: ctx.selectedId == null ? null : ctx.selectedId,
			activeId: ctx.activeId == null ? null : ctx.activeId,
		}, state);
		if (!applied.manualStrip) {
			return {
				kind: 'keep',
				activeId: applied.activeId,
				manualStrip: false,
				localStorageAction: 'none',
				ownRevision: null,
				standby: state,
				recordsMutation: null,
				companionClear: false,
				settingsApply: false,
			};
		}
		return {
			kind: 'external',
			activeId: null,
			manualStrip: true,
			stripMessage: applied.stripMessage,
			localStorageAction: ctx.hostSupported === true ? 'none' : 'write-standby',
			ownRevision: null,
			standby: state,
			recordsMutation: null,
			companionClear: false,
			settingsApply: false,
		};
	}

	function planAnimationPreview(id) {
		if (typeof id !== 'string' || id.length === 0 || id.length > MAX_PREVIEW_ID_LENGTH || CONTROL_CHARS.test(id)) {
			return {
				ok: false,
				code: 'E_PARAMS',
				method: null,
				params: null,
				recordsMutation: null,
				companionClear: false,
				settingsApply: false,
			};
		}
		return {
			ok: true,
			method: 'animations.preview',
			params: { id: id },
			recordsMutation: null,
			companionClear: false,
			settingsApply: false,
		};
	}

	function acceptPreviewResult(result) {
		var id = result && typeof result === 'object' ? result.id : null;
		if (typeof id !== 'string' || !PREVIEW_ID_PATTERN.test(id)) {
			return {
				ok: false,
				id: null,
				navigate: false,
				recordsMutation: null,
				companionClear: false,
				settingsApply: false,
			};
		}
		return {
			ok: true,
			id: id,
			navigate: false,
			recordsMutation: null,
			companionClear: false,
			settingsApply: false,
		};
	}

	function bridgeErrorText(error) {
		if (!error) return describeError('UNKNOWN');
		if (error.code === 'E_TIMEOUT') return 'The Mod Host did not respond in time. Try again.';
		if (error.code === 'E_PROFILE_INVALID' && typeof error.message === 'string' && error.message.length > 0) {
			return error.message;
		}
		var text = describeError(error.code);
		if ((error.code === 'UNKNOWN' || !error.code) && typeof error.message === 'string' && error.message.length > 0) {
			return error.message;
		}
		return text;
	}

	function previewErrorDecision(error) {
		var code = error && typeof error.code === 'string' ? error.code : 'UNKNOWN';
		if (code === 'E_METHOD') {
			return {
				supported: false,
				disable: true,
				tooltip: PREVIEW_UNSUPPORTED_TOOLTIP,
				notice: PREVIEW_UNSUPPORTED_TOOLTIP,
				code: code,
				recordsMutation: null,
				companionClear: false,
				settingsApply: false,
			};
		}
		return {
			supported: true,
			disable: false,
			tooltip: '',
			notice: bridgeErrorText(error),
			code: code,
			recordsMutation: null,
			companionClear: false,
			settingsApply: false,
		};
	}

	return {
		STRING_FIELDS: STRING_FIELDS,
		ID_SET_FIELDS: ID_SET_FIELDS,
		FIELD_LABELS: FIELD_LABELS,
		LIMITS: LIMITS,
		utf8ByteLength: utf8ByteLength,
		idSetErrorMessage: idSetErrorMessage,
		idSetItemError: idSetItemError,
		validateIdSet: validateIdSet,
		mergePendingIdSet: mergePendingIdSet,
		toggleIdSetItem: toggleIdSetItem,
		emptyDraft: emptyDraft,
		normalizeDraft: normalizeDraft,
		draftFromRecord: draftFromRecord,
		draftDirty: draftDirty,
		prepareSave: prepareSave,
		mergeCatalogOptions: mergeCatalogOptions,
		voiceCatalogOptions: voiceCatalogOptions,
		countIdSetItems: countIdSetItems,
		recordLabel: recordLabel,
		recordSearchMatch: recordSearchMatch,
		companionStatus: companionStatus,
		projectRecordRoles: projectRecordRoles,
		recordMatchesAppliedRoles: recordMatchesAppliedRoles,
		findActiveRecordId: findActiveRecordId,
		describeError: describeError,
		NEW_RECORD_FIELDS: NEW_RECORD_FIELDS,
		PROFILE_EDIT_FIELDS: PROFILE_EDIT_FIELDS,
		APPLY_LIMITS: APPLY_LIMITS,
		ACTIVE_STORAGE_KEY: ACTIVE_STORAGE_KEY,
		MANUAL_STRIP_MESSAGE: MANUAL_STRIP_MESSAGE,
		migrateRecordValues: migrateRecordValues,
		prepareProfileRecord: prepareProfileRecord,
		selectProfile: selectProfile,
		buildSettingsApplyPayload: buildSettingsApplyPayload,
		profileFromDraft: profileFromDraft,
		activateProfile: activateProfile,
		deactivateProfile: deactivateProfile,
		applyStandbyChange: applyStandbyChange,
		toggleBoundedSet: toggleBoundedSet,
		readActiveProfileState: readActiveProfileState,
		writeActiveProfileState: writeActiveProfileState,
		resolveActiveProfile: resolveActiveProfile,
		findProfileMatchingSettings: findProfileMatchingSettings,
		profileRowMeta: profileRowMeta,
		profileDirty: profileDirty,
		PERSONALITY_HINT: PERSONALITY_HINT,
		PREVIEW_UNSUPPORTED_TOOLTIP: PREVIEW_UNSUPPORTED_TOOLTIP,
		STANDBY_DEACTIVATE_NOTICE: STANDBY_DEACTIVATE_NOTICE,
		standbySnapshot: standbySnapshot,
		planDeactivate: planDeactivate,
		acceptSetStandbyResult: acceptSetStandbyResult,
		standbyMethodDecision: standbyMethodDecision,
		reconcileStandby: reconcileStandby,
		classifyStandbySignal: classifyStandbySignal,
		planAnimationPreview: planAnimationPreview,
		acceptPreviewResult: acceptPreviewResult,
		bridgeErrorText: bridgeErrorText,
		previewErrorDecision: previewErrorDecision,
	};
});
