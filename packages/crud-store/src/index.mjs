/**
 * @agentmine/crud-store — Portable Layer-1 ($0) Single + Batch CRUD Engine
 *
 * Backends:
 *  - memory (default, zero I/O)
 *  - json (atomic temp-file rename persistence)
 *  - sqlite (Node built-in node:sqlite DatabaseSync in WAL mode)
 *  - doSql (Cloudflare Durable Object ctx.storage.sql via wrapDoSql)
 *
 * Features:
 *  - Single CRUD (create, get, update, delete)
 *  - Batch CRUD (bulkCreate, bulkUpdate, bulkDelete)
 *  - 1-tap Undo stack for both single and batch mutations
 *  - Owner/tenant isolation (ownerId partitioning for multi-user & isolated QA-bot)
 *  - Bounded pagination, search, typed filters, multi-column sort, GROUP BY, CSV/JSON export
 *  - 1-call REST route handler generator (createCrudHttpHandler)
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { runDataQuery, exportToCsv, exportToJson } from '../../data-grid/src/query-engine.mjs';

export function createRecordId(prefix = 'rec') {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
}

/**
 * Portable adapter wrapping Cloudflare Durable Object `ctx.storage.sql`
 * to match Node's `node:sqlite` `DatabaseSync` API (`exec`, `prepare(sql).run/get/all`).
 * Extracted from cycle-options-studio/src/worker.mjs.
 */
export function wrapDoSql(sqlStorage) {
  return {
    exec(sql) {
      sqlStorage.exec(sql);
    },
    prepare(sql) {
      return {
        run(...args) {
          const cur = sqlStorage.exec(sql, ...args);
          return { changes: cur.rowsWritten ?? 0 };
        },
        get(...args) {
          const rows = sqlStorage.exec(sql, ...args).toArray();
          return rows[0] ?? undefined;
        },
        all(...args) {
          return sqlStorage.exec(sql, ...args).toArray();
        },
      };
    },
  };
}

function coerceFieldValue(raw, col) {
  if (raw === undefined) return col.defaultValue !== undefined ? col.defaultValue : '';
  if (raw === null) return col.defaultValue !== undefined ? col.defaultValue : '';
  const type = col.type || 'text';
  if (type === 'number') {
    const n = Number(raw);
    return Number.isFinite(n) ? n : Number(col.defaultValue || 0);
  }
  if (type === 'boolean') {
    if (typeof raw === 'boolean') return raw;
    return String(raw).toLowerCase() === 'true' || raw === 1 || raw === '1';
  }
  if (type === 'enum' && Array.isArray(col.options) && col.options.length > 0) {
    const allowed = col.options.map((o) => String(typeof o === 'object' ? o.value : o));
    const s = String(raw).trim();
    if (allowed.includes(s)) return s;
    return col.defaultValue !== undefined ? col.defaultValue : allowed[0];
  }
  if (type === 'tags' || Array.isArray(raw)) {
    const arr = Array.isArray(raw) ? raw : String(raw).split(',');
    return arr.map((v) => String(v).trim()).filter(Boolean).slice(0, 32);
  }
  const maxLen = Number(col.maxLength || 2000);
  return String(raw).trim().slice(0, maxLen);
}

function normalizeRecord(input, columns, { existing = null, idPrefix = 'rec', ownerId = 'owner:founder' } = {}) {
  const now = new Date().toISOString();
  const base = existing
    ? { ...existing }
    : {
        id: String(input?.id || createRecordId(idPrefix)).trim(),
        ownerId: String(input?.ownerId || ownerId),
        createdAt: input?.createdAt || now,
        updatedAt: now,
      };

  for (const col of columns) {
    if (col.key === 'id' || col.key === 'ownerId' || col.key === 'createdAt' || col.key === 'updatedAt') continue;
    if (existing && !Object.prototype.hasOwnProperty.call(input || {}, col.key)) continue;
    base[col.key] = coerceFieldValue(input?.[col.key], col);
  }

  // Validate required fields on create and when explicitly modified on update
  for (const col of columns) {
    if (!col.required) continue;
    if (!existing || Object.prototype.hasOwnProperty.call(input || {}, col.key)) {
      if (base[col.key] === '' || base[col.key] === null || base[col.key] === undefined) {
        const err = new Error(`Field "${col.label || col.key}" is required.`);
        err.statusCode = 400;
        throw err;
      }
    }
  }

  base.updatedAt = now;
  return base;
}

