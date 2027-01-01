/**
 * @agentmine/data-grid — Pure deterministic Layer-1 SQL-for-humans query engine.
 * Supports WHERE (universal search + typed column filters), ORDER BY (multi-column),
 * GROUP BY (+ count/sum/avg/min/max), LIMIT/OFFSET pagination, and CSV/JSON export.
 */

function getCellValue(row, col) {
  if (typeof col.accessor === 'function') return col.accessor(row);
  return row?.[col.key];
}

function toTimestamp(val) {
  if (val == null || val === '') return NaN;
  if (typeof val === 'number') return Number.isFinite(val) ? val : NaN;
  const parsed = Date.parse(String(val));
  return Number.isNaN(parsed) ? NaN : parsed;
}

function toNumber(val) {
  if (val == null || val === '') return NaN;
  const n = Number(val);
  return Number.isFinite(n) ? n : NaN;
}

export function compareValues(a, b, type = 'text') {
  const aEmpty = a == null || a === '';
  const bEmpty = b == null || b === '';
  if (aEmpty && bEmpty) return 0;
  if (aEmpty) return 1;
  if (bEmpty) return -1;

  if (type === 'number') {
    const na = toNumber(a);
    const nb = toNumber(b);
    if (Number.isNaN(na) && Number.isNaN(nb)) return 0;
    if (Number.isNaN(na)) return 1;
    if (Number.isNaN(nb)) return -1;
    return na - nb;
  }

  if (type === 'date') {
    const da = toTimestamp(a);
    const db = toTimestamp(b);
    if (Number.isNaN(da) && Number.isNaN(db)) return String(a).localeCompare(String(b));
    if (Number.isNaN(da)) return 1;
    if (Number.isNaN(db)) return -1;
    return da - db;
  }

  if (type === 'boolean') {
    return (Boolean(a) ? 1 : 0) - (Boolean(b) ? 1 : 0);
  }

  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

export function matchesColumnFilter(rawVal, filter, type = 'text') {
  if (filter == null || filter === '' || (Array.isArray(filter) && filter.length === 0)) {
    return true;
  }

  // Normalized filter descriptor: { op, value, min, max, values } or primitive shorthand
  const isObj = typeof filter === 'object' && !Array.isArray(filter);
  const op = isObj ? String(filter.op || '').toLowerCase() : '';

  if (type === 'enum' || Array.isArray(filter) || (isObj && Array.isArray(filter.values))) {
    const allowed = Array.isArray(filter)
      ? filter
      : isObj && Array.isArray(filter.values)
        ? filter.values
        : [isObj ? filter.value : filter];
    const cleanAllowed = allowed.map((v) => String(v ?? '').trim().toLowerCase()).filter(Boolean);
    if (cleanAllowed.length === 0) return true;
    const rawTokens = Array.isArray(rawVal)
      ? rawVal.map((v) => String(v ?? '').trim().toLowerCase()).filter(Boolean)
      : [
          String(rawVal ?? '').trim().toLowerCase(),
          ...String(rawVal ?? '')
            .split(',')
            .map((s) => s.trim().toLowerCase())
            .filter(Boolean),
        ];
    const EMPTY_SENTINELS = new Set(['', '—', '-', 'none', 'available', 'unassigned', 'null']);
    const meaningfulTokens = rawTokens.filter((t) => !EMPTY_SENTINELS.has(t));
    return cleanAllowed.some((want) => {
      if (want === '__any__') return meaningfulTokens.length > 0;
      if (want === '__none__') return meaningfulTokens.length === 0;
      return rawTokens.includes(want);
    });
  }

  if (type === 'boolean') {
    const want = isObj ? filter.value : filter;
    if (want === '' || want == null || want === 'all') return true;
    const boolWant = want === true || String(want).toLowerCase() === 'true';
    return Boolean(rawVal) === boolWant;
  }

  if (type === 'number') {
    const n = toNumber(rawVal);
    if (Number.isNaN(n)) return false;
    if (isObj) {
      if (filter.min !== undefined && filter.min !== '' && n < toNumber(filter.min)) return false;
      if (filter.max !== undefined && filter.max !== '' && n > toNumber(filter.max)) return false;
      if (op && filter.value !== undefined && filter.value !== '') {
        const target = toNumber(filter.value);
        if (Number.isNaN(target)) return true;
        if (op === '=' || op === 'eq') return n === target;
        if (op === '>') return n > target;
        if (op === '>=') return n >= target;
        if (op === '<') return n < target;
        if (op === '<=') return n <= target;
      }
      return true;
    }
    const target = toNumber(filter);
    return Number.isNaN(target) ? String(rawVal).includes(String(filter)) : n === target;
  }

  if (type === 'date') {
    const ts = toTimestamp(rawVal);
    if (isObj) {
      if (filter.lastMinutes) {
        if (Number.isNaN(ts)) return false;
        const cutoff = (filter.nowMs || Date.now()) - Number(filter.lastMinutes) * 60_000;
        if (ts < cutoff) return false;
      }
      if (filter.after) {
        const afterTs = toTimestamp(filter.after);
        if (!Number.isNaN(afterTs) && (Number.isNaN(ts) || ts < afterTs)) return false;
      }
      if (filter.before) {
        let beforeTs = toTimestamp(filter.before);
        if (!Number.isNaN(beforeTs) && /^\d{4}-\d{2}-\d{2}$/.test(String(filter.before).trim())) {
          beforeTs += 86_399_999;
        }
        if (!Number.isNaN(beforeTs) && (Number.isNaN(ts) || ts > beforeTs)) return false;
      }
      if (filter.value) {
        return String(rawVal ?? '').toLowerCase().includes(String(filter.value).toLowerCase());
      }
      return true;
    }
    return String(rawVal ?? '').toLowerCase().includes(String(filter).toLowerCase());
  }

  // Default: text
  const hay = Array.isArray(rawVal) ? rawVal.join(' ').toLowerCase() : String(rawVal ?? '').toLowerCase();
  const needle = String(isObj ? filter.value ?? '' : filter).trim().toLowerCase();
  if (!needle) return true;
  if (op === 'equals' || op === '=') return hay === needle;
  if (op === 'startswith') return hay.startsWith(needle);
  if (op === 'endswith') return hay.endsWith(needle);
  if (op === 'notcontains' || op === '!=') return !hay.includes(needle);
  return hay.includes(needle);
}

export function runDataQuery(rows = [], options = {}) {
  const input = Array.isArray(rows) ? rows : [];
  const columns = Array.isArray(options.columns) ? options.columns : [];
  const colByKey = new Map(columns.map((c) => [c.key, c]));

  const search = String(options.search || '').trim().toLowerCase();
  const searchTerms = search ? search.split(/\s+/).filter(Boolean) : [];
  const filters = options.filters && typeof options.filters === 'object' ? options.filters : {};
  const sorts = Array.isArray(options.sorts) ? options.sorts.filter((s) => s && s.key) : [];
  const groupBy = String(options.groupBy || '').trim();

  // 1. WHERE: universal search + typed column filters
  const filteredRows = input.filter((row) => {
    if (searchTerms.length > 0) {
      const searchableCols = columns.length > 0
        ? columns.filter((c) => c.searchable !== false)
        : Object.keys(row || {}).map((key) => ({ key }));
      const corpus = searchableCols
        .map((c) => {
          const v = getCellValue(row, c);
          return Array.isArray(v) ? v.join(' ') : String(v ?? '');
        })
        .join(' ')
        .toLowerCase();
      for (const term of searchTerms) {
        if (!corpus.includes(term)) return false;
      }
    }

    for (const [key, filterVal] of Object.entries(filters)) {
      if (filterVal == null || filterVal === '' || (Array.isArray(filterVal) && filterVal.length === 0)) {
        continue;
      }
      const col = colByKey.get(key) || { key, type: 'text' };
      const val = getCellValue(row, col);
      if (!matchesColumnFilter(val, filterVal, col.type || 'text')) {
        return false;
      }
    }

    return true;
  });

  // 2. ORDER BY (multi-column)
  const sortedRows = sorts.length > 0
    ? [...filteredRows].sort((ra, rb) => {
        for (const s of sorts) {
          const col = colByKey.get(s.key) || { key: s.key, type: 'text' };
          const cmp = compareValues(getCellValue(ra, col), getCellValue(rb, col), col.type || 'text');
          if (cmp !== 0) {
            return String(s.dir || 'asc').toLowerCase() === 'desc' ? -cmp : cmp;
          }
        }
        return 0;
      })
    : filteredRows;

  // 3. GROUP BY BEFORE LIMIT/OFFSET pagination (true SQL semantics, including M:N multi-value fields!)
  const filteredCount = sortedRows.length;
  const pageSize = Math.max(1, Math.min(1000, Number(options.pageSize) || 10));
  const totalPages = Math.max(1, Math.ceil(filteredCount / pageSize));
  const page = Math.min(totalPages, Math.max(1, Math.floor(Number(options.page) || 1)));
  const startIndex = filteredCount === 0 ? 0 : (page - 1) * pageSize;
  const endIndex = Math.min(filteredCount, startIndex + pageSize);
  const pageRows = sortedRows.slice(startIndex, endIndex);

  let groups = null;
  if (groupBy) {
    const groupCol = colByKey.get(groupBy) || { key: groupBy, type: 'text' };
    const numericCols = columns.filter((c) => c.type === 'number' && c.aggregate !== false);
    const buckets = new Map();
    const resolveGroupLabel = (val) => {
      if (val == null || String(val).trim() === '') return '(none)';
      const s = String(val).trim();
      if (groupCol.type === 'enum' && Array.isArray(groupCol.options)) {
        const hit = groupCol.options.find((o) => String(typeof o === 'object' ? o.value : o) === s);
        if (hit && typeof hit === 'object' && hit.label) return hit.label;
      }
      return s;
    };
    for (const row of sortedRows) {
      const raw = getCellValue(row, groupCol);
      let labels;
      if (Array.isArray(raw)) {
        labels = raw.length > 0 ? raw.map(resolveGroupLabel) : ['(none)'];
      } else if (groupCol.multiValue && typeof raw === 'string') {
        const parts = raw.split(',').map((p) => p.trim()).filter(Boolean);
        labels = parts.length > 0 ? parts.map(resolveGroupLabel) : ['(none)'];
      } else {
        labels = [resolveGroupLabel(raw)];
      }
      const uniqueLabels = [...new Set(labels)];
      for (const label of uniqueLabels) {
        if (!buckets.has(label)) buckets.set(label, []);
        buckets.get(label).push(row);
      }
    }
    groups = [...buckets.entries()]
      .map(([groupValue, groupRows]) => {
        const aggregates = {};
        for (const nc of numericCols) {
          const nums = groupRows.map((r) => toNumber(getCellValue(r, nc))).filter((n) => !Number.isNaN(n));
          if (nums.length > 0) {
            const sum = nums.reduce((acc, n) => acc + n, 0);
            aggregates[nc.key] = {
              label: nc.label || nc.key,
              count: nums.length,
              sum,
              avg: Number((sum / nums.length).toFixed(2)),
              min: Math.min(...nums),
              max: Math.max(...nums),
            };
          }
        }
        return {
          groupKey: groupBy,
          groupValue,
          count: groupRows.length,
          rows: groupRows,
          aggregates,
        };
      })
      .sort((a, b) => b.count - a.count || a.groupValue.localeCompare(b.groupValue));
  }

  return {
    totalRows: input.length,
    filteredCount,
    filteredRows: sortedRows,
    pageRows,
    groups,
    page,
    pageSize,
    totalPages,
    startIndex,
    endIndex,
  };
}

function escapeCsvCell(val) {
  const s = val == null ? '' : Array.isArray(val) ? val.join('; ') : String(val);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * O(N + M) hash-map join helper to attach child rows (Table B) onto parent rows (Table A)
 * in a single pass with ZERO N+1 queries.
 */
export function joinRelation(parentRows = [], childRows = [], { parentKey = 'id', childKey, as, mapChild = (c) => c } = {}) {
  if (!childKey || !as) throw new Error('joinRelation requires childKey and as');
  const grouped = new Map();
  for (const child of Array.isArray(childRows) ? childRows : []) {
    const k = child?.[childKey];
    if (k == null) continue;
    let arr = grouped.get(k);
    if (!arr) {
      arr = [];
      grouped.set(k, arr);
    }
    arr.push(mapChild(child));
  }
  return (Array.isArray(parentRows) ? parentRows : []).map((parent) => ({
    ...parent,
    [as]: grouped.get(parent?.[parentKey]) || [],
  }));
}

export function exportToCsv(rows = [], columns = []) {
  const cols = columns.length > 0
    ? columns.filter((c) => c.exportable !== false)
    : Object.keys(rows[0] || {}).map((key) => ({ key, label: key }));
  const header = cols.map((c) => escapeCsvCell(c.label || c.key)).join(',');
  const lines = rows.map((row) => cols.map((c) => escapeCsvCell(getCellValue(row, c))).join(','));
  return [header, ...lines].join('\n');
}

export function exportToJson(rows = [], columns = []) {
  if (!columns.length) return JSON.stringify(rows, null, 2);
  const cols = columns.filter((c) => c.exportable !== false);
  const projected = rows.map((row) => {
    const out = {};
    for (const c of cols) out[c.key] = getCellValue(row, c);
    return out;
  });
  return JSON.stringify(projected, null, 2);
}
