/**
 * @agentmine/data-grid — Zero-dependency progressive-disclosure SQL-for-humans UI controller.
 * Features:
 *  - Universal multi-term search (WHERE)
 *  - Typed column filters with operators (text ops, number min/max, date presets, enum, boolean)
 *  - Multi-column ORDER BY stack (+ add / flip / remove sort keys)
 *  - GROUP BY with collapsible headers & counts
 *  - Always-visible removable active filter/sort/group chips (Glass Box)
 *  - Configurable LIMIT/OFFSET pagination (First, Prev, Jump, Next, Last, page size)
 *  - Bulk select ("Select all N matching") + 2-tap safe inline confirmation for destructive actions
 *  - RFC-4180 CSV & JSON export (strict CSP safe, zero eval/inline handlers)
 */
import { runDataQuery, exportToCsv, exportToJson } from './query-engine.mjs';

function triggerDownload(filename, content, mimeType) {
  try {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch {
    // Ignore in headless non-download environments
  }
}

function isFilterActive(v) {
  if (v == null || v === '') return false;
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'object') {
    return Object.entries(v).some(([k, x]) => k !== 'op' && x !== '' && x != null);
  }
  return true;
}

function isSafeHttpUrl(url) {
  try {
    const u = new URL(String(url || '').trim());
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

function escapeHtmlSafe(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function renderSimpleMarkdown(md, targetEl) {
  targetEl.textContent = '';
  const lines = String(md || '').split(/\r?\n/);
  let listEl = null;
  const appendInline = (parent, text) => {
    const escaped = escapeHtmlSafe(text)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^*]+)\*/g, '<em>$1</em>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, href) => {
        return `<a href="${href}" target="_blank" rel="noopener noreferrer" class="ag-kv-link">${label}</a>`;
      });
    parent.innerHTML = escaped;
  };
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      listEl = null;
      continue;
    }
    if (/^[-*]\s+/.test(line)) {
      if (!listEl) {
        listEl = document.createElement('ul');
        targetEl.appendChild(listEl);
      }
      const li = document.createElement('li');
      appendInline(li, line.replace(/^[-*]\s+/, ''));
      listEl.appendChild(li);
      continue;
    }
    listEl = null;
    if (/^#{1,3}\s+/.test(line)) {
      const h = document.createElement('div');
      h.className = 'ag-md-h';
      appendInline(h, line.replace(/^#{1,3}\s+/, ''));
      targetEl.appendChild(h);
      continue;
    }
    const p = document.createElement('p');
    appendInline(p, line);
    targetEl.appendChild(p);
  }
  if (!targetEl.childNodes.length) {
    const empty = document.createElement('p');
    empty.className = 'ag-empty';
    empty.textContent = 'Nothing to preview.';
    targetEl.appendChild(empty);
  }
}

function parseCsvText(text) {
  const rows = [];
  let row = [];
  let cur = '';
  let inQuotes = false;
  const src = String(text || '').replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"' && src[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cur.trim());
      cur = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cur.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      cur = '';
    } else {
      cur += ch;
    }
  }
  row.push(cur.trim());
  if (row.some((c) => c !== '')) rows.push(row);
  if (rows.length < 2) return [];
  const headers = rows[0];
  return rows.slice(1).map((vals) => {
    const obj = {};
    headers.forEach((h, idx) => {
      if (h) obj[h] = vals[idx] ?? '';
    });
    return obj;
  });
}

function describeFilterValue(col, v) {
  const fmt = (x) => (x === '__any__' ? 'Has any' : x === '__none__' ? 'None' : String(x));
  if (Array.isArray(v)) {
    const labels = v.map(fmt);
    if (labels.length <= 2) return labels.join(', ');
    return `${labels.slice(0, 2).join(', ')} +${labels.length - 2}`;
  }
  if (typeof v === 'object' && !Array.isArray(v)) {
    if (v.after || v.before) {
      return `${v.after || '…'} → ${v.before || '…'}`;
    }
    if (v.lastMinutes) {
      const m = Number(v.lastMinutes);
      if (m < 60) return `last ${m}m`;
      if (m < 1440) return `last ${Math.round(m / 60)}h`;
      return `last ${Math.round(m / 1440)}d`;
    }
    if (v.min !== undefined || v.max !== undefined) {
      return `${v.min ?? '…'}–${v.max ?? '…'}`;
    }
    const opPrefix = v.op && v.op !== 'contains' ? `${v.op} ` : '';
    return `${opPrefix}${v.value ?? ''}`.trim();
  }
  if (col.type === 'boolean') return String(v) === 'true' ? 'Yes' : 'No';
  if (col.type === 'enum' && Array.isArray(col.options)) {
    const found = col.options.find((o) => String(typeof o === 'object' ? o.value : o) === String(v));
    if (found) return typeof found === 'object' ? found.label : found;
  }
  return String(v);
}

function renderLongTextBlock(text) {
  const wrap = document.createElement('div');
  wrap.className = 'ag-longtext-wrap';
  const body = document.createElement('div');
  body.className = 'ag-longtext-body clamped';
  body.textContent = text;
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'ag-longtext-toggle';
  toggle.textContent = 'More';
  toggle.addEventListener('click', (e) => {
    e.stopPropagation();
    const isClamped = body.classList.toggle('clamped');
    toggle.textContent = isClamped ? 'More' : 'Less';
  });
  wrap.append(body, toggle);
  return wrap;
}

