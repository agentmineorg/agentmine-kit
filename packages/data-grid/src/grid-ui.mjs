/**
 * @agentmine/data-grid — Zero-dependency progressive-disclosure UI controller.
 * Works identically in Chrome MV3 popups (strict CSP, zero eval/inline handlers),
 * desktop web consoles, and 390px mobile card views.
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

export function createDataGrid(container, config = {}) {
  const columns = Array.isArray(config.columns) ? config.columns : [];
  const getRowId = typeof config.getRowId === 'function' ? config.getRowId : (row, idx) => String(row?.id ?? idx);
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
    sorts: Array.isArray(config.defaultSorts) ? [...config.defaultSorts] : [],
    groupBy: config.defaultGroupBy || '',
    page: 1,
    pageSize: Number(config.defaultPageSize) || pageSizes[0],
    drawerOpen: false,
    selectedIds: new Set(),
    compact: Boolean(config.compact),
    exportPrefix: config.exportPrefix || 'export',
    emptyText: config.emptyText || 'No matching items.',
    searchPlaceholder: config.searchPlaceholder || 'Search across all columns…',
    serverMode: Boolean(config.serverMode),
    serverTotal: Number(config.serverTotal) || 0,
    onQueryChange: typeof config.onQueryChange === 'function' ? config.onQueryChange : null,
  };

  let lastResult = null;

  function countActivePowerControls() {
    let n = 0;
    for (const v of Object.values(state.filters)) {
      if (v == null || v === '') continue;
      if (typeof v === 'object' && !Array.isArray(v)) {
        if (Object.values(v).some((x) => x !== '' && x != null)) n++;
      } else if (Array.isArray(v) ? v.length > 0 : true) {
        n++;
      }
    }
    if (state.sorts.length > 0) n += state.sorts.length;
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

  function emitQuery() {
    if (state.onQueryChange) {
      state.onQueryChange({
        search: state.search,
        filters: { ...state.filters },
        sorts: [...state.sorts],
        groupBy: state.groupBy,
        page: state.page,
        pageSize: state.pageSize,
      });
    }
  }

  function render() {
    const res = compute();
    const validIds = new Set(res.filteredRows.map((r, i) => getRowId(r, i)));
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
      if (state.serverMode) emitQuery();
      renderBodyAndFooter();
    });
    toolbar.appendChild(searchInput);

    const powerCount = countActivePowerControls();
    const drawerBtn = document.createElement('button');
    drawerBtn.type = 'button';
    drawerBtn.className = `ag-btn ag-power-btn${state.drawerOpen || powerCount > 0 ? ' active' : ''}`;
    drawerBtn.textContent = powerCount > 0 ? `⚙️ Filters (${powerCount})` : '⚙️ Filter';
    drawerBtn.title = 'Filter by column, multi-sort, group, or export';
    drawerBtn.addEventListener('click', () => {
      state.drawerOpen = !state.drawerOpen;
      render();
    });
    toolbar.appendChild(drawerBtn);
    root.appendChild(toolbar);

    // Quick Filter Pills (optional, e.g. Auto / Ask First / Blocked)
    if (quickFilters.length > 0) {
      const pills = document.createElement('div');
      pills.className = 'ag-pills';
      for (const qf of quickFilters) {
        const cur = state.filters[qf.key] || '';
        const isActive = String(cur) === String(qf.value);
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = `ag-pill${isActive ? ' active' : ''}`;
        pill.textContent = qf.label;
        pill.addEventListener('click', () => {
          if (qf.value === '' || isActive) {
            delete state.filters[qf.key];
          } else {
            state.filters[qf.key] = qf.value;
          }
          state.page = 1;
          if (state.serverMode) emitQuery();
          render();
        });
        pills.appendChild(pill);
      }
      root.appendChild(pills);
    }

    // --- Tier 2 Power Drawer: Typed Column Filters + Multi-Sort + Group By + Export ---
    if (state.drawerOpen) {
      const drawer = document.createElement('div');
      drawer.className = 'ag-drawer';

      // Typed Column Filters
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
              if (state.serverMode) emitQuery();
              renderBodyAndFooter();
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
              if (state.serverMode) emitQuery();
              renderBodyAndFooter();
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
              if (state.serverMode) emitQuery();
              renderBodyAndFooter();
            });
            wrap.appendChild(sel);
          } else {
            const inp = document.createElement('input');
            inp.type = col.type === 'number' ? 'number' : 'text';
            inp.placeholder = `Filter ${col.label || col.key}…`;
            inp.value = typeof state.filters[col.key] === 'string' ? state.filters[col.key] : '';
            inp.addEventListener('input', () => {
              if (!inp.value.trim()) delete state.filters[col.key];
              else state.filters[col.key] = inp.value.trim();
              state.page = 1;
              if (state.serverMode) emitQuery();
              renderBodyAndFooter();
            });
            wrap.appendChild(inp);
          }
          fGrid.appendChild(wrap);
        }
        drawer.appendChild(fGrid);
      }

      // Multi-column Sort & Group By row
      const controlsRow = document.createElement('div');
      controlsRow.className = 'ag-drawer-row';

      const sortable = columns.filter((c) => c.sortable !== false);
      if (sortable.length > 0) {
        const sortWrap = document.createElement('label');
        sortWrap.className = 'ag-field';
        const sLbl = document.createElement('span');
        sLbl.textContent = 'Sort By (ORDER BY)';
        const sRow = document.createElement('div');
        sRow.className = 'ag-inline';
        const sSel = document.createElement('select');
        const noneOpt = document.createElement('option');
        noneOpt.value = '';
        noneOpt.textContent = 'Default order';
        sSel.appendChild(noneOpt);
        for (const c of sortable) {
          const o = document.createElement('option');
          o.value = c.key;
          o.textContent = c.label || c.key;
          if (state.sorts[0]?.key === c.key) o.selected = true;
          sSel.appendChild(o);
        }
        const dirBtn = document.createElement('button');
        dirBtn.type = 'button';
        dirBtn.className = 'ag-btn';
        dirBtn.textContent = state.sorts[0]?.dir === 'desc' ? '↓ Desc' : '↑ Asc';
        sSel.addEventListener('change', () => {
          if (!sSel.value) state.sorts = [];
          else state.sorts = [{ key: sSel.value, dir: state.sorts[0]?.dir || 'asc' }, ...state.sorts.slice(1).filter((x) => x.key !== sSel.value)];
          state.page = 1;
          if (state.serverMode) emitQuery();
          renderBodyAndFooter();
        });
        dirBtn.addEventListener('click', () => {
          if (!state.sorts[0]) {
            if (sortable[0]) state.sorts = [{ key: sortable[0].key, dir: 'desc' }];
          } else {
            state.sorts[0].dir = state.sorts[0].dir === 'desc' ? 'asc' : 'desc';
          }
          dirBtn.textContent = state.sorts[0]?.dir === 'desc' ? '↓ Desc' : '↑ Asc';
          if (state.serverMode) emitQuery();
          renderBodyAndFooter();
        });
        sRow.append(sSel, dirBtn);
        sortWrap.append(sLbl, sRow);
        controlsRow.appendChild(sortWrap);
      }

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
          renderBodyAndFooter();
        });
        grpWrap.append(gLbl, gSel);
        controlsRow.appendChild(grpWrap);
      }

      drawer.appendChild(controlsRow);

      // Export & Reset footer inside drawer
      const drawerFooter = document.createElement('div');
      drawerFooter.className = 'ag-drawer-actions';
      const csvBtn = document.createElement('button');
      csvBtn.type = 'button';
      csvBtn.className = 'ag-btn';
      csvBtn.textContent = '⬇ Export CSV';
      csvBtn.addEventListener('click', () => {
        const rowsToExport = state.selectedIds.size > 0
          ? lastResult.filteredRows.filter((r, i) => state.selectedIds.has(getRowId(r, i)))
          : lastResult.filteredRows;
        triggerDownload(`${state.exportPrefix}.csv`, exportToCsv(rowsToExport, columns), 'text/csv;charset=utf-8');
      });

      const jsonBtn = document.createElement('button');
      jsonBtn.type = 'button';
      jsonBtn.className = 'ag-btn';
      jsonBtn.textContent = '⬇ Export JSON';
      jsonBtn.addEventListener('click', () => {
        const rowsToExport = state.selectedIds.size > 0
          ? lastResult.filteredRows.filter((r, i) => state.selectedIds.has(getRowId(r, i)))
          : lastResult.filteredRows;
        triggerDownload(`${state.exportPrefix}.json`, exportToJson(rowsToExport, columns), 'application/json;charset=utf-8');
      });

      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'ag-btn';
      resetBtn.textContent = '↺ Reset';
      resetBtn.addEventListener('click', () => {
        state.search = '';
        state.filters = {};
        state.sorts = Array.isArray(config.defaultSorts) ? [...config.defaultSorts] : [];
        state.groupBy = '';
        state.page = 1;
        state.selectedIds.clear();
        if (state.serverMode) emitQuery();
        render();
      });

      drawerFooter.append(csvBtn, jsonBtn, resetBtn);
      drawer.appendChild(drawerFooter);
      root.appendChild(drawer);
    }

    // Dynamic slots (so typing in search never loses input focus!)
    const bulkSlot = document.createElement('div');
    bulkSlot.className = 'ag-bulk-slot';
    const bodySlot = document.createElement('div');
    bodySlot.className = 'ag-body-slot';
    const footerSlot = document.createElement('div');
    footerSlot.className = 'ag-footer-slot';
    root.append(bulkSlot, bodySlot, footerSlot);
    container.appendChild(root);

    function renderBodyAndFooter() {
      const r = compute();
      const valid = new Set(r.filteredRows.map((row, idx) => getRowId(row, idx)));
      for (const id of [...state.selectedIds]) {
        if (!valid.has(id)) state.selectedIds.delete(id);
      }

      // Update active filter badge without rebuilding toolbar
      const pc = countActivePowerControls();
      drawerBtn.textContent = pc > 0 ? `⚙️ Filters (${pc})` : '⚙️ Filter';
      drawerBtn.classList.toggle('active', state.drawerOpen || pc > 0);

      // --- Bulk Selection & Action Bar ---
      bulkSlot.textContent = '';
      if (bulkActions.length > 0 && r.filteredCount > 0) {
        const bar = document.createElement('div');
        bar.className = `ag-bulk-bar${state.selectedIds.size > 0 ? ' has-selection' : ''}`;

        const allFilteredSelected = r.filteredCount > 0 && state.selectedIds.size === r.filteredCount;
        const left = document.createElement('div');
        left.className = 'ag-inline';

        const selAllChk = document.createElement('input');
        selAllChk.type = 'checkbox';
        selAllChk.className = 'ag-chk';
        selAllChk.checked = allFilteredSelected;
        selAllChk.setAttribute('aria-label', 'Select all matching rows');
        selAllChk.addEventListener('change', () => {
          if (selAllChk.checked) {
            r.filteredRows.forEach((row, idx) => state.selectedIds.add(getRowId(row, idx)));
          } else {
            state.selectedIds.clear();
          }
          renderBodyAndFooter();
        });

        const selLabel = document.createElement('span');
        selLabel.className = 'ag-bulk-label';
        selLabel.textContent = state.selectedIds.size > 0
          ? `${state.selectedIds.size} of ${r.filteredCount} selected`
          : `Select all ${r.filteredCount} matching`;
        left.append(selAllChk, selLabel);
        bar.appendChild(left);

        if (state.selectedIds.size > 0) {
          const actWrap = document.createElement('div');
          actWrap.className = 'ag-inline';
          const selectedRows = r.filteredRows.filter((row, idx) => state.selectedIds.has(getRowId(row, idx)));
          for (const action of bulkActions) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `ag-btn${action.danger ? ' ag-btn-danger' : ' ag-btn-primary'}`;
            btn.textContent = typeof action.label === 'function' ? action.label(selectedRows.length) : `${action.label} (${selectedRows.length})`;
            btn.addEventListener('click', async () => {
              btn.disabled = true;
              try {
                await action.onClick(selectedRows);
                state.selectedIds.clear();
              } finally {
                btn.disabled = false;
              }
            });
            actWrap.appendChild(btn);
          }
          bar.appendChild(actWrap);
        }
        bulkSlot.appendChild(bar);
      }

      // --- Body (Cards or Rows, optionally Grouped) ---
      bodySlot.textContent = '';
      if (r.pageRows.length === 0) {
        const empty = document.createElement('p');
        empty.className = 'ag-empty';
        empty.textContent = state.emptyText;
        bodySlot.appendChild(empty);
      } else {
        const renderItemRow = (row, idx) => {
          const id = getRowId(row, idx);
          const isSelected = state.selectedIds.has(id);
          const toggleSelect = (checked) => {
            if (checked) state.selectedIds.add(id);
            else state.selectedIds.delete(id);
            renderBodyAndFooter();
          };
          if (renderRow) {
            return renderRow(row, { id, isSelected, toggleSelect, showCheckbox: bulkActions.length > 0 });
          }
          const card = document.createElement('div');
          card.className = 'ag-default-row';
          card.textContent = columns.map((c) => `${c.label || c.key}: ${row[c.key] ?? ''}`).join(' · ');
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

      // --- Pagination Footer (LIMIT / OFFSET) ---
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
            if (state.serverMode) emitQuery();
            renderBodyAndFooter();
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
          if (state.serverMode) emitQuery();
          renderBodyAndFooter();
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
          if (state.serverMode) emitQuery();
          renderBodyAndFooter();
        });
        nav.appendChild(sizeSel);

        foot.appendChild(nav);
        footerSlot.appendChild(foot);
      }
    }

    renderBodyAndFooter();
  }

  render();

  return {
    setRows(newRows, opts = {}) {
      state.rows = Array.isArray(newRows) ? newRows : [];
      if (opts.serverTotal !== undefined) state.serverTotal = Number(opts.serverTotal) || 0;
      render();
    },
    getState() {
      return {
        search: state.search,
        filters: { ...state.filters },
        sorts: [...state.sorts],
        groupBy: state.groupBy,
        page: state.page,
        pageSize: state.pageSize,
        selectedIds: [...state.selectedIds],
        result: lastResult,
      };
    },
    clearSelection() {
      state.selectedIds.clear();
      render();
    },
    refresh: render,
  };
}
