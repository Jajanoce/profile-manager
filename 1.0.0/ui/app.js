// Profile Manager screen for the modora-mod-ui v1 bridge.
// DOM and postMessage only. Validation, migration and settings.apply live in logic.js.
(function () {
	'use strict';

	var logic = window.ProfileManagerLogic;
	if (!logic) return;

	var SCREEN_ID = 'profiles';
	var PROTOCOL = 'modora-mod-ui';
	var VERSION = 1;
	var REQUEST_TIMEOUT_MS = 15000;
	var THEME_TOKENS = [
		'--l0', '--l1', '--l2', '--l3', '--l4',
		'--ink', '--ink-2', '--ink-3',
		'--edge', '--in-edge', '--hairline', '--plate', '--seam',
		'--color-signal', '--color-signal-text', '--color-on-signal',
		'--color-focus', '--ok', '--ok-text', '--danger', '--danger-edge', '--on-danger'
	];
	var TOKEN_ALIAS = {
		'--color-signal': '--signal',
		'--color-signal-text': '--signal-text',
		'--color-on-signal': '--on-signal',
		'--danger': '--danger-text'
	};
	var TABS = [
		{ id: 'identity', n: '01', label: 'Identity & Prompts' },
		{ id: 'appearance', n: '02', label: 'Appearance & Voice' },
		{ id: 'anims', n: '03', label: 'Animations' }
	];

	var state = {
		loading: true,
		loadError: null,
		screen: null,
		records: [],
		selection: null,
		revision: 0,
		activeId: null,
		manualStrip: false,
		stripMessage: logic.MANUAL_STRIP_MESSAGE,
		editingMode: 'none',
		editingId: null,
		draft: logic.migrateRecordValues({}),
		baseline: logic.migrateRecordValues({}),
		errors: {},
		activeTab: 'identity',
		search: '',
		catalog: emptyCatalog(),
		catalogError: null,
		currentSettings: null,
		defaultSystemPrompt: '',
		busy: false,
		saving: false,
		notice: null,
		dialog: null,
		storageWarned: false,
		hostStandbySupported: false,
		ownStandbyPending: false,
		ownStandbyRevision: null,
		previewSupported: true,
		previewingId: null
	};

	var pendingRequests = new Map();
	var requestCounter = 0;

	function emptyCatalog() {
		return { avatars: [], ttsProviders: [], animations: { idleCandidates: [], thinkingOptions: [], emotes: [] } };
	}

	function $(id) {
		return document.getElementById(id);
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
		var children = Array.prototype.slice.call(arguments, 2);
		children.forEach(function (child) {
			if (child === null || child === undefined || child === false) return;
			if (child instanceof Node) node.appendChild(child);
			else node.appendChild(document.createTextNode(String(child)));
		});
		return node;
	}

	function svgEl(name, attrs) {
		var node = document.createElementNS('http://www.w3.org/2000/svg', name);
		Object.keys(attrs || {}).forEach(function (key) { node.setAttribute(key, attrs[key]); });
		return node;
	}

	function checkIcon() {
		var svg = svgEl('svg', { viewBox: '0 0 12 12', fill: 'none', stroke: '#161615', 'stroke-width': '2' });
		svg.appendChild(svgEl('path', { d: 'M2 6.3 4.8 9 10 3.2' }));
		return svg;
	}

	function silhouette() {
		var svg = svgEl('svg', { class: 'sil', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.6' });
		svg.appendChild(svgEl('circle', { cx: '12', cy: '7.5', r: '3.6' }));
		svg.appendChild(svgEl('path', { d: 'M4.8 20.5c.6-4 3.6-6.2 7.2-6.2s6.6 2.2 7.2 6.2' }));
		return svg;
	}

	function session() {
		return { selectedId: state.editingId || state.selection, activeId: state.activeId };
	}

	function safeStorage() {
		try {
			var store = window.localStorage;
			if (!store) return null;
			return {
				getItem: function (key) { return store.getItem(key); },
				setItem: function (key, value) { store.setItem(key, value); },
				removeItem: function (key) { store.removeItem(key); }
			};
		} catch (error) {
			return null;
		}
	}

	function persistExplicit(explicit, id) {
		var ok = logic.writeActiveProfileState(safeStorage(), { explicit: explicit, id: id || null });
		if (!ok && !state.storageWarned) {
			state.storageWarned = true;
			state.notice = {
				kind: 'error',
				text: 'Active profile could not be stored in this sandbox, so Deactivate may not survive Reload.'
			};
		}
		return ok;
	}

	function applyLocalStorageAction(action, id) {
		if (action === 'write-standby') return persistExplicit('standby', null);
		if (action === 'write-active') return persistExplicit('active', id || null);
		if (action === 'clear') {
			// Host standby is authoritative. Clearing the M1 key is best-effort and
			// must not warn that Deactivate will fail to survive Reload.
			logic.writeActiveProfileState(safeStorage(), { explicit: null });
			return true;
		}
		return false;
	}

	function standbyContext() {
		return {
			ownRequest: state.ownStandbyPending === true,
			ownRevision: state.ownStandbyRevision,
			activeId: state.activeId,
			selectedId: state.editingId || state.selection,
			hostSupported: state.hostStandbySupported === true,
		};
	}

	function applyStandbyDecision(decision) {
		if (!decision || decision.kind === 'ignore' || decision.kind === 'keep') return;
		if (decision.recordsMutation || decision.companionClear || decision.settingsApply) return;
		if (decision.localStorageAction) applyLocalStorageAction(decision.localStorageAction, decision.activeId);
		if (decision.activeId !== undefined) state.activeId = decision.activeId;
		if (decision.manualStrip !== undefined) state.manualStrip = decision.manualStrip === true;
		if (decision.stripMessage) state.stripMessage = decision.stripMessage;
		if (decision.ownRevision != null) state.ownStandbyRevision = decision.ownRevision;
		if (!state.loading && !state.loadError) renderAll();
	}

	function maxRecords() {
		if (state.screen && typeof state.screen.maxRecords === 'number' && state.screen.maxRecords > 0) {
			return state.screen.maxRecords;
		}
		return logic.LIMITS.maxRecords;
	}

	function findRecord(id) {
		for (var i = 0; i < state.records.length; i += 1) {
			if (state.records[i].id === id) return state.records[i];
		}
		return null;
	}

	function isDirty() {
		return logic.profileDirty(state.draft, state.baseline);
	}

	function selectedName() {
		var raw = state.draft && typeof state.draft['display-name'] === 'string' ? state.draft['display-name'].trim() : '';
		if (state.editingMode === 'create') return raw || 'New profile';
		if (state.editingMode === 'edit') return raw || state.editingId || 'Profile';
		return '';
	}

	function selectedIsActive() {
		return state.editingMode === 'edit' && !!state.editingId && state.editingId === state.activeId;
	}

	/* ---------------- bridge ---------------- */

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
		if (event.source !== window.parent && event.source !== window) return;
		var data = event.data;
		if (!data || typeof data !== 'object') return;
		if (data.protocol !== PROTOCOL || data.version !== VERSION) return;
		if (data.event === 'theme.changed') {
			applyTheme(data.data);
			return;
		}
		if (data.event === 'settings.changed') {
			onSettingsEvent(data.data);
			return;
		}
		if (data.event === 'standby.changed') {
			onStandbyEvent(data.data);
			return;
		}
		if (typeof data.id !== 'string') return;
		var pending = pendingRequests.get(data.id);
		if (!pending) return;
		pendingRequests.delete(data.id);
		window.clearTimeout(pending.timer);
		if (data.ok === true) pending.resolve(data.result === undefined ? null : data.result);
		else if (data.ok === false && data.error && typeof data.error === 'object') {
			pending.reject({ code: data.error.code, message: data.error.message });
		} else if (data.ok === false && typeof data.code === 'string') {
			pending.reject({ code: data.code, message: data.message });
		} else pending.reject({ code: 'E_INTERNAL', message: 'Malformed response from the Mod Host.' });
	}

	function errorText(error) {
		return logic.bridgeErrorText(error);
	}

	function applyTheme(theme) {
		if (!theme || typeof theme !== 'object') return;
		var root = document.documentElement;
		if (theme.mode === 'light' || theme.mode === 'dark') root.setAttribute('data-theme', theme.mode);
		var tokens = theme.tokens && typeof theme.tokens === 'object' ? theme.tokens : {};
		THEME_TOKENS.forEach(function (token) {
			var value = tokens[token];
			if (typeof value === 'string' && value.trim() !== '') {
				root.style.setProperty(token, value.trim());
				if (TOKEN_ALIAS[token]) root.style.setProperty(TOKEN_ALIAS[token], value.trim());
			} else {
				root.style.removeProperty(token);
			}
		});
	}

	function normalizeCatalog(raw) {
		var source = raw && typeof raw === 'object' ? raw : {};
		var animations = source.animations && typeof source.animations === 'object' ? source.animations : {};
		function options(list) {
			if (!Array.isArray(list)) return [];
			return list.filter(function (entry) {
				return entry && typeof entry.id === 'string' && entry.id.length > 0;
			});
		}
		return {
			avatars: options(source.avatars),
			ttsProviders: Array.isArray(source.ttsProviders) ? source.ttsProviders.filter(function (entry) {
				return entry && typeof entry.id === 'string' && entry.id.length > 0;
			}) : [],
			animations: {
				idleCandidates: options(animations.idleCandidates),
				thinkingOptions: options(animations.thinkingOptions),
				emotes: options(animations.emotes)
			}
		};
	}

	function rememberSettings(snapshot) {
		if (!snapshot || typeof snapshot !== 'object' || !snapshot.currentSettings) return;
		state.currentSettings = snapshot.currentSettings;
		state.defaultSystemPrompt = typeof snapshot.currentSettings.defaultSystemPrompt === 'string'
			? snapshot.currentSettings.defaultSystemPrompt
			: '';
		if (logic.standbySnapshot(snapshot.standby)) state.hostStandbySupported = true;
	}

	function onStandbyEvent(standby) {
		if (logic.standbySnapshot(standby)) state.hostStandbySupported = true;
		var decision = logic.classifyStandbySignal(standby, standbyContext());
		applyStandbyDecision(decision);
	}

	function onSettingsEvent(snapshot) {
		rememberSettings(snapshot);
		if (snapshot && snapshot.standby) onStandbyEvent(snapshot.standby);
	}

	/* ---------------- load ---------------- */

	function applyRecords(view) {
		var safe = view && typeof view === 'object' ? view : {};
		state.screen = safe.screen && typeof safe.screen === 'object' ? safe.screen : state.screen;
		var records = Array.isArray(safe.records) ? safe.records : [];
		state.records = records.filter(function (record) {
			return record && typeof record.id === 'string' && record.values && typeof record.values === 'object';
		}).map(function (record) {
			return { id: record.id, values: JSON.parse(JSON.stringify(record.values)) };
		});
		state.selection = typeof safe.selection === 'string' ? safe.selection : null;
		state.revision = typeof safe.revision === 'number' ? safe.revision : 0;
	}

	function openRecord(id) {
		var record = findRecord(id);
		if (!record) return false;
		state.editingMode = 'edit';
		state.editingId = id;
		state.draft = logic.migrateRecordValues(record.values);
		state.baseline = logic.migrateRecordValues(record.values);
		state.errors = {};
		return true;
	}

	function enterCreate() {
		state.editingMode = 'create';
		state.editingId = null;
		state.draft = logic.migrateRecordValues({});
		state.baseline = logic.migrateRecordValues({});
		state.errors = {};
		state.activeTab = 'identity';
		state.notice = null;
	}

	function resolveActiveFromHost(snapshot) {
		var stored = logic.readActiveProfileState(safeStorage());
		var standby = snapshot && snapshot.standby;
		var supported = logic.standbySnapshot(standby) !== null;
		if (supported) state.hostStandbySupported = true;
		var resolved = logic.reconcileStandby({
			hostSupported: supported,
			stored: stored,
			records: state.records,
			settings: snapshot && snapshot.currentSettings,
			standby: standby
		});
		state.activeId = resolved.activeId;
		state.manualStrip = resolved.manualStrip === true;
		state.stripMessage = resolved.stripMessage || logic.MANUAL_STRIP_MESSAGE;
		if (!supported && resolved.manualStrip) applyLocalStorageAction('write-standby');
		else if (!supported && resolved.source === 'settings-match' && resolved.activeId) {
			applyLocalStorageAction('write-active', resolved.activeId);
		}
	}

	function previewTabFromLocation() {
		try {
			var tab = new URLSearchParams(window.location.search).get('tab');
			if (tab === 'identity' || tab === 'appearance' || tab === 'anims') return tab;
		} catch (error) {}
		return null;
	}

	function bootstrap() {
		state.loading = true;
		state.loadError = null;
		state.notice = null;
		state.dialog = null;
		renderDialog();
		renderAll();
		sendRequest('theme.get').then(applyTheme).catch(function () {});
		var recordsPromise = sendRequest('records.load', { screenId: SCREEN_ID });
		var settingsPromise = sendRequest('settings.get');
		var catalogPromise = sendRequest('settings.catalog');
		catalogPromise.then(function (catalog) {
			state.catalog = normalizeCatalog(catalog);
			state.catalogError = null;
		}).catch(function (error) {
			state.catalog = emptyCatalog();
			state.catalogError = errorText(error);
		}).then(function () {
			if (!state.loading && !state.loadError) renderAll();
		});
		Promise.all([
			recordsPromise.then(function (view) { return { view: view }; }).catch(function (error) { return { error: error }; }),
			settingsPromise.then(function (snapshot) { return { snapshot: snapshot }; }).catch(function (error) { return { error: error }; })
		]).then(function (results) {
			var recordsResult = results[0];
			var settingsResult = results[1];
			state.loading = false;
			if (recordsResult.error) {
				state.loadError = errorText(recordsResult.error);
				renderAll();
				return;
			}
			if (recordsResult.view && recordsResult.view.problem) {
				state.loadError = 'Stored profile data could not be read (' + recordsResult.view.problem + '). Your data was not changed.';
				renderAll();
				return;
			}
			applyRecords(recordsResult.view);
			if (settingsResult.snapshot) rememberSettings(settingsResult.snapshot);
			else if (settingsResult.error) {
				state.notice = { kind: 'error', text: 'Companion settings are unavailable. ' + errorText(settingsResult.error) };
			}
			resolveActiveFromHost(settingsResult.snapshot || null);
			var openId = null;
			if (state.selection && findRecord(state.selection)) openId = state.selection;
			else if (state.activeId && findRecord(state.activeId)) openId = state.activeId;
			else if (state.records.length > 0) openId = state.records[0].id;
			if (openId) openRecord(openId);
			else {
				state.editingMode = 'none';
				state.editingId = null;
			}
			var previewTab = previewTabFromLocation();
			if (previewTab) {
				state.activeTab = previewTab;
				document.documentElement.dataset.view = previewTab;
			}
			renderAll();
		});
	}

	/* ---------------- sidebar ---------------- */

	function visibleRecords() {
		var query = state.search.trim().toLowerCase();
		if (query === '') return state.records.slice();
		return state.records.filter(function (record) {
			var values = record.values || {};
			var migrated = state.editingId === record.id ? state.draft : logic.migrateRecordValues(values);
			var name = String(migrated['display-name'] || '').toLowerCase();
			var companion = String(migrated['companion-name'] || '').toLowerCase();
			return name.indexOf(query) !== -1 || companion.indexOf(query) !== -1 || record.id.toLowerCase().indexOf(query) !== -1;
		});
	}

	function rowValues(record) {
		if (state.editingMode === 'edit' && state.editingId === record.id) return state.draft;
		return logic.migrateRecordValues(record.values);
	}

	function renderSidebar() {
		var countEl = $('profiles-count');
		var list = $('profile-list');
		var foot = $('sidebar-foot');
		var newBtn = $('new-btn');
		var search = $('profile-search');
		var unavailable = state.loading || !!state.loadError;
		if (countEl) countEl.textContent = unavailable ? 'Profiles' : 'Profiles (' + state.records.length + ')';
		if (search) search.disabled = unavailable;
		if (newBtn) {
			newBtn.disabled = unavailable || state.busy || state.records.length >= maxRecords();
			newBtn.title = state.records.length >= maxRecords() ? 'Profile limit reached (' + maxRecords() + ').' : '';
		}
		if (foot) {
			foot.textContent = '';
			if (!unavailable) {
				var shown = visibleRecords().length;
				var left = state.search.trim() !== ''
					? shown + ' of ' + state.records.length + ' shown'
					: (state.records.length === 1 ? '1 profile' : state.records.length + ' profiles');
				if (state.records.length === 0) left = '0 profiles';
				foot.appendChild(h('span', { text: left }));
				foot.appendChild(h('span', { text: maxRecords() + ' max' }));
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
		var rows = visibleRecords();
		if (rows.length === 0) {
			list.appendChild(h('p', { className: 'sidebar-empty', text: 'No profiles match your search.' }));
			return;
		}
		rows.forEach(function (record) {
			var values = rowValues(record);
			var open = state.editingMode === 'edit' && state.editingId === record.id;
			var label = values['display-name'] || record.id;
			var row = h('button', {
				className: 'prow' + (open ? ' sel' : ''),
				attrs: { type: 'button', role: 'option', 'aria-selected': open ? 'true' : 'false' }
			});
			var copy = h('div');
			copy.appendChild(h('div', { className: 'pname', text: label }));
			copy.appendChild(h('div', { className: 'pmeta', text: logic.profileRowMeta(values, state.catalog.ttsProviders) }));
			row.appendChild(copy);
			if (state.activeId === record.id) row.appendChild(h('span', { className: 'ptag', text: 'Active' }));
			else if (open && !state.activeId) row.appendChild(h('span', { className: 'ptag muted', text: 'Selected' }));
			else if (open) row.appendChild(h('span', { className: 'ptag muted', text: 'Selected' }));
			row.addEventListener('click', function () { handleRowClick(record.id); });
			list.appendChild(row);
		});
	}

	/* ---------------- header and detail ---------------- */

	function renderHeader() {
		var header = $('app-header');
		if (!header) return;
		header.textContent = '';
		var name = selectedName();
		var active = selectedIsActive();
		document.documentElement.dataset.state = active ? 'active' : 'standby';
		var identity = h('div');
		var title = h('h1');
		title.appendChild(document.createTextNode('Profile Manager'));
		if (name) {
			title.appendChild(h('span', { className: 'sep', text: '·' }));
			title.appendChild(h('span', { className: 'hname', text: name }));
		}
		title.appendChild(active
			? h('span', { className: 'badge active', text: 'Active' })
			: h('span', { className: 'badge standby', text: 'Standby — No active profile' }));
		identity.appendChild(title);
		identity.appendChild(h('p', {
			className: 'sub',
			text: active
				? 'Applied to the companion. Changes show in Settings → Character, TTS and Animations.'
				: 'Standby. Modora keeps the current settings; no profile is applied.'
		}));
		header.appendChild(identity);
		var actions = h('div', { className: 'head-actions' });
		var reload = h('button', { className: 'btn', attrs: { type: 'button', id: 'reload-btn' }, text: 'Reload' });
		reload.addEventListener('click', requestReload);
		actions.appendChild(reload);
		if (active) {
			var deactivate = h('button', { className: 'btn', attrs: { type: 'button', id: 'deactivate-btn' }, text: 'Deactivate' });
			deactivate.disabled = state.busy;
			deactivate.addEventListener('click', deactivateSelected);
			actions.appendChild(deactivate);
		} else if (state.editingMode === 'edit' || state.editingMode === 'create') {
			var activate = h('button', {
				className: 'btn btn-primary',
				attrs: { type: 'button', id: 'activate-btn' },
				text: 'Activate ' + (name || 'profile')
			});
			activate.disabled = state.busy || state.editingMode !== 'edit';
			activate.title = state.editingMode === 'create' ? 'Save the profile before activating it.' : '';
			activate.addEventListener('click', activateSelected);
			actions.appendChild(activate);
		}
		header.appendChild(actions);
		var strip = $('standby-strip');
		if (strip) {
			strip.classList.toggle('is-on', state.manualStrip);
			var text = $('strip-text');
			if (text) text.textContent = state.stripMessage || logic.MANUAL_STRIP_MESSAGE;
		}
	}

	function renderAll() {
		renderHeader();
		renderSidebar();
		renderDetail();
	}

	function renderDetail() {
		var root = $('detail-root');
		if (!root) return;
		root.textContent = '';
		if (state.loading) {
			root.appendChild(h('div', { className: 'state-view' },
				h('h2', { text: 'Loading profiles' }),
				h('p', { text: 'Connecting to the Mod Host…' })));
			return;
		}
		if (state.loadError) {
			var retry = h('button', { className: 'btn btn-primary', attrs: { type: 'button' }, text: 'Try again' });
			retry.addEventListener('click', bootstrap);
			root.appendChild(h('div', { className: 'state-view' },
				h('h2', { text: 'Profiles unavailable' }),
				h('p', { text: state.loadError }),
				retry));
			return;
		}
		if (state.editingMode === 'none') {
			var create = h('button', { className: 'btn btn-primary', attrs: { type: 'button' }, text: 'Create your first profile' });
			create.disabled = state.records.length >= maxRecords();
			create.addEventListener('click', attemptNew);
			root.appendChild(h('div', { className: 'state-view' },
				h('h2', { text: 'No profiles yet' }),
				h('p', { text: 'Create a profile to shape identity, voice and animations. Nothing is applied until you press Activate.' }),
				create));
			return;
		}
		root.appendChild(buildTabs());
		var body = h('div', { className: 'body' });
		if (state.notice) body.appendChild(buildNotice());
		if (state.catalogError) {
			body.appendChild(h('div', { className: 'notice', attrs: { role: 'status' }, text: state.catalogError }));
		}
		var panel = h('div', { className: 'tab-panel', attrs: { 'data-view': state.activeTab } });
		if (state.activeTab === 'identity') panel.appendChild(buildIdentity());
		else if (state.activeTab === 'appearance') panel.appendChild(buildAppearance());
		else panel.appendChild(buildAnimations());
		body.appendChild(panel);
		root.appendChild(body);
		root.appendChild(buildFooter());
	}

	function buildNotice() {
		var node = h('div', {
			className: 'notice' + (state.notice.kind === 'ok' ? ' ok' : ''),
			attrs: { role: state.notice.kind === 'error' ? 'alert' : 'status' }
		});
		node.appendChild(h('span', { text: state.notice.text }));
		var dismiss = h('button', { className: 'btn-danger-text', attrs: { type: 'button' }, text: 'Dismiss' });
		dismiss.addEventListener('click', function () {
			state.notice = null;
			renderDetail();
		});
		node.appendChild(dismiss);
		return node;
	}

	function buildTabs() {
		var nav = h('nav', { className: 'tabs', attrs: { role: 'tablist', 'aria-label': 'Profile sections' } });
		TABS.forEach(function (tab, index) {
			var button = h('button', {
				className: 'tab' + (state.activeTab === tab.id ? ' on' : ''),
				attrs: { type: 'button', role: 'tab', 'aria-selected': state.activeTab === tab.id ? 'true' : 'false', id: 'tab-' + tab.id }
			});
			button.appendChild(h('span', { className: 'n', text: tab.n }));
			button.appendChild(document.createTextNode(tab.label));
			button.addEventListener('click', function () { switchTab(tab.id); });
			button.addEventListener('keydown', function (event) {
				if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
				event.preventDefault();
				var next = (index + (event.key === 'ArrowRight' ? 1 : -1) + TABS.length) % TABS.length;
				switchTab(TABS[next].id);
				var nextButton = $('tab-' + TABS[next].id);
				if (nextButton) nextButton.focus();
			});
			nav.appendChild(button);
		});
		return nav;
	}

	function switchTab(id) {
		if (state.activeTab === id) return;
		state.activeTab = id;
		document.documentElement.dataset.view = id;
		renderDetail();
	}

	function buildFooter() {
		var foot = h('footer', { className: 'foot' });
		var dirty = isDirty();
		var note = state.saving ? 'Saving…' : (dirty || state.editingMode === 'create' ? 'Unsaved changes' : 'No unsaved changes');
		if (state.editingMode === 'create' && !dirty) note = 'Not saved yet';
		foot.appendChild(h('span', { className: 'note' + (dirty ? ' is-dirty' : ''), attrs: { id: 'dirty-note' }, text: note }));
		var acts = h('div', { className: 'acts' });
		var del = h('button', { className: 'btn-danger-text', attrs: { type: 'button', id: 'delete-btn' }, text: 'Delete' });
		del.disabled = state.busy || state.editingMode !== 'edit';
		del.addEventListener('click', requestDelete);
		var save = h('button', { className: 'btn btn-primary', attrs: { type: 'button', id: 'save-btn' }, text: 'Save profile' });
		save.disabled = state.busy || (state.editingMode === 'edit' && !dirty);
		save.addEventListener('click', saveProfile);
		acts.appendChild(del);
		acts.appendChild(save);
		foot.appendChild(acts);
		return foot;
	}

	function fieldError(id) {
		return state.errors[id] || '';
	}

	function bindText(input, fieldId, after) {
		input.value = state.draft[fieldId] || '';
		input.addEventListener('input', function () {
			if (state.busy) return;
			state.draft[fieldId] = input.value;
			delete state.errors[fieldId];
			var error = $('error-' + fieldId);
			if (error) error.textContent = '';
			refreshDirty();
			if (fieldId === 'display-name' || fieldId === 'companion-name' || fieldId === 'tts-provider') {
				renderHeader();
				renderSidebar();
			}
			if (after) after();
		});
	}

	function refreshDirty() {
		var note = $('dirty-note');
		if (!note) return;
		var dirty = isDirty();
		note.textContent = state.saving ? 'Saving…' : (dirty ? 'Unsaved changes' : (state.editingMode === 'create' ? 'Not saved yet' : 'No unsaved changes'));
		note.className = 'note' + (dirty ? ' is-dirty' : '');
		var save = $('save-btn');
		if (save) save.disabled = state.busy || (state.editingMode === 'edit' && !dirty);
	}

	function labeledInput(fieldId, label, help, extraClass) {
		var wrap = h('div', { className: 'field' });
		wrap.appendChild(h('label', { className: 'lbl', attrs: { for: 'field-' + fieldId }, text: label }));
		var input = h('input', {
			className: 'inp' + (extraClass ? ' ' + extraClass : ''),
			attrs: { id: 'field-' + fieldId, type: 'text', autocomplete: 'off', spellcheck: 'false' }
		});
		bindText(input, fieldId);
		wrap.appendChild(input);
		if (help) wrap.appendChild(h('div', { className: 'help', text: help }));
		wrap.appendChild(h('p', { className: 'field-error', attrs: { id: 'error-' + fieldId, role: 'alert' }, text: fieldError(fieldId) }));
		return wrap;
	}

	function buildIdentity() {
		var view = h('div', { attrs: { 'data-tab': 'identity' } });
		var two = h('div', { className: 'two' });
		var left = h('section', { className: 'card' });
		left.appendChild(h('div', { className: 'sec-h' }, h('div', { className: 't' }, h('span', { className: 'n', text: '01' }), h('h2', { text: 'Profile & Identity' }))));
		left.appendChild(labeledInput('display-name', 'Profile name', 'Shown in the profile list only.'));
		left.appendChild(labeledInput('companion-name', 'Companion name', "What you'll call your companion."));
		left.appendChild(labeledInput('notes', 'Notes', ''));
		var right = h('div', { className: 'stack' });
		var personalityCard = h('section', { className: 'card' });
		personalityCard.appendChild(h('div', { className: 'sec-h' }, h('div', { className: 't' }, h('span', { className: 'n', text: '02' }), h('h2', { text: 'Personality' }))));
		var personality = h('div', { className: 'field' });
		personality.appendChild(h('label', { className: 'lbl', attrs: { for: 'field-personality' }, text: 'Core personality' }));
		var area = h('textarea', { className: 'ta', attrs: { id: 'field-personality', rows: '6' } });
		bindText(area, 'personality');
		personality.appendChild(area);
		personality.appendChild(h('div', { className: 'help', text: 'How your companion speaks, behaves, and sees the world. ' + logic.PERSONALITY_HINT }));
		personality.appendChild(h('p', { className: 'field-error', attrs: { id: 'error-personality', role: 'alert' }, text: fieldError('personality') }));
		personalityCard.appendChild(personality);
		right.appendChild(personalityCard);
		var promptCard = h('section', { className: 'card' });
		var promptHead = h('div', { className: 'sec-h' });
		promptHead.appendChild(h('div', { className: 't' }, h('span', { className: 'n', text: '03' }), h('h2', { text: 'System Prompt' })));
		var start = h('button', { className: 'btn btn-sm', attrs: { type: 'button' }, text: 'Start from default' });
		start.addEventListener('click', function () {
			state.draft['system-prompt'] = state.defaultSystemPrompt || '';
			var node = $('field-system-prompt');
			if (node) node.value = state.draft['system-prompt'];
			refreshDirty();
		});
		promptHead.appendChild(start);
		promptCard.appendChild(promptHead);
		var promptField = h('div', { className: 'field' });
		promptField.appendChild(h('label', { className: 'lbl', attrs: { for: 'field-system-prompt' }, text: 'System prompt' }));
		var promptArea = h('textarea', { className: 'ta mono', attrs: { id: 'field-system-prompt', rows: '7' } });
		bindText(promptArea, 'system-prompt');
		promptField.appendChild(promptArea);
		promptField.appendChild(h('div', { className: 'help', text: "Leave empty to use Modora's default prompt." }));
		promptField.appendChild(h('p', { className: 'field-error', attrs: { id: 'error-system-prompt', role: 'alert' }, text: fieldError('system-prompt') }));
		promptCard.appendChild(promptField);
		right.appendChild(promptCard);
		two.appendChild(left);
		two.appendChild(right);
		view.appendChild(two);
		return view;
	}

	function buildAppearance() {
		var view = h('div', { attrs: { 'data-tab': 'appearance' } });
		var two = h('div', { className: 'two' });
		var left = h('section', { className: 'card' });
		var head = h('div', { className: 'sec-h' });
		head.appendChild(h('div', { className: 't' }, h('span', { className: 'n', text: '01' }), h('h2', { text: 'Appearance' })));
		head.appendChild(h('span', { className: 'meta', text: state.catalog.avatars.length + (state.catalog.avatars.length === 1 ? ' model' : ' models') }));
		left.appendChild(head);
		left.appendChild(buildAvatarGrid());
		left.appendChild(h('div', { className: 'help', text: 'Avatar applied to the companion while this profile is active. Also shown in Settings → Character.' }));
		left.appendChild(h('p', { className: 'field-error', attrs: { id: 'error-avatar-ref', role: 'alert' }, text: fieldError('avatar-ref') || fieldError('avatarId') }));
		var right = h('section', { className: 'card' });
		right.appendChild(h('div', { className: 'sec-h' }, h('div', { className: 't' }, h('span', { className: 'n', text: '02' }), h('h2', { text: 'Voice / TTS' }))));
		right.appendChild(buildProviderField());
		right.appendChild(buildModelField());
		right.appendChild(labeledInput('tts-voice', 'Voice ID', '', 'mono'));
		right.appendChild(h('div', { className: 'help', text: 'Uses the API key and base URL configured for this provider in Settings → TTS. Blank voice = text-only.' }));
		two.appendChild(left);
		two.appendChild(right);
		view.appendChild(two);
		return view;
	}

	function buildAvatarGrid() {
		var grid = h('div', { className: 'agrid' });
		var avatars = state.catalog.avatars.slice();
		var selected = state.draft['avatar-ref'] || '';
		if (selected && !avatars.some(function (entry) { return entry.id === selected; })) {
			avatars.push({ id: selected, name: selected, isCustom: false, previewUrl: null, missing: true });
		}
		if (avatars.length === 0) {
			grid.appendChild(h('p', { className: 'help', text: state.catalogError ? 'Avatar catalog unavailable.' : 'No avatars in the catalog yet.' }));
			return grid;
		}
		avatars.forEach(function (avatar) {
			var card = h('button', {
				className: 'acard' + (avatar.id === selected ? ' sel' : ''),
				attrs: { type: 'button', 'aria-pressed': avatar.id === selected ? 'true' : 'false' }
			});
			var thumb = h('div', { className: 'thumb' });
			if (avatar.isCustom) thumb.appendChild(h('span', { className: 'cbadge', text: 'Custom' }));
			if (avatar.id === selected) {
				var badge = h('span', { className: 'check', attrs: { 'aria-hidden': 'true' } });
				badge.appendChild(checkIcon());
				thumb.appendChild(badge);
			}
			if (typeof avatar.previewUrl === 'string' && avatar.previewUrl.length > 0) {
				var img = h('img', { attrs: { alt: avatar.name || avatar.id, src: avatar.previewUrl } });
				img.addEventListener('error', function () {
					if (img.parentNode) {
						img.parentNode.replaceChild(silhouette(), img);
					}
				});
				thumb.appendChild(img);
			} else thumb.appendChild(silhouette());
			card.appendChild(thumb);
			var cap = h('div', { className: 'cap' });
			cap.appendChild(h('span', { text: avatar.name || avatar.id }));
			cap.appendChild(h('span', { className: 'tag', text: 'VRM' }));
			card.appendChild(cap);
			card.addEventListener('click', function () {
				if (state.busy) return;
				state.draft['avatar-ref'] = avatar.id;
				delete state.errors['avatar-ref'];
				delete state.errors.avatarId;
				renderDetail();
				renderSidebar();
			});
			grid.appendChild(card);
		});
		return grid;
	}

	function findProvider(id) {
		for (var i = 0; i < state.catalog.ttsProviders.length; i += 1) {
			if (state.catalog.ttsProviders[i].id === id) return state.catalog.ttsProviders[i];
		}
		return null;
	}

	function buildProviderField() {
		var wrap = h('div', { className: 'field' });
		wrap.appendChild(h('label', { className: 'lbl', attrs: { for: 'field-tts-provider' }, text: 'TTS Provider' }));
		var select = h('select', { className: 'inp', attrs: { id: 'field-tts-provider' } });
		select.appendChild(h('option', { attrs: { value: '' }, text: 'None (Text-only)' }));
		state.catalog.ttsProviders.forEach(function (provider) {
			select.appendChild(h('option', { attrs: { value: provider.id }, text: provider.label || provider.id }));
		});
		var current = state.draft['tts-provider'] || '';
		if (current && !findProvider(current)) {
			select.appendChild(h('option', { attrs: { value: current }, text: current + ' — saved' }));
		}
		select.value = current;
		select.addEventListener('change', function () {
			if (state.busy) return;
			state.draft['tts-provider'] = select.value;
			var provider = findProvider(select.value);
			if (provider && provider.defaultModel && !(provider.models || []).some(function (model) { return model.id === state.draft['tts-model']; })) {
				state.draft['tts-model'] = provider.defaultModel;
			}
			renderDetail();
			renderSidebar();
		});
		wrap.appendChild(select);
		wrap.appendChild(h('p', { className: 'field-error', attrs: { id: 'error-tts-provider', role: 'alert' }, text: fieldError('tts-provider') || fieldError('providerId') }));
		return wrap;
	}

	function buildModelField() {
		var wrap = h('div', { className: 'field' });
		wrap.appendChild(h('label', { className: 'lbl', attrs: { for: 'field-tts-model' }, text: 'Model' }));
		var select = h('select', { className: 'inp', attrs: { id: 'field-tts-model' } });
		var provider = findProvider(state.draft['tts-provider'] || '');
		var models = provider && Array.isArray(provider.models) ? provider.models : [];
		select.appendChild(h('option', { attrs: { value: '' }, text: models.length ? 'Select a model' : 'No models' }));
		models.forEach(function (model) {
			select.appendChild(h('option', { attrs: { value: model.id }, text: model.label || model.id }));
		});
		var current = state.draft['tts-model'] || '';
		if (current && !models.some(function (model) { return model.id === current; })) {
			select.appendChild(h('option', { attrs: { value: current }, text: current }));
		}
		select.value = current;
		select.addEventListener('change', function () {
			if (state.busy) return;
			state.draft['tts-model'] = select.value;
			refreshDirty();
		});
		wrap.appendChild(select);
		return wrap;
	}

	function buildAnimations() {
		var view = h('div', { attrs: { 'data-tab': 'anims' } });
		var two = h('div', { className: 'two' });
		two.appendChild(buildIdleColumn());
		two.appendChild(buildEmoteColumn());
		view.appendChild(two);
		return view;
	}

	function withSaved(options, selected) {
		var list = options.slice();
		selected.forEach(function (id) {
			if (!list.some(function (entry) { return entry.id === id; })) {
				list.push({ id: id, name: id, isCustom: false, missing: true, description: 'Saved id, not in the catalog' });
			}
		});
		return list;
	}

	function buildIdleColumn() {
		var column = h('section', { className: 'card' });
		column.appendChild(h('div', { className: 'sec-h' }, h('div', { className: 't' }, h('span', { className: 'n', text: '01' }), h('h2', { text: 'Base Behavior' }))));
		var pool = Array.isArray(state.draft['idle-pool']) ? state.draft['idle-pool'] : [];
		var poolHead = h('div', { className: 'sec-h' });
		poolHead.appendChild(h('div', { className: 'grp-t', text: 'Idle pool' }));
		poolHead.appendChild(h('span', { className: 'meta', text: pool.length + ' / 64' }));
		column.appendChild(poolHead);
		column.appendChild(h('div', { className: 'grp-d', text: 'How she moves when nothing else is happening.' }));
		var checks = h('div', { className: 'checks' });
		withSaved(state.catalog.animations.idleCandidates, pool).forEach(function (entry) {
			var on = pool.indexOf(entry.id) !== -1;
			var button = h('button', {
				className: 'ck' + (on ? ' on' : ''),
				attrs: { type: 'button', 'aria-pressed': on ? 'true' : 'false' }
			});
			var box = h('span', { className: 'box', attrs: { 'aria-hidden': 'true' } });
			box.appendChild(checkIcon());
			button.appendChild(box);
			button.appendChild(document.createTextNode(entry.name || entry.id));
			if (entry.isCustom) button.appendChild(h('span', { className: 'cu', text: '(custom)' }));
			button.addEventListener('click', function () {
				if (state.busy) return;
				var toggled = logic.toggleBoundedSet(state.draft['idle-pool'], entry.id, { max: 64, min: 1 });
				state.draft['idle-pool'] = toggled.items;
				if (toggled.error) state.errors['idle-pool'] = toggled.error.message;
				else delete state.errors['idle-pool'];
				renderDetail();
			});
			checks.appendChild(button);
		});
		column.appendChild(checks);
		column.appendChild(h('div', { className: 'idle-help', text: 'She cycles through the checked motions at random.' }));
		column.appendChild(h('p', { className: 'field-error', attrs: { id: 'error-idle-pool', role: 'alert' }, text: fieldError('idle-pool') || fieldError('idlePool') }));
		column.appendChild(h('div', { className: 'grp-t', text: 'Thinking' }));
		column.appendChild(h('div', { className: 'grp-d', text: 'Plays while she is working on a reply, before the first words arrive.' }));
		var select = h('select', { className: 'inp', attrs: { id: 'field-thinking-id', 'aria-label': 'Thinking' } });
		select.appendChild(h('option', { attrs: { value: '' }, text: 'None' }));
		var thinking = state.draft['thinking-id'] || '';
		var options = withSaved(state.catalog.animations.thinkingOptions, thinking ? [thinking] : []);
		options.forEach(function (entry) {
			select.appendChild(h('option', { attrs: { value: entry.id }, text: entry.name || entry.id }));
		});
		select.value = thinking;
		select.addEventListener('change', function () {
			if (state.busy) return;
			state.draft['thinking-id'] = select.value;
			delete state.errors['thinking-id'];
			refreshDirty();
		});
		column.appendChild(select);
		column.appendChild(h('div', { className: 'help', text: 'None, Idle 1–5, built-in emotes, or your custom .vrma files.' }));
		column.appendChild(h('p', { className: 'field-error', attrs: { id: 'error-thinking-id', role: 'alert' }, text: fieldError('thinking-id') || fieldError('thinkingId') }));
		return column;
	}

	function buildEmoteColumn() {
		var column = h('section', { className: 'card' });
		var emotes = Array.isArray(state.draft['enabled-emotes']) ? state.draft['enabled-emotes'] : [];
		var head = h('div', { className: 'sec-h' });
		head.appendChild(h('div', { className: 't' }, h('span', { className: 'n', text: '02' }), h('h2', { text: 'Emotes' })));
		head.appendChild(h('span', { className: 'meta', text: emotes.length + ' / 64' }));
		column.appendChild(head);
		column.appendChild(h('div', { className: 'grp-d', text: "Emotes this profile's companion can use." }));
		var list = h('div', { className: 'elist' });
		withSaved(state.catalog.animations.emotes, emotes).forEach(function (entry) {
			var on = emotes.indexOf(entry.id) !== -1;
			var row = h('div', { className: 'erow' });
			var copy = h('div');
			var name = h('div', { className: 'en' });
			name.appendChild(document.createTextNode(entry.name || entry.id));
			if (entry.isCustom) name.appendChild(h('span', { className: 'cu', text: '(custom)' }));
			else if (entry.id && entry.name && entry.name !== entry.id) name.appendChild(h('span', { className: 'id', text: entry.id }));
			copy.appendChild(name);
			if (entry.description) copy.appendChild(h('div', { className: 'ed', text: entry.description }));
			row.appendChild(copy);
			var playAttrs = { type: 'button' };
			if (!state.previewSupported) {
				playAttrs.disabled = true;
				playAttrs.title = logic.PREVIEW_UNSUPPORTED_TOOLTIP;
			} else if (state.previewingId === entry.id) {
				playAttrs.disabled = true;
			}
			var play = h('button', {
				className: 'play',
				attrs: playAttrs,
				text: 'Play'
			});
			play.insertBefore(h('i', { attrs: { 'aria-hidden': 'true' }, text: '▶' }), play.firstChild);
			if (state.previewSupported) {
				play.addEventListener('click', function () {
					previewEmote(entry.id, entry.name || entry.id);
				});
			}
			row.appendChild(play);
			var toggle = h('button', {
				className: 'sw' + (on ? '' : ' off'),
				attrs: { type: 'button', 'aria-pressed': on ? 'true' : 'false', 'aria-label': (on ? 'Turn off ' : 'Turn on ') + (entry.name || entry.id) }
			});
			toggle.appendChild(h('span', { className: 'st', text: on ? 'ON' : 'OFF' }));
			toggle.appendChild(h('span', { className: 'toggle', attrs: { 'aria-hidden': 'true' } }));
			toggle.addEventListener('click', function () {
				if (state.busy) return;
				var toggled = logic.toggleBoundedSet(state.draft['enabled-emotes'], entry.id, { max: 64, min: 0 });
				state.draft['enabled-emotes'] = toggled.items;
				if (toggled.error) state.errors['enabled-emotes'] = toggled.error.message;
				else delete state.errors['enabled-emotes'];
				renderDetail();
			});
			row.appendChild(toggle);
			list.appendChild(row);
		});
		column.appendChild(list);
		column.appendChild(h('p', { className: 'field-error', attrs: { id: 'error-enabled-emotes', role: 'alert' }, text: fieldError('enabled-emotes') || fieldError('enabledEmotes') }));
		return column;
	}

	/* ---------------- actions ---------------- */

	function handleRowClick(id) {
		if (state.busy || state.loading || state.loadError) return;
		if (state.editingMode === 'edit' && state.editingId === id) return;
		var next = logic.selectProfile(session(), id);
		if (next.activated || next.activeId !== state.activeId || next.companionClear || next.recordsMutation) return;
		var proceed = function () {
			openRecord(id);
			renderAll();
			persistSelection(id);
		};
		if (isDirty() || state.editingMode === 'create') {
			state.dialog = { kind: 'unsaved', proceed: proceed, label: (findRecord(id) && (findRecord(id).values['display-name'] || id)) || id };
			renderDialog();
			return;
		}
		proceed();
	}

	function persistSelection(id) {
		if (!findRecord(id) || state.selection === id) return;
		sendRequest('records.select', {
			screenId: SCREEN_ID,
			expectedRevision: state.revision,
			recordId: id
		}).then(function (result) {
			state.selection = id;
			if (result && typeof result.revision === 'number') state.revision = result.revision;
		}).catch(function (error) {
			if (error && error.code === 'E_REVISION') {
				state.notice = { kind: 'error', text: logic.describeError('E_REVISION') };
				renderDetail();
			}
		});
	}

	function attemptNew() {
		if (state.loading || state.loadError || state.busy) return;
		if (state.records.length >= maxRecords()) {
			state.notice = { kind: 'error', text: 'Profile limit reached (' + maxRecords() + ' of ' + maxRecords() + '). Delete a profile before creating another.' };
			renderDetail();
			return;
		}
		var proceed = function () {
			enterCreate();
			renderAll();
			var input = $('field-display-name');
			if (input) input.focus();
		};
		if (isDirty() || state.editingMode === 'create') {
			state.dialog = { kind: 'unsaved', proceed: proceed, label: 'a new profile' };
			renderDialog();
			return;
		}
		proceed();
	}

	function showApplyErrors(errors) {
		var map = {
			companionName: 'companion-name',
			personality: 'personality',
			systemPrompt: 'system-prompt',
			avatarId: 'avatar-ref',
			providerId: 'tts-provider',
			model: 'tts-model',
			voiceId: 'tts-voice',
			idlePool: 'idle-pool',
			thinkingId: 'thinking-id',
			enabledEmotes: 'enabled-emotes'
		};
		state.errors = {};
		Object.keys(errors || {}).forEach(function (key) {
			state.errors[map[key] || key] = errors[key];
		});
		var first = Object.keys(state.errors)[0];
		if (first === 'avatar-ref' || first === 'tts-provider' || first === 'tts-model' || first === 'tts-voice') state.activeTab = 'appearance';
		else if (first === 'idle-pool' || first === 'thinking-id' || first === 'enabled-emotes') state.activeTab = 'anims';
		else state.activeTab = 'identity';
		state.notice = { kind: 'error', text: 'Check the highlighted fields before activating.' };
	}

	function activateSelected() {
		if (state.busy) return;
		if (state.editingMode !== 'edit' || !state.editingId) {
			state.notice = { kind: 'error', text: 'Save the profile before activating it.' };
			renderDetail();
			return;
		}
		if (isDirty()) {
			state.notice = { kind: 'error', text: 'Save your changes before activating this profile.' };
			renderDetail();
			return;
		}
		var planned = logic.activateProfile(session(), state.editingId, logic.profileFromDraft(state.draft), state.catalog);
		if (!planned.ok || planned.recordsMutation || planned.companionClear) {
			showApplyErrors(planned.errors);
			renderAll();
			return;
		}
		state.busy = true;
		state.notice = null;
		renderHeader();
		sendRequest('settings.apply', planned.payload).then(function (snapshot) {
			state.activeId = planned.session.activeId;
			state.manualStrip = false;
			persistExplicit('active', state.activeId);
			rememberSettings(snapshot);
			state.busy = false;
			state.notice = { kind: 'ok', text: 'Activated. Modora Settings now use this profile.' };
			renderAll();
		}).catch(function (error) {
			state.busy = false;
			state.notice = { kind: 'error', text: errorText(error) };
			renderAll();
		});
	}

	function deactivateSelected() {
		if (state.busy || !selectedIsActive()) return;
		var planned = logic.planDeactivate(session());
		if (
			planned.recordsMutation || planned.companionClear || planned.settingsApply
			|| planned.method !== 'settings.setStandby' || !planned.params || planned.params.standby !== true
			|| !planned.session || planned.session.activeId !== null
		) return;
		state.busy = true;
		state.ownStandbyPending = true;
		state.notice = null;
		renderHeader();
		sendRequest(planned.method, planned.params).then(function (result) {
			var accepted = logic.acceptSetStandbyResult(session(), result);
			state.ownStandbyPending = false;
			state.busy = false;
			if (!accepted.ok || accepted.recordsMutation || accepted.companionClear || accepted.settingsApply || accepted.clearActive !== true) {
				state.notice = { kind: 'error', text: errorText({ code: accepted.code || 'E_INTERNAL' }) };
				renderAll();
				return;
			}
			state.hostStandbySupported = true;
			state.activeId = accepted.activeId;
			state.manualStrip = accepted.manualStrip === true;
			state.ownStandbyRevision = accepted.ownRevision;
			applyLocalStorageAction(accepted.localStorageAction, null);
			state.notice = { kind: 'ok', text: accepted.notice || logic.STANDBY_DEACTIVATE_NOTICE };
			renderAll();
		}).catch(function (error) {
			var decision = logic.standbyMethodDecision(error);
			state.ownStandbyPending = false;
			state.busy = false;
			if (decision.recordsMutation || decision.companionClear || decision.settingsApply) {
				state.notice = { kind: 'error', text: errorText(error) };
				renderAll();
				return;
			}
			if (decision.fallback === 'session-only' && decision.clearActive) {
				state.hostStandbySupported = false;
				state.activeId = null;
				state.manualStrip = false;
				applyLocalStorageAction(decision.localStorageAction, null);
				state.notice = { kind: 'ok', text: decision.notice || logic.STANDBY_DEACTIVATE_NOTICE };
				renderAll();
				return;
			}
			state.notice = { kind: 'error', text: errorText(error) };
			renderAll();
		});
	}

	function previewEmote(id, label) {
		if (!state.previewSupported || state.previewingId) return;
		var planned = logic.planAnimationPreview(id);
		if (
			!planned.ok || planned.recordsMutation || planned.companionClear || planned.settingsApply
			|| planned.method !== 'animations.preview'
		) {
			state.notice = { kind: 'error', text: errorText({ code: planned.code || 'E_PARAMS' }) };
			renderDetail();
			return;
		}
		state.previewingId = id;
		renderDetail();
		sendRequest(planned.method, planned.params).then(function (result) {
			var accepted = logic.acceptPreviewResult(result);
			state.previewingId = null;
			if (!accepted.ok || accepted.navigate || accepted.recordsMutation || accepted.companionClear || accepted.settingsApply) {
				state.notice = { kind: 'error', text: errorText({ code: 'E_INTERNAL' }) };
			} else {
				state.notice = { kind: 'ok', text: 'Playing ' + label + '.' };
			}
			renderDetail();
		}).catch(function (error) {
			var decision = logic.previewErrorDecision(error);
			state.previewingId = null;
			if (decision.recordsMutation || decision.companionClear || decision.settingsApply) {
				state.notice = { kind: 'error', text: errorText(error) };
				renderDetail();
				return;
			}
			if (decision.supported === false) state.previewSupported = false;
			if (decision.notice) {
				state.notice = { kind: decision.supported === false ? 'status' : 'error', text: decision.notice };
			}
			renderAll();
		});
	}

	function requestReload() {
		if (state.busy) return;
		sendRequest('ui.reload').catch(function (error) {
			state.notice = { kind: 'error', text: errorText(error) };
			renderDetail();
		});
	}

	function saveProfile() {
		if (state.busy || state.saving) return;
		if (state.editingMode !== 'edit' && state.editingMode !== 'create') return;
		var prepared = logic.prepareProfileRecord(state.draft);
		if (!prepared.ok) {
			state.errors = prepared.errors;
			state.notice = { kind: 'error', text: 'Check the highlighted fields before saving.' };
			var first = Object.keys(prepared.errors)[0];
			if (first === 'avatar-ref' || first === 'tts-provider' || first === 'tts-voice' || first === 'tts-model') state.activeTab = 'appearance';
			else if (first === 'idle-pool' || first === 'thinking-id' || first === 'enabled-emotes') state.activeTab = 'anims';
			else state.activeTab = 'identity';
			renderAll();
			return;
		}
		state.saving = true;
		state.busy = true;
		state.notice = null;
		state.errors = {};
		var wasCreate = state.editingMode === 'create';
		var request = wasCreate
			? sendRequest('records.create', { screenId: SCREEN_ID, expectedRevision: state.revision, values: prepared.values })
			: sendRequest('records.edit', { screenId: SCREEN_ID, expectedRevision: state.revision, recordId: state.editingId, values: prepared.values });
		request.then(function (result) {
			if (result && typeof result.revision === 'number') state.revision = result.revision;
			var id = wasCreate ? (result && result.id) : state.editingId;
			if (!id) throw { code: 'E_INTERNAL', message: 'The Mod Host did not return a profile id.' };
			var stored = { id: id, values: JSON.parse(JSON.stringify(prepared.values)) };
			if (wasCreate) state.records = state.records.concat([stored]);
			else state.records = state.records.map(function (record) { return record.id === id ? stored : record; });
			state.editingMode = 'edit';
			state.editingId = id;
			state.draft = logic.migrateRecordValues(prepared.values);
			state.baseline = logic.migrateRecordValues(prepared.values);
			state.saving = false;
			state.busy = false;
			state.notice = { kind: 'ok', text: wasCreate ? 'Profile saved. Activate it to apply these settings.' : 'Profile saved. Activate it to apply these settings.' };
			renderAll();
			persistSelection(id);
		}).catch(function (error) {
			state.saving = false;
			state.busy = false;
			state.notice = { kind: 'error', text: error.code === 'E_REVISION'
				? 'The stored profiles changed since this screen loaded. Reload the latest data before saving.'
				: errorText(error) };
			renderAll();
		});
	}

	function requestDelete() {
		if (state.busy || state.editingMode !== 'edit' || !state.editingId) return;
		var record = findRecord(state.editingId);
		state.dialog = { kind: 'delete', recordId: state.editingId, label: record ? (logic.migrateRecordValues(record.values)['display-name'] || record.id) : state.editingId };
		renderDialog();
	}

	function deleteProfile(recordId) {
		if (state.busy || !findRecord(recordId)) return;
		state.busy = true;
		sendRequest('records.delete', {
			screenId: SCREEN_ID,
			expectedRevision: state.revision,
			recordId: recordId
		}).then(function (result) {
			if (result && typeof result.revision === 'number') state.revision = result.revision;
			var index = state.records.findIndex(function (record) { return record.id === recordId; });
			state.records = state.records.filter(function (record) { return record.id !== recordId; });
			if (state.selection === recordId) state.selection = null;
			if (state.activeId === recordId) {
				state.activeId = null;
				state.manualStrip = false;
				persistExplicit('standby', null);
			}
			state.busy = false;
			if (state.records.length > 0) openRecord(state.records[Math.min(index < 0 ? 0 : index, state.records.length - 1)].id);
			else {
				state.editingMode = 'none';
				state.editingId = null;
				state.draft = logic.migrateRecordValues({});
				state.baseline = logic.migrateRecordValues({});
			}
			state.notice = { kind: 'ok', text: 'Profile deleted. Modora settings were not changed.' };
			renderAll();
		}).catch(function (error) {
			state.busy = false;
			state.notice = { kind: 'error', text: errorText(error) };
			renderAll();
		});
	}

	function renderDialog() {
		var layer = $('dialog-layer');
		if (!layer) return;
		layer.textContent = '';
		if (!state.dialog) {
			layer.hidden = true;
			return;
		}
		layer.hidden = false;
		var dialog = h('div', { className: 'dialog', attrs: { role: 'dialog', 'aria-modal': 'true' } });
		if (state.dialog.kind === 'delete') {
			dialog.appendChild(h('h3', { text: 'Delete profile?' }));
			dialog.appendChild(h('p', { text: 'Delete “' + state.dialog.label + '”? This cannot be undone. Modora settings stay as they are.' }));
			var remove = h('button', { className: 'btn btn-primary', attrs: { type: 'button' }, text: 'Delete' });
			var keep = h('button', { className: 'btn', attrs: { type: 'button' }, text: 'Keep profile' });
			var recordId = state.dialog.recordId;
			keep.addEventListener('click', closeDialog);
			remove.addEventListener('click', function () {
				closeDialog();
				deleteProfile(recordId);
			});
			dialog.appendChild(h('div', { className: 'dialog-actions' }, keep, remove));
		} else {
			dialog.appendChild(h('h3', { text: 'Unsaved changes' }));
			dialog.appendChild(h('p', { text: 'Discard unsaved changes and open ' + state.dialog.label + '?' }));
			var stay = h('button', { className: 'btn', attrs: { type: 'button' }, text: 'Keep editing' });
			var discard = h('button', { className: 'btn btn-primary', attrs: { type: 'button' }, text: 'Discard changes' });
			var proceed = state.dialog.proceed;
			stay.addEventListener('click', closeDialog);
			discard.addEventListener('click', function () {
				closeDialog();
				if (proceed) proceed();
			});
			dialog.appendChild(h('div', { className: 'dialog-actions' }, stay, discard));
		}
		layer.appendChild(dialog);
	}

	function closeDialog() {
		state.dialog = null;
		renderDialog();
	}

	function init() {
		window.addEventListener('message', onMessage);
		var search = $('profile-search');
		if (search) {
			search.addEventListener('input', function () {
				state.search = search.value;
				renderSidebar();
			});
		}
		var newer = $('new-btn');
		if (newer) newer.addEventListener('click', attemptNew);
		document.documentElement.dataset.view = 'identity';
		bootstrap();
	}

	if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
	else init();
})();
