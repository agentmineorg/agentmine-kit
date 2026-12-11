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

function describeFilterValue(col, v) {
  if (typeof v === 'object' && !Array.isArray(v)) {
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

export function createDataGrid(container, config = {}) {
  const columns = Array.isArray(config.columns) ? config.columns : [];
  const colByKey = new Map(columns.map((c) => [c.key, c]));
  const getRowId = typeof config.getRowId === 'function' ? config.getRowId : (row, idx) => String(row?.id ?? idx);
  const canSelectRow = typeof config.canSelectRow === 'function' ? config.canSelectRow : () => true;
  const renderRow = typeof config.renderRow === 'function' ? config.renderRow : null;
  const bulkActions = Array.isArray(config.bulkActions) ? config.bulkActions : [];
  const quickFilters = Array.isArray(config.quickFilters) ? config.quickFilters : [];
  const pageSizes = Array.isArray(config.pageSizes) && config.pageSizes.length > 0
    ? config.pageSizes
    : [10, 25, 50, 100];

  const state = {
    rows: Array.isArray(config.rows) ? config.rows : [],
    search: '',
    filters: {},
    sorts: Array.isArray(config.defaultSorts) ? config.defaultSorts.map((s) => ({ ...s })) : [],
    groupBy: config.defaultGroupBy || '',
    page: 1,
    pageSize: Number(config.defaultPageSize) || pageSizes[0],
    drawerOpen: false,
    selectedIds: new Set(),
    confirmingActionIdx: null,
    compact: Boolean(config.compact),
    exportPrefix: config.exportPrefix || 'export',
    emptyText: config.emptyText || 'No matching items.',
    searchPlaceholder: config.searchPlaceholder || 'Search across all columns…',
    serverMode: Boolean(config.serverMode),
    serverTotal: Number(config.serverTotal) || 0,
    onQueryChange: typeof config.onQueryChange === 'function' ? config.onQueryChange : null,
  };

  let lastResult = null;
  let searchDebounce = null;

  function countActivePowerControls() {
    let n = 0;
    for (const v of Object.values(state.filters)) {
      if (isFilterActive(v)) n++;
    }
    n += state.sorts.length;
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
    root.appendChild(toolbar);

    // Quick Filter Pills
    if (quickFilters.length > 0) {
      const pills = document.createElement('div');
      pills.className = 'ag-pills';
      for (const qf of quickFilters) {
        const cur = state.filters[qf.key] ?? '';
        const isActive = String(cur) === String(qf.value);
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = `ag-pill${isActive ? ' active' : ''}`;
        pill.textContent = qf.label;
        pill.addEventListener('click', () => {
          if (qf.value === '' || isActive) delete state.filters[qf.key];
          else state.filters[qf.key] = qf.value;
          state.page = 1;
          state.confirmingActionIdx = null;
          if (state.serverMode) emitQuery(true);
          render();
        });
        pills.appendChild(pill);
      }
      root.appendChild(pills);
    }

    // Active Filter / Sort / Group removable chips (always visible even when drawer is closed!)
    const chipsSlot = document.createElement('div');
    chipsSlot.className = 'ag-chips-slot';
    root.appendChild(chipsSlot);

    // --- Tier 2 Power Drawer ---
    if (state.drawerOpen) {
      const drawer = document.createElement('div');
      drawer.className = 'ag-drawer';

      // 1. Typed Column Filters (WHERE)
      const filterable = columns.filter((c) => c.filterable !== false);
      if (filterable.length > 0) {
        const secTitle = document.createElement('div');
        secTitle.className = 'ag-drawer-title';
        secTitle.textContent = 'Filter by Column (WHERE)';
        drawer.appendChild(secTitle);

        const fGrid = document.createElement('div');
        fGrid.className = 'ag-filter-grid';
        for (const col of filterable) {
          const wrap = document.createElement('label');
          wrap.className = 'ag-field';
          const lbl = document.createElement('span');
          lbl.textContent = col.label || col.key;
          wrap.appendChild(lbl);

          if (col.type === 'enum' && Array.isArray(col.options)) {
            const sel = document.createElement('select');
            const anyOpt = document.createElement('option');
            anyOpt.value = '';
            anyOpt.textContent = 'Any';
            sel.appendChild(anyOpt);
            for (const opt of col.options) {
              const o = document.createElement('option');
              o.value = typeof opt === 'object' ? opt.value : opt;
              o.textContent = typeof opt === 'object' ? opt.label : opt;
              if (String(state.filters[col.key] || '') === String(o.value)) o.selected = true;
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
            const sel = document.createElement('select');
            const curMins = state.filters[col.key]?.lastMinutes ? String(state.filters[col.key].lastMinutes) : '';
            for (const [val, text] of [['', 'Any time'], ['15', 'Last 15 min'], ['60', 'Last 1 hour'], ['1440', 'Last 24h'], ['10080', 'Last 7 days']]) {
              const o = document.createElement('option');
              o.value = val;
              o.textContent = text;
              if (curMins === val) o.selected = true;
              sel.appendChild(o);
            }
            sel.addEventListener('change', () => {
              if (!sel.value) delete state.filters[col.key];
              else state.filters[col.key] = { lastMinutes: Number(sel.value) };
              state.page = 1;
              if (state.serverMode) emitQuery(true);
              renderDynamicSlots();
            });
            wrap.appendChild(sel);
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
        drawer.appendChild(fGrid);
      }

      // 2. Multi-Column Sort Stack (ORDER BY col1, col2, ...)
      const sortable = columns.filter((c) => c.sortable !== false);
      if (sortable.length > 0) {
        const sortHeader = document.createElement('div');
        sortHeader.className = 'ag-drawer-head';
        const sTitle = document.createElement('span');
        sTitle.className = 'ag-drawer-title';
        sTitle.textContent = 'Sort Order (ORDER BY)';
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
        drawer.appendChild(sortHeader);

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
        drawer.appendChild(sortList);
      }

      // 3. GROUP BY
      const groupable = columns.filter((c) => c.groupable);
      if (groupable.length > 0 && !state.serverMode) {
        const grpWrap = document.createElement('label');
        grpWrap.className = 'ag-field';
        const gLbl = document.createElement('span');
        gLbl.textContent = 'Group By (GROUP BY)';
        const gSel = document.createElement('select');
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
          renderDynamicSlots();
        });
        grpWrap.append(gLbl, gSel);
        drawer.appendChild(grpWrap);
      }

      // 4. Export & Reset
      const drawerFooter = document.createElement('div');
      drawerFooter.className = 'ag-drawer-actions';
      const csvBtn = document.createElement('button');
      csvBtn.type = 'button';
      csvBtn.className = 'ag-btn';
      csvBtn.textContent = 'Export CSV';
      csvBtn.addEventListener('click', () => {
        const rowsToExport = state.selectedIds.size > 0
          ? lastResult.filteredRows.filter((r, i) => state.selectedIds.has(getRowId(r, i)))
          : lastResult.filteredRows;
        triggerDownload(`${state.exportPrefix}.csv`, exportToCsv(rowsToExport, columns), 'text/csv;charset=utf-8');
      });

      const jsonBtn = document.createElement('button');
      jsonBtn.type = 'button';
      jsonBtn.className = 'ag-btn';
      jsonBtn.textContent = 'Export JSON';
      jsonBtn.addEventListener('click', () => {
        const rowsToExport = state.selectedIds.size > 0
          ? lastResult.filteredRows.filter((r, i) => state.selectedIds.has(getRowId(r, i)))
          : lastResult.filteredRows;
        triggerDownload(`${state.exportPrefix}.json`, exportToJson(rowsToExport, columns), 'application/json;charset=utf-8');
      });

      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'ag-btn';
      resetBtn.textContent = '↺ Reset All';
      resetBtn.addEventListener('click', () => {
        state.search = '';
        state.filters = {};
        state.sorts = Array.isArray(config.defaultSorts) ? config.defaultSorts.map((s) => ({ ...s })) : [];
        state.groupBy = '';
        state.page = 1;
        state.selectedIds.clear();
        state.confirmingActionIdx = null;
        if (state.serverMode) emitQuery(true);
        render();
      });

      drawerFooter.append(csvBtn, jsonBtn, resetBtn);
      drawer.appendChild(drawerFooter);
      root.appendChild(drawer);
    }

    const bulkSlot = document.createElement('div');
    bulkSlot.className = 'ag-bulk-slot';
    const bodySlot = document.createElement('div');
    bodySlot.className = 'ag-body-slot';
    const footerSlot = document.createElement('div');
    footerSlot.className = 'ag-footer-slot';
    root.append(bulkSlot, bodySlot, footerSlot);
    container.appendChild(root);

    function renderActiveChips() {
      chipsSlot.textContent = '';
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
      chipsSlot.appendChild(wrap);
    }

    function renderDynamicSlots() {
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
      renderActiveChips();

      // --- Bulk Selection & 2-Tap Safe Action Bar ---
      bulkSlot.textContent = '';
      if (bulkActions.length > 0 && selectableRows.length > 0) {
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
        }
        bulkSlot.appendChild(bar);
      }

      // --- Body ---
      bodySlot.textContent = '';
      if (r.pageRows.length === 0) {
        const empty = document.createElement('p');
        empty.className = 'ag-empty';
        empty.textContent = state.emptyText;
        bodySlot.appendChild(empty);
      } else {
        const renderItemRow = (row, idx) => {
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
          if (renderRow) {
            return renderRow(row, { id, isSelected, selectable, toggleSelect, showCheckbox: bulkActions.length > 0 && selectable });
          }
          const card = document.createElement('div');
          card.className = `ag-default-row${isSelected ? ' is-selected' : ''}`;

          const topRow = document.createElement('div');
          topRow.className = 'ag-default-head';
          if (bulkActions.length > 0 && selectable) {
            const chk = document.createElement('input');
            chk.type = 'checkbox';
            chk.className = 'ag-chk';
            chk.checked = isSelected;
            chk.setAttribute('aria-label', 'Select row');
            chk.addEventListener('change', () => toggleSelect(chk.checked));
            topRow.appendChild(chk);
          }

          const primaryCol = columns.find((c) => c.type === 'text') || columns[0];
          const titleEl = document.createElement('div');
          titleEl.className = 'ag-default-title';
          titleEl.textContent = primaryCol ? String(row[primaryCol.key] ?? '') : String(id);
          topRow.appendChild(titleEl);
          card.appendChild(topRow);

          const metaRow = document.createElement('div');
          metaRow.className = 'ag-default-meta';
          for (const col of columns) {
            if (col === primaryCol) continue;
            const rawVal = row[col.key];
            if (rawVal === null || rawVal === undefined || String(rawVal).trim() === '') continue;
            let formatted = String(rawVal);
            if (col.type === 'enum' && Array.isArray(col.options)) {
              const hit = col.options.find((o) => String(typeof o === 'object' ? o.value : o) === formatted);
              if (hit && typeof hit === 'object' && hit.label) formatted = hit.label;
            } else if (col.type === 'date') {
              const ms = Date.parse(formatted);
              if (Number.isFinite(ms)) {
                formatted = new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
              }
            }
            const pill = document.createElement('span');
            pill.className = 'ag-meta-pill';
            pill.textContent = col.type === 'number' ? `${col.label || col.key} ${formatted}` : formatted;
            metaRow.appendChild(pill);
          }
          if (metaRow.childNodes.length > 0) card.appendChild(metaRow);
          return card;
        };

        if (r.groups) {
          for (const grp of r.groups) {
            const det = document.createElement('details');
            det.className = 'ag-group';
            det.open = true;
            const sum = document.createElement('summary');
            sum.className = 'ag-group-head';
            sum.textContent = `${grp.groupValue} (${grp.count})`;
            det.appendChild(sum);
            const list = document.createElement('div');
            list.className = 'ag-list';
            grp.rows.forEach((row, idx) => list.appendChild(renderItemRow(row, idx)));
            det.appendChild(list);
            bodySlot.appendChild(det);
          }
        } else {
          const list = document.createElement('div');
          list.className = 'ag-list';
          r.pageRows.forEach((row, idx) => list.appendChild(renderItemRow(row, idx)));
          bodySlot.appendChild(list);
        }
      }

      // --- Pagination Footer ---
      footerSlot.textContent = '';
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
          if (state.serverMode) emitQuery(true);
          renderDynamicSlots();
        });
        const ofSpan = document.createElement('span');
        ofSpan.className = 'ag-page-of';
        ofSpan.textContent = `/ ${r.totalPages}`;
        nav.append(pageInput, ofSpan);

        nav.appendChild(makeNavBtn('›', r.page + 1, r.page >= r.totalPages, 'Next page'));
        nav.appendChild(makeNavBtn('»', r.totalPages, r.page >= r.totalPages, 'Last page'));

        const sizeSel = document.createElement('select');
        sizeSel.className = 'ag-page-size';
        sizeSel.setAttribute('aria-label', 'Items per page');
        for (const sz of pageSizes) {
          const o = document.createElement('option');
          o.value = String(sz);
          o.textContent = `${sz}/pg`;
          if (sz === state.pageSize) o.selected = true;
          sizeSel.appendChild(o);
        }
        sizeSel.addEventListener('change', () => {
          state.pageSize = Number(sizeSel.value) || pageSizes[0];
          state.page = 1;
          if (state.serverMode) emitQuery(true);
          renderDynamicSlots();
        });
        nav.appendChild(sizeSel);

        foot.appendChild(nav);
        footerSlot.appendChild(foot);
      }
    }

    renderDynamicSlots();
  }

  render();

  return {
    setRows(newRows, opts = {}) {
      state.rows = Array.isArray(newRows) ? newRows : [];
      if (opts.serverTotal !== undefined) state.serverTotal = Number(opts.serverTotal) || 0;
      if (opts.page !== undefined) state.page = Number(opts.page) || 1;
      render();
    },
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
