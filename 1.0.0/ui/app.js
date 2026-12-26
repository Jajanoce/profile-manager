// Profile Manager custom UI client for the modora-mod-ui v1 postMessage bridge.
// Plain browser JavaScript: no frameworks, no network, no inline handlers.
(function () {
	'use strict';

	var logic = window.ProfileManagerLogic;
	if (!logic) return;

	var MOD_ID = 'modora.profile-manager';
	var SCREEN_ID = 'profiles';
	var PROTOCOL = 'modora-mod-ui';
	var VERSION = 1;
	var REQUEST_TIMEOUT_MS = 15000;
	var MAX_RECORD_LIMIT = logic.LIMITS.maxRecords;

	var THEME_TOKENS = [
		'--l0', '--l1', '--l2', '--l3', '--l4',
		'--ink', '--ink-2', '--ink-3',
		'--edge', '--in-edge', '--hairline', '--plate', '--seam',
		'--color-signal', '--color-signal-text', '--color-on-signal',
		'--color-focus', '--ok', '--ok-text', '--danger', '--danger-edge', '--on-danger'
	];

	var TABS = [
		{ id: 'general', label: 'General' },
		{ id: 'voice-avatar', label: 'Voice & Avatar' },
		{ id: 'animations-poses', label: 'Animations & Poses' }
	];

	var FIELD_TABS = {
		'display-name': 'general',
		'character-brief': 'general',
		'enabled': 'general',
		'voice-id': 'voice-avatar',
		'avatar-id': 'voice-avatar',
		'thinking-clip': 'animations-poses',
		'idle-set': 'animations-poses',
		'gesture-set': 'animations-poses',
		'photo-poses': 'animations-poses'
	};

	var ALL_FIELD_IDS = [
		'display-name', 'character-brief', 'voice-id', 'avatar-id',
		'idle-set', 'thinking-clip', 'gesture-set', 'photo-poses', 'enabled'
	];

	var state = {
		loading: true,
		loadError: null,
		screen: null,
		records: [],
		selection: null,
		revision: 0,
		problem: null,
		editingMode: 'none',
		editingId: null,
		draft: logic.emptyDraft(),
		baseline: logic.emptyDraft(),
		pendingIds: { 'idle-set': '', 'gesture-set': '', 'photo-poses': '' },
		errors: {},
		activeTab: 'general',
		filters: { 'idle-set': '', 'gesture-set': '', 'photo-poses': '' },
		search: '',
		catalogs: { voices: [], avatars: [], animations: [], poses: [] },
		catalogErrors: { voices: false, avatars: false, animations: false, poses: false },
		companion: null,
		companionError: null,
		companionLoading: true,
		busy: false,
		saving: false,
		notice: null,
		conflict: null,
		dialog: null
	};

	var pendingRequests = new Map();
	var requestCounter = 0;

	function $(id) {
		return document.getElementById(id);
	}

	function appendChildren(node, children) {
		for (var i = 0; i < children.length; i += 1) {
			var child = children[i];
			if (child === null || child === undefined || child === false) continue;
			if (Array.isArray(child)) {
				appendChildren(node, child);
			} else if (child instanceof Node) {
				node.appendChild(child);
			} else {
				node.appendChild(document.createTextNode(String(child)));
			}
		}
	}

	function h(tag, options) {
		var node = document.createElement(tag);
		var opts = options || {};
		if (opts.className) node.className = opts.className;
		if (opts.text !== undefined && opts.text !== null) node.textContent = String(opts.text);
		if (opts.attrs) {
			Object.keys(opts.attrs).forEach(function (key) {
				var value = opts.attrs[key];
				if (value === null || value === undefined || value === false) return;
				if (value === true) node.setAttribute(key, '');
				else node.setAttribute(key, String(value));
			});
		}
		if (opts.hidden === true) node.hidden = true;
		var children = Array.prototype.slice.call(arguments, 2);
		appendChildren(node, children);
		return node;
	}

	function cloneRecordValues(values) {
		return JSON.parse(JSON.stringify(values));
	}

	function resetPendingIds() {
		state.pendingIds = { 'idle-set': '', 'gesture-set': '', 'photo-poses': '' };
	}

	function clearErrors() {
		state.errors = {};
	}

	function maxRecords() {
		if (state.screen && typeof state.screen.maxRecords === 'number' && state.screen.maxRecords > 0) {
			return state.screen.maxRecords;
		}
		return MAX_RECORD_LIMIT;
	}

	function findRecord(id) {
		for (var i = 0; i < state.records.length; i += 1) {
			if (state.records[i].id === id) return state.records[i];
		}
		return null;
	}

	function isDirty() {
		return logic.draftDirty(state.draft, state.pendingIds, state.baseline);
	}

	function newProfileDisabled() {
		return state.loading || !!state.loadError || state.busy || state.records.length >= maxRecords();
	}

	/* ---------------- postMessage bridge client ---------------- */

	function sendRequest(method, params) {
		return new Promise(function (resolve, reject) {
			requestCounter += 1;
			var id = 'pm-' + requestCounter;
			var timer = window.setTimeout(function () {
				if (!pendingRequests.has(id)) return;
				pendingRequests.delete(id);
				reject({ code: 'E_TIMEOUT', message: 'The Mod Host did not respond.' });
			}, REQUEST_TIMEOUT_MS);
			pendingRequests.set(id, { resolve: resolve, reject: reject, timer: timer });
			var envelope = { protocol: PROTOCOL, version: VERSION, id: id, method: method };
			if (params !== undefined) envelope.params = params;
			try {
				var target = (window.parent && window.parent !== window) ? window.parent : window;
				target.postMessage(envelope, '*');
			} catch (error) {
				window.clearTimeout(timer);
				pendingRequests.delete(id);
				reject({ code: 'E_INTERNAL', message: 'Unable to reach the Mod Host.' });
			}
		});
	}

	function onMessage(event) {
		if (event.source !== window.parent) return;
		var data = event.data;
		if (!data || typeof data !== 'object') return;
		if (data.protocol !== PROTOCOL || data.version !== VERSION) return;
		if (data.event === 'theme.changed') {
			applyTheme(data.data);
			return;
		}
		if (typeof data.id !== 'string') return;
		var pending = pendingRequests.get(data.id);
		if (!pending) return;
		pendingRequests.delete(data.id);
		window.clearTimeout(pending.timer);
		if (data.ok === true) {
			pending.resolve(data.result === undefined ? null : data.result);
		} else if (data.ok === false && data.error && typeof data.error === 'object') {
			pending.reject({ code: data.error.code, message: data.error.message });
		} else {
			pending.reject({ code: 'E_INTERNAL', message: 'Malformed response from the Mod Host.' });
		}
	}

	function recordsLoad() {
		return sendRequest('records.load', { screenId: SCREEN_ID });
	}

	function recordsCreate(expectedRevision, values) {
		return sendRequest('records.create', {
			screenId: SCREEN_ID,
			expectedRevision: expectedRevision,
			values: values
		});
	}

	function recordsEdit(expectedRevision, recordId, values) {
		return sendRequest('records.edit', {
			screenId: SCREEN_ID,
			expectedRevision: expectedRevision,
			recordId: recordId,
			values: values
		});
	}

	function recordsDelete(expectedRevision, recordId) {
		return sendRequest('records.delete', {
			screenId: SCREEN_ID,
			expectedRevision: expectedRevision,
			recordId: recordId
		});
	}

	function recordsSelect(expectedRevision, recordId) {
		return sendRequest('records.select', {
			screenId: SCREEN_ID,
			expectedRevision: expectedRevision,
			recordId: recordId
		});
	}

	function companionViewRequest() {
		return sendRequest('companion.view');
	}

	function companionApplyRequest(input) {
		return sendRequest('companion.apply', input);
	}

	function companionClearRequest() {
		return sendRequest('companion.clear');
	}

	function themeGet() {
		return sendRequest('theme.get');
	}

	function catalogVoices() {
		return sendRequest('catalog.voices');
	}

	function catalogAvatars() {
		return sendRequest('catalog.avatars');
	}

	function catalogAnimations() {
		return sendRequest('catalog.animations');
	}

	function catalogPoses() {
		return sendRequest('catalog.poses');
	}

	function requestClose() {
		if (state.busy) return;
		return sendRequest('ui.close').catch(function (error) {
			state.notice = { kind: 'error', text: errorText(error) };
			if (!state.loading && !state.loadError) renderAll();
		});
	}

	/* ---------------- theme ---------------- */

	function applyTheme(theme) {
		if (!theme || typeof theme !== 'object') return;
		var root = document.documentElement;
		if (theme.mode === 'light' || theme.mode === 'dark') {
			root.setAttribute('data-theme', theme.mode);
		}
		var tokens = theme.tokens && typeof theme.tokens === 'object' ? theme.tokens : {};
		THEME_TOKENS.forEach(function (token) {
			var value = tokens[token];
			if (typeof value === 'string' && value.trim() !== '') {
				root.style.setProperty(token, value.trim());
			} else {
				root.style.removeProperty(token);
			}
		});
	}

	/* ---------------- errors, notices, toasts ---------------- */

	function errorText(error) {
		if (!error) return logic.describeError('UNKNOWN');
		if (error.code === 'E_TIMEOUT') return 'The Mod Host did not respond in time. Try again.';
		var text = logic.describeError(error.code);
		if ((error.code === 'UNKNOWN' || !error.code) && typeof error.message === 'string' && error.message.length > 0) {
			return error.message;
		}
		return text;
	}

	function showToast(message) {
		var layer = $('toast-layer');
		if (!layer) return;
		while (layer.children.length >= 3) layer.removeChild(layer.firstChild);
		var node = h('div', { className: 'toast', attrs: { role: 'status' }, text: message });
		layer.appendChild(node);
		window.setTimeout(function () {
			if (node.parentNode === layer) layer.removeChild(node);
		}, 3800);
	}

	function setNotice(kind, text) {
		state.notice = text ? { kind: kind, text: text } : null;
		if (!state.loading && !state.loadError) renderBanners();
	}

	/* ---------------- catalog helpers ---------------- */

	function sanitizeCatalog(entries) {
		if (!Array.isArray(entries)) return [];
		var out = [];
		entries.forEach(function (entry) {
			if (!entry || typeof entry !== 'object') return;
			if (typeof entry.id !== 'string' || entry.id.length === 0) return;
			if (typeof entry.label !== 'string' || entry.label.length === 0) return;
			var item = { id: entry.id, label: entry.label };
			if (typeof entry.category === 'string' && entry.category.length > 0) item.category = entry.category;
			if (typeof entry.available === 'boolean') item.available = entry.available;
			out.push(item);
		});
		return out;
	}

	function catalogForField(fieldId) {
		if (fieldId === 'idle-set') {
			return state.catalogs.animations.filter(function (entry) { return entry.category === 'idle'; });
		}
		if (fieldId === 'gesture-set') {
			return state.catalogs.animations.filter(function (entry) { return entry.category === 'gesture'; });
		}
		if (fieldId === 'thinking-clip') {
			return state.catalogs.animations.filter(function (entry) { return entry.category === 'thinking'; });
		}
		if (fieldId === 'photo-poses') return state.catalogs.poses;
		return [];
	}

	function catalogKeyForField(fieldId) {
		if (fieldId === 'voice-id') return 'voices';
		if (fieldId === 'avatar-id') return 'avatars';
		if (fieldId === 'photo-poses') return 'poses';
		return 'animations';
	}

	function loadCatalogs() {
		var jobs = [
			['voices', catalogVoices],
			['avatars', catalogAvatars],
			['animations', catalogAnimations],
			['poses', catalogPoses]
		];
		jobs.forEach(function (job) {
			var key = job[0];
			var call = job[1];
			call().then(function (entries) {
				state.catalogs[key] = sanitizeCatalog(entries);
				state.catalogErrors[key] = false;
			}).catch(function () {
				state.catalogs[key] = [];
				state.catalogErrors[key] = true;
			}).then(function () {
				if (!state.loading && !state.loadError) updateCatalogDependentUI();
			});
		});
	}

	/* ---------------- bootstrap and records state ---------------- */

	function bootstrap() {
		state.loading = true;
		state.loadError = null;
		state.problem = null;
		state.screen = null;
		state.records = [];
		state.selection = null;
		state.revision = 0;
		state.editingMode = 'none';
		state.editingId = null;
		state.draft = logic.emptyDraft();
		state.baseline = logic.emptyDraft();
		resetPendingIds();
		clearErrors();
		state.activeTab = 'general';
		state.companion = null;
		state.companionError = null;
		state.companionLoading = true;
		state.notice = null;
		state.conflict = null;
		state.dialog = null;
		renderDialog();
		renderAll();

		themeGet().then(applyTheme).catch(function () {});
		loadCatalogs();
		refreshCompanion();

		recordsLoad().then(function (view) {
			if (view && view.problem) {
				state.loading = false;
				state.loadError = 'Stored profile data could not be read (' + view.problem + '). Your data was not changed.';
				renderAll();
				return;
			}
			applyViewRecords(view);
			state.loading = false;
			state.activeTab = 'general';
			initializeSelectionFromView();
			renderAll();
		}).catch(function (error) {
			state.loading = false;
			state.loadError = errorText(error);
			renderAll();
		});
	}

	function applyViewRecords(view) {
		var safe = view && typeof view === 'object' ? view : {};
		if (safe.screen && typeof safe.screen === 'object') state.screen = safe.screen;
		var records = Array.isArray(safe.records) ? safe.records : [];
		state.records = records.filter(function (record) {
			return record && typeof record.id === 'string' && record.values && typeof record.values === 'object';
		}).map(function (record) {
			return { id: record.id, values: cloneRecordValues(record.values) };
		});
		state.selection = typeof safe.selection === 'string' ? safe.selection : null;
		state.revision = typeof safe.revision === 'number' ? safe.revision : 0;
		state.problem = typeof safe.problem === 'string' ? safe.problem : null;
	}

	function initializeSelectionFromView() {
		if (state.records.length > 0) {
			var preferred = null;
			if (state.selection && findRecord(state.selection)) preferred = state.selection;
			else preferred = state.records[0].id;
			openRecord(preferred);
		} else {
			state.editingMode = 'none';
			state.editingId = null;
			state.draft = logic.emptyDraft();
			state.baseline = logic.emptyDraft();
			resetPendingIds();
			clearErrors();
		}
	}

	function openRecord(id) {
		var record = findRecord(id);
		if (!record) return false;
		state.editingMode = 'edit';
		state.editingId = id;
		state.draft = logic.draftFromRecord(record.values);
		state.baseline = logic.draftFromRecord(record.values);
		resetPendingIds();
		clearErrors();
		state.conflict = null;
		return true;
	}

	/* ---------------- companion state ---------------- */

	function refreshCompanion(options) {
		var silent = !!(options && options.silent);
		if (!silent) state.companionLoading = true;
		if (!silent && !state.loading && !state.loadError) {
			renderCompanionBar();
			updateCompanionButtons();
		}
		return companionViewRequest().then(function (view) {
			state.companion = view && typeof view === 'object'
				? view
				: { revision: 0, roles: null, warnings: [], owner: null, status: { applied: false, pending: null } };
			state.companionError = null;
		}).catch(function (error) {
			state.companion = null;
			state.companionError = errorText(error);
		}).then(function () {
			if (!silent) state.companionLoading = false;
			if (!state.loading && !state.loadError) {
				renderCompanionBar();
				updateCompanionButtons();
				renderSidebar();
			}
		});
	}

	/* ---------------- rendering: sidebar ---------------- */

	function recordMetaText(record) {
		var values = record && record.values && typeof record.values === 'object' ? record.values : {};
		var voice = typeof values['voice-id'] === 'string' ? values['voice-id'].trim() : '';
		// The profile open in the editor counts its unsaved draft so its card
		// matches tab 03; every other card counts its stored values through the
		// same shared helper.
		var countSource = record && state.editingMode === 'edit' && state.editingId === record.id
			? state.draft
			: values;
		var count = logic.countIdSetItems(countSource);
		var voicePart = voice.length > 0 ? voice : 'text-only';
		return voicePart + ' \u00B7 ' + count + (count === 1 ? ' anim' : ' anims');
	}

	function buildBadge(className, text) {
		var badge = h('span', { className: 'badge ' + className });
		badge.appendChild(h('span', { className: 'badge-mark', attrs: { 'aria-hidden': 'true' }, text: '\u25A0' }));
		badge.appendChild(document.createTextNode(' ' + text));
		return badge;
	}

	function renderSidebar() {
		var list = $('profile-list');
		var foot = $('sidebar-foot');
		var search = $('profile-search');
		var newBtn = $('new-btn');
		var countEl = $('profiles-count');
		var unavailable = state.loading || !!state.loadError;
		if (countEl) {
			countEl.textContent = unavailable ? 'PROFILES' : 'PROFILES (' + state.records.length + ')';
		}
		if (search) {
			search.disabled = unavailable;
			if (search.value !== state.search) search.value = state.search;
		}
		if (newBtn) {
			newBtn.disabled = newProfileDisabled();
			var limitForTitle = maxRecords();
			newBtn.title = state.records.length >= limitForTitle
				? 'Profile limit reached (' + limitForTitle + ' of ' + limitForTitle + ').'
				: '';
		}
		if (foot) {
			foot.textContent = '';
			if (!unavailable) {
				var limit = maxRecords();
				var filteredCount = state.records.filter(function (record) {
					return logic.recordSearchMatch(record, state.search);
				}).length;
				var left;
				if (state.records.length === 0) left = 'No profiles';
				else if (state.search.trim() !== '') left = filteredCount + ' of ' + state.records.length + ' shown';
				else left = state.records.length + (state.records.length === 1 ? ' profile' : ' profiles');
				var right = state.records.length >= limit ? 'Limit reached' : limit + ' max';
				foot.appendChild(h('span', { text: left }));
				foot.appendChild(h('span', { text: right }));
			}
		}
		if (!list) return;
		list.textContent = '';
		if (state.loading) {
			list.appendChild(h('p', { className: 'sidebar-empty', text: 'Loading profiles…' }));
			return;
		}
		if (state.loadError) {
			list.appendChild(h('p', { className: 'sidebar-empty', text: 'Profiles are unavailable right now.' }));
			return;
		}
		if (state.records.length === 0) {
			list.appendChild(h('p', { className: 'sidebar-empty', text: 'No profiles yet. Use “+ New” to create the first one.' }));
			return;
		}
		var filtered = state.records.filter(function (record) {
			return logic.recordSearchMatch(record, state.search);
		});
		if (filtered.length === 0) {
			list.appendChild(h('p', { className: 'sidebar-empty', text: 'No profiles match your search.' }));
			return;
		}
		var activeId = logic.findActiveRecordId(state.records, state.companion, MOD_ID);
		filtered.forEach(function (record) {
			var isOpen = state.editingMode === 'edit' && state.editingId === record.id;
			var isSelected = state.selection === record.id;
			var label = logic.recordLabel(record);
			var row = h('button', {
				className: 'profile-row' + (isOpen || isSelected ? ' is-open' : ''),
				attrs: {
					type: 'button',
					'aria-current': isOpen ? 'true' : null,
					title: label + ' \u2014 ' + recordMetaText(record)
				}
			});
			var top = h('span', { className: 'profile-row-top' });
			top.appendChild(h('span', { className: 'profile-row-name', text: label }));
			if (activeId === record.id) top.appendChild(buildBadge('badge-active', 'ACTIVE'));
			else if (isSelected) top.appendChild(buildBadge('badge-selected', 'SELECTED'));
			row.appendChild(top);
			row.appendChild(h('span', { className: 'profile-row-meta', text: recordMetaText(record) }));
			row.addEventListener('click', function () { handleRowClick(record.id); });
			list.appendChild(row);
		});
	}

	/* ---------------- rendering: detail shell ---------------- */

	function renderAll() {
		renderSidebar();
		renderDetail();
	}

	function renderStaticHeader(title, subtitle) {
		var header = $('app-header');
		if (!header) return;
		header.textContent = '';
		var identity = h('div', { className: 'header-identity' });
		identity.appendChild(h('h1', { className: 'detail-title', attrs: { id: 'static-detail-title' }, text: title }));
		if (subtitle) identity.appendChild(h('p', { className: 'detail-subtitle', attrs: { id: 'static-detail-subtitle' }, text: subtitle }));
		header.appendChild(identity);
	}

	function renderDetail() {
		var root = $('detail-root');
		if (!root) return;
		root.textContent = '';
		if (state.loading) {
			renderStaticHeader('Profile Manager', 'Connecting to the Mod Host…');
			root.appendChild(renderLoadingState());
			return;
		}
		if (state.loadError) {
			renderStaticHeader('Profile Manager', 'Profiles unavailable');
			root.appendChild(renderErrorState());
			return;
		}
		if (state.editingMode === 'none') {
			renderStaticHeader('Profile Manager', 'No profile selected');
			root.appendChild(renderEmptyState());
			return;
		}
		buildHeader();
		root.appendChild(h('div', {
			className: 'tabs-bar',
			attrs: { id: 'tabs-bar', role: 'tablist', 'aria-label': 'Profile sections' }
		}));
		root.appendChild(h('div', { className: 'detail-banners', attrs: { id: 'detail-banners' } }));
		root.appendChild(h('div', {
			className: 'tab-panel',
			attrs: { id: 'tab-panel', role: 'tabpanel' }
		}));
		root.appendChild(buildFooter());
		renderCompanionBar();
		renderBanners();
		renderTabsBar();
		renderTabPanel();
		updateCounters();
		updateActionStates();
	}

	function renderLoadingState() {
		var view = h('div', { className: 'state-view' });
		view.appendChild(h('div', { className: 'state-mark is-loading', attrs: { 'aria-hidden': 'true' } }));
		view.appendChild(h('h2', { className: 'state-title', text: 'Loading profiles' }));
		view.appendChild(h('p', { className: 'state-text', text: 'Connecting to the Mod Host…' }));
		return view;
	}

	function renderErrorState() {
		var view = h('div', { className: 'state-view' });
		view.appendChild(h('div', { className: 'state-mark is-error', attrs: { 'aria-hidden': 'true' }, text: '!' }));
		view.appendChild(h('h2', { className: 'state-title', text: 'Profiles unavailable' }));
		view.appendChild(h('p', { className: 'state-text', text: state.loadError }));
		var actions = h('div', { className: 'state-actions' });
		var retry = h('button', { className: 'btn btn-signal', attrs: { type: 'button' }, text: 'Try again' });
		retry.addEventListener('click', function () { bootstrap(); });
		actions.appendChild(retry);
		view.appendChild(actions);
		return view;
	}

	function renderEmptyState() {
		var view = h('div', { className: 'state-view' });
		view.appendChild(h('div', { className: 'state-mark', attrs: { 'aria-hidden': 'true' }, text: '+' }));
		view.appendChild(h('h2', { className: 'state-title', text: 'No profiles yet' }));
		view.appendChild(h('p', {
			className: 'state-text',
			text: 'Create a profile to shape how your companion speaks, sounds and moves. Nothing changes on the companion until you choose Apply to companion.'
		}));
		var actions = h('div', { className: 'state-actions' });
		var create = h('button', { className: 'btn btn-signal', attrs: { type: 'button' }, text: 'Create your first profile' });
		create.disabled = newProfileDisabled();
		create.addEventListener('click', function () { attemptNewProfile(); });
		actions.appendChild(create);
		view.appendChild(actions);
		return view;
	}

	/* ---------------- rendering: header, companion bar, banners, tabs ---------------- */

	function buildHeader() {
		var header = $('app-header');
		if (!header) return;
		header.textContent = '';
		var identity = h('div', { className: 'header-identity' });
		var titleRow = h('div', { className: 'header-title-row' });
		titleRow.appendChild(h('h1', { className: 'detail-title', attrs: { id: 'detail-title' } }));
		titleRow.appendChild(h('span', { className: 'status-pill', attrs: { id: 'companion-status' }, text: 'Checking…' }));
		identity.appendChild(titleRow);
		identity.appendChild(h('p', { className: 'detail-subtitle', attrs: { id: 'detail-subtitle' } }));
		header.appendChild(identity);

		var actions = h('div', { className: 'header-actions' });
		var retry = h('button', { className: 'btn btn-secondary btn-small', attrs: { id: 'companion-retry', type: 'button' }, text: 'Retry' });
		retry.hidden = true;
		retry.addEventListener('click', function () { refreshCompanion(); });
		var clearBtn = h('button', { className: 'btn btn-secondary', attrs: { id: 'clear-btn', type: 'button' }, text: 'Clear active' });
		clearBtn.addEventListener('click', function () { clearCompanion(); });
		var applyBtn = h('button', { className: 'btn btn-signal', attrs: { id: 'apply-btn', type: 'button' }, text: 'Apply' });
		applyBtn.addEventListener('click', function () { applyCompanion(); });
		actions.appendChild(retry);
		actions.appendChild(clearBtn);
		actions.appendChild(applyBtn);
		header.appendChild(actions);
	}

	function buildFooter() {
		var footer = h('footer', { className: 'detail-footer' });
		footer.appendChild(h('span', {
			className: 'footer-status',
			attrs: { id: 'dirty-indicator', 'aria-live': 'polite' }
		}));
		var actions = h('div', { className: 'footer-actions' });
		var cancelBtn = h('button', { className: 'btn btn-secondary', attrs: { id: 'cancel-btn', type: 'button' }, text: 'Cancel' });
		cancelBtn.addEventListener('click', attemptCancel);
		var saveBtn = h('button', { className: 'btn btn-signal', attrs: { id: 'save-btn', type: 'button' }, text: 'Save changes' });
		saveBtn.addEventListener('click', function () { saveProfile(); });
		actions.appendChild(cancelBtn);
		actions.appendChild(saveBtn);
		footer.appendChild(actions);
		return footer;
	}

	function updateHeaderIdentity() {
		var titleEl = $('detail-title');
		if (!titleEl) return;
		var name = typeof state.draft['display-name'] === 'string' ? state.draft['display-name'] : '';
		var nameDisplay;
		if (state.editingMode === 'create') nameDisplay = name.length > 0 ? name : 'New profile';
		else nameDisplay = name.length > 0 ? name : (state.editingId || 'Profile');
		var title = 'Profile Manager · ' + nameDisplay;
		titleEl.textContent = title;
		titleEl.title = title;
		var applyBtn = $('apply-btn');
		if (applyBtn) applyBtn.textContent = 'Apply ' + nameDisplay;
		var dirtyEl = $('dirty-indicator');
		if (dirtyEl) {
			var dirty = isDirty();
			var text;
			var cls = 'footer-status';
			if (state.saving) {
				text = 'Saving…';
				cls += ' is-saving';
			} else if (state.editingMode === 'create') {
				if (dirty) {
					text = 'Unsaved changes';
					cls += ' is-dirty';
				} else {
					text = 'Not saved yet';
					cls += ' is-neutral';
				}
			} else if (dirty) {
				text = 'Unsaved changes';
				cls += ' is-dirty';
			} else {
				text = 'No unsaved changes';
				cls += ' is-neutral';
			}
			dirtyEl.textContent = text;
			dirtyEl.className = cls;
			dirtyEl.hidden = false;
		}
	}

	function updateActionStates() {
		updateHeaderIdentity();
		var dirty = isDirty();
		var saveBtn = $('save-btn');
		if (saveBtn) {
			saveBtn.disabled = state.busy || state.loading || !!state.loadError
				|| (state.editingMode === 'edit' && !dirty);
		}
		var cancelBtn = $('cancel-btn');
		if (cancelBtn) {
			cancelBtn.disabled = state.busy || state.loading || !!state.loadError
				|| (state.editingMode === 'edit' && !dirty);
		}
		var deleteBtn = $('delete-btn');
		if (deleteBtn) {
			deleteBtn.disabled = state.busy || state.loading || !!state.loadError
				|| state.editingMode !== 'edit' || !state.editingId;
		}
		var enabled = $('enabled-toggle');
		if (enabled) {
			enabled.checked = state.draft.enabled === true;
			enabled.disabled = state.busy || state.saving;
		}
		var enabledState = $('enabled-state');
		if (enabledState) {
			var on = state.draft.enabled === true;
			enabledState.textContent = on ? 'ON' : 'OFF';
			enabledState.className = 'toggle-state' + (on ? ' on' : '');
		}
		var newBtn = $('new-btn');
		if (newBtn) {
			newBtn.disabled = newProfileDisabled();
			var limit = maxRecords();
			newBtn.title = state.records.length >= limit
				? 'Profile limit reached (' + limit + ' of ' + limit + ').'
				: '';
		}
		updateCompanionButtons();
	}

	function renderCompanionBar() {
		var pill = $('companion-status');
		var note = $('detail-subtitle');
		var retry = $('companion-retry');
		if (!pill && !note) return;
		var view = state.companion;
		var status = logic.companionStatus(view, MOD_ID);
		var pillText = 'Checking…';
		var pillClass = 'status-loading';
		var noteText = 'Reading companion state…';

		if (state.companionLoading && !view) {
			pillText = 'Checking…';
			pillClass = 'status-loading';
			noteText = 'Reading companion state…';
		} else if (state.companionError) {
			pillText = 'Unavailable';
			pillClass = 'status-error';
			noteText = state.companionError;
		} else if (!view) {
			pillText = 'Unavailable';
			pillClass = 'status-error';
			noteText = 'Companion state is unavailable.';
		} else if (status.kind === 'other') {
			pillText = 'Owned by another mod';
			pillClass = 'status-other';
			noteText = 'Owned by ' + status.owner + '. Takeover is only available from Mod Host settings.';
		} else if (status.kind === 'applied') {
			pillText = 'Applied';
			pillClass = 'status-applied';
			var activeId = logic.findActiveRecordId(state.records, view, MOD_ID);
			if (status.pending === 'apply') {
				noteText = 'Pending apply — switches at the end of the current turn.';
			} else if (status.pending === 'clear') {
				noteText = 'Pending clear — clears at the end of the current turn.';
			} else if (activeId) {
				var activeRecord = findRecord(activeId);
				noteText = 'Applied from “' + (activeRecord ? logic.recordLabel(activeRecord) : activeId) + '”.';
			} else {
				noteText = 'Applied to the companion.';
			}
		} else {
			pillText = 'Free';
			pillClass = 'status-free';
			noteText = status.pending === 'apply'
				? 'Pending apply — switches at the end of the current turn.'
				: 'Not applied — the companion is using base behavior.';
		}

		if (pill) {
			pill.textContent = pillText;
			pill.className = 'status-pill ' + pillClass;
		}
		if (note) {
			note.textContent = noteText;
			note.title = noteText;
		}
		if (retry) retry.hidden = !state.companionError;
		updateCompanionButtons();
	}

	function updateCompanionButtons() {
		var applyBtn = $('apply-btn');
		var clearBtn = $('clear-btn');
		if (!applyBtn && !clearBtn) return;
		var status = logic.companionStatus(state.companion, MOD_ID);
		var hasSaved = state.editingMode === 'edit' && !!state.editingId;
		var dirty = isDirty();
		var locked = state.busy || state.companionLoading || state.saving;
		if (applyBtn) {
			applyBtn.disabled = locked || !state.companion || !hasSaved || dirty || status.kind === 'other';
			var applyHint = '';
			if (!state.companion) applyHint = state.companionLoading ? 'Reading companion state…' : 'Companion state is unavailable.';
			else if (status.kind === 'other') applyHint = 'Owned by ' + status.owner + '; takeover is only available from Mod Host settings.';
			else if (!hasSaved) applyHint = 'Save the profile before applying it to the companion.';
			else if (dirty) applyHint = 'Save your changes before applying this profile.';
			applyBtn.title = applyHint;
		}
		if (clearBtn) {
			clearBtn.disabled = locked || !state.companion || status.kind !== 'applied';
			var clearHint = '';
			if (!state.companion) clearHint = state.companionLoading ? 'Reading companion state…' : 'Companion state is unavailable.';
			else if (status.kind === 'other') clearHint = 'Only the owning mod or Mod Host settings can clear this projection.';
			else if (status.kind !== 'applied') clearHint = 'No projection to clear.';
			else clearHint = 'Clear the applied companion projection.';
			clearBtn.title = clearHint;
		}
	}

	function conflictRetryLabel(kind) {
		switch (kind) {
			case 'save-new':
			case 'save-edit':
				return 'Overwrite with my draft';
			case 'delete':
				return 'Delete from latest';
			case 'select':
				return 'Select on latest';
			case 'apply':
				return 'Apply on latest';
			default:
				return 'Retry on latest';
		}
	}

	function renderBanners() {
		var container = $('detail-banners');
		if (!container) return;
		container.textContent = '';
		if (state.notice) {
			var notice = h('div', {
				className: 'notice notice-' + (state.notice.kind === 'ok' ? 'ok' : 'error'),
				attrs: { role: state.notice.kind === 'error' ? 'alert' : 'status' }
			});
			notice.appendChild(h('p', { className: 'notice-text', text: state.notice.text }));
			var dismiss = h('button', {
				className: 'notice-dismiss',
				attrs: { type: 'button', 'aria-label': 'Dismiss message' },
				text: '\u00D7'
			});
			dismiss.addEventListener('click', function () {
				state.notice = null;
				renderBanners();
			});
			notice.appendChild(dismiss);
			container.appendChild(notice);
		}
		if (state.conflict) {
			var conflict = h('div', { className: 'conflict', attrs: { role: 'alert' } });
			var textBox = h('div', { className: 'conflict-text' });
			textBox.appendChild(h('p', { className: 'conflict-title', text: 'Revision conflict' }));
			textBox.appendChild(h('p', {
				className: 'conflict-message',
				text: 'The stored profiles changed since this screen loaded. Reload the latest data, or explicitly overwrite the latest version with your current draft.'
			}));
			conflict.appendChild(textBox);
			var actions = h('div', { className: 'conflict-actions' });
			var reload = h('button', {
				className: 'btn btn-secondary',
				attrs: { type: 'button', disabled: state.busy },
				text: 'Reload latest'
			});
			reload.addEventListener('click', function () { reloadLatestAndDiscard(); });
			var retry = h('button', {
				className: 'btn btn-signal',
				attrs: { type: 'button', disabled: state.busy },
				text: conflictRetryLabel(state.conflict.kind)
			});
			retry.addEventListener('click', function () { overwriteLatest(); });
			actions.appendChild(reload);
			actions.appendChild(retry);
			conflict.appendChild(actions);
			container.appendChild(conflict);
		}
	}

	function countAnimItems() {
		return logic.countIdSetItems(state.draft);
	}

	function updateAnimationTabCount() {
		var node = $('tab-animations-count');
		if (node) node.textContent = '[' + countAnimItems() + ']';
	}

	function renderTabsBar() {
		var bar = $('tabs-bar');
		if (!bar) return;
		bar.textContent = '';
		var ordinals = ['01', '02', '03'];
		TABS.forEach(function (tab, index) {
			var selected = state.activeTab === tab.id;
			var button = h('button', {
				className: 'tab',
				attrs: {
					id: 'tab-' + tab.id,
					type: 'button',
					role: 'tab',
					'aria-selected': selected ? 'true' : 'false',
					'aria-controls': 'tab-panel',
					tabindex: selected ? '0' : '-1'
				}
			});
			button.appendChild(h('span', { className: 'tab-index', text: ordinals[index] }));
			button.appendChild(document.createTextNode(' '));
			button.appendChild(h('span', { className: 'tab-label', text: tab.label }));
			if (tab.id === 'animations-poses') {
				button.appendChild(document.createTextNode(' '));
				button.appendChild(h('span', { className: 'tab-count', attrs: { id: 'tab-animations-count' }, text: '[' + countAnimItems() + ']' }));
			}
			button.addEventListener('click', function () { switchTab(tab.id); });
			button.addEventListener('keydown', function (event) {
				if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
				event.preventDefault();
				var direction = event.key === 'ArrowRight' ? 1 : -1;
				var nextIndex = (index + direction + TABS.length) % TABS.length;
				var nextTab = TABS[nextIndex];
				switchTab(nextTab.id);
				var nextButton = $('tab-' + nextTab.id);
				if (nextButton) nextButton.focus();
			});
			bar.appendChild(button);
		});
	}

	function switchTab(tabId) {
		if (state.activeTab === tabId) return;
		state.activeTab = tabId;
		renderTabsBar();
		renderTabPanel();
		updateActionStates();
		var view = document.querySelector('.tab-view');
		if (view) view.scrollTop = 0;
	}

	function renderTabPanel() {
		var panel = $('tab-panel');
		if (!panel) return;
		panel.textContent = '';
		panel.setAttribute('aria-labelledby', 'tab-' + state.activeTab);
		if (state.activeTab === 'general') {
			panel.appendChild(buildGeneralTab());
		} else if (state.activeTab === 'voice-avatar') {
			panel.appendChild(buildVoiceAvatarTab());
		} else {
			panel.appendChild(buildAnimationsTab());
		}
		if (state.activeTab === 'animations-poses') {
			logic.ID_SET_FIELDS.forEach(function (fieldId) { refreshIdSetVisuals(fieldId); });
		}
		['voice-id', 'avatar-id', 'thinking-clip'].forEach(updateCatalogNote);
		tabFieldIds(state.activeTab).forEach(renderFieldError);
		updateCounters();
	}

	function tabFieldIds(tabId) {
		return ALL_FIELD_IDS.filter(function (fieldId) { return FIELD_TABS[fieldId] === tabId; });
	}

	/* ---------------- form builders ---------------- */

	function buildGeneralTab() {
		var view = h('div', { className: 'tab-view tab-view--scroll' });
		var stack = h('div', { className: 'form-stack' });

		var nameField = h('div', { className: 'field' });
		var nameHead = h('div', { className: 'field-head' });
		nameHead.appendChild(h('label', { className: 'field-label', attrs: { 'for': 'field-display-name' }, text: 'Display name' }));
		nameHead.appendChild(h('span', { className: 'field-hint', attrs: { id: 'display-name-counter' } }));
		nameField.appendChild(nameHead);
		var nameInput = h('input', {
			className: 'input input-lg',
			attrs: {
				id: 'field-display-name',
				type: 'text',
				autocomplete: 'off',
				spellcheck: 'false',
				placeholder: 'e.g. Aki',
				'aria-describedby': 'error-display-name'
			}
		});
		nameInput.value = state.draft['display-name'];
		nameInput.addEventListener('input', function () {
			if (state.busy) return;
			handleDraftFieldInput('display-name', nameInput.value);
		});
		nameField.appendChild(nameInput);
		nameField.appendChild(h('div', { className: 'field-foot' },
			h('p', { className: 'field-help', text: 'Shown in the profile list and used as the companion name when applied.' })
		));
		nameField.appendChild(h('p', { className: 'field-error', attrs: { id: 'error-display-name', role: 'alert' } }));
		stack.appendChild(nameField);

		var briefField = h('div', { className: 'field' });
		briefField.appendChild(h('label', { className: 'field-label', attrs: { 'for': 'field-character-brief' }, text: 'Character brief' }));
		var textarea = h('textarea', {
			className: 'textarea',
			attrs: {
				id: 'field-character-brief',
				rows: '8',
				placeholder: 'Describe personality, tone and background…',
				'aria-describedby': 'character-brief-help error-character-brief'
			}
		});
		textarea.value = state.draft['character-brief'];
		textarea.addEventListener('input', function () {
			if (state.busy) return;
			handleDraftFieldInput('character-brief', textarea.value);
		});
		briefField.appendChild(textarea);
		var briefFoot = h('div', { className: 'field-foot' });
		briefFoot.appendChild(h('p', {
			className: 'field-help',
			attrs: { id: 'character-brief-help' },
			text: 'Becomes the companion personality layer when this profile is applied.'
		}));
		briefFoot.appendChild(h('span', { className: 'field-hint', attrs: { id: 'character-brief-counter' } }));
		briefField.appendChild(briefFoot);
		briefField.appendChild(h('p', { className: 'field-error', attrs: { id: 'error-character-brief', role: 'alert' } }));
		stack.appendChild(briefField);

		var enabledField = h('div', { className: 'enabled-field' });
		var enabledRow = h('div', { className: 'enabled-row' });
		var enabledInfo = h('div', { className: 'enabled-info' });
		enabledInfo.appendChild(h('span', { className: 'field-label', text: 'Enabled' }));
		enabledInfo.appendChild(h('p', {
			className: 'field-help',
			text: 'Stored with the profile. Applying to the companion is always an explicit action.'
		}));
		enabledRow.appendChild(enabledInfo);

		var enabledControl = h('div', { className: 'enabled-control' });
		enabledControl.appendChild(h('span', {
			className: 'toggle-state',
			attrs: { id: 'enabled-state' },
			text: state.draft.enabled === true ? 'ON' : 'OFF'
		}));
		var switchLabel = h('label', { className: 'switch-field', attrs: { 'for': 'enabled-toggle' } });
		var checkbox = h('input', {
			className: 'switch-input',
			attrs: { id: 'enabled-toggle', type: 'checkbox', role: 'switch', 'aria-label': 'Enabled' }
		});
		checkbox.addEventListener('change', function () {
			if (state.busy) {
				checkbox.checked = state.draft.enabled === true;
				return;
			}
			state.draft.enabled = checkbox.checked;
			clearFieldError('enabled');
			updateActionStates();
		});
		switchLabel.appendChild(checkbox);
		switchLabel.appendChild(h('span', { className: 'switch-track', attrs: { 'aria-hidden': 'true' } }));
		enabledControl.appendChild(switchLabel);
		enabledRow.appendChild(enabledControl);
		enabledField.appendChild(enabledRow);
		enabledField.appendChild(h('p', { className: 'field-error', attrs: { id: 'error-enabled', role: 'alert' } }));
		stack.appendChild(enabledField);

		var danger = h('div', { className: 'danger-zone' });
		var dangerInfo = h('div', { className: 'danger-info' });
		dangerInfo.appendChild(h('span', { className: 'field-label', text: 'Delete profile' }));
		dangerInfo.appendChild(h('p', {
			className: 'field-help',
			text: 'Permanently removes this profile and cannot be undone.'
		}));
		danger.appendChild(dangerInfo);
		var deleteBtn = h('button', {
			className: 'btn btn-danger-outline',
			attrs: { id: 'delete-btn', type: 'button' },
			text: 'Delete profile'
		});
		deleteBtn.addEventListener('click', requestDelete);
		danger.appendChild(deleteBtn);
		stack.appendChild(danger);

		view.appendChild(stack);
		return view;
	}

	function buildVoiceAvatarTab() {
		var view = h('div', { className: 'tab-view tab-view--scroll' });
		var grid = h('div', { className: 'two-col' });
		grid.appendChild(buildCatalogField({
			fieldId: 'voice-id',
			title: 'Voice',
			description: 'Choose a voice from the catalog or type an ID. Leave it empty for text-only replies.',
			selectId: 'voice-select',
			selectLabel: 'Catalog voice',
			inputId: 'field-voice-id',
			inputLabel: 'Or enter a voice ID',
			placeholder: 'Voice ID',
			counterId: 'voice-id-counter',
			noteId: 'voice-note'
		}));
		grid.appendChild(buildCatalogField({
			fieldId: 'avatar-id',
			title: 'Avatar',
			description: 'Select an avatar from the gallery catalog or type an ID. Leave it empty to keep the base avatar.',
			selectId: 'avatar-select',
			selectLabel: 'Catalog avatar',
			inputId: 'field-avatar-id',
			inputLabel: 'Or enter an avatar ID',
			placeholder: 'Avatar ID',
			counterId: 'avatar-id-counter',
			noteId: 'avatar-note'
		}));
		view.appendChild(grid);
		return view;
	}

	function buildCatalogField(config) {
		var section = h('section', { className: 'selection-panel box-panel' });
		section.appendChild(h('h3', { className: 'section-title', text: config.title }));
		section.appendChild(h('p', { className: 'section-desc', text: config.description }));
		section.appendChild(h('label', { className: 'field-label', attrs: { 'for': config.selectId }, text: config.selectLabel }));
		var select = h('select', {
			className: 'select',
			attrs: { id: config.selectId, 'aria-describedby': 'error-' + config.fieldId }
		});
		populateCatalogSelect(select, config.fieldId, state.draft[config.fieldId]);
		select.addEventListener('change', function () {
			if (state.busy) return;
			state.draft[config.fieldId] = select.value;
			var input = $(config.inputId);
			if (input && input.value !== select.value) input.value = select.value;
			clearFieldError(config.fieldId);
			updateCounters();
			updateCatalogNote(config.fieldId);
			updateActionStates();
		});
		section.appendChild(select);
		section.appendChild(h('label', {
			className: 'field-label field-label-sub',
			attrs: { 'for': config.inputId },
			text: config.inputLabel
		}));
		var input = h('input', {
			className: 'input',
			attrs: {
				id: config.inputId,
				type: 'text',
				autocomplete: 'off',
				spellcheck: 'false',
				placeholder: config.placeholder,
				'aria-describedby': 'error-' + config.fieldId
			}
		});
		input.value = state.draft[config.fieldId];
		input.addEventListener('input', function () {
			if (state.busy) return;
			handleDraftFieldInput(config.fieldId, input.value);
			refreshCatalogSelectFromValue(config.fieldId);
			updateCatalogNote(config.fieldId);
		});
		section.appendChild(input);
		var foot = h('div', { className: 'field-foot' });
		foot.appendChild(h('span', { className: 'field-hint', attrs: { id: config.counterId } }));
		foot.appendChild(h('span', { className: 'field-note', attrs: { id: config.noteId } }));
		section.appendChild(foot);
		section.appendChild(h('p', { className: 'field-error', attrs: { id: 'error-' + config.fieldId, role: 'alert' } }));
		return section;
	}

	function populateCatalogSelect(select, fieldId, value) {
		var options;
		if (fieldId === 'voice-id') {
			options = logic.voiceCatalogOptions(state.catalogs.voices, value).options;
		} else if (fieldId === 'avatar-id') {
			options = [{ id: '', label: 'Default avatar', missing: false }]
				.concat(logic.mergeCatalogOptions(state.catalogs.avatars, value).options);
		} else if (fieldId === 'thinking-clip') {
			options = [{ id: '', label: 'None (no thinking clip)', missing: false }]
				.concat(logic.mergeCatalogOptions(catalogForField('thinking-clip'), value).options);
		} else {
			return;
		}
		select.textContent = '';
		options.forEach(function (option) {
			var label = option.label;
			if (option.missing) label = option.label + ' — saved, not in catalog';
			else if (option.available === false) label = option.label + ' — unavailable';
			var node = h('option', { attrs: { value: option.id }, text: label });
			if (option.missing) node.setAttribute('data-missing', 'true');
			select.appendChild(node);
		});
		var current = typeof value === 'string' ? value : '';
		select.value = current;
		if (select.value !== current) {
			select.appendChild(h('option', {
				attrs: { value: current, 'data-missing': 'true' },
				text: current + ' — saved, not in catalog'
			}));
			select.value = current;
		}
	}

	function refreshCatalogSelectFromValue(fieldId) {
		var selectId = fieldId === 'voice-id' ? 'voice-select'
			: fieldId === 'avatar-id' ? 'avatar-select'
				: fieldId === 'thinking-clip' ? 'thinking-select'
					: null;
		if (!selectId) return;
		var select = $(selectId);
		if (!select) return;
		populateCatalogSelect(select, fieldId, state.draft[fieldId]);
	}

	function updateCatalogNote(fieldId) {
		var noteId = fieldId === 'voice-id' ? 'voice-note'
			: fieldId === 'avatar-id' ? 'avatar-note'
				: fieldId === 'thinking-clip' ? 'thinking-note'
					: null;
		if (!noteId) return;
		var node = $(noteId);
		if (!node) return;
		var value = state.draft[fieldId];
		var entries = fieldId === 'voice-id' ? state.catalogs.voices
			: fieldId === 'avatar-id' ? state.catalogs.avatars
				: catalogForField('thinking-clip');
		var catalogKey = catalogKeyForField(fieldId);
		if (entries.length === 0) {
			if (typeof value === 'string' && value !== '') {
				node.textContent = 'Saved ID kept — the catalog is empty, so edit the ID manually if needed.';
			} else if (state.catalogErrors[catalogKey]) {
				node.textContent = 'Catalog unavailable — enter an ID manually.';
			} else {
				node.textContent = 'No catalog entries available — enter an ID manually.';
			}
			return;
		}
		if (typeof value === 'string' && value !== '') {
			var exists = entries.some(function (entry) { return entry.id === value; });
			if (!exists) {
				node.textContent = 'Saved ID is not in the catalog; it is kept as a fallback and can be edited here.';
				return;
			}
		}
		node.textContent = '';
	}

	function buildAnimationsTab() {
		var view = h('div', { className: 'tab-view tab-view--anim' });
		var top = h('div', { className: 'anim-top' });

		var thinking = h('div', { className: 'field anim-thinking' });
		var thinkingHead = h('div', { className: 'field-head' });
		thinkingHead.appendChild(h('label', {
			className: 'field-label',
			attrs: { 'for': 'thinking-select' },
			text: 'Thinking animation'
		}));
		thinkingHead.appendChild(h('span', { className: 'field-hint', attrs: { id: 'thinking-clip-counter' } }));
		thinking.appendChild(thinkingHead);
		var thinkingRow = h('div', { className: 'anim-thinking-row' });
		var thinkingSelect = h('select', {
			className: 'select',
			attrs: {
				id: 'thinking-select',
				'aria-label': 'Thinking animation',
				'aria-describedby': 'error-thinking-clip'
			}
		});
		populateCatalogSelect(thinkingSelect, 'thinking-clip', state.draft['thinking-clip']);
		thinkingSelect.addEventListener('change', function () {
			if (state.busy) return;
			state.draft['thinking-clip'] = thinkingSelect.value;
			var input = $('field-thinking-clip');
			if (input && input.value !== thinkingSelect.value) input.value = thinkingSelect.value;
			clearFieldError('thinking-clip');
			updateCounters();
			updateCatalogNote('thinking-clip');
			updateActionStates();
		});
		thinkingRow.appendChild(thinkingSelect);
		var thinkingInput = h('input', {
			className: 'input',
			attrs: {
				id: 'field-thinking-clip',
				type: 'text',
				autocomplete: 'off',
				spellcheck: 'false',
				placeholder: 'Or manual ID',
				'aria-label': 'Or enter a thinking clip ID',
				'aria-describedby': 'error-thinking-clip'
			}
		});
		thinkingInput.value = state.draft['thinking-clip'];
		thinkingInput.addEventListener('input', function () {
			if (state.busy) return;
			handleDraftFieldInput('thinking-clip', thinkingInput.value);
			refreshCatalogSelectFromValue('thinking-clip');
			updateCatalogNote('thinking-clip');
		});
		thinkingRow.appendChild(thinkingInput);
		thinking.appendChild(thinkingRow);
		thinking.appendChild(h('p', { className: 'field-note', attrs: { id: 'thinking-note' } }));
		thinking.appendChild(h('p', { className: 'field-error', attrs: { id: 'error-thinking-clip', role: 'alert' } }));
		top.appendChild(thinking);

		var filterField = h('div', { className: 'field anim-filter-field' });
		filterField.appendChild(h('label', {
			className: 'field-label',
			attrs: { 'for': 'anim-filter' },
			text: 'Filter animations in this tab'
		}));
		var filterInput = h('input', {
			className: 'input anim-filter',
			attrs: {
				id: 'anim-filter',
				type: 'search',
				autocomplete: 'off',
				spellcheck: 'false',
				placeholder: 'Filter by id (e.g. wave, idle...)',
				'aria-label': 'Filter animations in this tab'
			}
		});
		filterInput.value = state.filters['idle-set'] || '';
		filterInput.addEventListener('input', function () {
			var value = filterInput.value;
			logic.ID_SET_FIELDS.forEach(function (fieldId) { state.filters[fieldId] = value; });
			logic.ID_SET_FIELDS.forEach(function (fieldId) { renderChipGrid(fieldId); });
		});
		filterField.appendChild(filterInput);
		top.appendChild(filterField);
		view.appendChild(top);

		var grid = h('div', { className: 'anim-grid' });
		grid.appendChild(buildIdSetSection('idle-set', 'Idle', 'Add idle animation...'));
		grid.appendChild(buildIdSetSection('gesture-set', 'Gesture', 'Add gesture...'));
		grid.appendChild(buildIdSetSection('photo-poses', 'Photo poses', 'Add pose...'));
		view.appendChild(grid);
		return view;
	}

	function buildIdSetSection(fieldId, title, addPlaceholder) {
		var section = h('section', { className: 'idset-box', attrs: { 'data-field': fieldId } });
		var head = h('div', { className: 'idset-box-head' });
		head.appendChild(h('h3', { className: 'section-title', text: title }));
		head.appendChild(h('span', { className: 'idset-count', attrs: { id: 'idset-count-' + fieldId } }));
		section.appendChild(head);

		section.appendChild(h('div', { className: 'selected-list', attrs: { id: 'selected-' + fieldId } }));

		var foot = h('div', { className: 'idset-box-foot' });
		foot.appendChild(h('div', { className: 'chip-grid', attrs: { id: 'chips-' + fieldId } }));

		var manualRow = h('div', { className: 'manual-row' });
		var manualInput = h('input', {
			className: 'input idset-input',
			attrs: {
				id: 'idset-input-' + fieldId,
				type: 'text',
				autocomplete: 'off',
				spellcheck: 'false',
				placeholder: addPlaceholder,
				'aria-label': addPlaceholder,
				'aria-describedby': 'error-' + fieldId
			}
		});
		manualInput.value = state.pendingIds[fieldId] || '';
		manualInput.addEventListener('input', function () {
			if (state.busy) return;
			state.pendingIds[fieldId] = manualInput.value;
			if (state.errors[fieldId]) {
				delete state.errors[fieldId];
				renderFieldError(fieldId);
			}
			updateActionStates();
		});
		manualInput.addEventListener('keydown', function (event) {
			if (event.key !== 'Enter') return;
			event.preventDefault();
			if (state.busy) return;
			addManualId(fieldId);
		});
		var addBtn = h('button', {
			className: 'btn btn-secondary btn-small',
			attrs: { id: 'idset-add-' + fieldId, type: 'button' },
			text: 'Add'
		});
		addBtn.addEventListener('click', function () {
			if (state.busy) return;
			addManualId(fieldId);
		});
		manualRow.appendChild(manualInput);
		manualRow.appendChild(addBtn);
		foot.appendChild(manualRow);
		foot.appendChild(h('p', { className: 'field-error', attrs: { id: 'error-' + fieldId, role: 'alert' } }));
		section.appendChild(foot);
		return section;
	}

	/* ---------------- id-set interactions ---------------- */

	function refreshIdSetVisuals(fieldId, options) {
		if (state.loading || state.loadError) return;
		updateAnimationTabCount();
		var selectedEl = $('selected-' + fieldId);
		if (!selectedEl) return;
		var opts = options || {};
		var bounds = logic.LIMITS[fieldId];
		var items = Array.isArray(state.draft[fieldId]) ? state.draft[fieldId] : [];
		var catalog = catalogForField(fieldId);
		var byId = new Map();
		catalog.forEach(function (entry) { if (!byId.has(entry.id)) byId.set(entry.id, entry); });
		selectedEl.textContent = '';
		if (items.length === 0) {
			selectedEl.appendChild(h('p', { className: 'selected-empty', text: 'None selected yet.' }));
		} else {
			items.forEach(function (item) {
				var entry = byId.get(item);
				var row = h('div', {
					className: 'idset-item' + (entry ? '' : ' is-missing'),
					attrs: { title: entry ? (entry.label !== item ? entry.label + ' / ' + item : item) : item + ' (saved ID, not in catalog)' }
				});
				if (entry && entry.label && entry.label !== entry.id) {
					row.appendChild(h('span', { className: 'item-label', text: entry.label }));
					row.appendChild(h('span', { className: 'item-sep', attrs: { 'aria-hidden': 'true' }, text: '/' }));
					row.appendChild(h('span', { className: 'item-id', text: item }));
				} else {
					row.appendChild(h('span', { className: 'item-label', text: entry ? entry.label : item }));
				}
				if (!entry) row.appendChild(h('span', { className: 'item-saved', text: 'saved' }));
				var removeBtn = h('button', {
					className: 'item-remove',
					attrs: { type: 'button', 'aria-label': 'Remove ' + item },
					text: '\u00D7'
				});
				removeBtn.addEventListener('click', function () {
					if (state.busy) return;
					removeIdSetItem(fieldId, item);
				});
				row.appendChild(removeBtn);
				selectedEl.appendChild(row);
			});
		}
		var countEl = $('idset-count-' + fieldId);
		if (countEl) {
			countEl.textContent = items.length + ' / ' + bounds.maxItems + ' items';
			countEl.classList.toggle('is-over', items.length > bounds.maxItems);
		}
		renderChipGrid(fieldId, opts.focusId);
		renderFieldError(fieldId);
		if (opts.syncInput) {
			var input = $('idset-input-' + fieldId);
			if (input) input.value = state.pendingIds[fieldId] || '';
		}
	}

	function renderChipGrid(fieldId, focusId) {
		var grid = $('chips-' + fieldId);
		if (!grid) return;
		grid.textContent = '';
		var entries = catalogForField(fieldId);
		if (entries.length === 0) {
			var key = catalogKeyForField(fieldId);
			grid.appendChild(h('p', {
				className: 'catalog-empty',
				text: state.catalogErrors[key]
					? 'Catalog unavailable — add a valid ID manually.'
					: 'No catalog entries available — add a valid ID manually.'
			}));
			return;
		}
		var query = (state.filters[fieldId] || '').trim().toLowerCase();
		var filtered = entries.filter(function (entry) {
			if (query === '') return true;
			var label = typeof entry.label === 'string' ? entry.label.toLowerCase() : '';
			return label.indexOf(query) !== -1 || entry.id.toLowerCase().indexOf(query) !== -1;
		});
		if (filtered.length === 0) {
			grid.appendChild(h('p', { className: 'catalog-empty', text: 'No catalog entries match the filter.' }));
			return;
		}
		var items = state.draft[fieldId] || [];
		var focusButton = null;
		filtered.forEach(function (entry) {
			var selected = items.indexOf(entry.id) !== -1;
			var label = entry.label || entry.id;
			var chip = h('button', {
				className: 'chip' + (selected ? ' is-selected' : '') + (entry.available === false ? ' is-unavailable' : ''),
				attrs: {
					type: 'button',
					'aria-pressed': selected ? 'true' : 'false',
					'data-id': entry.id,
					title: entry.available === false ? label + ' (unavailable)' : label
				}
			});
			chip.appendChild(h('span', { className: 'chip-indicator', attrs: { 'aria-hidden': 'true' } }));
			chip.appendChild(h('span', { className: 'chip-label', text: label }));
			if (entry.label && entry.label !== entry.id) {
				chip.appendChild(h('span', { className: 'chip-id', text: entry.id }));
			}
			chip.addEventListener('click', function () {
				if (state.busy) return;
				toggleCatalogId(fieldId, entry.id);
			});
			grid.appendChild(chip);
			if (focusId && entry.id === focusId) focusButton = chip;
		});
		if (focusButton) {
			try {
				focusButton.focus({ preventScroll: true });
			} catch (error) {
				focusButton.focus();
			}
		}
	}

	function toggleCatalogId(fieldId, id) {
		var bounds = logic.LIMITS[fieldId];
		var result = logic.toggleIdSetItem(state.draft[fieldId], id, bounds);
		state.draft[fieldId] = result.items;
		if (result.error) state.errors[fieldId] = result.error.message;
		else delete state.errors[fieldId];
		refreshIdSetVisuals(fieldId, { focusId: id });
		renderSidebar();
		updateActionStates();
	}

	function removeIdSetItem(fieldId, id) {
		state.draft[fieldId] = (state.draft[fieldId] || []).filter(function (item) { return item !== id; });
		delete state.errors[fieldId];
		refreshIdSetVisuals(fieldId);
		renderSidebar();
		updateActionStates();
	}

	function addManualId(fieldId) {
		var bounds = logic.LIMITS[fieldId];
		var raw = typeof state.pendingIds[fieldId] === 'string' ? state.pendingIds[fieldId] : '';
		if (raw === '') {
			state.errors[fieldId] = logic.idSetErrorMessage('empty', bounds);
			refreshIdSetVisuals(fieldId);
			return;
		}
		var merged = logic.mergePendingIdSet(state.draft[fieldId], raw, bounds);
		if (merged.error) {
			state.errors[fieldId] = merged.error.message;
			refreshIdSetVisuals(fieldId);
			return;
		}
		state.draft[fieldId] = merged.items;
		state.pendingIds[fieldId] = '';
		delete state.errors[fieldId];
		refreshIdSetVisuals(fieldId, { syncInput: true });
		renderSidebar();
		var input = $('idset-input-' + fieldId);
		if (input) input.focus();
		updateActionStates();
	}

	/* ---------------- field errors and counters ---------------- */

	function errorTargets(fieldId) {
		var map = {
			'display-name': ['field-display-name'],
			'character-brief': ['field-character-brief'],
			'voice-id': ['field-voice-id', 'voice-select'],
			'avatar-id': ['field-avatar-id', 'avatar-select'],
			'thinking-clip': ['field-thinking-clip', 'thinking-select'],
			'idle-set': ['idset-input-idle-set'],
			'gesture-set': ['idset-input-gesture-set'],
			'photo-poses': ['idset-input-photo-poses'],
			'enabled': ['enabled-toggle']
		};
		var ids = map[fieldId] || [];
		var nodes = [];
		ids.forEach(function (id) {
			var node = $(id);
			if (node) nodes.push(node);
		});
		return nodes;
	}

	function renderFieldError(fieldId) {
		var node = $('error-' + fieldId);
		var message = state.errors[fieldId] || '';
		if (node) {
			node.textContent = message;
			node.hidden = message === '';
		}
		errorTargets(fieldId).forEach(function (target) {
			if (message) target.setAttribute('aria-invalid', 'true');
			else target.removeAttribute('aria-invalid');
		});
	}

	function clearFieldError(fieldId) {
		if (Object.prototype.hasOwnProperty.call(state.errors, fieldId)) {
			delete state.errors[fieldId];
		}
		renderFieldError(fieldId);
	}

	function handleDraftFieldInput(fieldId, value) {
		state.draft[fieldId] = value;
		if (Object.prototype.hasOwnProperty.call(state.errors, fieldId)) {
			delete state.errors[fieldId];
			renderFieldError(fieldId);
		}
		updateCounters();
		if (fieldId === 'display-name') {
			updateHeaderIdentity();
			renderSidebar();
		}
		updateActionStates();
	}

	function updateCounters() {
		function setCounter(id, used, max) {
			var node = $(id);
			if (!node) return;
			node.textContent = used + ' / ' + max + ' bytes';
			node.classList.toggle('is-over', used > max);
		}
		setCounter('display-name-counter', logic.utf8ByteLength(state.draft['display-name'] || ''), logic.LIMITS['display-name'].maxBytes);
		setCounter('character-brief-counter', logic.utf8ByteLength(state.draft['character-brief'] || ''), logic.LIMITS['character-brief'].maxBytes);
		setCounter('voice-id-counter', logic.utf8ByteLength(state.draft['voice-id'] || ''), logic.LIMITS['voice-id'].maxBytes);
		setCounter('avatar-id-counter', logic.utf8ByteLength(state.draft['avatar-id'] || ''), logic.LIMITS['avatar-id'].maxBytes);
		setCounter('thinking-clip-counter', logic.utf8ByteLength(state.draft['thinking-clip'] || ''), logic.LIMITS['thinking-clip'].maxBytes);
	}

	function focusField(fieldId) {
		var map = {
			'display-name': 'field-display-name',
			'character-brief': 'field-character-brief',
			'voice-id': 'field-voice-id',
			'avatar-id': 'field-avatar-id',
			'thinking-clip': 'field-thinking-clip',
			'idle-set': 'idset-input-idle-set',
			'gesture-set': 'idset-input-gesture-set',
			'photo-poses': 'idset-input-photo-poses',
			'enabled': 'enabled-toggle'
		};
		var node = $(map[fieldId]);
		if (node) {
			try {
				node.focus();
			} catch (error) {
				// Focus is best effort.
			}
		}
	}

	function updateCatalogDependentUI() {
		if (state.loading || state.loadError) return;
		['voice-id', 'avatar-id', 'thinking-clip'].forEach(function (fieldId) {
			refreshCatalogSelectFromValue(fieldId);
			updateCatalogNote(fieldId);
		});
		logic.ID_SET_FIELDS.forEach(function (fieldId) {
			if ($('selected-' + fieldId)) refreshIdSetVisuals(fieldId);
		});
	}

	/* ---------------- navigation, selection, guard dialogs ---------------- */

	function handleRowClick(recordId) {
		if (state.busy || state.loading || state.loadError) return;
		var record = findRecord(recordId);
		if (!record) return;
		var same = state.editingMode === 'edit' && state.editingId === recordId;
		if (same) {
			if (!isDirty() && state.selection !== recordId) persistSelection(recordId);
			return;
		}
		var proceed = function () {
			openRecord(recordId);
			renderAll();
			if (state.selection !== recordId) persistSelection(recordId);
		};
		if (isDirty()) {
			openUnsavedDialog({ type: 'switch', recordId: recordId, label: logic.recordLabel(record) });
		} else {
			proceed();
		}
	}

	function persistSelection(recordId) {
		if (state.busy) return Promise.resolve();
		if (!findRecord(recordId)) return Promise.resolve();
		if (state.selection === recordId) return Promise.resolve();
		state.busy = true;
		state.notice = null;
		state.conflict = null;
		updateActionStates();
		renderBanners();
		return recordsSelect(state.revision, recordId).then(function (result) {
			state.selection = recordId;
			if (result && typeof result.revision === 'number') state.revision = result.revision;
			state.busy = false;
			renderSidebar();
			updateActionStates();
		}).catch(function (error) {
			state.busy = false;
			if (error && error.code === 'E_REVISION') {
				state.conflict = { kind: 'select', recordId: recordId };
			} else {
				state.notice = { kind: 'error', text: errorText(error) };
			}
			renderBanners();
			updateActionStates();
			renderSidebar();
		});
	}

	function enterCreateMode() {
		state.editingMode = 'create';
		state.editingId = null;
		state.draft = logic.emptyDraft();
		state.baseline = logic.emptyDraft();
		resetPendingIds();
		clearErrors();
		state.conflict = null;
		state.notice = null;
		state.activeTab = 'general';
		state.filters = { 'idle-set': '', 'gesture-set': '', 'photo-poses': '' };
		renderAll();
		focusField('display-name');
	}

	function attemptNewProfile() {
		if (state.loading || state.loadError || state.busy) return;
		var limit = maxRecords();
		if (state.records.length >= limit) {
			state.notice = {
				kind: 'error',
				text: 'Profile limit reached (' + limit + ' of ' + limit + '). Delete a profile before creating another.'
			};
			renderBanners();
			return;
		}
		if (state.editingMode === 'create') {
			focusField('display-name');
			return;
		}
		if (isDirty()) openUnsavedDialog({ type: 'new' });
		else enterCreateMode();
	}

	function attemptClose() {
		if (state.busy) return;
		if (isDirty()) openUnsavedDialog({ type: 'close' });
		else requestClose();
	}

	function attemptCancel() {
		if (state.busy || state.loading || state.loadError) return;
		if (state.editingMode === 'create') {
			resetPendingIds();
			clearErrors();
			state.conflict = null;
			state.notice = null;
			var fallbackId = null;
			if (state.selection && findRecord(state.selection)) fallbackId = state.selection;
			else if (state.records.length > 0) fallbackId = state.records[0].id;
			if (fallbackId && openRecord(fallbackId)) {
				renderAll();
			} else {
				state.editingMode = 'none';
				state.editingId = null;
				state.draft = logic.emptyDraft();
				state.baseline = logic.emptyDraft();
				renderAll();
			}
			return;
		}
		if (state.editingMode === 'edit') {
			state.draft = logic.draftFromRecord(state.baseline);
			resetPendingIds();
			clearErrors();
			state.conflict = null;
			state.notice = null;
			renderAll();
		}
	}

	function openUnsavedDialog(action) {
		state.dialog = { kind: 'unsaved', action: action };
		renderDialog();
	}

	function executeUnsavedAction(action) {
		if (!action) return;
		if (action.type === 'close') {
			requestClose();
			return;
		}
		if (action.type === 'new') {
			enterCreateMode();
			return;
		}
		if (action.type === 'switch') {
			if (!findRecord(action.recordId)) {
				state.notice = { kind: 'error', text: logic.describeError('E_RECORD_MISSING') };
				renderAll();
				return;
			}
			openRecord(action.recordId);
			renderAll();
			if (state.selection !== action.recordId) persistSelection(action.recordId);
		}
	}

	/* ---------------- dialogs ---------------- */

	function renderDialog() {
		var layer = $('dialog-layer');
		if (!layer) return;
		layer.textContent = '';
		if (!state.dialog) {
			layer.hidden = true;
			return;
		}
		layer.hidden = false;
		var dialog = h('div', {
			className: 'dialog',
			attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'dialog-title' }
		});
		if (state.dialog.kind === 'delete') {
			var record = findRecord(state.dialog.recordId);
			var label = state.dialog.label || (record ? logic.recordLabel(record) : state.dialog.recordId);
			dialog.appendChild(h('h3', { className: 'dialog-title', attrs: { id: 'dialog-title' }, text: 'Delete profile?' }));
			dialog.appendChild(h('p', {
				className: 'dialog-body',
				text: 'Delete “' + label + '” from Profile Manager? This permanently removes the profile and cannot be undone.'
			}));
			var actions = h('div', { className: 'dialog-actions' });
			var keep = h('button', {
				className: 'btn btn-secondary',
				attrs: { type: 'button', 'data-autofocus': 'true' },
				text: 'Keep profile'
			});
			keep.addEventListener('click', cancelDialog);
			var remove = h('button', {
				className: 'btn btn-danger',
				attrs: { type: 'button' },
				text: 'Delete profile'
			});
			remove.addEventListener('click', function () {
				var recordId = state.dialog ? state.dialog.recordId : null;
				closeDialog();
				if (recordId) deleteProfile(recordId);
			});
			actions.appendChild(keep);
			actions.appendChild(remove);
			dialog.appendChild(actions);
		} else if (state.dialog.kind === 'unsaved') {
			var unsavedAction = state.dialog.action;
			var bodyText = 'You have unsaved changes. Leave without saving?';
			var confirmText = 'Discard changes';
			if (unsavedAction.type === 'switch') {
				bodyText = 'Discard your unsaved changes and open “' + unsavedAction.label + '”?';
			} else if (unsavedAction.type === 'new') {
				bodyText = 'Discard your unsaved changes and start a new profile?';
			} else if (unsavedAction.type === 'close') {
				confirmText = 'Leave without saving';
			}
			dialog.appendChild(h('h3', { className: 'dialog-title', attrs: { id: 'dialog-title' }, text: 'Unsaved changes' }));
			dialog.appendChild(h('p', { className: 'dialog-body', text: bodyText }));
			var unsavedActions = h('div', { className: 'dialog-actions' });
			var stay = h('button', {
				className: 'btn btn-secondary',
				attrs: { type: 'button', 'data-autofocus': 'true' },
				text: 'Keep editing'
			});
			stay.addEventListener('click', cancelDialog);
			var discard = h('button', {
				className: 'btn btn-danger',
				attrs: { type: 'button' },
				text: confirmText
			});
			discard.addEventListener('click', function () {
				var action = state.dialog ? state.dialog.action : null;
				closeDialog();
				executeUnsavedAction(action);
			});
			unsavedActions.appendChild(stay);
			unsavedActions.appendChild(discard);
			dialog.appendChild(unsavedActions);
		}
		layer.appendChild(dialog);
		var autofocus = dialog.querySelector('[data-autofocus]');
		if (autofocus) {
			try {
				autofocus.focus();
			} catch (error) {
				// Focus is best effort.
			}
		}
	}

	function cancelDialog() {
		if (!state.dialog) return;
		closeDialog();
	}

	function closeDialog() {
		state.dialog = null;
		renderDialog();
	}

	function requestDelete() {
		if (state.busy || state.editingMode !== 'edit' || !state.editingId) return;
		var record = findRecord(state.editingId);
		if (!record) return;
		state.dialog = { kind: 'delete', recordId: record.id, label: logic.recordLabel(record) };
		renderDialog();
	}

	/* ---------------- record writes ---------------- */

	async function saveProfile() {
		if (state.busy || state.saving || state.loading || state.loadError) return;
		if (state.editingMode !== 'edit' && state.editingMode !== 'create') return;

		var prepared = logic.prepareSave(state.draft, state.pendingIds);
		if (!prepared.ok) {
			state.errors = prepared.errors;
			var firstId = Object.keys(prepared.errors)[0];
			if (firstId && FIELD_TABS[firstId]) state.activeTab = FIELD_TABS[firstId];
			state.notice = { kind: 'error', text: 'Check the highlighted fields before saving.' };
			state.conflict = null;
			renderAll();
			if (firstId) focusField(firstId);
			return;
		}

		state.errors = {};
		ALL_FIELD_IDS.forEach(renderFieldError);
		state.notice = null;
		state.conflict = null;
		state.saving = true;
		state.busy = true;
		renderBanners();
		updateActionStates();

		var wasCreate = state.editingMode === 'create';
		try {
			if (wasCreate) {
				var createdValues = cloneRecordValues(prepared.values);
				var created = await recordsCreate(state.revision, createdValues);
				var newId = created && typeof created.id === 'string' ? created.id : null;
				if (!newId) throw { code: 'E_INTERNAL', message: 'The Mod Host did not return a profile id.' };
				if (created && typeof created.revision === 'number') state.revision = created.revision;
				state.records = state.records.concat([{ id: newId, values: cloneRecordValues(createdValues) }]);
				state.editingMode = 'edit';
				state.editingId = newId;
				state.draft = logic.draftFromRecord(createdValues);
				state.baseline = logic.draftFromRecord(createdValues);
				resetPendingIds();
				state.errors = {};
				try {
					var selected = await recordsSelect(state.revision, newId);
					state.selection = newId;
					if (selected && typeof selected.revision === 'number') state.revision = selected.revision;
				} catch (selectError) {
					if (selectError && selectError.code === 'E_REVISION') {
						state.conflict = { kind: 'select', recordId: newId };
					} else {
						state.notice = {
							kind: 'error',
							text: 'The profile was created, but it could not be selected. ' + errorText(selectError)
						};
					}
				}
				if (!state.conflict && !state.notice) showToast('Profile created.');
			} else {
				var recordId = state.editingId;
				var editedValues = cloneRecordValues(prepared.values);
				var edited = await recordsEdit(state.revision, recordId, editedValues);
				if (edited && typeof edited.revision === 'number') state.revision = edited.revision;
				state.records = state.records.map(function (record) {
					return record.id === recordId ? { id: record.id, values: cloneRecordValues(editedValues) } : record;
				});
				state.draft = logic.draftFromRecord(editedValues);
				state.baseline = logic.draftFromRecord(editedValues);
				resetPendingIds();
				state.errors = {};
				showToast('Profile saved.');
			}
			state.saving = false;
			state.busy = false;
			renderAll();
		} catch (error) {
			state.saving = false;
			state.busy = false;
			if (error && error.code === 'E_REVISION') {
				state.conflict = {
					kind: wasCreate ? 'save-new' : 'save-edit',
					recordId: wasCreate ? null : state.editingId
				};
			} else {
				state.notice = { kind: 'error', text: errorText(error) };
			}
			renderAll();
		}
	}

	async function deleteProfile(recordId) {
		if (state.busy) return;
		if (!findRecord(recordId)) {
			state.notice = { kind: 'error', text: logic.describeError('E_RECORD_MISSING') };
			renderAll();
			return;
		}
		state.busy = true;
		state.notice = null;
		state.conflict = null;
		renderBanners();
		updateActionStates();
		try {
			var result = await recordsDelete(state.revision, recordId);
			if (result && typeof result.revision === 'number') state.revision = result.revision;
			var oldIndex = state.records.findIndex(function (record) { return record.id === recordId; });
			state.records = state.records.filter(function (record) { return record.id !== recordId; });
			if (state.selection === recordId) state.selection = null;
			state.busy = false;
			if (state.records.length > 0) {
				var nextIndex = Math.min(oldIndex < 0 ? 0 : oldIndex, state.records.length - 1);
				openRecord(state.records[nextIndex].id);
			} else {
				state.editingMode = 'none';
				state.editingId = null;
				state.draft = logic.emptyDraft();
				state.baseline = logic.emptyDraft();
				resetPendingIds();
				clearErrors();
				state.activeTab = 'general';
			}
			showToast('Profile deleted.');
			renderAll();
		} catch (error) {
			state.busy = false;
			if (error && error.code === 'E_REVISION') {
				state.conflict = { kind: 'delete', recordId: recordId };
			} else {
				state.notice = { kind: 'error', text: errorText(error) };
			}
			renderAll();
		}
	}

	/* ---------------- companion writes ---------------- */

	async function applyCompanion() {
		if (state.busy) return;
		if (state.editingMode !== 'edit' || !state.editingId) {
			state.notice = { kind: 'error', text: 'Save the profile before applying it to the companion.' };
			renderBanners();
			return;
		}
		if (!findRecord(state.editingId)) {
			state.notice = { kind: 'error', text: logic.describeError('E_RECORD_MISSING') };
			renderAll();
			return;
		}
		if (isDirty()) {
			state.notice = { kind: 'error', text: 'Save your changes before applying this profile to the companion.' };
			renderBanners();
			return;
		}
		var recordId = state.editingId;
		state.busy = true;
		state.notice = null;
		state.conflict = null;
		renderBanners();
		updateActionStates();
		try {
			if (state.selection !== recordId) {
				var selected = await recordsSelect(state.revision, recordId);
				state.selection = recordId;
				if (selected && typeof selected.revision === 'number') state.revision = selected.revision;
			}
			await companionApplyRequest({
				screenId: SCREEN_ID,
				expectedRevision: state.revision,
				recordId: recordId,
				takeover: false,
				expectedOwner: null,
				expectedAppliedRevision: null
			});
			await refreshCompanion({ silent: true });
			state.busy = false;
			showToast('Applied to companion.');
			renderAll();
		} catch (error) {
			state.busy = false;
			if (error && error.code === 'E_REVISION') {
				state.conflict = { kind: 'apply', recordId: recordId };
			} else {
				state.notice = { kind: 'error', text: errorText(error) };
			}
			renderAll();
		}
	}

	async function clearCompanion() {
		if (state.busy) return;
		state.busy = true;
		state.notice = null;
		state.conflict = null;
		renderBanners();
		updateActionStates();
		try {
			await companionClearRequest();
			await refreshCompanion({ silent: true });
			state.busy = false;
			showToast('Companion projection cleared.');
			renderAll();
		} catch (error) {
			state.busy = false;
			state.notice = { kind: 'error', text: errorText(error) };
			renderAll();
		}
	}

	/* ---------------- conflict recovery ---------------- */

	async function reloadLatestAndDiscard() {
		if (state.busy) return;
		state.busy = true;
		updateActionStates();
		renderBanners();
		try {
			var view = await recordsLoad();
			if (view && view.problem) {
				state.busy = false;
				state.loading = false;
				state.loadError = 'Stored profile data could not be read (' + view.problem + '). Your data was not changed.';
				state.conflict = null;
				state.notice = null;
				renderAll();
				return;
			}
			applyViewRecords(view);
			state.busy = false;
			state.loading = false;
			state.loadError = null;
			state.conflict = null;
			state.notice = null;
			clearErrors();
			resetPendingIds();
			var preferred = null;
			if (state.editingMode === 'edit' && state.editingId && findRecord(state.editingId)) {
				preferred = state.editingId;
			} else if (state.selection && findRecord(state.selection)) {
				preferred = state.selection;
			} else if (state.records.length > 0) {
				preferred = state.records[0].id;
			}
			if (preferred && openRecord(preferred)) {
				// openRecord reset draft/baseline from fresh data.
			} else {
				state.editingMode = 'none';
				state.editingId = null;
				state.draft = logic.emptyDraft();
				state.baseline = logic.emptyDraft();
			}
			await refreshCompanion();
			showToast('Reloaded latest data.');
			renderAll();
		} catch (error) {
			state.busy = false;
			state.notice = { kind: 'error', text: errorText(error) };
			renderAll();
		}
	}

	async function overwriteLatest() {
		if (state.busy) return;
		var conflict = state.conflict;
		if (!conflict) return;
		state.busy = true;
		state.notice = null;
		updateActionStates();
		renderBanners();
		var view;
		try {
			view = await recordsLoad();
		} catch (error) {
			state.busy = false;
			state.notice = { kind: 'error', text: errorText(error) };
			renderAll();
			return;
		}
		if (view && view.problem) {
			state.busy = false;
			state.notice = {
				kind: 'error',
				text: 'Stored profile data could not be read (' + view.problem + ').'
			};
			renderAll();
			return;
		}
		applyViewRecords(view);
		state.conflict = null;
		state.busy = false;
		renderAll();

		if (conflict.kind === 'save-new' || conflict.kind === 'save-edit') {
			if (conflict.kind === 'save-edit' && !findRecord(conflict.recordId || state.editingId)) {
				state.notice = { kind: 'error', text: logic.describeError('E_RECORD_MISSING') };
				renderAll();
				return;
			}
			await saveProfile();
			return;
		}
		if (conflict.kind === 'delete') {
			if (!findRecord(conflict.recordId)) {
				if (state.editingId === conflict.recordId) {
					if (state.records.length > 0) openRecord(state.records[0].id);
					else {
						state.editingMode = 'none';
						state.editingId = null;
						state.draft = logic.emptyDraft();
						state.baseline = logic.emptyDraft();
						resetPendingIds();
						clearErrors();
					}
				}
				showToast('Profile was already removed.');
				renderAll();
				return;
			}
			await deleteProfile(conflict.recordId);
			return;
		}
		if (conflict.kind === 'select') {
			if (!findRecord(conflict.recordId)) {
				state.notice = { kind: 'error', text: logic.describeError('E_RECORD_MISSING') };
				renderAll();
				return;
			}
			if (!(state.editingMode === 'edit' && state.editingId === conflict.recordId)) {
				openRecord(conflict.recordId);
				renderAll();
			}
			await persistSelection(conflict.recordId);
			return;
		}
		if (conflict.kind === 'apply') {
			await applyCompanion();
			return;
		}
		renderAll();
	}

	/* ---------------- init ---------------- */

	function init() {
		window.addEventListener('message', onMessage);
		var search = $('profile-search');
		if (search) {
			search.addEventListener('input', function () {
				state.search = search.value;
				renderSidebar();
			});
		}
		var newBtn = $('new-btn');
		if (newBtn) newBtn.addEventListener('click', attemptNewProfile);
		var closeBtn = $('close-btn');
		if (closeBtn) closeBtn.addEventListener('click', attemptClose);
		var dialogLayer = $('dialog-layer');
		if (dialogLayer) {
			dialogLayer.addEventListener('click', function (event) {
				if (event.target === dialogLayer) cancelDialog();
			});
		}
		document.addEventListener('keydown', function (event) {
			if (event.key === 'Escape' && state.dialog) {
				event.preventDefault();
				cancelDialog();
			}
		});
		bootstrap();
	}

	if (document.readyState === 'loading') {
		document.addEventListener('DOMContentLoaded', init);
	} else {
		init();
	}
})();