/**
 * Storage adapter factory supporting memory, atomic JSON file, node:sqlite, or CF DO SQLite.
 */
async function createBackendAdapter({ backend = 'memory', filePath = null, db = null, tableName = 'crud_records', collectionName = 'items' } = {}) {
  const safeTable = String(tableName || 'crud_records').replace(/[^a-zA-Z0-9_]/g, '_');

  if (backend === 'sqlite' || backend === 'doSql') {
    let sqlDb = db;
    if (!sqlDb && backend === 'sqlite') {
      if (!filePath) throw new Error('sqlite backend requires filePath or db instance.');
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const sqliteMod = await import('node:sqlite');
      sqlDb = new sqliteMod.DatabaseSync(filePath);
      sqlDb.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
    }
    if (!sqlDb) throw new Error(`${backend} backend requires a db instance.`);
    sqlDb.exec(`
      CREATE TABLE IF NOT EXISTS ${safeTable} (
        collection TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        id TEXT NOT NULL,
        data_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (collection, owner_id, id)
      );
      CREATE INDEX IF NOT EXISTS idx_${safeTable}_owner ON ${safeTable} (collection, owner_id, updated_at DESC);
    `);

    const stmtAll = sqlDb.prepare(`SELECT data_json FROM ${safeTable} WHERE collection = ? AND owner_id = ? ORDER BY updated_at DESC`);
    const stmtGet = sqlDb.prepare(`SELECT data_json FROM ${safeTable} WHERE collection = ? AND owner_id = ? AND id = ?`);
    const stmtUpsert = sqlDb.prepare(`
      INSERT INTO ${safeTable} (collection, owner_id, id, data_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(collection, owner_id, id) DO UPDATE SET
        data_json = excluded.data_json,
        updated_at = excluded.updated_at
    `);
    const stmtDelete = sqlDb.prepare(`DELETE FROM ${safeTable} WHERE collection = ? AND owner_id = ? AND id = ?`);

    return {
      listAll(ownerId) {
        return stmtAll.all(collectionName, ownerId).map((r) => JSON.parse(r.data_json));
      },
      get(ownerId, id) {
        const row = stmtGet.get(collectionName, ownerId, id);
        return row ? JSON.parse(row.data_json) : null;
      },
      put(ownerId, record) {
        stmtUpsert.run(collectionName, ownerId, record.id, JSON.stringify(record), record.createdAt, record.updatedAt);
      },
      remove(ownerId, id) {
        const res = stmtDelete.run(collectionName, ownerId, id);
        return Number(res?.changes || 0) > 0;
      },
      close() {
        if (!db && typeof sqlDb.close === 'function') sqlDb.close();
      },
    };
  }

  // Memory or Atomic JSON file backend
  let mapByOwner = new Map(); // ownerId -> Map<id, record>
  if (backend === 'json' && filePath && fs.existsSync(filePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        for (const [owner, arr] of Object.entries(parsed)) {
          if (Array.isArray(arr)) {
            mapByOwner.set(owner, new Map(arr.map((r) => [r.id, r])));
          }
        }
      }
    } catch {
      mapByOwner = new Map();
    }
  }

  function persistJson() {
    if (backend !== 'json' || !filePath) return;
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const obj = {};
    for (const [owner, m] of mapByOwner.entries()) {
      obj[owner] = [...m.values()];
    }
    const tmp = `${filePath}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
    fs.renameSync(tmp, filePath);
  }

  function ownerMap(ownerId) {
    if (!mapByOwner.has(ownerId)) mapByOwner.set(ownerId, new Map());
    return mapByOwner.get(ownerId);
  }

  return {
    listAll(ownerId) {
      return [...ownerMap(ownerId).values()];
    },
    get(ownerId, id) {
      return ownerMap(ownerId).get(id) || null;
    },
    put(ownerId, record) {
      ownerMap(ownerId).set(record.id, record);
      persistJson();
    },
    remove(ownerId, id) {
      const ok = ownerMap(ownerId).delete(id);
      if (ok) persistJson();
      return ok;
    },
    close() {},
  };
}

/**
 * Create a full single + batch CRUD collection with Undo, bounded queries, and export.
 */
export async function createCrudCollection({
  name = 'items',
  idPrefix = 'rec',
  columns = [],
  backend = 'memory',
  filePath = null,
  db = null,
  tableName = 'crud_records',
  maxUndoDepth = 25,
  defaultOwnerId = 'owner:founder',
  seedItems = [],
  onMutate = null,
} = {}) {
  const adapter = await createBackendAdapter({ backend, filePath, db, tableName, collectionName: name });
  const undoStacks = new Map(); // ownerId -> Array<UndoEntry>

  function pushUndo(ownerId, entry) {
    if (!undoStacks.has(ownerId)) undoStacks.set(ownerId, []);
    const stack = undoStacks.get(ownerId);
    stack.push({ ...entry, timestamp: new Date().toISOString() });
    if (stack.length > maxUndoDepth) stack.shift();
  }

  function notify(event, ownerId, payload) {
    if (typeof onMutate === 'function') {
      try {
        onMutate({ collection: name, event, ownerId, payload });
      } catch {}
    }
  }

  function seedIfEmpty(items = seedItems, ownerId = defaultOwnerId) {
    const existing = adapter.listAll(ownerId);
    if (existing.length > 0 || !Array.isArray(items) || items.length === 0) return 0;
    let count = 0;
    for (const raw of items) {
      const rec = normalizeRecord(raw, columns, { idPrefix, ownerId });
      adapter.put(ownerId, rec);
      count += 1;
    }
    return count;
  }

  if (Array.isArray(seedItems) && seedItems.length > 0) {
    seedIfEmpty(seedItems, defaultOwnerId);
  }

  const collection = {
    name,
    columns,
    seedIfEmpty,

    list({
      ownerId = defaultOwnerId,
      search = '',
      filters = {},
      sorts = [],
      groupBy = '',
      page = 1,
      pageSize = 6,
    } = {}) {
      const safePageSize = Math.max(1, Math.min(1000, Number(pageSize) || 6));
      const all = adapter.listAll(ownerId);
      const q = runDataQuery(all, {
        columns,
        search,
        filters,
        sorts,
        groupBy,
        page,
        pageSize: safePageSize,
      });
      return {
        ...q,
        canUndo: (undoStacks.get(ownerId)?.length || 0) > 0,
      };
    },

    get(id, { ownerId = defaultOwnerId } = {}) {
      return adapter.get(ownerId, String(id || ''));
    },

    create(input, { ownerId = defaultOwnerId, recordUndo = true } = {}) {
      const rec = normalizeRecord(input, columns, { idPrefix, ownerId });
      adapter.put(ownerId, rec);
      if (recordUndo) {
        pushUndo(ownerId, { type: 'create', ids: [rec.id], previous: [] });
      }
      notify('created', ownerId, rec);
      return rec;
    },

    update(id, patch, { ownerId = defaultOwnerId, recordUndo = true } = {}) {
      const existing = adapter.get(ownerId, String(id || ''));
      if (!existing) {
        const err = new Error(`Record "${id}" not found.`);
        err.statusCode = 404;
        throw err;
      }
      const next = normalizeRecord(patch, columns, { existing, idPrefix, ownerId });
      adapter.put(ownerId, next);
      if (recordUndo) {
        pushUndo(ownerId, { type: 'update', ids: [existing.id], previous: [existing] });
      }
      notify('updated', ownerId, next);
      return next;
    },

    delete(id, { ownerId = defaultOwnerId, recordUndo = true } = {}) {
      const existing = adapter.get(ownerId, String(id || ''));
      if (!existing) return false;
      const removed = adapter.remove(ownerId, existing.id);
      if (removed && recordUndo) {
        pushUndo(ownerId, { type: 'delete', ids: [existing.id], previous: [existing] });
      }
      if (removed) notify('deleted', ownerId, { id: existing.id });
      return removed;
    },

    bulkCreate(items = [], { ownerId = defaultOwnerId, recordUndo = true } = {}) {
      if (!Array.isArray(items) || items.length === 0) return { created: [], count: 0 };
      const capped = items.slice(0, 1000);
      // Pre-validate all records atomically before mutating storage so a bad row never causes partial dirty writes.
      const prepared = capped.map((raw) => normalizeRecord(raw, columns, { idPrefix, ownerId }));
      for (const rec of prepared) {
        adapter.put(ownerId, rec);
      }
      if (recordUndo && prepared.length > 0) {
        pushUndo(ownerId, { type: 'bulk_create', ids: prepared.map((r) => r.id), previous: [] });
      }
      notify('bulk_created', ownerId, { count: prepared.length, ids: prepared.map((r) => r.id) });
      return { created: prepared, count: prepared.length };
    },

    bulkUpdate(ids = [], patch = {}, { ownerId = defaultOwnerId, recordUndo = true } = {}) {
      if (!Array.isArray(ids) || ids.length === 0) return { updated: [], count: 0 };
      const previous = [];
      const updated = [];
      for (const id of ids.slice(0, 1000)) {
        const existing = adapter.get(ownerId, String(id));
        if (!existing) continue;
        previous.push(existing);
        const next = normalizeRecord(patch, columns, { existing, idPrefix, ownerId });
        adapter.put(ownerId, next);
        updated.push(next);
      }
      if (recordUndo && updated.length > 0) {
        pushUndo(ownerId, { type: 'bulk_update', ids: updated.map((r) => r.id), previous });
      }
      notify('bulk_updated', ownerId, { count: updated.length, ids: updated.map((r) => r.id) });
      return { updated, count: updated.length };
    },

    bulkDelete(ids = [], { ownerId = defaultOwnerId, recordUndo = true } = {}) {
      if (!Array.isArray(ids) || ids.length === 0) return { deletedIds: [], count: 0 };
      const previous = [];
      const deletedIds = [];
      for (const id of ids.slice(0, 1000)) {
        const existing = adapter.get(ownerId, String(id));
        if (!existing) continue;
        if (adapter.remove(ownerId, existing.id)) {
          previous.push(existing);
          deletedIds.push(existing.id);
        }
      }
      if (recordUndo && deletedIds.length > 0) {
        pushUndo(ownerId, { type: 'bulk_delete', ids: deletedIds, previous });
      }
      notify('bulk_deleted', ownerId, { count: deletedIds.length, ids: deletedIds });
      return { deletedIds, count: deletedIds.length };
    },

    undo({ ownerId = defaultOwnerId } = {}) {
      const stack = undoStacks.get(ownerId);
      if (!stack || stack.length === 0) return { undone: false, reason: 'Nothing to undo.' };
      const last = stack.pop();
      if (last.type === 'create' || last.type === 'bulk_create') {
        for (const id of last.ids) adapter.remove(ownerId, id);
      } else {
        for (const prev of last.previous) adapter.put(ownerId, prev);
      }
      notify('undone', ownerId, { type: last.type, count: last.ids.length });
      return { undone: true, type: last.type, affectedCount: last.ids.length, remainingUndo: stack.length };
    },

    exportData({ ownerId = defaultOwnerId, format = 'json', search = '', filters = {}, sorts = [] } = {}) {
      const q = runDataQuery(adapter.listAll(ownerId), { columns, search, filters, sorts, page: 1, pageSize: 1000 });
      if (String(format).toLowerCase() === 'csv') {
        return { contentType: 'text/csv; charset=utf-8', body: exportToCsv(q.filteredRows, columns) };
      }
      return { contentType: 'application/json; charset=utf-8', body: exportToJson(q.filteredRows, columns) };
    },

    close() {
      adapter.close();
    },
  };

  return collection;
}

/**
 * Generates standard REST handlers for a CRUD collection:
 *  GET    <basePath>
 *  POST   <basePath>
 *  GET    <basePath>/export?format=csv|json
 *  POST   <basePath>/bulk
 *  POST   <basePath>/undo
 *  GET    <basePath>/:id
 *  PATCH  <basePath>/:id
 *  DELETE <basePath>/:id
 */
export function createCrudHttpHandler(collection, { basePath = '/api/items', readJson, sendJson } = {}) {
  const cleanBase = String(basePath || '/api/items').replace(/\/+$/, '');

  return async function handleCrudRequest(req, res, url, { ownerId = 'owner:founder', checkPermission = null } = {}) {
    const pathname = url.pathname;
    if (pathname !== cleanBase && !pathname.startsWith(`${cleanBase}/`)) {
      return false;
    }
    const method = String(req.method || 'GET').toUpperCase();
    const tail = pathname.slice(cleanBase.length);

    const denyIfForbidden = (cap) => {
      if (typeof checkPermission === 'function') {
        const resAuth = checkPermission(cap);
        if (resAuth && resAuth.allowed === false) {
          sendJson(res, resAuth.status || 403, { ok: false, error: resAuth.reason || 'Forbidden', code: resAuth.code });
          return true;
        }
      }
      return false;
    };

    try {
      // List collection with bounded pagination + filters
      if (tail === '' && method === 'GET') {
        if (denyIfForbidden('read')) return true;
        const search = url.searchParams.get('search') || url.searchParams.get('q') || '';
        const page = Number(url.searchParams.get('page') || 1);
        const pageSize = Number(url.searchParams.get('pageSize') || url.searchParams.get('limit') || 6);
        const groupBy = url.searchParams.get('groupBy') || '';
        const filters = {};
        for (const [k, v] of url.searchParams.entries()) {
          if (k.startsWith('filter_') && v !== '') filters[k.slice(7)] = v;
        }
        const sortParam = url.searchParams.get('sort') || '';
        const sorts = sortParam
          ? sortParam.split(',').map((part) => {
              const [key, dir] = part.split(':');
              return { key: key.trim(), dir: (dir || 'asc').trim() };
            }).filter((s) => s.key)
          : [];
        const result = collection.list({ ownerId, search, filters, sorts, groupBy, page, pageSize });
        sendJson(res, 200, { ok: true, ...result });
        return true;
      }

      // Single Create
      if (tail === '' && method === 'POST') {
        if (denyIfForbidden('write')) return true;
        const body = await readJson(req);
        const item = collection.create(body, { ownerId });
        sendJson(res, 201, { ok: true, item });
        return true;
      }

      // Export CSV / JSON
      if (tail === '/export' && method === 'GET') {
        if (denyIfForbidden('read')) return true;
        const format = url.searchParams.get('format') || 'json';
        const search = url.searchParams.get('search') || '';
        const exp = collection.exportData({ ownerId, format, search });
        res.writeHead(200, {
          'Content-Type': exp.contentType,
          'Content-Disposition': `attachment; filename="${collection.name}.${format === 'csv' ? 'csv' : 'json'}"`,
          'Cache-Control': 'no-store',
        });
        res.end(exp.body);
        return true;
      }

      // Batch CRUD (create / update / delete)
      if (tail === '/bulk' && method === 'POST') {
        if (denyIfForbidden('bulk_mutate')) return true;
        const body = await readJson(req);
        const action = String(body.action || '').toLowerCase();
        if (action === 'create') {
          const r = collection.bulkCreate(body.items || [], { ownerId });
          sendJson(res, 201, { ok: true, action, ...r });
          return true;
        }
        if (action === 'update') {
          const r = collection.bulkUpdate(body.ids || [], body.patch || {}, { ownerId });
          sendJson(res, 200, { ok: true, action, ...r });
          return true;
        }
        if (action === 'delete') {
          const r = collection.bulkDelete(body.ids || [], { ownerId });
          sendJson(res, 200, { ok: true, action, ...r });
          return true;
        }
        sendJson(res, 400, { ok: false, error: `Unsupported bulk action "${action}". Use create, update, or delete.` });
        return true;
      }

      // 1-Tap Undo
      if (tail === '/undo' && method === 'POST') {
        if (denyIfForbidden('write')) return true;
        const r = collection.undo({ ownerId });
        sendJson(res, 200, { ok: true, ...r });
        return true;
      }

      // Single item routes /:id
      const idMatch = /^\/([^/]+)$/.exec(tail);
      if (idMatch) {
        const id = decodeURIComponent(idMatch[1]);
        if (method === 'GET') {
          if (denyIfForbidden('read')) return true;
          const item = collection.get(id, { ownerId });
          if (!item) {
            sendJson(res, 404, { ok: false, error: 'Record not found.' });
            return true;
          }
          sendJson(res, 200, { ok: true, item });
          return true;
        }
        if (method === 'PATCH' || method === 'PUT') {
          if (denyIfForbidden('write')) return true;
          const body = await readJson(req);
          const item = collection.update(id, body, { ownerId });
          sendJson(res, 200, { ok: true, item });
          return true;
        }
        if (method === 'DELETE') {
          if (denyIfForbidden('delete')) return true;
          const deleted = collection.delete(id, { ownerId });
          if (!deleted) {
            sendJson(res, 404, { ok: false, error: 'Record not found.' });
            return true;
          }
          sendJson(res, 200, { ok: true, deleted: true, id });
          return true;
        }
      }

      sendJson(res, 405, { ok: false, error: 'Method not allowed.' });
      return true;
    } catch (err) {
      sendJson(res, err?.statusCode || 400, { ok: false, error: err?.message || 'Request failed.' });
      return true;
    }
  };
}