export function createDataGrid(container, config = {}) {
  const columns = Array.isArray(config.columns) ? config.columns : [];
  const colByKey = new Map(columns.map((c) => [c.key, c]));
  const getRowId = typeof config.getRowId === 'function' ? config.getRowId : (row, idx) => String(row?.id ?? idx);
  const canSelectRow = typeof config.canSelectRow === 'function' ? config.canSelectRow : () => true;
  const renderRow = typeof config.renderRow === 'function' ? config.renderRow : null;
  const rowActionsFn = typeof config.rowActions === 'function' ? config.rowActions : (Array.isArray(config.rowActions) ? () => config.rowActions : null);
  const rowActionsLabel = config.rowActionsLabel || 'Acciones';
  const crud = config.crud && typeof config.crud === 'object' ? config.crud : null;
  const editableColumns = columns.filter((c) => c.editable !== false && !['id', 'createdAt', 'updatedAt'].includes(c.key));
  const bulkActions = Array.isArray(config.bulkActions) ? [...config.bulkActions] : [];
  if (crud?.onBulkDelete && !bulkActions.some((a) => a._isCrudBulkDelete)) {
    bulkActions.push({
      _isCrudBulkDelete: true,
      label: (n) => `Delete (${n})`,
      danger: true,
      confirm: true,
      onClick: async (rows) => {
        await crud.onBulkDelete(rows);
      },
    });
  }
  const quickFilters = Array.isArray(config.quickFilters) ? config.quickFilters : [];
  const controlsPosition = ['top', 'bottom', 'responsive'].includes(config.controlsPosition)
    ? config.controlsPosition
    : 'responsive';
  const pageSizes = Array.isArray(config.pageSizes) && config.pageSizes.length > 0
    ? config.pageSizes
    : [10, 25, 50, 100];

  const persistEnabled = config.persist !== false && typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
  const storageId = String(config.storageKey || container?.id || config.exportPrefix || '').trim();
  const stateStorageKey = persistEnabled && storageId ? `ag_grid_state_v1::${storageId}` : '';
  const viewsStorageKey = persistEnabled && storageId ? `ag_grid_views_v1::${storageId}` : '';

  let savedState = null;
  if (stateStorageKey) {
    try { savedState = JSON.parse(window.localStorage.getItem(stateStorageKey) || 'null'); } catch {}
  }
  const firstGroupCol = columns.find((c) => c.groupable) || columns.find((c) => c.type === 'enum') || columns[0];
  let urlView = '';
  let urlQuery = '';
  let urlGroup = '';
  let urlFilters = null;
  let urlSorts = null;
  try {
    const sp = new URLSearchParams(window.location.search);
    urlView = sp.get('view') || '';
    urlQuery = sp.get('q') || '';
    urlGroup = sp.get('group') || '';
    const fRaw = sp.get('f');
    if (fRaw) {
      const parsedF = JSON.parse(fRaw);
      if (parsedF && typeof parsedF === 'object' && !Array.isArray(parsedF)) urlFilters = parsedF;
    }
    const sRaw = sp.get('s');
    if (sRaw) {
      const parsedS = sRaw.split(',').map((tok) => {
        const [k, d] = tok.split(':');
        return k && colByKey.has(k) ? { key: k, dir: d === 'desc' ? 'desc' : 'asc' } : null;
      }).filter(Boolean);
      if (parsedS.length > 0) urlSorts = parsedS;
    }
  } catch {}
  let savedViews = [];
  if (viewsStorageKey) {
    try {
      const parsed = JSON.parse(window.localStorage.getItem(viewsStorageKey) || '[]');
      if (Array.isArray(parsed)) savedViews = parsed;
    } catch {}
  }

  const VALID_VIEWS = ['rows', 'tiles', 'table', 'cards', 'map'];
  const defaultResponsiveView = () => {
    if (config.defaultViewMode && VALID_VIEWS.includes(config.defaultViewMode)) return config.defaultViewMode;
    try {
      return window.innerWidth <= 780 ? 'rows' : 'table';
    } catch {
      return 'rows';
    }
  };

  const resolveTone = (row) => {
    if (!row || typeof row !== 'object') return 'gray';
    const customMap = config.toneMap && typeof config.toneMap === 'object' ? config.toneMap : null;
    const rawGem = String(row.isGem ?? row.gem ?? '').toLowerCase();
    if (rawGem === 'yes' || rawGem === 'true' || rawGem === 'gem') return 'amber';
    const rawStatus = String(row.status ?? row.verdict ?? row.signal ?? row.state ?? '').toLowerCase();
    if (customMap && customMap[rawStatus]) return customMap[rawStatus];
    if (/fail|error|block|danger|down|offline|broken|reject/.test(rawStatus)) return 'red';
    if (/extract|compos|live|online|ready|done|verified|rising|breakout|client|approved|pass|active/.test(rawStatus)) return 'green';
    if (/gem|partial|warn|pending|unverif|wave2|stretch|review|draft/.test(rawStatus)) return 'amber';
    if (/forgotten|archiv|old|experiment|extens|legacy|prototype/.test(rawStatus)) return 'purple';
    if (/in app|show|cloud|sync|running|building/.test(rawStatus)) return 'blue';
    return 'gray';
  };

  const getPrimaryBadge = (row) => {
    if (!row || typeof row !== 'object') return '';
    if (row.status) {
      const s = String(row.status);
      const col = colByKey.get('status');
      if (col?.type === 'enum' && Array.isArray(col.options)) {
        const hit = col.options.find((o) => String(typeof o === 'object' ? o.value : o) === s);
        if (hit && typeof hit === 'object' && hit.label) return hit.label;
      }
      return s;
    }
    return '';
  };

  const ALL_DOCK_TOOLS = [
    { id: 'filter', label: 'Tools' },
    { id: 'count', label: 'Count' },
    { id: 'pages', label: 'Pages' },
    { id: 'search', label: 'Search' },
    { id: 'group', label: 'Fold' },
    { id: 'sort', label: 'Sort' },
    { id: 'view', label: 'View' },
    { id: 'default', label: 'Default' },
  ];
  const DEFAULT_DOCK_TOOLS = ['filter', 'count', 'pages'];
  const validDockIds = new Set(ALL_DOCK_TOOLS.map((t) => t.id));

  const state = {
    rows: Array.isArray(config.rows) ? config.rows : [],
    search: urlQuery || (typeof savedState?.search === 'string' ? savedState.search : ''),
    filters: urlFilters || (savedState?.filters && typeof savedState.filters === 'object' ? { ...savedState.filters } : {}),
    sorts: urlSorts || (Array.isArray(savedState?.sorts)
      ? savedState.sorts.map((s) => ({ ...s }))
      : (Array.isArray(config.defaultSorts) ? config.defaultSorts.map((s) => ({ ...s })) : [])),
    groupBy: urlGroup
      ? urlGroup
      : (urlView === 'map' && firstGroupCol)
        ? firstGroupCol.key
        : (typeof savedState?.groupBy === 'string' ? savedState.groupBy : (config.defaultGroupBy || '')),
    viewMode: (() => {
      try {
        const qv = new URLSearchParams(window.location.search).get('view');
        if (VALID_VIEWS.includes(qv)) return qv;
      } catch {}
      if (VALID_VIEWS.includes(savedState?.viewMode)) return savedState.viewMode;
      return defaultResponsiveView();
    })(),
    expandedRowId: null,
    openGroups: new Set(),
    openGroupsInit: false,
    visibleCols: Array.isArray(savedState?.visibleCols) && savedState.visibleCols.length
      ? new Set(savedState.visibleCols.filter((k) => colByKey.has(k)))
      : new Set(columns.filter((c) => !c.hiddenByDefault).map((c) => c.key)),
    page: 1,
    pageSize: Number(savedState?.pageSize) || Number(config.defaultPageSize) || pageSizes[0],
    activeViewId: typeof savedState?.activeViewId === 'string' ? savedState.activeViewId : '',
    drawerOpen: false,
    drawerMode: savedState?.drawerMode === 'min' || savedState?.drawerMode === 'max' ? savedState.drawerMode : 'split',
    drawerHeightVh: Number(savedState?.drawerHeightVh) || 44,
    drawerScrollTop: 0,
    dockTools: Array.isArray(savedState?.dockTools) && savedState.dockTools.length
      ? savedState.dockTools.filter((id) => validDockIds.has(id))
      : [...DEFAULT_DOCK_TOOLS],
    viewMenuOpen: false,
    quickSearchOpen: false,
    expandedDetailsIds: new Set(),
    selectedIds: new Set(),
    confirmingActionIdx: null,
    confirmingDeleteRowId: null,
    canUndo: Boolean(crud?.canUndo),
    bulkEditOpen: false,
    bulkEditCol: editableColumns[0]?.key || '',
    bulkEditPairs: editableColumns[0] ? [{ key: editableColumns[0].key, value: '' }] : [],
    compact: Boolean(config.compact),
    exportPrefix: config.exportPrefix || 'export',
    emptyText: config.emptyText || 'No matching items.',
    searchPlaceholder: config.searchPlaceholder || 'Search across all columns…',
    serverMode: Boolean(config.serverMode),
    serverTotal: Number(config.serverTotal) || 0,
    onQueryChange: typeof config.onQueryChange === 'function' ? config.onQueryChange : null,
  };

  function persistState() {
    if (!stateStorageKey) return;
    try {
      window.localStorage.setItem(
        stateStorageKey,
        JSON.stringify({
          search: state.search,
          filters: state.filters,
          sorts: state.sorts,
          groupBy: state.groupBy,
          viewMode: state.viewMode,
          drawerMode: state.drawerMode,
          drawerHeightVh: state.drawerHeightVh,
          dockTools: [...state.dockTools],
          visibleCols: [...state.visibleCols],
          pageSize: state.pageSize,
          activeViewId: state.activeViewId,
        })
      );
      if (config.syncUrl !== false && window.history?.replaceState && container?.offsetParent !== null) {
        const sp = new URLSearchParams(window.location.search);
        if (state.viewMode) sp.set('view', state.viewMode);
        if (state.search) sp.set('q', state.search); else sp.delete('q');
        if (state.groupBy) sp.set('group', state.groupBy); else sp.delete('group');
        const activeEntries = Object.entries(state.filters || {}).filter(([, v]) => isFilterActive(v));
        if (activeEntries.length > 0) sp.set('f', JSON.stringify(Object.fromEntries(activeEntries)));
        else sp.delete('f');
        if (state.sorts.length > 0 && !isDefaultSortOnly()) {
          sp.set('s', state.sorts.map((s) => `${s.key}:${s.dir === 'desc' ? 'desc' : 'asc'}`).join(','));
        } else {
          sp.delete('s');
        }
        const nextUrl = `${window.location.pathname}?${sp.toString()}${window.location.hash || ''}`;
        if (nextUrl !== `${window.location.pathname}${window.location.search}${window.location.hash || ''}`) {
          window.history.replaceState(null, '', nextUrl);
        }
      }
    } catch {}
  }

  function persistViews() {
    if (!viewsStorageKey) return;
    try {
      window.localStorage.setItem(viewsStorageKey, JSON.stringify(savedViews));
    } catch {}
  }

  const defaultVisibleColsList = columns.filter((c) => !c.hiddenByDefault).map((c) => c.key);
  const DEFAULT_VIEW = {
    id: '__default__',
    name: 'Default',
    builtIn: true,
    search: '',
    filters: {},
    sorts: Array.isArray(config.defaultSorts) ? config.defaultSorts.map((s) => ({ ...s })) : [],
    groupBy: config.defaultGroupBy || '',
    pageSize: Number(config.defaultPageSize) || pageSizes[0],
    visibleCols: defaultVisibleColsList,
  };
  const isAtDefaultView = () => {
    if (state.search) return false;
    if (Object.values(state.filters || {}).some((v) => isFilterActive(v))) return false;
    if ((state.groupBy || '') !== (DEFAULT_VIEW.groupBy || '')) return false;
    if (JSON.stringify(state.sorts || []) !== JSON.stringify(DEFAULT_VIEW.sorts || [])) return false;
    return true;
  };
  const syncB2Padding = () => {
    try {
      const rootEl = document.documentElement;
      if (!rootEl?.style) return;
      const isMob = typeof window !== 'undefined' && window.innerWidth <= 780;
      const splitOn = Boolean(state.drawerOpen && isMob);
      rootEl.classList.toggle('ag-split-active', splitOn);
      if (splitOn) document.body?.classList?.remove('ui-chrome-hidden');
      if (!state.drawerOpen || state.drawerMode === 'min') {
        rootEl.style.setProperty('--ag-b2-pad', '0px');
      } else if (state.drawerMode === 'max') {
        rootEl.style.setProperty('--ag-b2-pad', 'calc(100dvh - var(--ui-topbar-h, 40px) - 58px)');
      } else {
        const vh = Math.max(20, Math.min(72, Number(state.drawerHeightVh) || 44));
        rootEl.style.setProperty('--ag-b2-pad', `${vh}dvh`);
      }
    } catch {}
  };
  const applyView = (v) => {
    if (!v) return;
    state.activeViewId = v.builtIn ? '' : v.id;
    state.search = v.search || '';
    if (typeof searchInput !== 'undefined' && searchInput) searchInput.value = state.search;
    state.filters = v.filters ? JSON.parse(JSON.stringify(v.filters)) : {};
    state.sorts = Array.isArray(v.sorts) ? v.sorts.map((s) => ({ ...s })) : [];
    state.groupBy = v.groupBy || '';
    state.openGroups.clear();
    state.openGroupsInit = false;
    if (Number(v.pageSize) >= 1) state.pageSize = Number(v.pageSize);
    if (Array.isArray(v.visibleCols) && v.visibleCols.length) {
      state.visibleCols = new Set(v.visibleCols.filter((k) => colByKey.has(k)));
    }
    state.page = 1;
    state.selectedIds.clear();
    state.confirmingActionIdx = null;
    persistState();
    if (state.serverMode) emitQuery(true);
    render();
  };

  let lastResult = null;
  let searchDebounce = null;
  let activeModalCleanup = null;

  function closeModal() {
    if (typeof activeModalCleanup === 'function') {
      activeModalCleanup();
      activeModalCleanup = null;
    }
  }

  function openCrudModal(editingRow = null) {
    if (!crud || typeof document === 'undefined') return;
    closeModal();
    const isEdit = Boolean(editingRow);
    const entityLabel = crud.entityLabel || 'Record';

    const backdrop = document.createElement('div');
    backdrop.className = 'ag-modal-backdrop';
    const modal = document.createElement('div');
    modal.className = 'ag-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', `${isEdit ? 'Edit' : 'Add'} ${entityLabel}`);

    const head = document.createElement('div');
    head.className = 'ag-modal-head';
    const hTitle = document.createElement('h3');
    hTitle.className = 'ag-modal-title';
    hTitle.textContent = `${isEdit ? 'Edit' : 'Add'} ${entityLabel}`;
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ag-btn';
    closeBtn.textContent = 'Close';
    closeBtn.addEventListener('click', closeModal);
    head.append(hTitle, closeBtn);

    const form = document.createElement('form');
    form.className = 'ag-modal-form';

    const fieldInputs = new Map();

    // 1-tap AI Auto-Fill action when form has > 3 editable fields (zero_unassisted_long_forms invariant)
    if (editableColumns.length > 3 || typeof crud.onAiAutofill === 'function') {
      const assistRow = document.createElement('div');
      assistRow.className = 'ag-inline';
      const autofillBtn = document.createElement('button');
      autofillBtn.type = 'button';
      autofillBtn.className = 'ag-btn ag-btn-primary';
      autofillBtn.setAttribute('data-ai-autofill', 'true');
      autofillBtn.textContent = 'Auto-Fill Defaults';
      const autofillNote = document.createElement('span');
      autofillNote.className = 'ag-empty';
      autofillNote.style.marginLeft = '6px';
      autofillBtn.addEventListener('click', async () => {
        autofillBtn.disabled = true;
        autofillNote.textContent = '';
        try {
          const current = collectValues();
          const suggested = typeof crud.onAiAutofill === 'function'
            ? await crud.onAiAutofill(current, { isEdit, editingRow })
            : null;
          const changed = [];
          for (const col of editableColumns) {
            const el = fieldInputs.get(col.key);
            if (!el) continue;
            const nextVal = suggested && suggested[col.key] !== undefined
              ? suggested[col.key]
              : (col.defaultValue !== undefined ? col.defaultValue : '');
            if (nextVal === '' && el.value) continue;
            const prev = col.type === 'boolean' ? Boolean(el.checked) : String(el.value ?? '');
            const next = col.type === 'boolean' ? Boolean(nextVal) : String(nextVal ?? '');
            if (prev === next) continue;
            if (col.type === 'boolean') el.checked = Boolean(nextVal);
            else el.value = next;
            changed.push(col.label || col.key);
          }
          autofillNote.textContent = changed.length
            ? `Updated: ${changed.join(', ')}`
            : 'No changes needed.';
        } finally {
          autofillBtn.disabled = false;
        }
      });
      assistRow.append(autofillBtn, autofillNote);
      form.appendChild(assistRow);
    }

    for (const col of editableColumns) {
      const wrap = document.createElement('label');
      wrap.className = 'ag-field';
      const lbl = document.createElement('span');
      lbl.textContent = `${col.label || col.key}${col.required ? ' *' : ''}`;
      wrap.appendChild(lbl);

      const curVal = isEdit ? editingRow[col.key] : '';
      let el;
      if (col.type === 'enum' && Array.isArray(col.options)) {
        el = document.createElement('select');
        for (const opt of col.options) {
          const o = document.createElement('option');
          o.value = typeof opt === 'object' ? opt.value : opt;
          o.textContent = typeof opt === 'object' ? opt.label : opt;
          if (String(isEdit ? curVal : (col.defaultValue ?? '')) === String(o.value)) o.selected = true;
          el.appendChild(o);
        }
      } else if (col.type === 'boolean') {
        el = document.createElement('input');
        el.type = 'checkbox';
        el.className = 'ag-chk';
        el.checked = isEdit ? Boolean(curVal) : Boolean(col.defaultValue);
      } else if (col.multiline || col.type === 'longtext') {
        const mdBar = document.createElement('div');
        mdBar.className = 'ag-md-bar';
        const writeBtn = document.createElement('button');
        writeBtn.type = 'button';
        writeBtn.className = 'ag-btn ag-btn-sm active';
        writeBtn.textContent = 'Write';
        const prevBtn = document.createElement('button');
        prevBtn.type = 'button';
        prevBtn.className = 'ag-btn ag-btn-sm';
        prevBtn.textContent = 'Preview';
        mdBar.append(writeBtn, prevBtn);

        el = document.createElement('textarea');
        el.rows = 4;
        el.style.resize = 'vertical';
        el.placeholder = col.placeholder || `Enter ${col.label || col.key} (Markdown supported)...`;
        el.value = isEdit ? String(curVal ?? '') : '';

        const prevBox = document.createElement('div');
        prevBox.className = 'ag-md-preview';
        prevBox.hidden = true;

        writeBtn.addEventListener('click', () => {
          writeBtn.classList.add('active');
          prevBtn.classList.remove('active');
          el.hidden = false;
          prevBox.hidden = true;
        });
        prevBtn.addEventListener('click', () => {
          prevBtn.classList.add('active');
          writeBtn.classList.remove('active');
          renderSimpleMarkdown(el.value, prevBox);
          el.hidden = true;
          prevBox.hidden = false;
        });

        wrap.append(mdBar, prevBox);
      } else {
        el = document.createElement('input');
        el.type = col.type === 'number' ? 'number' : 'text';
        el.placeholder = col.placeholder || `Enter ${col.label || col.key}...`;
        el.value = isEdit && curVal !== undefined && curVal !== null ? String(curVal) : '';
        if (col.required) el.required = true;
      }
      fieldInputs.set(col.key, el);
      wrap.appendChild(el);
      form.appendChild(wrap);
    }

    const errMsg = document.createElement('p');
    errMsg.className = 'ag-modal-error';
    errMsg.hidden = true;
    form.appendChild(errMsg);

    function collectValues() {
      const out = {};
      for (const col of editableColumns) {
        const el = fieldInputs.get(col.key);
        if (!el) continue;
        if (col.type === 'boolean') out[col.key] = Boolean(el.checked);
        else if (col.type === 'number') out[col.key] = el.value === '' ? (col.defaultValue ?? 0) : Number(el.value);
        else out[col.key] = el.value.trim();
      }
      return out;
    }

    const foot = document.createElement('div');
    foot.className = 'ag-modal-foot';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'ag-btn';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.addEventListener('click', closeModal);

    const saveBtn = document.createElement('button');
    saveBtn.type = 'submit';
    saveBtn.className = 'ag-btn ag-btn-primary';
    saveBtn.textContent = isEdit ? 'Save Changes' : `Add ${entityLabel}`;
    foot.append(cancelBtn, saveBtn);
    form.appendChild(foot);

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      errMsg.hidden = true;
      saveBtn.disabled = true;
      try {
        const values = collectValues();
        if (isEdit && crud.onUpdate) await crud.onUpdate(editingRow, values);
        else if (!isEdit && crud.onCreate) await crud.onCreate(values);
        state.canUndo = Boolean(crud.onUndo);
        closeModal();
      } catch (err) {
        errMsg.textContent = err?.message || 'Could not save record.';
        errMsg.hidden = false;
      } finally {
        saveBtn.disabled = false;
      }
    });

    modal.append(head, form);
    backdrop.appendChild(modal);
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeModal();
    });

    const onKeyDown = (e) => {
      if (e.key === 'Escape') closeModal();
    };
    document.addEventListener('keydown', onKeyDown);
    document.body.appendChild(backdrop);

    activeModalCleanup = () => {
      document.removeEventListener('keydown', onKeyDown);
      backdrop.remove();
    };
  }

  const initialSortsJson = JSON.stringify(state.sorts || []);
  function isDefaultSortOnly() {
    return JSON.stringify(state.sorts) === initialSortsJson;
  }

  function countActivePowerControls() {
    let n = 0;
    for (const v of Object.values(state.filters)) {
      if (isFilterActive(v)) n++;
    }
    if (!isDefaultSortOnly()) n += state.sorts.length;
    if (state.groupBy) n += 1;
    return n;
  }

  function compute() {
    if (state.serverMode) {
      const total = Math.max(state.serverTotal, state.rows.length);
      const totalPages = Math.max(1, Math.ceil(total / state.pageSize));
      const page = Math.min(totalPages, Math.max(1, state.page));
      const startIndex = total === 0 ? 0 : (page - 1) * state.pageSize;
      const endIndex = Math.min(total, startIndex + state.rows.length);
      lastResult = {
        totalRows: total,
        filteredCount: total,
        filteredRows: state.rows,
        pageRows: state.rows,
        groups: null,
        page,
        pageSize: state.pageSize,
        totalPages,
        startIndex,
        endIndex,
      };
      return lastResult;
    }
    lastResult = runDataQuery(state.rows, {
      columns,
      search: state.search,
      filters: state.filters,
      sorts: state.sorts,
      groupBy: state.groupBy,
      page: state.page,
      pageSize: state.pageSize,
    });
    state.page = lastResult.page;
    return lastResult;
  }

  function emitQuery(immediate = true) {
    if (!state.onQueryChange) return;
    const fire = () => {
      state.onQueryChange({
        search: state.search,
        filters: { ...state.filters },
        sorts: state.sorts.map((s) => ({ ...s })),
        groupBy: state.groupBy,
        page: state.page,
        pageSize: state.pageSize,
      });
    };
    clearTimeout(searchDebounce);
    if (immediate) fire();
    else searchDebounce = setTimeout(fire, 180);
  }

  function render() {
    const res = compute();
    const validIds = new Set(res.filteredRows.filter((r, i) => canSelectRow(r, i)).map((r, i) => getRowId(r, i)));
    for (const id of [...state.selectedIds]) {
      if (!validIds.has(id)) state.selectedIds.delete(id);
    }

    container.textContent = '';
    const root = document.createElement('div');
    root.className = `ag-grid${state.compact ? ' ag-grid-compact' : ''}`;
    root.dataset.controlsPosition = controlsPosition;

    // --- Tier 1 Toolbar: Search + Power Drawer toggle ---
    const toolbar = document.createElement('div');
    toolbar.className = 'ag-toolbar';

    const searchInput = document.createElement('input');
    searchInput.type = 'search';
    searchInput.className = 'ag-search';
    searchInput.placeholder = state.searchPlaceholder;
    searchInput.value = state.search;
    searchInput.setAttribute('aria-label', state.searchPlaceholder);
    searchInput.addEventListener('input', () => {
      state.search = searchInput.value;
      state.page = 1;
      state.confirmingActionIdx = null;
      if (state.serverMode) emitQuery(false);
      renderDynamicSlots();
    });
    toolbar.appendChild(searchInput);

    const powerCount = countActivePowerControls();
    const drawerBtn = document.createElement('button');
    drawerBtn.type = 'button';
    drawerBtn.className = `ag-btn ag-power-btn${state.drawerOpen || powerCount > 0 ? ' active' : ''}`;
    drawerBtn.textContent = powerCount > 0 ? `Filters (${powerCount})` : 'Filter';
    drawerBtn.title = 'Filter by column, multi-column sort, group, or export';
    drawerBtn.addEventListener('click', () => {
      state.drawerOpen = !state.drawerOpen;
      render();
    });
    toolbar.appendChild(drawerBtn);

    const viewStrip = document.createElement('div');
    viewStrip.className = 'ag-view-strip';
    viewStrip.setAttribute('role', 'group');
    viewStrip.setAttribute('aria-label', 'View mode');
    const viewLabels = [
      { id: 'rows', label: 'Rows' },
      { id: 'tiles', label: 'Grid' },
      { id: 'table', label: 'Table' },
      { id: 'cards', label: 'Cards' },
      { id: 'map', label: 'Map' },
    ];
    for (const vm of viewLabels) {
      const vb = document.createElement('button');
      vb.type = 'button';
      vb.className = `ag-view-chip${state.viewMode === vm.id ? ' active' : ''}`;
      vb.setAttribute('data-ag-view', vm.id);
      vb.textContent = vm.label;
      vb.addEventListener('click', () => {
        state.viewMode = vm.id;
        if (vm.id === 'map' && !state.groupBy && firstGroupCol) {
          state.groupBy = firstGroupCol.key;
        }
        render();
      });
      viewStrip.appendChild(vb);
    }
    root.appendChild(toolbar);

    if (crud?.onCreate) {
      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'ag-btn ag-btn-primary ag-add-btn';
      addBtn.textContent = crud.addLabel || '+ Add';
      addBtn.addEventListener('click', () => openCrudModal(null));
      toolbar.appendChild(addBtn);
    }

    if (crud?.onUndo && state.canUndo) {
      const undoBtn = document.createElement('button');
      undoBtn.type = 'button';
      undoBtn.className = 'ag-btn ag-undo-btn';
      undoBtn.textContent = 'Undo';
      undoBtn.title = 'Undo last single or batch change';
      undoBtn.addEventListener('click', async () => {
        undoBtn.disabled = true;
        try {
          await crud.onUndo();
        } finally {
          undoBtn.disabled = false;
        }
      });
      toolbar.appendChild(undoBtn);
    }

    root.appendChild(viewStrip);

    // Compact Mobile Thumb Dock (replaces full-width 3rd fixed bar on <= 780px)
    const thumbDock = document.createElement('div');
    thumbDock.className = 'ag-thumb-dock';
    thumbDock.setAttribute('aria-label', 'Quick list controls');

    const activeViewMeta = viewLabels.find((v) => v.id === state.viewMode) || viewLabels[0];

    if (state.viewMenuOpen) {
      const vPop = document.createElement('div');
      vPop.className = 'ag-thumb-view-pop';
      for (const vm of viewLabels) {
        const vb = document.createElement('button');
        vb.type = 'button';
        vb.className = `ag-view-chip${state.viewMode === vm.id ? ' active' : ''}`;
        vb.setAttribute('data-ag-thumb-view', vm.id);
        vb.textContent = vm.label;
        vb.addEventListener('click', () => {
          state.viewMode = vm.id;
          state.viewMenuOpen = false;
          if (vm.id === 'map' && !state.groupBy && firstGroupCol) {
            state.groupBy = firstGroupCol.key;
          }
          render();
        });
        vPop.appendChild(vb);
      }
      thumbDock.appendChild(vPop);
    }

    if (state.quickSearchOpen) {
      const sPop = document.createElement('div');
      sPop.className = 'ag-thumb-search-pop';
      const sInp = document.createElement('input');
      sInp.type = 'search';
      sInp.className = 'ag-search';
      sInp.placeholder = state.searchPlaceholder;
      sInp.value = state.search;
      sInp.setAttribute('aria-label', 'Quick search');
      sInp.addEventListener('input', () => {
        state.search = sInp.value;
        searchInput.value = sInp.value;
        state.page = 1;
        if (state.serverMode) emitQuery(false);
        renderDynamicSlots();
      });
      const sClose = document.createElement('button');
      sClose.type = 'button';
      sClose.className = 'ag-btn ag-btn-sm';
      sClose.textContent = state.search ? 'Clear' : 'Close';
      sClose.addEventListener('click', () => {
        if (state.search) {
          state.search = '';
          searchInput.value = '';
          sInp.value = '';
          state.page = 1;
          if (state.serverMode) emitQuery(true);
          renderDynamicSlots();
          sClose.textContent = 'Close';
        } else {
          state.quickSearchOpen = false;
          render();
        }
      });
      sPop.append(sInp, sClose);
      thumbDock.appendChild(sPop);
      setTimeout(() => { try { sInp.focus(); } catch {} }, 20);
    }

    const dockRow = document.createElement('div');
    dockRow.className = `ag-thumb-dock-row${state.drawerOpen ? ' is-open' : ''}`;

    // When Tools is open, attach direct top-border drag resize right onto Tools bar itself (zero extra header row!)
    if (state.drawerOpen && state.drawerMode !== 'min') {
      const seamHandle = document.createElement('div');
      seamHandle.className = 'ag-seam-drag';
      seamHandle.title = 'Drag top border to resize Tools';
      seamHandle.setAttribute('role', 'separator');
      seamHandle.setAttribute('aria-orientation', 'horizontal');
      const seamGrip = document.createElement('span');
      seamGrip.className = 'ag-seam-grip';
      seamHandle.appendChild(seamGrip);
      let sDragging = false;
      let sStartY = 0;
      let sStartVh = Number(state.drawerHeightVh) || 44;
      const sMove = (e) => {
        if (!sDragging) return;
        const y = e.touches ? e.touches[0].clientY : e.clientY;
        const nextVh = Math.max(20, Math.min(72, Math.round(sStartVh + ((sStartY - y) / (window.innerHeight || 844)) * 100)));
        state.drawerMode = 'split';
        state.drawerHeightVh = nextVh;
        document.documentElement.style.setProperty('--ag-b2-pad', `${nextVh}dvh`);
        const dr = root.querySelector('.ag-drawer');
        if (dr) {
          dr.className = 'ag-drawer is-split';
          dr.style.setProperty('--ag-drawer-h', `${nextVh}dvh`);
        }
      };
      const sUp = () => {
        if (!sDragging) return;
        sDragging = false;
        window.removeEventListener('pointermove', sMove);
        window.removeEventListener('pointerup', sUp);
        window.removeEventListener('touchmove', sMove);
        window.removeEventListener('touchend', sUp);
        persistState();
      };
      const sStart = (e) => {
        e.stopPropagation();
        sDragging = true;
        sStartY = e.touches ? e.touches[0].clientY : e.clientY;
        sStartVh = Number(state.drawerHeightVh) || 44;
        window.addEventListener('pointermove', sMove, { passive: true });
        window.addEventListener('pointerup', sUp);
        window.addEventListener('touchmove', sMove, { passive: true });
        window.addEventListener('touchend', sUp);
      };
      seamHandle.addEventListener('pointerdown', sStart);
      seamHandle.addEventListener('touchstart', sStart, { passive: true });
      dockRow.appendChild(seamHandle);
    }

    const tSearchBtn = document.createElement('button');
    tSearchBtn.type = 'button';
    tSearchBtn.className = `ag-dock-btn${state.quickSearchOpen || state.search ? ' active' : ''}`;
    tSearchBtn.textContent = state.search ? 'Search •' : 'Search';
    tSearchBtn.setAttribute('aria-label', 'Search items');
    tSearchBtn.addEventListener('click', () => {
      state.quickSearchOpen = !state.quickSearchOpen;
      state.viewMenuOpen = false;
      state.drawerOpen = false;
      render();
    });

    const tFilterBtn = document.createElement('button');
    tFilterBtn.type = 'button';
    tFilterBtn.className = `ag-dock-btn${state.drawerOpen || powerCount > 0 || state.selectedIds.size > 0 ? ' active' : ''}`;
    tFilterBtn.textContent = state.selectedIds.size > 0
      ? `Sel (${state.selectedIds.size})`
      : powerCount > 0 ? `Tools (${powerCount})` : 'Tools';
    tFilterBtn.setAttribute('aria-label', 'Open tools pane');
    tFilterBtn.addEventListener('click', () => {
      state.drawerOpen = !state.drawerOpen;
      state.viewMenuOpen = false;
      state.quickSearchOpen = false;
      if (state.drawerOpen) {
        document.dispatchEvent(new CustomEvent('agentmine:tools-toggle', { detail: { open: true } }));
      }
      render();
    });

    const tGroupBtn = document.createElement('button');
    tGroupBtn.type = 'button';
    const anyGroupsOpen = state.openGroups.size > 0 || !state.openGroupsInit;
    tGroupBtn.className = `ag-dock-btn${state.groupBy ? ' active' : ''}`;
    tGroupBtn.textContent = state.groupBy ? (anyGroupsOpen ? 'Fold' : 'Unfold') : 'Group';
    tGroupBtn.title = state.groupBy ? 'Collapse or expand all groups' : 'Toggle grouping';
    tGroupBtn.addEventListener('click', () => {
      if (!state.groupBy && firstGroupCol) {
        state.groupBy = firstGroupCol.key;
        state.openGroupsInit = false;
        render();
        return;
      }
      if (state.openGroups.size > 0) {
        state.openGroups.clear();
      } else if (lastResult?.groups) {
        lastResult.groups.forEach((g) => state.openGroups.add(String(g.groupValue)));
      }
      renderDynamicSlots();
    });

    const tSortBtn = document.createElement('button');
    tSortBtn.type = 'button';
    const firstSort = state.sorts[0];
    const firstSortLabel = firstSort ? (colByKey.get(firstSort.key)?.label || firstSort.key).split(' ')[0].slice(0, 7) : 'Sort';
    tSortBtn.className = `ag-dock-btn${!isDefaultSortOnly() ? ' active' : ''}`;
    tSortBtn.textContent = firstSort ? `${firstSortLabel} ${firstSort.dir === 'desc' ? '↓' : '↑'}` : 'Sort';
    tSortBtn.title = firstSort ? `Flip sort: ${colByKey.get(firstSort.key)?.label || firstSort.key}` : 'Flip primary sort order';
    tSortBtn.addEventListener('click', () => {
      if (state.sorts.length > 0) {
        state.sorts[0].dir = state.sorts[0].dir === 'desc' ? 'asc' : 'desc';
      } else {
        const sc = columns.find((c) => c.sortable !== false);
        if (sc) state.sorts.push({ key: sc.key, dir: 'desc' });
      }
      if (state.serverMode) emitQuery(true);
      render();
    });

    const tViewBtn = document.createElement('button');
    tViewBtn.type = 'button';
    tViewBtn.className = `ag-dock-btn${state.viewMenuOpen ? ' active' : ''}`;
    tViewBtn.textContent = `${activeViewMeta.label} ▾`;
    tViewBtn.setAttribute('aria-label', 'Switch view mode');
    tViewBtn.addEventListener('click', () => {
      state.viewMenuOpen = !state.viewMenuOpen;
      state.quickSearchOpen = false;
      state.drawerOpen = false;
      render();
    });

    const activeDock = new Set(state.dockTools.length ? state.dockTools : DEFAULT_DOCK_TOOLS);
    const tPagesPrev = document.createElement('button');
    tPagesPrev.type = 'button';
    tPagesPrev.className = 'ag-dock-btn ag-dock-page-btn';
    tPagesPrev.textContent = '‹';
    tPagesPrev.title = 'Previous page';
    tPagesPrev.setAttribute('aria-label', 'Previous page');
    tPagesPrev.disabled = res.page <= 1;
    tPagesPrev.addEventListener('click', () => {
      if (state.page <= 1) return;
      state.page -= 1;
      state.openGroupsInit = false;
      if (state.serverMode) emitQuery(true);
      renderDynamicSlots();
    });

    const tPagesInfo = document.createElement('span');
    tPagesInfo.className = 'ag-dock-page-info';
    tPagesInfo.textContent = `${res.page} / ${res.totalPages}`;

    const tPagesNext = document.createElement('button');
    tPagesNext.type = 'button';
    tPagesNext.className = 'ag-dock-btn ag-dock-page-btn';
    tPagesNext.textContent = '›';
    tPagesNext.title = 'Next page';
    tPagesNext.setAttribute('aria-label', 'Next page');
    tPagesNext.disabled = res.page >= res.totalPages;
    tPagesNext.addEventListener('click', () => {
      if (state.page >= (lastResult?.totalPages || res.totalPages)) return;
      state.page += 1;
      state.openGroupsInit = false;
      if (state.serverMode) emitQuery(true);
      renderDynamicSlots();
    });

    const tPagesGroup = document.createElement('div');
    tPagesGroup.className = 'ag-dock-pages';
    tPagesGroup.append(tPagesPrev, tPagesInfo, tPagesNext);

    const tDefaultBtn = document.createElement('button');
    tDefaultBtn.type = 'button';
    tDefaultBtn.className = `ag-dock-btn${!isAtDefaultView() ? ' active' : ''}`;
    tDefaultBtn.textContent = '↺';
    tDefaultBtn.title = 'Restore Default View';
    tDefaultBtn.setAttribute('aria-label', 'Restore Default View');
    tDefaultBtn.addEventListener('click', () => applyView(DEFAULT_VIEW));

    const tCountEl = document.createElement('span');
    tCountEl.className = 'ag-dock-count';
    tCountEl.textContent = `${res.filteredCount}`;

    const toolEls = {
      filter: tFilterBtn,
      count: tCountEl,
      pages: tPagesGroup,
      search: tSearchBtn,
      group: tGroupBtn,
      sort: tSortBtn,
      view: tViewBtn,
      default: tDefaultBtn,
    };
    for (const def of ALL_DOCK_TOOLS) {
      if (activeDock.has(def.id) && toolEls[def.id]) dockRow.appendChild(toolEls[def.id]);
    }
    if (!dockRow.childNodes.length) dockRow.appendChild(tFilterBtn);
    if (state.drawerOpen && state.drawerMode !== 'min') {
      const openCtrls = document.createElement('div');
      openCtrls.className = 'ag-bar-win-ctrls';
      if (!isAtDefaultView()) {
        const dBtn = document.createElement('button');
        dBtn.type = 'button';
        dBtn.className = 'ag-win-btn';
        dBtn.setAttribute('aria-label', 'Restore Default View');
        dBtn.title = 'Restore Default View';
        dBtn.textContent = '↺';
        dBtn.addEventListener('click', () => applyView(DEFAULT_VIEW));
        openCtrls.appendChild(dBtn);
      }
      const isMaxOpen = state.drawerMode === 'max';
      const mxBtn = document.createElement('button');
      mxBtn.type = 'button';
      mxBtn.className = `ag-win-btn${isMaxOpen ? ' active' : ''}`;
      mxBtn.setAttribute('aria-label', isMaxOpen ? 'Restore split height' : 'Maximize tools');
      mxBtn.title = isMaxOpen ? 'Restore split height' : 'Maximize tools';
      mxBtn.textContent = isMaxOpen ? '❐' : '□';
      mxBtn.addEventListener('click', () => {
        state.drawerMode = isMaxOpen ? 'split' : 'max';
        persistState();
        render();
      });
      const clBtn = document.createElement('button');
      clBtn.type = 'button';
      clBtn.className = 'ag-win-btn ag-win-close';
      clBtn.setAttribute('aria-label', 'Close tools');
      clBtn.title = 'Close tools';
      clBtn.textContent = '×';
      clBtn.addEventListener('click', () => {
        state.drawerOpen = false;
        state.drawerMode = 'split';
        persistState();
        render();
      });
      openCtrls.append(mxBtn, clBtn);
      dockRow.appendChild(openCtrls);
    }
    thumbDock.appendChild(dockRow);
    root.appendChild(thumbDock);

    // Quick Filter Pills + Saved SQL Views
    if (quickFilters.length > 0 || savedViews.length > 0) {
      const pills = document.createElement('div');
      pills.className = 'ag-pills';
      for (const qf of quickFilters) {
        const qfMap = qf.filters && typeof qf.filters === 'object' ? qf.filters : { [qf.key]: qf.value };
        const isActive = Object.entries(qfMap).every(([k, v]) => JSON.stringify(state.filters[k] ?? '') === JSON.stringify(v));
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = `ag-pill${isActive ? ' active' : ''}`;
        pill.textContent = qf.label;
        pill.addEventListener('click', () => {
          state.activeViewId = '';
          for (const [k, v] of Object.entries(qfMap)) {
            if (v === '' || isActive) delete state.filters[k];
            else state.filters[k] = Array.isArray(v) ? [...v] : v;
          }
          state.page = 1;
          state.confirmingActionIdx = null;
          persistState();
          if (state.serverMode) emitQuery(true);
          render();
        });
        pills.appendChild(pill);
      }
      const allViews = [DEFAULT_VIEW, ...savedViews];
      for (const v of allViews) {
        const isActive = v.builtIn ? isAtDefaultView() : state.activeViewId === v.id;
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = `ag-pill ag-view-pill${isActive ? ' active' : ''}`;
        pill.textContent = v.name;
        pill.title = v.builtIn ? 'Restore Default View' : `Saved View: ${v.name}`;
        pill.addEventListener('click', () => {
          applyView(isActive && !v.builtIn ? DEFAULT_VIEW : v);
        });
        pills.appendChild(pill);
        if (isActive && !v.builtIn) {
          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'ag-pill ag-view-del';
          delBtn.textContent = '×';
          delBtn.title = `Delete saved view "${v.name}"`;
          delBtn.setAttribute('aria-label', `Delete view ${v.name}`);
          delBtn.addEventListener('click', () => {
            savedViews = savedViews.filter((x) => x.id !== v.id);
            state.activeViewId = '';
            persistViews();
            persistState();
            render();
          });
          pills.appendChild(delBtn);
        }
      }
      root.appendChild(pills);
    }

    // Active Filter / Sort / Group removable chips (always visible even when drawer is closed!)
    const chipsSlot = document.createElement('div');
    chipsSlot.className = 'ag-chips-slot';
    root.appendChild(chipsSlot);

    // --- Tier 2 Power Drawer (Single-Row Pinned Header + Inline Grip + Minimize/Maximize/Close + Scrollable Body) ---
    syncB2Padding();
    if (state.drawerOpen) {
      const drawer = document.createElement('div');
      drawer.className = `ag-drawer is-${state.drawerMode || 'split'}`;
      drawer.setAttribute('data-drawer-mode', state.drawerMode || 'split');
      const clampedVh = Math.max(24, Math.min(72, Number(state.drawerHeightVh) || 44));
      drawer.style.setProperty('--ag-drawer-h', `${clampedVh}dvh`);

      const drawerHead = document.createElement('div');
      drawerHead.className = 'ag-drawer-head';

      const drawerTitle = document.createElement('span');
      drawerTitle.className = 'ag-drawer-head-title';
      drawerTitle.textContent = powerCount > 0 ? `Tools (${powerCount})` : 'Tools';

      // Inline resize grip occupying the flexible middle space (saves an entire separate empty row!)
      const handle = document.createElement('div');
      handle.className = 'ag-resize-handle';
      handle.title = 'Drag up/down to resize';
      handle.setAttribute('role', 'separator');
      handle.setAttribute('aria-orientation', 'horizontal');
      const grip = document.createElement('span');
      grip.className = 'ag-resize-grip';
      handle.appendChild(grip);

      let dragging = false;
      let startY = 0;
      let startVh = clampedVh;
      const onMove = (e) => {
        if (!dragging) return;
        const clientY = e.touches ? e.touches[0].clientY : e.clientY;
        const deltaVh = ((startY - clientY) / (window.innerHeight || 844)) * 100;
        const nextVh = Math.max(24, Math.min(72, Math.round(startVh + deltaVh)));
        state.drawerMode = 'split';
        state.drawerHeightVh = nextVh;
        drawer.className = 'ag-drawer is-split';
        drawer.setAttribute('data-drawer-mode', 'split');
        drawer.style.setProperty('--ag-drawer-h', `${nextVh}dvh`);
        document.documentElement.style.setProperty('--ag-b2-pad', `${nextVh}dvh`);
      };
      const onUp = () => {
        if (!dragging) return;
        dragging = false;
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('touchmove', onMove);
        window.removeEventListener('touchend', onUp);
        persistState();
      };
      const startDrag = (e) => {
        if (state.drawerMode === 'min') {
          state.drawerMode = 'split';
          persistState();
          render();
          return;
        }
        dragging = true;
        startY = e.touches ? e.touches[0].clientY : e.clientY;
        startVh = state.drawerHeightVh || clampedVh;
        window.addEventListener('pointermove', onMove, { passive: true });
        window.addEventListener('pointerup', onUp);
        window.addEventListener('touchmove', onMove, { passive: true });
        window.addEventListener('touchend', onUp);
      };
      handle.addEventListener('pointerdown', startDrag);
      handle.addEventListener('touchstart', startDrag, { passive: true });

      const drawerCtrls = document.createElement('div');
      drawerCtrls.className = 'ag-win-ctrls';

      const makeWinBtn = (ariaLabel, svgPath, onClick, isActive = false, extraCls = '') => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `ag-win-btn${isActive ? ' active' : ''}${extraCls ? ` ${extraCls}` : ''}`;
        b.setAttribute('aria-label', ariaLabel);
        b.title = ariaLabel;
        b.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${svgPath}</svg>`;
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          onClick();
        });
        return b;
      };

      const isMin = state.drawerMode === 'min';
      const isMax = state.drawerMode === 'max';
      const minBtn = makeWinBtn(
        isMin ? 'Restore filters' : 'Minimize filters',
        isMin ? '<polyline points="18 15 12 9 6 15"/>' : '<line x1="5" y1="12" x2="19" y2="12"/>',
        () => {
          state.drawerMode = isMin ? 'split' : 'min';
          persistState();
          render();
        },
        isMin
      );
      const maxBtn = makeWinBtn(
        isMax ? 'Restore split height' : 'Maximize filters',
        isMax
          ? '<rect x="7" y="7" width="11" height="11" rx="1"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>'
          : '<rect x="4" y="4" width="16" height="16" rx="2"/>',
        () => {
          state.drawerMode = isMax ? 'split' : 'max';
          persistState();
          render();
        },
        isMax
      );
      const closeBtn = makeWinBtn(
        'Close filters',
        '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
        () => {
          state.drawerOpen = false;
          state.drawerMode = 'split';
          persistState();
          render();
        },
        false,
        'ag-win-close'
      );
      if (!isAtDefaultView()) {
        const hdrDefaultBtn = makeWinBtn(
          'Restore Default View',
          '<polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/>',
          () => applyView(DEFAULT_VIEW),
          false
        );
        drawerCtrls.appendChild(hdrDefaultBtn);
      }
      drawerCtrls.append(minBtn, maxBtn, closeBtn);
      drawerHead.append(drawerTitle, handle, drawerCtrls);
      drawer.appendChild(drawerHead);

      const drawerBody = document.createElement('div');
      drawerBody.className = 'ag-drawer-body';
      drawerBody.addEventListener('scroll', () => {
        state.drawerScrollTop = drawerBody.scrollTop;
      }, { passive: true });

      // Actions row (+ Add / Undo) + Bulk Selection slot placed inside Block 2 so Block 1 stays 100% pure items!
      const b2Actions = document.createElement('div');
      b2Actions.className = 'ag-drawer-top-actions';
      if (crud?.onCreate) {
        const b2Add = document.createElement('button');
        b2Add.type = 'button';
        b2Add.className = 'ag-btn ag-btn-primary ag-btn-sm';
        b2Add.textContent = crud.addLabel || '+ Add';
        b2Add.addEventListener('click', () => openCrudModal(null));
        b2Actions.appendChild(b2Add);
      }
      if (crud?.onUndo && state.canUndo) {
        const b2Undo = document.createElement('button');
        b2Undo.type = 'button';
        b2Undo.className = 'ag-btn ag-btn-sm';
        b2Undo.textContent = 'Undo';
        b2Undo.addEventListener('click', async () => {
          b2Undo.disabled = true;
          try { await crud.onUndo(); } finally { b2Undo.disabled = false; }
        });
        b2Actions.appendChild(b2Undo);
      }
      if (b2Actions.childNodes.length > 0) drawerBody.appendChild(b2Actions);

      const drawerBulkSlot = document.createElement('div');
      drawerBulkSlot.className = 'ag-drawer-bulk-slot';
      const drawerChipsSlot = document.createElement('div');
      drawerChipsSlot.className = 'ag-drawer-chips-slot';
      const drawerPageSlot = document.createElement('div');
      drawerPageSlot.className = 'ag-drawer-page-slot';
      const drawerGroupSlot = document.createElement('div');
      drawerGroupSlot.className = 'ag-drawer-group-slot';
      drawerBody.append(drawerChipsSlot, drawerPageSlot, drawerGroupSlot, drawerBulkSlot);

      // Quick Filters + Saved Views as Row #1 inside Filter pane (2 taps from anywhere!)
      if (quickFilters.length > 0) {
        const qfSec = document.createElement('div');
        qfSec.className = 'ag-drawer-section';
        const qfLbl = document.createElement('div');
        qfLbl.className = 'ag-drawer-title';
        qfLbl.textContent = 'Quick Filters';
        const qfPills = document.createElement('div');
        qfPills.className = 'ag-pills';
        for (const qf of quickFilters) {
          const qfMap = qf.filters && typeof qf.filters === 'object' ? qf.filters : { [qf.key]: qf.value };
          const isActive = Object.entries(qfMap).every(([k, v]) => JSON.stringify(state.filters[k] ?? '') === JSON.stringify(v));
          const qp = document.createElement('button');
          qp.type = 'button';
          qp.className = `ag-pill${isActive ? ' active' : ''}`;
          qp.textContent = qf.label;
          qp.addEventListener('click', () => {
            if (isActive && Object.values(qfMap).some((v) => v !== '')) {
              for (const k of Object.keys(qfMap)) delete state.filters[k];
            } else {
              for (const [k, v] of Object.entries(qfMap)) {
                if (v === '' || v == null) delete state.filters[k];
                else state.filters[k] = v;
              }
            }
            state.page = 1;
            if (state.serverMode) emitQuery(true);
            render();
          });
          qfPills.appendChild(qp);
        }
        qfSec.append(qfLbl, qfPills);
        drawerBody.appendChild(qfSec);
      }

      // 1. Typed Column Filters (WHERE)
      const filterable = columns.filter((c) => c.filterable !== false);
      if (filterable.length > 0) {
        const secTitle = document.createElement('div');
        secTitle.className = 'ag-drawer-title';
        secTitle.textContent = 'Filter by Column';
        drawerBody.appendChild(secTitle);

        const fGrid = document.createElement('div');
        fGrid.className = 'ag-filter-grid';
        for (const col of filterable) {
          const wrap = document.createElement('div');
          wrap.className = 'ag-field';
          const lblRow = document.createElement('div');
          lblRow.className = 'ag-field-head';
          const lbl = document.createElement('span');
          lbl.textContent = col.label || col.key;
          lblRow.appendChild(lbl);
          wrap.appendChild(lblRow);

          // Resolve discrete facet options: explicit enum options OR auto-detected low-cardinality values
          let facetOptions = null;
          if (col.type === 'enum' && Array.isArray(col.options)) {
            facetOptions = col.options.map((opt) => ({
              value: String(typeof opt === 'object' ? opt.value : opt),
              label: String(typeof opt === 'object' ? opt.label : opt),
            }));
            if (col.multiValue || col.relation) {
              facetOptions = [
                { value: '__any__', label: 'Has any' },
                { value: '__none__', label: 'None' },
                ...facetOptions,
              ];
            }
          } else if (col.type !== 'number' && col.type !== 'date' && col.type !== 'boolean' && col.facet !== false && state.rows.length >= 3) {
            const counts = new Map();
            for (const row of state.rows) {
              const raw = row?.[col.key];
              const vals = Array.isArray(raw)
                ? raw
                : col.multiValue
                  ? String(raw ?? '').split(',').map((s) => s.trim())
                  : [String(raw ?? '').trim()];
              for (const v of vals) {
                if (!v || v === '—') continue;
                counts.set(v, (counts.get(v) || 0) + 1);
              }
            }
            if (counts.size >= 2 && counts.size <= 24 && counts.size < state.rows.length) {
              facetOptions = [...counts.entries()]
                .sort((a, b) => b[1] - a[1])
                .map(([val, cnt]) => ({ value: val, label: `${val} (${cnt})` }));
            }
          }

          if (facetOptions && facetOptions.length > 0) {
            const box = document.createElement('div');
            box.className = 'ag-facet-box';
            const selectedSet = new Set(
              Array.isArray(state.filters[col.key])
                ? state.filters[col.key].map(String)
                : state.filters[col.key]
                  ? [String(state.filters[col.key])]
                  : []
            );
            let facetSearch = '';
            let facetPage = 1;
            const FACET_PAGE_SIZE = 6;

            if (facetOptions.length > FACET_PAGE_SIZE) {
              const searchInp = document.createElement('input');
              searchInp.type = 'search';
              searchInp.className = 'ag-facet-search';
              searchInp.placeholder = `Filter ${facetOptions.length} options…`;
              searchInp.setAttribute('aria-label', `Filter ${col.label || col.key} options`);
              searchInp.addEventListener('input', () => {
                facetSearch = searchInp.value.trim().toLowerCase();
                facetPage = 1;
                renderFacetItems();
              });
              box.appendChild(searchInp);
            }

            const gridEl = document.createElement('div');
            gridEl.className = 'ag-facet-grid';
            const pagerEl = document.createElement('div');
            pagerEl.className = 'ag-facet-pager-inline';
            lblRow.appendChild(pagerEl);
            box.appendChild(gridEl);

            const renderFacetItems = () => {
              gridEl.textContent = '';
              pagerEl.textContent = '';
              const filtered = facetSearch
                ? facetOptions.filter((o) => o.label.toLowerCase().includes(facetSearch) || o.value.toLowerCase().includes(facetSearch))
                : facetOptions;
              const totalFacetPages = Math.max(1, Math.ceil(filtered.length / FACET_PAGE_SIZE));
              if (facetPage > totalFacetPages) facetPage = totalFacetPages;
              const slice = filtered.slice((facetPage - 1) * FACET_PAGE_SIZE, facetPage * FACET_PAGE_SIZE);

              if (slice.length === 0) {
                const none = document.createElement('span');
                none.className = 'ag-page-of';
                none.textContent = 'No matching options';
                gridEl.appendChild(none);
              } else {
                for (const opt of slice) {
                  const itemLbl = document.createElement('label');
                  itemLbl.className = `ag-facet-item${selectedSet.has(opt.value) ? ' checked' : ''}`;
                  const chk = document.createElement('input');
                  chk.type = 'checkbox';
                  chk.className = 'ag-chk';
                  chk.checked = selectedSet.has(opt.value);
                  chk.addEventListener('change', () => {
                    if (chk.checked) selectedSet.add(opt.value);
                    else selectedSet.delete(opt.value);
                    if (selectedSet.size === 0) delete state.filters[col.key];
                    else state.filters[col.key] = [...selectedSet];
                    state.page = 1;
                    if (state.serverMode) emitQuery(true);
                    renderFacetItems();
                    renderDynamicSlots();
                  });
                  const txt = document.createElement('span');
                  txt.textContent = opt.label;
                  itemLbl.append(chk, txt);
                  gridEl.appendChild(itemLbl);
                }
              }

              if (totalFacetPages > 1 || selectedSet.size > 0) {
                if (totalFacetPages > 1) {
                  const prev = document.createElement('button');
                  prev.type = 'button';
                  prev.className = 'ag-btn ag-page-btn';
                  prev.textContent = '‹';
                  prev.disabled = facetPage <= 1;
                  prev.addEventListener('click', () => { facetPage -= 1; renderFacetItems(); });
                  const info = document.createElement('span');
                  info.className = 'ag-page-of';
                  info.textContent = `${facetPage}/${totalFacetPages}`;
                  const next = document.createElement('button');
                  next.type = 'button';
                  next.className = 'ag-btn ag-page-btn';
                  next.textContent = '›';
                  next.disabled = facetPage >= totalFacetPages;
                  next.addEventListener('click', () => { facetPage += 1; renderFacetItems(); });
                  pagerEl.append(prev, info, next);
                }
                if (selectedSet.size > 0) {
                  const clr = document.createElement('button');
                  clr.type = 'button';
                  clr.className = 'ag-btn ag-page-btn';
                  clr.textContent = `Clear (${selectedSet.size})`;
                  clr.addEventListener('click', () => {
                    selectedSet.clear();
                    delete state.filters[col.key];
                    state.page = 1;
                    if (state.serverMode) emitQuery(true);
                    renderFacetItems();
                    renderDynamicSlots();
                  });
                  pagerEl.appendChild(clr);
                }
              }
            };

            renderFacetItems();
            wrap.appendChild(box);
          } else if (col.type === 'boolean') {
            const sel = document.createElement('select');
            for (const [val, text] of [['', 'Any'], ['true', 'Yes'], ['false', 'No']]) {
              const o = document.createElement('option');
              o.value = val;
              o.textContent = text;
              if (String(state.filters[col.key] ?? '') === val) o.selected = true;
              sel.appendChild(o);
            }
            sel.addEventListener('change', () => {
              if (!sel.value) delete state.filters[col.key];
              else state.filters[col.key] = sel.value;
              state.page = 1;
              if (state.serverMode) emitQuery(true);
              renderDynamicSlots();
            });
            wrap.appendChild(sel);
          } else if (col.type === 'date') {
            const curDateObj = (typeof state.filters[col.key] === 'object' && state.filters[col.key]) || {};
            const sel = document.createElement('select');
            sel.className = 'ag-select';
            const curMins = curDateObj.lastMinutes ? String(curDateObj.lastMinutes) : '';
            for (const [val, text] of [['', 'Any time'], ['15', 'Last 15 min'], ['60', 'Last 1 hour'], ['1440', 'Last 24h'], ['10080', 'Last 7 days'], ['43200', 'Last 30 days']]) {
              const o = document.createElement('option');
              o.value = val;
              o.textContent = text;
              if (curMins === val) o.selected = true;
              sel.appendChild(o);
            }
            const rangeRow = document.createElement('div');
            rangeRow.className = 'ag-date-range';
            const afterInp = document.createElement('input');
            afterInp.type = 'date';
            afterInp.value = curDateObj.after || '';
            afterInp.setAttribute('aria-label', `${col.label || col.key} from date`);
            const beforeInp = document.createElement('input');
            beforeInp.type = 'date';
            beforeInp.value = curDateObj.before || '';
            beforeInp.setAttribute('aria-label', `${col.label || col.key} to date`);

            sel.addEventListener('change', () => {
              if (!sel.value) {
                const next = { ...curDateObj };
                delete next.lastMinutes;
                if (!next.after && !next.before) delete state.filters[col.key];
                else state.filters[col.key] = next;
              } else {
                afterInp.value = '';
                beforeInp.value = '';
                state.filters[col.key] = { lastMinutes: Number(sel.value) };
              }
              state.page = 1;
              if (state.serverMode) emitQuery(true);
              renderDynamicSlots();
            });
            const syncRange = () => {
              const next = {};
              if (afterInp.value) next.after = afterInp.value;
              if (beforeInp.value) next.before = beforeInp.value;
              if (Object.keys(next).length === 0) delete state.filters[col.key];
              else {
                sel.value = '';
                state.filters[col.key] = next;
              }
              state.page = 1;
              if (state.serverMode) emitQuery(true);
              renderDynamicSlots();
            };
            afterInp.addEventListener('change', syncRange);
            beforeInp.addEventListener('change', syncRange);
            rangeRow.append(afterInp, beforeInp);
            wrap.append(sel, rangeRow);
          } else if (col.type === 'number') {
            const row = document.createElement('div');
            row.className = 'ag-inline';
            const curObj = (typeof state.filters[col.key] === 'object' && state.filters[col.key]) || {};
            const minInp = document.createElement('input');
            minInp.type = 'number';
            minInp.placeholder = 'Min';
            minInp.style.flex = '1';
            minInp.value = curObj.min ?? '';
            const maxInp = document.createElement('input');
            maxInp.type = 'number';
            maxInp.placeholder = 'Max';
            maxInp.style.flex = '1';
            maxInp.value = curObj.max ?? '';
            const syncNum = () => {
              const next = {};
              if (minInp.value !== '') next.min = minInp.value;
              if (maxInp.value !== '') next.max = maxInp.value;
              if (Object.keys(next).length === 0) delete state.filters[col.key];
              else state.filters[col.key] = next;
              state.page = 1;
              if (state.serverMode) emitQuery(false);
              renderDynamicSlots();
            };
            minInp.addEventListener('input', syncNum);
            maxInp.addEventListener('input', syncNum);
            row.append(minInp, maxInp);
            wrap.appendChild(row);
          } else {
            const row = document.createElement('div');
            row.className = 'ag-inline';
            const cur = state.filters[col.key];
            const curOp = typeof cur === 'object' && cur ? (cur.op || 'contains') : 'contains';
            const curVal = typeof cur === 'object' && cur ? (cur.value || '') : (typeof cur === 'string' ? cur : '');

            const opSel = document.createElement('select');
            opSel.style.width = '78px';
            opSel.style.flexShrink = '0';
            for (const [ov, ol] of [['contains', 'has'], ['equals', '='], ['startsWith', 'starts'], ['notContains', 'not']]) {
              const o = document.createElement('option');
              o.value = ov;
              o.textContent = ol;
              if (curOp === ov) o.selected = true;
              opSel.appendChild(o);
            }
            const inp = document.createElement('input');
            inp.type = 'text';
            inp.style.flex = '1';
            inp.placeholder = `Filter ${col.label || col.key}…`;
            inp.value = curVal;
            const syncTxt = () => {
              const val = inp.value.trim();
              if (!val) delete state.filters[col.key];
              else state.filters[col.key] = opSel.value === 'contains' ? val : { op: opSel.value, value: val };
              state.page = 1;
              if (state.serverMode) emitQuery(false);
              renderDynamicSlots();
            };
            opSel.addEventListener('change', syncTxt);
            inp.addEventListener('input', syncTxt);
            row.append(opSel, inp);
            wrap.appendChild(row);
          }
          fGrid.appendChild(wrap);
        }
        drawerBody.appendChild(fGrid);
      }

      // 2. Multi-Column Sort Stack (ORDER BY col1, col2, ...)
      const sortable = columns.filter((c) => c.sortable !== false);
      if (sortable.length > 0) {
        const sortHeader = document.createElement('div');
        sortHeader.className = 'ag-drawer-head';
        const sTitle = document.createElement('span');
        sTitle.className = 'ag-drawer-title';
        sTitle.textContent = 'Sort Order';
        const addSortBtn = document.createElement('button');
        addSortBtn.type = 'button';
        addSortBtn.className = 'ag-btn';
        addSortBtn.textContent = '+ Add Sort';
        addSortBtn.disabled = state.sorts.length >= sortable.length;
        addSortBtn.addEventListener('click', () => {
          const used = new Set(state.sorts.map((s) => s.key));
          const nextCol = sortable.find((c) => !used.has(c.key));
          if (!nextCol) return;
          state.sorts.push({ key: nextCol.key, dir: 'asc' });
          state.page = 1;
          if (state.serverMode) emitQuery(true);
          render();
        });
        sortHeader.append(sTitle, addSortBtn);
        drawerBody.appendChild(sortHeader);

        const sortList = document.createElement('div');
        sortList.className = 'ag-sort-stack';
        if (state.sorts.length === 0) {
          const hint = document.createElement('span');
          hint.className = 'ag-empty';
          hint.textContent = 'Default order. Click "+ Add Sort" for multi-column sorting.';
          sortList.appendChild(hint);
        } else {
          state.sorts.forEach((s, idx) => {
            const sRow = document.createElement('div');
            sRow.className = 'ag-inline';
            const num = document.createElement('span');
            num.className = 'ag-sort-idx';
            num.textContent = `${idx + 1}.`;

            const sSel = document.createElement('select');
            sSel.className = 'ag-select';
            sSel.style.flex = '1';
            for (const c of sortable) {
              const o = document.createElement('option');
              o.value = c.key;
              o.textContent = c.label || c.key;
              if (s.key === c.key) o.selected = true;
              sSel.appendChild(o);
            }
            sSel.addEventListener('change', () => {
              state.sorts[idx].key = sSel.value;
              state.page = 1;
              if (state.serverMode) emitQuery(true);
              renderDynamicSlots();
            });

            const dirBtn = document.createElement('button');
            dirBtn.type = 'button';
            dirBtn.className = 'ag-btn';
            dirBtn.textContent = s.dir === 'desc' ? '↓ Desc' : '↑ Asc';
            dirBtn.addEventListener('click', () => {
              state.sorts[idx].dir = state.sorts[idx].dir === 'desc' ? 'asc' : 'desc';
              dirBtn.textContent = state.sorts[idx].dir === 'desc' ? '↓ Desc' : '↑ Asc';
              if (state.serverMode) emitQuery(true);
              renderDynamicSlots();
            });

            const rmBtn = document.createElement('button');
            rmBtn.type = 'button';
            rmBtn.className = 'ag-btn';
            rmBtn.textContent = '✕';
            rmBtn.title = 'Remove sort column';
            rmBtn.addEventListener('click', () => {
              state.sorts.splice(idx, 1);
              if (state.serverMode) emitQuery(true);
              render();
            });

            sRow.append(num, sSel, dirBtn, rmBtn);
            sortList.appendChild(sRow);
          });
        }
        drawerBody.appendChild(sortList);
      }

      // 3. GROUP BY
      const groupable = columns.filter((c) => c.groupable);
      if (groupable.length > 0 && !state.serverMode) {
        const grpWrap = document.createElement('div');
        grpWrap.className = 'ag-drawer-section';
        const gLbl = document.createElement('span');
        gLbl.className = 'ag-drawer-title';
        gLbl.textContent = 'Group By';
        const gSel = document.createElement('select');
        gSel.className = 'ag-select';
        const noGrp = document.createElement('option');
        noGrp.value = '';
        noGrp.textContent = 'No grouping';
        gSel.appendChild(noGrp);
        for (const c of groupable) {
          const o = document.createElement('option');
          o.value = c.key;
          o.textContent = c.label || c.key;
          if (state.groupBy === c.key) o.selected = true;
          gSel.appendChild(o);
        }
        gSel.addEventListener('change', () => {
          state.groupBy = gSel.value;
          state.openGroups.clear();
          state.openGroupsInit = false;
          state.page = 1;
          renderDynamicSlots();
        });
        grpWrap.append(gLbl, gSel);
        drawerBody.appendChild(grpWrap);
      }

      // 3b. SELECT — Column Visibility Picker
      if (columns.length > 1) {
        const colSec = document.createElement('div');
        colSec.className = 'ag-select-cols';
        colSec.setAttribute('data-select-columns', 'true');
        const colTitle = document.createElement('div');
        colTitle.className = 'ag-drawer-title';
        colTitle.textContent = 'Visible Columns';
        const colWrap = document.createElement('div');
        colWrap.className = 'ag-col-checks';
        for (const c of columns) {
          const lbl = document.createElement('label');
          lbl.className = 'ag-col-check';
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.className = 'ag-chk';
          cb.checked = state.visibleCols.has(c.key);
          cb.addEventListener('change', () => {
            if (cb.checked) state.visibleCols.add(c.key);
            else if (state.visibleCols.size > 1) state.visibleCols.delete(c.key);
            else cb.checked = true;
            renderDynamicSlots();
          });
          const sp = document.createElement('span');
          sp.textContent = c.label || c.key;
          lbl.append(cb, sp);
          colWrap.appendChild(lbl);
        }
        colSec.append(colTitle, colWrap);
        drawerBody.appendChild(colSec);
      }

      // 4. Export & Reset
      const drawerFooter = document.createElement('div');
      drawerFooter.className = 'ag-drawer-actions';
      const activeExportCols = () => columns.filter((c) => state.visibleCols.has(c.key));
      const csvBtn = document.createElement('button');
      csvBtn.type = 'button';
      csvBtn.className = 'ag-btn';
      csvBtn.textContent = 'Export CSV';
      csvBtn.addEventListener('click', () => {
        const rowsToExport = state.selectedIds.size > 0
          ? lastResult.filteredRows.filter((r, i) => state.selectedIds.has(getRowId(r, i)))
          : lastResult.filteredRows;
        triggerDownload(`${state.exportPrefix}.csv`, exportToCsv(rowsToExport, activeExportCols()), 'text/csv;charset=utf-8');
      });

      const jsonBtn = document.createElement('button');
      jsonBtn.type = 'button';
      jsonBtn.className = 'ag-btn';
      jsonBtn.textContent = 'Export JSON';
      jsonBtn.addEventListener('click', () => {
        const rowsToExport = state.selectedIds.size > 0
          ? lastResult.filteredRows.filter((r, i) => state.selectedIds.has(getRowId(r, i)))
          : lastResult.filteredRows;
        triggerDownload(`${state.exportPrefix}.json`, exportToJson(rowsToExport, activeExportCols()), 'application/json;charset=utf-8');
      });

      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'ag-btn';
      resetBtn.textContent = '↺ Default';
      resetBtn.title = 'Apply built-in Default View';
      resetBtn.addEventListener('click', () => applyView(DEFAULT_VIEW));

      // Save current filters/sort/group as a named SQL View
      if (viewsStorageKey) {
        const viewRow = document.createElement('div');
        viewRow.className = 'ag-inline ag-save-view-row';
        const viewInp = document.createElement('input');
        viewInp.type = 'text';
        viewInp.className = 'ag-facet-search';
        viewInp.placeholder = 'Save current filters as View name…';
        viewInp.setAttribute('aria-label', 'Saved view name');
        const saveViewBtn = document.createElement('button');
        saveViewBtn.type = 'button';
        saveViewBtn.className = 'ag-btn ag-btn-primary';
        saveViewBtn.textContent = 'Save View';
        const doSaveView = () => {
          const name = viewInp.value.trim();
          if (!name) return;
          const id = `view_${Date.now().toString(36)}`;
          const nextView = {
            id,
            name: name.slice(0, 32),
            search: state.search,
            filters: JSON.parse(JSON.stringify(state.filters)),
            sorts: state.sorts.map((s) => ({ ...s })),
            groupBy: state.groupBy,
            pageSize: state.pageSize,
            visibleCols: [...state.visibleCols],
          };
          savedViews = [...savedViews.filter((v) => v.name.toLowerCase() !== nextView.name.toLowerCase()), nextView];
          state.activeViewId = id;
          persistViews();
          persistState();
          render();
        };
        saveViewBtn.addEventListener('click', doSaveView);
        viewInp.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') { e.preventDefault(); doSaveView(); }
        });
        viewRow.append(viewInp, saveViewBtn);
        drawerBody.appendChild(viewRow);
      }

      const openImportModal = () => {
        if (!crud?.onBulkCreate && !crud?.onCreate) return;
        const backdrop = document.createElement('div');
        backdrop.className = 'ag-modal-backdrop';
        backdrop.setAttribute('role', 'dialog');
        backdrop.setAttribute('aria-modal', 'true');
        backdrop.setAttribute('aria-label', 'Import CSV or JSON');

        const modal = document.createElement('div');
        modal.className = 'ag-modal';
        const head = document.createElement('div');
        head.className = 'ag-modal-head';
        const h3 = document.createElement('h3');
        h3.textContent = 'Import CSV / JSON';
        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'ag-btn';
        closeBtn.textContent = 'Close';
        const closeModal = () => backdrop.remove();
        closeBtn.addEventListener('click', closeModal);
        head.append(h3, closeBtn);

        const body = document.createElement('div');
        body.className = 'ag-modal-form';
        const fileInp = document.createElement('input');
        fileInp.type = 'file';
        fileInp.accept = '.csv,.json,text/csv,application/json';
        const txt = document.createElement('textarea');
        txt.rows = 6;
        txt.style.resize = 'vertical';
        txt.placeholder = 'Paste JSON array or CSV rows (with header line)...';
        const preview = document.createElement('p');
        preview.className = 'ag-empty';
        preview.textContent = 'Select a file or paste CSV / JSON to preview.';
        const errEl = document.createElement('p');
        errEl.className = 'ag-modal-error';
        errEl.hidden = true;

        let parsedItems = [];
        const normalizeRow = (raw) => {
          const out = {};
          for (const c of editableColumns) {
            const val = raw[c.key] ?? raw[c.label] ?? undefined;
            if (val === undefined || val === '') continue;
            if (c.type === 'number') out[c.key] = Number(val);
            else if (c.type === 'boolean') out[c.key] = val === true || String(val).toLowerCase() === 'true' || String(val).toLowerCase() === 'yes';
            else out[c.key] = String(val).trim();
          }
          return out;
        };

        const parseInput = () => {
          errEl.hidden = true;
          const raw = txt.value.trim();
          if (!raw) {
            parsedItems = [];
            preview.textContent = 'Select a file or paste CSV / JSON to preview.';
            impBtn.disabled = true;
            impBtn.textContent = 'Import Rows';
            return;
          }
          try {
            let list = [];
            if (raw.startsWith('[') || raw.startsWith('{')) {
              const json = JSON.parse(raw);
              list = Array.isArray(json) ? json : [json];
            } else {
              list = parseCsvText(raw);
            }
            parsedItems = list.map(normalizeRow).filter((o) => Object.keys(o).length > 0);
            preview.textContent = parsedItems.length
              ? `Ready to import ${parsedItems.length} record${parsedItems.length === 1 ? '' : 's'} (fields: ${Object.keys(parsedItems[0]).slice(0, 6).join(', ')}).`
              : 'No matching editable fields detected.';
            impBtn.disabled = parsedItems.length === 0;
            impBtn.textContent = parsedItems.length ? `Import ${parsedItems.length}` : 'Import Rows';
          } catch (e) {
            parsedItems = [];
            preview.textContent = '';
            errEl.textContent = `Could not parse input: ${e?.message || 'invalid format'}`;
            errEl.hidden = false;
            impBtn.disabled = true;
          }
        };

        fileInp.addEventListener('change', async () => {
          const f = fileInp.files?.[0];
          if (!f) return;
          txt.value = await f.text();
          parseInput();
        });
        txt.addEventListener('input', parseInput);

        const foot = document.createElement('div');
        foot.className = 'ag-modal-foot';
        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'ag-btn';
        cancelBtn.textContent = 'Cancel';
        cancelBtn.addEventListener('click', closeModal);
        const impBtn = document.createElement('button');
        impBtn.type = 'button';
        impBtn.className = 'ag-btn ag-btn-primary';
        impBtn.disabled = true;
        impBtn.textContent = 'Import Rows';
        impBtn.addEventListener('click', async () => {
          if (!parsedItems.length) return;
          impBtn.disabled = true;
          errEl.hidden = true;
          try {
            if (crud.onBulkCreate) {
              await crud.onBulkCreate(parsedItems);
            } else {
              for (const item of parsedItems) await crud.onCreate(item);
            }
            state.canUndo = Boolean(crud.onUndo);
            closeModal();
          } catch (e) {
            errEl.textContent = e?.message || 'Import failed.';
            errEl.hidden = false;
            impBtn.disabled = false;
          }
        });
        foot.append(cancelBtn, impBtn);
        body.append(fileInp, txt, preview, errEl, foot);
        modal.append(head, body);
        backdrop.appendChild(modal);
        backdrop.addEventListener('click', (e) => { if (e.target === backdrop) closeModal(); });
        document.body.appendChild(backdrop);
      };

      if (crud?.onBulkCreate || crud?.onCreate) {
        const importBtn = document.createElement('button');
        importBtn.type = 'button';
        importBtn.className = 'ag-btn';
        importBtn.textContent = 'Import';
        importBtn.addEventListener('click', openImportModal);
        drawerFooter.append(importBtn);
      }

      drawerFooter.append(csvBtn, jsonBtn, resetBtn);
      // Quick Bar customization (user chooses which buttons appear in the bottom tool row!)
      const barSec = document.createElement('div');
      barSec.className = 'ag-drawer-section';
      const barTitle = document.createElement('div');
      barTitle.className = 'ag-drawer-title';
      barTitle.textContent = 'Quick Bar Buttons';
      const barPills = document.createElement('div');
      barPills.className = 'ag-pills';
      for (const tool of ALL_DOCK_TOOLS) {
        const isOn = state.dockTools.includes(tool.id);
        const tb = document.createElement('button');
        tb.type = 'button';
        tb.className = `ag-pill${isOn ? ' active' : ''}`;
        tb.setAttribute('data-dock-toggle', tool.id);
        tb.textContent = tool.label;
        tb.addEventListener('click', () => {
          const cur = new Set(state.dockTools);
          if (cur.has(tool.id)) {
            if (tool.id === 'filter' && cur.size === 1) return;
            cur.delete(tool.id);
          } else {
            cur.add(tool.id);
          }
          state.dockTools = ALL_DOCK_TOOLS.map((t) => t.id).filter((id) => cur.has(id));
          if (!state.dockTools.includes('filter')) state.dockTools.unshift('filter');
          persistState();
          render();
        });
        barPills.appendChild(tb);
      }
      barSec.append(barTitle, barPills);
      drawerBody.appendChild(barSec);

      drawerBody.appendChild(drawerFooter);
      drawer.appendChild(drawerBody);
      root.appendChild(drawer);
      if (state.drawerScrollTop > 0 && state.drawerMode !== 'min') {
        requestAnimationFrame(() => { drawerBody.scrollTop = state.drawerScrollTop; });
      }
    }

    const bodySlot = document.createElement('div');
    bodySlot.className = 'ag-body-slot';
    const bulkSlot = document.createElement('div');
    bulkSlot.className = 'ag-bulk-slot';
    const footerSlot = document.createElement('div');
    footerSlot.className = 'ag-footer-slot';
    root.append(bodySlot, bulkSlot, footerSlot);
    container.appendChild(root);

    function renderActiveChips() {
      const mobileChipsHost = root.querySelector('.ag-drawer-chips-slot');
      const isMob = (() => { try { return window.innerWidth <= 780; } catch { return false; } })();
      const chipsTarget = (isMob && mobileChipsHost) ? mobileChipsHost : chipsSlot;
      chipsSlot.textContent = '';
      if (mobileChipsHost) mobileChipsHost.textContent = '';
      const chips = [];
      for (const [key, val] of Object.entries(state.filters)) {
        if (!isFilterActive(val)) continue;
        const col = colByKey.get(key) || { key, label: key };
        chips.push({
          label: `${col.label || key}: ${describeFilterValue(col, val)}`,
          onRemove: () => {
            delete state.filters[key];
            state.page = 1;
            if (state.serverMode) emitQuery(true);
            render();
          },
        });
      }
      if (!isDefaultSortOnly()) {
        state.sorts.forEach((s, idx) => {
          const col = colByKey.get(s.key) || { key: s.key, label: s.key };
          chips.push({
            label: `Sort ${idx + 1}: ${col.label || s.key} ${s.dir === 'desc' ? '↓' : '↑'}`,
            onRemove: () => {
              state.sorts.splice(idx, 1);
              if (state.serverMode) emitQuery(true);
              render();
            },
          });
        });
      }
      if (state.groupBy) {
        const col = colByKey.get(state.groupBy) || { key: state.groupBy, label: state.groupBy };
        chips.push({
          label: `Group: ${col.label || state.groupBy}`,
          onRemove: () => {
            state.groupBy = '';
            render();
          },
        });
      }
      if (chips.length === 0) return;

      const wrap = document.createElement('div');
      wrap.className = 'ag-active-chips';
      for (const ch of chips) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'ag-chip';
        chip.textContent = `${ch.label} ✕`;
        chip.title = 'Click to remove filter';
        chip.addEventListener('click', ch.onRemove);
        wrap.appendChild(chip);
      }
      chipsTarget.appendChild(wrap);
    }

    function renderDynamicSlots() {
      persistState();
      const r = compute();
      const selectableRows = r.filteredRows.filter((row, idx) => canSelectRow(row, idx));
      const valid = new Set(selectableRows.map((row, idx) => getRowId(row, idx)));
      for (const id of [...state.selectedIds]) {
        if (!valid.has(id)) state.selectedIds.delete(id);
      }
      if (state.selectedIds.size === 0) state.confirmingActionIdx = null;

      const pc = countActivePowerControls();
      drawerBtn.textContent = pc > 0 ? `Filters (${pc})` : 'Filter';
      drawerBtn.classList.toggle('active', state.drawerOpen || pc > 0);
      tPagesInfo.textContent = `${r.page} / ${r.totalPages}`;
      tCountEl.textContent = `${r.filteredCount}`;
      tPagesPrev.disabled = r.page <= 1;
      tPagesNext.disabled = r.page >= r.totalPages;
      tFilterBtn.textContent = state.selectedIds.size > 0
        ? `Sel (${state.selectedIds.size})`
        : pc > 0 ? `Tools (${pc})` : 'Tools';
      tFilterBtn.classList.toggle('active', state.drawerOpen || pc > 0 || state.selectedIds.size > 0);
      renderActiveChips();

      // --- Bulk Selection & 2-Tap Safe Action Bar (lives inside Block 2 on mobile when open, keeping Block 1 pure!) ---
      const mobileDrawerBulkHost = root.querySelector('.ag-drawer-bulk-slot');
      const isMobileViewport = (() => { try { return window.innerWidth <= 780; } catch { return false; } })();
      const activeBulkTarget = (isMobileViewport && mobileDrawerBulkHost) ? mobileDrawerBulkHost : bulkSlot;
      bulkSlot.textContent = '';
      if (mobileDrawerBulkHost) mobileDrawerBulkHost.textContent = '';
      const hasBulkControls = bulkActions.length > 0 || Boolean(crud?.onBulkUpdate);
      if (hasBulkControls && selectableRows.length > 0 && (!isMobileViewport || mobileDrawerBulkHost)) {
        const bar = document.createElement('div');
        bar.className = `ag-bulk-bar${state.selectedIds.size > 0 ? ' has-selection' : ''}`;

        const allSelectableChecked = selectableRows.length > 0 && state.selectedIds.size === selectableRows.length;
        const left = document.createElement('div');
        left.className = 'ag-inline';

        const selAllChk = document.createElement('input');
        selAllChk.type = 'checkbox';
        selAllChk.className = 'ag-chk';
        selAllChk.checked = allSelectableChecked;
        selAllChk.setAttribute('aria-label', 'Select all matching rows');
        selAllChk.addEventListener('change', () => {
          state.confirmingActionIdx = null;
          if (selAllChk.checked) selectableRows.forEach((row, idx) => state.selectedIds.add(getRowId(row, idx)));
          else state.selectedIds.clear();
          renderDynamicSlots();
        });

        const selLabel = document.createElement('span');
        selLabel.className = 'ag-bulk-label';
        selLabel.textContent = state.selectedIds.size > 0
          ? `${state.selectedIds.size} of ${selectableRows.length} selected`
          : `Select all ${selectableRows.length} matching`;
        left.append(selAllChk, selLabel);
        bar.appendChild(left);

        if (state.selectedIds.size > 0) {
          const actWrap = document.createElement('div');
          actWrap.className = 'ag-inline';
          const selectedRows = selectableRows.filter((row, idx) => state.selectedIds.has(getRowId(row, idx)));

          if (crud?.onBulkUpdate && editableColumns.length > 0) {
            const batchEditBtn = document.createElement('button');
            batchEditBtn.type = 'button';
            batchEditBtn.className = `ag-btn${state.bulkEditOpen ? ' active' : ''}`;
            batchEditBtn.textContent = state.bulkEditOpen ? 'Close Batch Edit' : `Batch Edit (${selectedRows.length})`;
            batchEditBtn.addEventListener('click', () => {
              state.bulkEditOpen = !state.bulkEditOpen;
              renderDynamicSlots();
            });
            actWrap.appendChild(batchEditBtn);
          }

          bulkActions.forEach((action, idx) => {
            const needsConfirm = Boolean(action.confirm || action.danger);
            const isConfirming = state.confirmingActionIdx === idx;
            const baseLabel = typeof action.label === 'function' ? action.label(selectedRows.length) : `${action.label} (${selectedRows.length})`;

            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `ag-btn${action.danger ? ' ag-btn-danger' : ' ag-btn-primary'}${isConfirming ? ' ag-btn-confirm' : ''}`;
            btn.textContent = isConfirming ? `Confirm ${baseLabel}?` : baseLabel;
            btn.addEventListener('click', async () => {
              if (needsConfirm && !isConfirming) {
                state.confirmingActionIdx = idx;
                renderDynamicSlots();
                return;
              }
              btn.disabled = true;
              try {
                await action.onClick(selectedRows);
                state.selectedIds.clear();
                state.confirmingActionIdx = null;
                state.bulkEditOpen = false;
              } finally {
                btn.disabled = false;
              }
            });
            actWrap.appendChild(btn);

            if (isConfirming) {
              const cancelBtn = document.createElement('button');
              cancelBtn.type = 'button';
              cancelBtn.className = 'ag-btn';
              cancelBtn.textContent = 'Cancel';
              cancelBtn.addEventListener('click', () => {
                state.confirmingActionIdx = null;
                renderDynamicSlots();
              });
              actWrap.appendChild(cancelBtn);
            }
          });
          bar.appendChild(actWrap);

          if (crud?.onBulkUpdate && state.bulkEditOpen && editableColumns.length > 0) {
            if (!Array.isArray(state.bulkEditPairs) || state.bulkEditPairs.length === 0) {
              state.bulkEditPairs = [{ key: editableColumns[0].key, value: '' }];
            }
            const editStack = document.createElement('div');
            editStack.className = 'ag-bulk-edit-stack';

            state.bulkEditPairs.forEach((pair, pIdx) => {
              const editRow = document.createElement('div');
              editRow.className = 'ag-bulk-edit-row';

              const colSel = document.createElement('select');
              colSel.className = 'ag-select';
              colSel.setAttribute('aria-label', `Field ${pIdx + 1} to batch update`);
              for (const c of editableColumns) {
                const o = document.createElement('option');
                o.value = c.key;
                o.textContent = c.label || c.key;
                if (c.key === pair.key) o.selected = true;
                colSel.appendChild(o);
              }
              const targetCol = editableColumns.find((c) => c.key === pair.key) || editableColumns[0];
              colSel.addEventListener('change', () => {
                pair.key = colSel.value;
                pair.value = '';
                renderDynamicSlots();
              });
              editRow.appendChild(colSel);

              let valInput;
              if (targetCol.type === 'enum' && Array.isArray(targetCol.options)) {
                valInput = document.createElement('select');
                valInput.className = 'ag-select';
                for (const opt of targetCol.options) {
                  const o = document.createElement('option');
                  o.value = typeof opt === 'object' ? opt.value : opt;
                  o.textContent = typeof opt === 'object' ? opt.label : opt;
                  if (String(pair.value) === String(o.value)) o.selected = true;
                  valInput.appendChild(o);
                }
                if (pair.value === '' && valInput.options.length > 0) pair.value = valInput.options[0].value;
              } else if (targetCol.type === 'boolean') {
                valInput = document.createElement('select');
                valInput.className = 'ag-select';
                for (const [v, t] of [['true', 'Yes'], ['false', 'No']]) {
                  const o = document.createElement('option');
                  o.value = v;
                  o.textContent = t;
                  if (String(pair.value) === v) o.selected = true;
                  valInput.appendChild(o);
                }
                if (pair.value === '') pair.value = 'true';
              } else {
                valInput = document.createElement('input');
                valInput.type = targetCol.type === 'number' ? 'number' : 'text';
                valInput.placeholder = `New ${targetCol.label || targetCol.key}...`;
                valInput.value = String(pair.value ?? '');
              }
              valInput.setAttribute('aria-label', `New value for ${targetCol.label || targetCol.key}`);
              valInput.addEventListener('input', () => { pair.value = valInput.value; });
              valInput.addEventListener('change', () => { pair.value = valInput.value; });
              editRow.appendChild(valInput);

              if (state.bulkEditPairs.length > 1) {
                const rmBtn = document.createElement('button');
                rmBtn.type = 'button';
                rmBtn.className = 'ag-btn ag-btn-sm';
                rmBtn.textContent = '×';
                rmBtn.title = 'Remove field';
                rmBtn.addEventListener('click', () => {
                  state.bulkEditPairs.splice(pIdx, 1);
                  renderDynamicSlots();
                });
                editRow.appendChild(rmBtn);
              }
              editStack.appendChild(editRow);
            });

            const batchFoot = document.createElement('div');
            batchFoot.className = 'ag-inline';
            const addFieldBtn = document.createElement('button');
            addFieldBtn.type = 'button';
            addFieldBtn.className = 'ag-btn ag-btn-sm';
            addFieldBtn.textContent = '+ Field';
            addFieldBtn.addEventListener('click', () => {
              const used = new Set(state.bulkEditPairs.map((p) => p.key));
              const nextCol = editableColumns.find((c) => !used.has(c.key)) || editableColumns[0];
              state.bulkEditPairs.push({ key: nextCol.key, value: '' });
              renderDynamicSlots();
            });

            const applyBtn = document.createElement('button');
            applyBtn.type = 'button';
            applyBtn.className = 'ag-btn ag-btn-primary';
            applyBtn.textContent = `Apply ${state.bulkEditPairs.length} Field${state.bulkEditPairs.length === 1 ? '' : 's'} to ${selectedRows.length}`;
            applyBtn.addEventListener('click', async () => {
              const patch = {};
              for (const pair of state.bulkEditPairs) {
                const tc = editableColumns.find((c) => c.key === pair.key);
                if (!tc) continue;
                let v = pair.value;
                if (tc.type === 'boolean') v = String(v) === 'true';
                else if (tc.type === 'number') v = Number(v);
                patch[tc.key] = v;
              }
              applyBtn.disabled = true;
              try {
                await crud.onBulkUpdate(selectedRows, patch);
                state.selectedIds.clear();
                state.bulkEditOpen = false;
                state.bulkEditPairs = editableColumns[0] ? [{ key: editableColumns[0].key, value: '' }] : [];
                state.canUndo = Boolean(crud.onUndo);
              } finally {
                applyBtn.disabled = false;
              }
            });
            batchFoot.append(addFieldBtn, applyBtn);
            editStack.appendChild(batchFoot);
            bar.appendChild(editStack);
          }
        }
        activeBulkTarget.appendChild(bar);
      }

      // --- Body ---
      bodySlot.textContent = '';
      if (r.pageRows.length === 0) {
        const empty = document.createElement('p');
        empty.className = 'ag-empty';
        empty.textContent = state.emptyText;
        bodySlot.appendChild(empty);
      } else {
        const renderItemRow = (row, idx, { embedded = false } = {}) => {
          const id = getRowId(row, idx);
          const selectable = canSelectRow(row, idx);
          const isSelected = selectable && state.selectedIds.has(id);
          const toggleSelect = (checked) => {
            if (!selectable) return;
            state.confirmingActionIdx = null;
            if (checked) state.selectedIds.add(id);
            else state.selectedIds.delete(id);
            renderDynamicSlots();
          };
          if (renderRow && !embedded) {
            return renderRow(row, {
              id,
              isSelected,
              selectable,
              toggleSelect,
              showCheckbox: hasBulkControls && selectable,
              visibleCols: state.visibleCols,
              openEdit: () => openCrudModal(row),
            });
          }
          const card = document.createElement('div');
          const tone = resolveTone(row);
          if (!embedded) card.setAttribute('data-tone', tone);
          card.className = embedded ? 'ag-embedded-detail' : `ag-default-row${isSelected ? ' is-selected' : ''}`;

          const primaryCol = columns.find((c) => c.type === 'text') || columns[0];
          if (!embedded) {
            const topRow = document.createElement('div');
            topRow.className = 'ag-default-head';
            if (hasBulkControls && selectable) {
              const chk = document.createElement('input');
              chk.type = 'checkbox';
              chk.className = 'ag-chk';
              chk.checked = isSelected;
              chk.setAttribute('aria-label', 'Select row');
              chk.addEventListener('change', () => toggleSelect(chk.checked));
              topRow.appendChild(chk);
            }

            const titleEl = document.createElement('div');
            titleEl.className = 'ag-default-title';
            titleEl.style.flex = '1';
            titleEl.textContent = primaryCol ? String(row[primaryCol.key] ?? '') : String(id);
            topRow.appendChild(titleEl);
            const badgeTxt = getPrimaryBadge(row);
            if (String(row.isGem) === 'Yes') {
              const gp = document.createElement('span');
              gp.className = 'ag-gem-pill';
              gp.textContent = 'Gem';
              topRow.appendChild(gp);
            }
            if (badgeTxt) {
              const bp = document.createElement('span');
              bp.className = 'ag-tone-pill';
              bp.textContent = badgeTxt;
              topRow.appendChild(bp);
            }
            card.appendChild(topRow);
          }

          const showAllDetails = state.expandedDetailsIds.has(id);
          const hiddenColsWithVals = [];
          const primaryTitleText = primaryCol ? String(row[primaryCol.key] ?? '').trim().toLowerCase() : '';

          // Compact 1-line inline strip for Runtime · Visibility · GitHub link (keeps cards super short!)
          const inlineMetaKeys = new Set(['runtime', 'visibility', 'repoUrl']);
          const inlineBits = [];
          if (state.visibleCols.has('runtime') && row.runtime) inlineBits.push({ type: 'text', text: String(row.runtime) });
          if (state.visibleCols.has('visibility') && row.visibility) inlineBits.push({ type: 'text', text: String(row.visibility) });
          if (state.visibleCols.has('repoUrl') && row.repoUrl && isSafeHttpUrl(row.repoUrl)) {
            inlineBits.push({
              type: 'url',
              href: String(row.repoUrl),
              text: String(row.repoUrl).replace(/^https?:\/\/github\.com\//, '').replace(/\/$/, '') || 'GitHub',
            });
          }
          if (inlineBits.length > 0 && !showAllDetails) {
            const metaLine = document.createElement('div');
            metaLine.className = 'ag-meta-strip';
            inlineBits.forEach((b, bIdx) => {
              if (bIdx > 0) {
                const sep = document.createElement('span');
                sep.className = 'ag-meta-sep';
                sep.textContent = '/';
                metaLine.appendChild(sep);
              }
              if (b.type === 'url') {
                const a = document.createElement('a');
                a.className = 'ag-kv-link ag-kv-ext-link';
                a.href = b.href;
                a.target = '_blank';
                a.rel = 'noopener noreferrer';
                a.textContent = b.text;
                metaLine.appendChild(a);
              } else {
                const sp = document.createElement('span');
                sp.textContent = b.text;
                metaLine.appendChild(sp);
              }
            });
            card.appendChild(metaLine);
          }

          const kvGrid = document.createElement('dl');
          kvGrid.className = 'ag-kv-grid';
          for (const col of columns) {
            if (col === primaryCol || col.hideInMeta) continue;
            const rawVal = row[col.key];
            if (rawVal === null || rawVal === undefined || String(rawVal).trim() === '') continue;
            // Skip redundant Summary === Title
            if (col.key === 'summary' && String(rawVal).trim().toLowerCase() === primaryTitleText) continue;
            if (!showAllDetails && inlineBits.length > 0 && inlineMetaKeys.has(col.key)) continue;
            if (!state.visibleCols.has(col.key)) {
              hiddenColsWithVals.push(col);
              if (!showAllDetails) continue;
            }
            let formatted = Array.isArray(rawVal) ? rawVal.join(', ') : String(rawVal);
            if (col.type === 'enum' && Array.isArray(col.options)) {
              const hit = col.options.find((o) => String(typeof o === 'object' ? o.value : o) === formatted);
              if (hit && typeof hit === 'object' && hit.label) formatted = hit.label;
            } else if (col.type === 'date') {
              const ms = Date.parse(formatted);
              if (Number.isFinite(ms)) {
                formatted = new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
              }
            }
            const isLong = Boolean(col.longText || col.type === 'longtext') || formatted.length > 110;
            const item = document.createElement('div');
            item.className = `ag-kv-item${col.wide || isLong ? ' ag-kv-wide' : ''}`;

            const dt = document.createElement('dt');
            dt.className = 'ag-kv-label';
            dt.textContent = col.label || col.key;

            const dd = document.createElement('dd');
            dd.className = `ag-kv-value${col.type === 'number' ? ' ag-kv-num' : ''}`;
            if (col.type === 'url' && isSafeHttpUrl(formatted)) {
              const a = document.createElement('a');
              a.className = 'ag-kv-link ag-kv-ext-link';
              a.href = formatted;
              a.target = '_blank';
              a.rel = 'noopener noreferrer';
              a.textContent = formatted.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');
              dd.appendChild(a);
            } else if (formatted.startsWith('@agentmine/')) {
              const btn = document.createElement('button');
              btn.type = 'button';
              btn.className = 'ag-kv-link';
              btn.setAttribute('data-open-pkg-name', formatted);
              btn.textContent = formatted;
              dd.appendChild(btn);
            } else if (isLong && formatted.length > 70) {
              dd.appendChild(renderLongTextBlock(formatted));
            } else {
              dd.textContent = formatted;
            }

            item.append(dt, dd);
            kvGrid.appendChild(item);
          }
          if (kvGrid.childNodes.length > 0) card.appendChild(kvGrid);

          const footBar = document.createElement('div');
          footBar.className = 'ag-card-foot-inline';
          if (hiddenColsWithVals.length > 0) {
            const detToggle = document.createElement('button');
            detToggle.type = 'button';
            detToggle.className = 'ag-details-toggle';
            detToggle.textContent = showAllDetails
              ? 'Hide details'
              : `Details (+${hiddenColsWithVals.length})`;
            detToggle.addEventListener('click', () => {
              if (state.expandedDetailsIds.has(id)) state.expandedDetailsIds.delete(id);
              else state.expandedDetailsIds.add(id);
              renderDynamicSlots();
            });
            footBar.appendChild(detToggle);
          }
          if (crud?.onUpdate && colByKey.has('isGem')) {
            const gemBtn = document.createElement('button');
            gemBtn.type = 'button';
            const isG = String(row.isGem) === 'Yes';
            gemBtn.className = `ag-gem-toggle${isG ? ' active' : ''}`;
            gemBtn.textContent = isG ? 'Gem: On' : 'Mark Gem';
            gemBtn.addEventListener('click', async () => {
              gemBtn.disabled = true;
              try {
                await crud.onUpdate(row, { isGem: isG ? 'No' : 'Yes' });
              } finally {
                gemBtn.disabled = false;
              }
            });
            footBar.appendChild(gemBtn);
          }
          if (footBar.childNodes.length > 0) card.appendChild(footBar);

          // Fixed-slot 2-zone CRUD actions (Safe Edit left-aligned, Danger Delete pinned right)
          if (crud && (crud.onUpdate || crud.onDelete)) {
            const actionsRow = document.createElement('div');
            actionsRow.className = 'ag-row-actions';
            const safeZone = document.createElement('div');
            safeZone.className = 'ag-row-actions-safe';
            const dangerZone = document.createElement('div');
            dangerZone.className = 'ag-row-actions-danger';

            if (crud.onUpdate) {
              const editBtn = document.createElement('button');
              editBtn.type = 'button';
              editBtn.className = 'ag-btn';
              editBtn.textContent = 'Edit';
              editBtn.addEventListener('click', () => openCrudModal(row));
              safeZone.appendChild(editBtn);
            }

            if (crud.onDelete) {
              const isConfirmingDel = state.confirmingDeleteRowId === id;
              const delBtn = document.createElement('button');
              delBtn.type = 'button';
              delBtn.className = `ag-btn ag-btn-danger${isConfirmingDel ? ' ag-btn-confirm' : ''}`;
              delBtn.textContent = isConfirmingDel ? 'Confirm Delete?' : 'Delete';
              delBtn.addEventListener('click', async () => {
                if (!isConfirmingDel) {
                  state.confirmingDeleteRowId = id;
                  renderDynamicSlots();
                  return;
                }
                delBtn.disabled = true;
                try {
                  await crud.onDelete(row);
                  state.confirmingDeleteRowId = null;
                  state.canUndo = Boolean(crud.onUndo);
                } finally {
                  delBtn.disabled = false;
                }
              });
              dangerZone.appendChild(delBtn);

              if (isConfirmingDel) {
                const cancelDel = document.createElement('button');
                cancelDel.type = 'button';
                cancelDel.className = 'ag-btn';
                cancelDel.textContent = 'Cancel';
                cancelDel.addEventListener('click', () => {
                  state.confirmingDeleteRowId = null;
                  renderDynamicSlots();
                });
                dangerZone.appendChild(cancelDel);
              }
            }

            actionsRow.append(safeZone, dangerZone);
            card.appendChild(actionsRow);
          }
          if (rowActionsFn) {
            const acts = (rowActionsFn(row) || []).filter(Boolean);
            if (acts.length) {
              const rowA = document.createElement('div');
              rowA.className = 'ag-row-actions';
              const safe = document.createElement('div'); safe.className = 'ag-row-actions-safe';
              const danger = document.createElement('div'); danger.className = 'ag-row-actions-danger';
              for (const a of acts) {
                const b = document.createElement('button');
                b.type = 'button';
                b.className = 'ag-btn ag-btn-sm' + (a.danger ? ' ag-btn-danger' : '');
                b.textContent = a.label;
                if (a.title) b.title = a.title;
                b.addEventListener('click', (e) => { e.stopPropagation(); a.onClick(row); });
                (a.danger ? danger : safe).appendChild(b);
              }
              rowA.append(safe, danger);
              card.appendChild(rowA);
            }
          }

          return card;
        };

        const renderSqlTable = (rowsToShow) => {
          const visCols = columns.filter((c) => state.visibleCols.has(c.key));
          const wrap = document.createElement('div');
          wrap.className = 'ag-table-wrap';
          const tbl = document.createElement('table');
          tbl.className = 'ag-sql-table';
          const thead = document.createElement('thead');
          const trH = document.createElement('tr');
          if (hasBulkControls) {
            const thSel = document.createElement('th');
            thSel.style.width = '32px';
            thSel.setAttribute('aria-label', 'Select');
            trH.appendChild(thSel);
          }
          for (const col of visCols) {
            const th = document.createElement('th');
            const activeSort = state.sorts.find((s) => s.key === col.key);
            const sortBtn = document.createElement('button');
            sortBtn.type = 'button';
            sortBtn.className = 'ag-th-sort';
            sortBtn.textContent = `${col.label || col.key}${activeSort ? (activeSort.dir === 'desc' ? ' ↓' : ' ↑') : ''}`;
            sortBtn.addEventListener('click', () => {
              const cur = state.sorts[0];
              const nextDir = cur && cur.key === col.key && cur.dir === 'asc' ? 'desc' : 'asc';
              state.sorts = [{ key: col.key, dir: nextDir }];
              state.page = 1;
              if (state.serverMode) emitQuery(true);
              render();
            });
            th.appendChild(sortBtn);
            trH.appendChild(th);
          }
          if (rowActionsFn) {
            const thA = document.createElement('th');
            thA.textContent = rowActionsLabel;
            trH.appendChild(thA);
          }
          thead.appendChild(trH);
          const tbody = document.createElement('tbody');
          rowsToShow.forEach((row, idx) => {
            const tr = document.createElement('tr');
            const id = getRowId(row, idx);
            tr.style.cursor = 'pointer';
            tr.addEventListener('click', (e) => {
              if (e.target.closest('button,a,input')) return;
              openRowDetailSheet(row);
            });
            if (rowActionsFn) tr.dataset.rowId = String(id);
            if (hasBulkControls) {
              const tdSel = document.createElement('td');
              tdSel.style.width = '32px';
              if (canSelectRow(row, idx)) {
                const chk = document.createElement('input');
                chk.type = 'checkbox';
                chk.className = 'ag-row-check';
                chk.checked = state.selectedIds.has(id);
                chk.setAttribute('aria-label', `Select row ${id}`);
                chk.addEventListener('change', () => {
                  if (chk.checked) state.selectedIds.add(id);
                  else state.selectedIds.delete(id);
                  render();
                });
                tdSel.appendChild(chk);
              }
              tr.appendChild(tdSel);
            }
            for (const col of visCols) {
              const td = document.createElement('td');
              const rawVal = row[col.key];
              let txt = Array.isArray(rawVal) ? rawVal.join(', ') : String(rawVal ?? '');
              if (col.type === 'enum' && Array.isArray(col.options)) {
                const hit = col.options.find((o) => String(typeof o === 'object' ? o.value : o) === txt);
                if (hit && typeof hit === 'object' && hit.label) txt = hit.label;
              }
              const isLong = Boolean(col.longText || col.type === 'longtext') || txt.length > 110;
              if (isLong) td.className = 'ag-td-longtext';
              if (txt.startsWith('@agentmine/')) {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'ag-kv-link';
                btn.setAttribute('data-open-pkg-name', txt);
                btn.textContent = txt;
                td.appendChild(btn);
              } else if (isLong && txt.length > 70) {
                td.appendChild(renderLongTextBlock(txt));
              } else {
                td.textContent = txt;
              }
              tr.appendChild(td);
            }
            if (rowActionsFn) {
              const tdA = document.createElement('td');
              tdA.className = 'ag-cell-actions';
              for (const a of (rowActionsFn(row) || [])) {
                if (!a) continue;
                const b = document.createElement('button');
                b.type = 'button';
                b.className = 'ag-btn ag-btn-sm' + (a.danger ? ' ag-btn-danger' : '');
                b.textContent = a.label;
                if (a.title) b.title = a.title;
                b.addEventListener('click', (e) => { e.stopPropagation(); a.onClick(row); });
                tdA.appendChild(b);
              }
              tr.appendChild(tdA);
            }
            tbody.appendChild(tr);
          });
          tbl.append(thead, tbody);
          wrap.appendChild(tbl);
          return wrap;
        };

        const renderCompactRow = (row, idx) => {
          const id = getRowId(row, idx);
          const selectable = canSelectRow(row, idx);
          const isSelected = selectable && state.selectedIds.has(id);
          const isOpen = state.expandedRowId === id;
          const tone = resolveTone(row);
          const primaryCol = columns.find((c) => c.type === 'text') || columns[0];
          const subCol = columns.find((c) => c !== primaryCol && c.key !== 'status' && c.key !== 'isGem' && row[c.key] != null && String(row[c.key]).trim() !== '');
          const wrap = document.createElement('div');
          wrap.className = `ag-compact-row${isSelected ? ' is-selected' : ''}`;
          wrap.setAttribute('data-tone', tone);
          const head = document.createElement('div');
          head.className = 'ag-compact-head';
          if (hasBulkControls && selectable) {
            const chk = document.createElement('input');
            chk.type = 'checkbox';
            chk.className = 'ag-chk';
            chk.checked = isSelected;
            chk.setAttribute('aria-label', 'Select row');
            chk.addEventListener('change', () => {
              if (chk.checked) state.selectedIds.add(id);
              else state.selectedIds.delete(id);
              renderDynamicSlots();
            });
            head.appendChild(chk);
          }
          const dot = document.createElement('span');
          dot.className = 'ag-tone-dot';
          dot.style.marginTop = '0';
          head.appendChild(dot);

          const infoBtn = document.createElement('button');
          infoBtn.type = 'button';
          infoBtn.className = 'ag-compact-main';
          infoBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
          const tEl = document.createElement('div');
          tEl.className = 'ag-compact-title';
          tEl.textContent = primaryCol ? String(row[primaryCol.key] ?? '') : String(id);
          infoBtn.appendChild(tEl);
          if (subCol) {
            const sEl = document.createElement('div');
            sEl.className = 'ag-compact-sub';
            sEl.textContent = String(row[subCol.key] ?? '');
            infoBtn.appendChild(sEl);
          }
          infoBtn.addEventListener('click', () => {
            state.expandedRowId = isOpen ? null : id;
            renderDynamicSlots();
          });
          head.appendChild(infoBtn);

          const badgeTxt = getPrimaryBadge(row);
          if (badgeTxt) {
            const bp = document.createElement('span');
            bp.className = 'ag-tone-pill';
            bp.textContent = badgeTxt;
            head.appendChild(bp);
          }
          wrap.appendChild(head);

          if (isOpen) {
            const det = document.createElement('div');
            det.className = 'ag-compact-detail';
            det.appendChild(renderItemRow(row, idx, { embedded: true }));
            wrap.appendChild(det);
          }
          return wrap;
        };

        const renderTile = (row, idx) => {
          const id = getRowId(row, idx);
          const tone = resolveTone(row);
          const primaryCol = columns.find((c) => c.type === 'text') || columns[0];
          const subCol = columns.find((c) => c !== primaryCol && c.key !== 'status' && c.key !== 'isGem' && row[c.key] != null && String(row[c.key]).trim() !== '');
          const tile = document.createElement('div');
          tile.className = 'ag-tile';
          tile.setAttribute('data-tone', tone);
          const tEl = document.createElement('div');
          tEl.className = 'ag-tile-title';
          tEl.textContent = primaryCol ? String(row[primaryCol.key] ?? '') : String(id);
          tile.appendChild(tEl);
          if (subCol) {
            const sEl = document.createElement('div');
            sEl.className = 'ag-tile-sub';
            sEl.textContent = String(row[subCol.key] ?? '');
            tile.appendChild(sEl);
          }
          const foot = document.createElement('div');
          foot.style.display = 'flex';
          foot.style.alignItems = 'center';
          foot.style.justifyContent = 'space-between';
          foot.style.gap = '4px';
          foot.style.marginTop = 'auto';
          const badgeTxt = getPrimaryBadge(row);
          if (badgeTxt) {
            const bp = document.createElement('span');
            bp.className = 'ag-tone-pill';
            bp.textContent = badgeTxt;
            foot.appendChild(bp);
          }
          if (crud?.onUpdate) {
            const ed = document.createElement('button');
            ed.type = 'button';
            ed.className = 'ag-btn ag-btn-sm';
            ed.style.height = '24px';
            ed.style.padding = '0 7px';
            ed.style.fontSize = '10.5px';
            ed.textContent = 'Edit';
            ed.addEventListener('click', () => openCrudModal(row));
            foot.appendChild(ed);
          }
          tile.appendChild(foot);
          return tile;
        };

        const renderRowsList = (rowsToShow) => {
          const box = document.createElement('div');
          box.className = 'ag-rows-list';
          rowsToShow.forEach((row, idx) => box.appendChild(renderCompactRow(row, idx)));
          return box;
        };

        const renderTilesGrid = (rowsToShow) => {
          const box = document.createElement('div');
          box.className = 'ag-tiles-grid';
          rowsToShow.forEach((row, idx) => box.appendChild(renderTile(row, idx)));
          return box;
        };

        const openRowDetailSheet = (row) => {
          const backdrop = document.createElement('div');
          backdrop.className = 'ag-modal-backdrop';
          backdrop.setAttribute('role', 'dialog');
          backdrop.setAttribute('aria-modal', 'true');
          const modal = document.createElement('div');
          modal.className = 'ag-modal';
          const primaryCol = columns.find((c) => c.type === 'text') || columns[0];
          const head = document.createElement('div');
          head.className = 'ag-modal-head';
          const h3 = document.createElement('h3');
          h3.textContent = primaryCol ? String(row[primaryCol.key] ?? 'Details') : 'Details';
          const closeB = document.createElement('button');
          closeB.type = 'button';
          closeB.className = 'ag-btn ag-btn-sm';
          closeB.textContent = 'Close';
          const doClose = () => backdrop.remove();
          closeB.addEventListener('click', doClose);
          head.append(h3, closeB);

          const kv = document.createElement('dl');
          kv.className = 'ag-kv-grid';
          for (const c of columns) {
            if (c === primaryCol) continue;
            const val = row[c.key];
            if (val == null || String(val).trim() === '') continue;
            const item = document.createElement('div');
            item.className = `ag-kv-item${c.wide || c.type === 'longtext' ? ' ag-kv-wide' : ''}`;
            const dt = document.createElement('dt');
            dt.className = 'ag-kv-label';
            dt.textContent = c.label || c.key;
            const dd = document.createElement('dd');
            dd.className = 'ag-kv-value';
            const txt = Array.isArray(val) ? val.join(', ') : String(val);
            if (c.type === 'url' && isSafeHttpUrl(txt)) {
              const a = document.createElement('a');
              a.className = 'ag-kv-link ag-kv-ext-link';
              a.href = txt;
              a.target = '_blank';
              a.rel = 'noopener noreferrer';
              a.textContent = txt.replace(/^https?:\/\/(www\.)?/, '');
              dd.appendChild(a);
            } else {
              dd.textContent = txt;
            }
            item.append(dt, dd);
            kv.appendChild(item);
          }

          const foot = document.createElement('div');
          foot.className = 'ag-modal-foot';
          if (crud?.onUpdate) {
            const eb = document.createElement('button');
            eb.type = 'button';
            eb.className = 'ag-btn ag-btn-primary';
            eb.textContent = 'Edit';
            eb.addEventListener('click', () => { doClose(); openCrudModal(row); });
            foot.appendChild(eb);
          }
          const cb = document.createElement('button');
          cb.type = 'button';
          cb.className = 'ag-btn';
          cb.textContent = 'Done';
          cb.addEventListener('click', doClose);
          foot.appendChild(cb);

          modal.append(head, kv, foot);
          backdrop.appendChild(modal);
          backdrop.addEventListener('click', (e) => { if (e.target === backdrop) doClose(); });
          document.body.appendChild(backdrop);
        };

        const renderMapTree = (groups) => {
          const tree = document.createElement('div');
          tree.className = 'ag-map-tree';
          const rootNode = document.createElement('div');
          rootNode.className = 'ag-map-root';
          const rootTitle = document.createElement('strong');
          rootTitle.textContent = state.exportPrefix ? `${r.filteredCount} Items` : `Root (${r.filteredCount})`;
          const rootMeta = document.createElement('span');
          rootMeta.className = 'ag-map-meta';
          const gCol = colByKey.get(state.groupBy);
          rootMeta.textContent = gCol ? `by ${gCol.label || gCol.key} (${groups.length})` : `${groups.length} branches`;
          rootNode.append(rootTitle, rootMeta);
          tree.appendChild(rootNode);

          const branchList = document.createElement('div');
          branchList.className = 'ag-map-branches';
          const primaryCol = columns.find((c) => c.type === 'text') || columns[0];
          groups.forEach((grp) => {
            const gKey = String(grp.groupValue);
            const isOpen = state.openGroups.has(gKey);
            const bWrap = document.createElement('div');
            bWrap.className = `ag-map-branch${isOpen ? ' is-open' : ''}`;
            bWrap.setAttribute('data-group-anchor', gKey);

            const bBtn = document.createElement('button');
            bBtn.type = 'button';
            bBtn.className = 'ag-map-branch-btn';
            bBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
            const bName = document.createElement('span');
            bName.className = 'ag-map-branch-name';
            bName.textContent = gKey;
            const bCount = document.createElement('span');
            bCount.className = 'ag-map-branch-count';
            bCount.textContent = String(grp.count);
            bBtn.append(bName, bCount);
            bBtn.addEventListener('click', () => {
              if (state.openGroups.has(gKey)) state.openGroups.delete(gKey);
              else state.openGroups.add(gKey);
              renderDynamicSlots();
            });
            bWrap.appendChild(bBtn);

            if (isOpen) {
              const leafList = document.createElement('div');
              leafList.className = 'ag-map-leaves';
              const maxLeaves = Math.max(8, state.pageSize);
              const slice = grp.rows.slice(0, maxLeaves);
              slice.forEach((row, idx) => {
                const leaf = document.createElement('button');
                leaf.type = 'button';
                leaf.className = 'ag-map-leaf';
                leaf.setAttribute('data-tone', resolveTone(row));
                const dot = document.createElement('span');
                dot.className = 'ag-tone-dot';
                const lt = document.createElement('span');
                lt.className = 'ag-map-leaf-title';
                lt.textContent = primaryCol ? String(row[primaryCol.key] ?? '') : String(getRowId(row, idx));
                const tag = document.createElement('span');
                tag.className = 'ag-map-leaf-tag';
                tag.textContent = row.runtime || getPrimaryBadge(row) || '';
                leaf.append(dot, lt);
                if (tag.textContent) leaf.appendChild(tag);
                leaf.addEventListener('click', () => openRowDetailSheet(row));
                leafList.appendChild(leaf);
              });
              if (grp.rows.length > slice.length) {
                const more = document.createElement('button');
                more.type = 'button';
                more.className = 'ag-btn ag-btn-sm ag-map-more';
                more.textContent = `Show all ${grp.rows.length}`;
                more.addEventListener('click', () => {
                  more.remove();
                  grp.rows.slice(slice.length).forEach((row, idx) => {
                    const leaf = document.createElement('button');
                    leaf.type = 'button';
                    leaf.className = 'ag-map-leaf';
                    leaf.setAttribute('data-tone', resolveTone(row));
                    const dot = document.createElement('span');
                    dot.className = 'ag-tone-dot';
                    const lt = document.createElement('span');
                    lt.className = 'ag-map-leaf-title';
                    lt.textContent = primaryCol ? String(row[primaryCol.key] ?? '') : String(getRowId(row, idx));
                    const tag = document.createElement('span');
                    tag.className = 'ag-map-leaf-tag';
                    tag.textContent = row.runtime || getPrimaryBadge(row) || '';
                    leaf.append(dot, lt);
                    if (tag.textContent) leaf.appendChild(tag);
                    leaf.addEventListener('click', () => openRowDetailSheet(row));
                    leafList.appendChild(leaf);
                  });
                });
                leafList.appendChild(more);
              }
              bWrap.appendChild(leafList);
            }
            branchList.appendChild(bWrap);
          });
          tree.appendChild(branchList);
          return tree;
        };

        const renderByMode = (rowsToShow) => {
          if (state.viewMode === 'table') return renderSqlTable(rowsToShow);
          if (state.viewMode === 'rows') return renderRowsList(rowsToShow);
          if (state.viewMode === 'tiles') return renderTilesGrid(rowsToShow);
          const list = document.createElement('div');
          list.className = 'ag-list';
          rowsToShow.forEach((row, idx) => list.appendChild(renderItemRow(row, idx)));
          return list;
        };

        if (r.groups) {
          // True orthogonal FLAVORS: paginate globally on r.pageRows (1-10 of 300, 11-20 of 300, etc.)
          // and group those EXACT pageRows while showing honest per-group totals + Jump to group's page!
          const groupColMeta = colByKey.get(state.groupBy) || { key: state.groupBy, type: 'text' };
          const resolveGLabel = (row) => {
            const raw = typeof groupColMeta.accessor === 'function' ? groupColMeta.accessor(row) : row?.[groupColMeta.key];
            if (raw == null || String(raw).trim() === '') return '(none)';
            const s = String(raw).trim();
            if (groupColMeta.type === 'enum' && Array.isArray(groupColMeta.options)) {
              const hit = groupColMeta.options.find((o) => String(typeof o === 'object' ? o.value : o) === s);
              if (hit && typeof hit === 'object' && hit.label) return hit.label;
            }
            return s;
          };
          const pageGroupMap = new Map();
          for (const row of r.pageRows) {
            const gLabel = resolveGLabel(row);
            if (!pageGroupMap.has(gLabel)) pageGroupMap.set(gLabel, []);
            pageGroupMap.get(gLabel).push(row);
          }
          const totalByGroup = new Map(r.groups.map((g) => [String(g.groupValue), g]));
          const pageGroups = [...pageGroupMap.entries()].map(([gVal, rows]) => {
            const fullGrp = totalByGroup.get(gVal);
            return {
              groupKey: state.groupBy,
              groupValue: gVal,
              count: fullGrp ? fullGrp.count : rows.length,
              pageCount: rows.length,
              rows,
              allRows: fullGrp ? fullGrp.rows : rows,
              aggregates: fullGrp ? fullGrp.aggregates : {},
            };
          });

          if (!state.openGroupsInit) {
            pageGroups.forEach((g) => state.openGroups.add(String(g.groupValue)));
            state.openGroupsInit = true;
          }
          tGroupBtn.textContent = state.openGroups.size > 0 ? 'Fold' : 'Unfold';

          const grpBar = document.createElement('div');
          grpBar.className = 'ag-group-bar';
          const jumpSel = document.createElement('select');
          jumpSel.className = 'ag-group-jump';
          jumpSel.setAttribute('aria-label', 'Jump to group');
          const defOpt = document.createElement('option');
          defOpt.value = '';
          defOpt.textContent = `${groupColMeta.label || state.groupBy} (${r.groups.length})`;
          jumpSel.appendChild(defOpt);
          r.groups.forEach((g) => {
            const o = document.createElement('option');
            o.value = String(g.groupValue);
            o.textContent = `${g.groupValue} (${g.count})`;
            jumpSel.appendChild(o);
          });
          jumpSel.addEventListener('change', () => {
            const targetKey = jumpSel.value;
            jumpSel.value = '';
            if (!targetKey) return;
            // Jump directly to the exact page containing the first item of that group!
            const targetIdx = r.filteredRows.findIndex((row) => resolveGLabel(row) === targetKey);
            if (targetIdx >= 0) {
              state.page = Math.floor(targetIdx / r.pageSize) + 1;
            }
            state.openGroups.add(targetKey);
            renderDynamicSlots();
            const targetEl = bodySlot.querySelector(`[data-group-anchor="${CSS.escape(targetKey)}"]`);
            targetEl?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
          });

          const grpBtns = document.createElement('div');
          grpBtns.className = 'ag-inline';
          const anyOpenNow = state.openGroups.size > 0;
          const toggleAllBtn = document.createElement('button');
          toggleAllBtn.type = 'button';
          toggleAllBtn.className = 'ag-btn ag-btn-sm';
          toggleAllBtn.textContent = anyOpenNow ? 'Collapse All' : 'Expand All';
          toggleAllBtn.addEventListener('click', () => {
            if (state.openGroups.size > 0) state.openGroups.clear();
            else pageGroups.forEach((g) => state.openGroups.add(String(g.groupValue)));
            renderDynamicSlots();
          });
          grpBtns.appendChild(toggleAllBtn);
          grpBar.append(jumpSel, grpBtns);
          const mobileGrpHost = root.querySelector('.ag-drawer-group-slot');
          const isMobGrp = (() => { try { return window.innerWidth <= 780; } catch { return false; } })();
          if (mobileGrpHost) mobileGrpHost.textContent = '';
          const grpTarget = (isMobGrp && mobileGrpHost) ? mobileGrpHost : bodySlot;
          grpTarget.appendChild(grpBar);

          if (state.viewMode === 'map') {
            bodySlot.appendChild(renderMapTree(pageGroups));
          } else {
            pageGroups.forEach((grp) => {
              const gKey = String(grp.groupValue);
              const det = document.createElement('details');
              det.className = 'ag-group';
              det.setAttribute('data-group-anchor', gKey);
              det.open = state.openGroups.has(gKey);
              det.addEventListener('toggle', () => {
                if (det.open) state.openGroups.add(gKey);
                else state.openGroups.delete(gKey);
              });
              const sum = document.createElement('summary');
              sum.className = 'ag-group-head';
              const aggEntries = Object.values(grp.aggregates || {});
              const firstAgg = aggEntries[0];
              const aggSuffix = firstAgg ? ` — Total ${firstAgg.label}: ${Math.round(firstAgg.sum).toLocaleString()}` : '';
              const countTxt = grp.count > grp.pageCount
                ? `${grp.pageCount} of ${grp.count}`
                : `${grp.count}`;
              sum.textContent = `${grp.groupValue} (${countTxt})${aggSuffix}`;
              det.appendChild(sum);
              det.appendChild(renderByMode(grp.rows));
              if (grp.count > grp.pageCount) {
                const filterBtn = document.createElement('button');
                filterBtn.type = 'button';
                filterBtn.className = 'ag-btn ag-btn-sm';
                filterBtn.style.marginTop = '6px';
                filterBtn.textContent = `Filter to all ${grp.count} in ${grp.groupValue}`;
                filterBtn.addEventListener('click', () => {
                  state.filters[state.groupBy] = [grp.groupValue];
                  state.page = 1;
                  render();
                });
                det.appendChild(filterBtn);
              }
              bodySlot.appendChild(det);
            });
          }
        } else if (state.viewMode === 'map' && firstGroupCol) {
          // If Map selected while grouping is off, auto-build a live tree on firstGroupCol
          const tmp = runDataQuery(r.filteredRows, { columns, groupBy: firstGroupCol.key, pageSize: r.filteredRows.length || 50 });
          if (tmp.groups) bodySlot.appendChild(renderMapTree(tmp.groups));
          else bodySlot.appendChild(renderByMode(r.pageRows));
        } else {
          bodySlot.appendChild(renderByMode(r.pageRows));
        }
      }

      // --- Pagination Footer (lives inside Block 2 on mobile so Block 1 is 100% pure items!) ---
      const mobilePageHost = root.querySelector('.ag-drawer-page-slot');
      const isMobPage = (() => { try { return window.innerWidth <= 780; } catch { return false; } })();
      footerSlot.textContent = '';
      if (mobilePageHost) mobilePageHost.textContent = '';
      const pageTarget = (isMobPage && mobilePageHost) ? mobilePageHost : footerSlot;
      if (r.totalRows > 0 || state.serverMode) {
        const foot = document.createElement('div');
        foot.className = 'ag-pagination';

        const info = document.createElement('span');
        info.className = 'ag-page-info';
        info.textContent = r.filteredCount === 0
          ? '0 results'
          : `${r.startIndex + 1}–${r.endIndex} of ${r.filteredCount}${r.filteredCount !== r.totalRows ? ` (${r.totalRows} total)` : ''}`;
        foot.appendChild(info);

        const nav = document.createElement('div');
        nav.className = 'ag-page-nav';

        const makeNavBtn = (label, targetPage, disabled, title) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'ag-btn ag-page-btn';
          b.textContent = label;
          b.title = title;
          b.disabled = disabled;
          b.addEventListener('click', () => {
            state.page = targetPage;
            state.openGroupsInit = false;
            if (state.serverMode) emitQuery(true);
            renderDynamicSlots();
          });
          return b;
        };

        nav.appendChild(makeNavBtn('«', 1, r.page <= 1, 'First page'));
        nav.appendChild(makeNavBtn('‹', r.page - 1, r.page <= 1, 'Previous page'));

        const pageInput = document.createElement('input');
        pageInput.type = 'number';
        pageInput.className = 'ag-page-input';
        pageInput.min = '1';
        pageInput.max = String(r.totalPages);
        pageInput.value = String(r.page);
        pageInput.setAttribute('aria-label', 'Page number');
        pageInput.addEventListener('change', () => {
          const want = Math.min(r.totalPages, Math.max(1, Math.floor(Number(pageInput.value) || 1)));
          state.page = want;
          state.openGroupsInit = false;
          if (state.serverMode) emitQuery(true);
          renderDynamicSlots();
        });
        const ofSpan = document.createElement('span');
        ofSpan.className = 'ag-page-of';
        ofSpan.textContent = `/ ${r.totalPages}`;
        nav.append(pageInput, ofSpan);

        nav.appendChild(makeNavBtn('›', r.page + 1, r.page >= r.totalPages, 'Next page'));
        nav.appendChild(makeNavBtn('»', r.totalPages, r.page >= r.totalPages, 'Last page'));

        const sizeWrap = document.createElement('span');
        sizeWrap.className = 'ag-page-size-wrap';
        const sizeInput = document.createElement('input');
        sizeInput.type = 'number';
        sizeInput.className = 'ag-page-size ag-page-input';
        sizeInput.min = '1';
        sizeInput.max = '1000';
        sizeInput.step = '1';
        sizeInput.inputMode = 'numeric';
        sizeInput.setAttribute('aria-label', 'Items per page');
        sizeInput.value = String(state.pageSize);
        const applyPageSize = () => {
          const parsed = Math.floor(Number(sizeInput.value));
          const next = Number.isFinite(parsed) && parsed >= 1 ? Math.min(1000, parsed) : pageSizes[0];
          sizeInput.value = String(next);
          if (next === state.pageSize) return;
          state.pageSize = next;
          state.page = 1;
          state.openGroupsInit = false;
          if (state.serverMode) emitQuery(true);
          renderDynamicSlots();
        };
        sizeInput.addEventListener('change', applyPageSize);
        sizeInput.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            applyPageSize();
          }
        });
        const sizeSuffix = document.createElement('span');
        sizeSuffix.className = 'ag-page-of';
        sizeSuffix.textContent = '/pg';
        sizeWrap.append(sizeInput, sizeSuffix);
        nav.appendChild(sizeWrap);

        foot.appendChild(nav);
        pageTarget.appendChild(foot);
      }
    }

    renderDynamicSlots();
  }

  render();

  // Exclusive mobile accordion coordination: opening Nav collapses Tools cleanly
  if (typeof document !== 'undefined') {
    document.addEventListener('agentmine:nav-toggle', (e) => {
      if (e?.detail?.open && state.drawerOpen && container?.offsetParent !== null) {
        state.drawerOpen = false;
        syncB2Padding();
        render();
      }
    });
  }

  return {
    setRows(newRows, opts = {}) {
      state.rows = Array.isArray(newRows) ? newRows : [];
      if (opts.serverTotal !== undefined) state.serverTotal = Number(opts.serverTotal) || 0;
      if (opts.page !== undefined) state.page = Number(opts.page) || 1;
      if (opts.canUndo !== undefined) state.canUndo = Boolean(opts.canUndo);
      render();
    },
    setFilter(key, value) {
      if (!key) return;
      if (value === '' || value == null) delete state.filters[key];
      else state.filters[key] = value;
      state.page = 1;
      if (state.serverMode) emitQuery(true);
      render();
    },
    setGroupBy(key) {
      state.groupBy = String(key || '');
      state.page = 1;
      render();
    },
    setViewMode(mode) {
      if (mode === 'cards' || mode === 'table') {
        state.viewMode = mode;
        render();
      }
    },
    openCreateModal: () => openCrudModal(null),
    openEditModal: (row) => openCrudModal(row),
    closeModal,
    getState() {
      return {
        search: state.search,
        filters: { ...state.filters },
        sorts: state.sorts.map((s) => ({ ...s })),
        groupBy: state.groupBy,
        page: state.page,
        pageSize: state.pageSize,
        selectedIds: [...state.selectedIds],
        result: lastResult,
      };
    },
    clearSelection() {
      state.selectedIds.clear();
      state.confirmingActionIdx = null;
      render();
    },
    refresh: render,
  };
}
