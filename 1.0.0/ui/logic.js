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
	};
});
