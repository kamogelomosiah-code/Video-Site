/**
 * Your own API at /api/v1: store and read data from any project, plus drive files and GitHub stats.
 * Data lives in MongoDB. Docs and keys: /me/api. Client: /api/v1/sdk.js.
 *
 * A "service" is a named collection of records (created the first time you save to it). Each service can
 * be private (a key is needed), readable by anyone (a public list), and/or open for anyone to add one
 * record at a time (a contact form, sign-ups, feedback). Keys can be limited to some services.
 *
 *   GET    /api/v1/ping                         is it up (no key)
 *   GET    /api/v1/sdk.js                       JavaScript client (no key)
 *   GET    /api/v1/services                     your services, counts and settings
 *   PUT    /api/v1/services/:name               description, required fields (owner: public settings)
 *   GET    /api/v1/data/:service                list: ?field=value ?price[gt]=10 ?tags[in]=a,b ?title[contains]=x
 *                                               &sort=-price &limit=50 &page=2 &fields=title,price &q=text
 *   GET    /api/v1/data/:service/count          how many match the same filters
 *   POST   /api/v1/data/:service                add one record, or a list of up to 500
 *   GET    /api/v1/data/:service/:id            one record
 *   PATCH  /api/v1/data/:service/:id            change some fields      PUT replaces it
 *   DELETE /api/v1/data/:service/:id            delete it
 *   GET    /api/v1/files  POST /api/v1/files  GET /api/v1/files/:id
 *   GET    /api/v1/projects  GET /api/v1/projects/:name/history
 */
import { Router, type NextFunction, type Request, type Response } from 'express';
import crypto from 'crypto';
import multer from 'multer';
import { db, newId, openFile, saveFile } from './db';
import { clientIp, hit } from './auth';
import { projectList } from './me';
import { history } from './meTrack';

export interface ApiKey { id: string; name: string; prefix: string; hash: string; scopes: Array<'read' | 'write'>; services?: string[]; createdAt: string; lastUsedAt?: string; uses?: number }
/** A collection of records and who may use it without a key. */
export interface Service { id: string; name: string; description: string; publicRead: boolean; publicCreate: boolean; required: string[]; createdAt: string; updatedAt: string }
const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

export async function createKey(name: string, scopes: Array<'read' | 'write'>, services: string[] = []) {
  const secret = 'kp_' + crypto.randomBytes(24).toString('hex');
  const key: ApiKey = { id: newId(), name: name.slice(0, 60) || 'Key', prefix: secret.slice(0, 10), hash: sha(secret), scopes: scopes.length ? scopes : ['read'], services: services.filter((x) => COL.test(x)), createdAt: new Date().toISOString(), uses: 0 };
  await db.put('me_api_keys', key);
  return { ...publicKey(key), secret };
}
export const publicKey = ({ hash, ...k }: ApiKey) => k;

const COL = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const MAX_DOC = 256 * 1024;
const MAX_PUBLIC_DOC = 16 * 1024;
const err = (status: number, message: string) => Object.assign(new Error(message), { status });

interface Ctx { owner: boolean; key?: ApiKey; scopes: string[]; services: string[] }
const ctxOf = (req: Request): Ctx => (req as any).ctx;

async function identify(req: Request, res: Response, next: NextFunction) {
  const user = (req as any).user;
  const raw = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '') || String(req.headers['x-api-key'] || '') || String(req.query.key || '');
  const wait = hit(`v1:${clientIp(req)}`, 600, 60_000);
  if (wait) { res.setHeader('Retry-After', String(wait)); return res.status(429).json({ error: `Too many requests. Try again in ${wait}s.` }); }
  if (user?.role === 'ADMIN' && !raw.startsWith('kp_')) { (req as any).ctx = { owner: true, scopes: ['read', 'write'], services: [] }; return next(); }
  if (!raw) { (req as any).ctx = { owner: false, scopes: [], services: [] }; return next(); }
  if (!raw.startsWith('kp_')) return res.status(401).json({ error: 'API keys start with kp_. Send it as: Authorization: Bearer kp_…' });
  const key = await db.findOne<ApiKey>('me_api_keys', { hash: sha(raw) });
  if (!key) return res.status(401).json({ error: 'That API key is not valid (it may have been revoked).' });
  (req as any).ctx = { owner: false, key, scopes: key.scopes, services: key.services || [] };
  if (!key.lastUsedAt || Date.now() - Date.parse(key.lastUsedAt) > 60_000) db.put('me_api_keys', { ...key, lastUsedAt: new Date().toISOString(), uses: (key.uses || 0) + 1 }).catch(() => {});
  next();
}
/** Needs a key (or the owner) with this permission, for everything except public services. */
const need = (scope: 'read' | 'write') => (req: Request, res: Response, next: NextFunction) => {
  const c = ctxOf(req);
  if (!c.owner && !c.key) return res.status(401).json({ error: 'Send your API key: Authorization: Bearer kp_…' });
  return c.scopes.includes(scope) ? next() : res.status(403).json({ error: `This key can't ${scope}. Create a key with “${scope}” on /me/api.` });
};

async function getService(name: string): Promise<Service | null> { return db.get<Service>('me_services', name); }
async function ensureService(name: string): Promise<Service> {
  const had = await getService(name);
  if (had) return had;
  const now = new Date().toISOString();
  const s: Service = { id: name, name, description: '', publicRead: false, publicCreate: false, required: [], createdAt: now, updatedAt: now };
  await db.put('me_services', s);
  return s;
}

/** May this request read / create / change records in this service? */
async function allowed(req: Request, col: string, action: 'read' | 'create' | 'change'): Promise<{ ok: true; svc: Service | null; anonymous: boolean } | { ok: false; status: number; error: string }> {
  if (!COL.test(col)) return { ok: false, status: 400, error: 'Service (collection) names use a–z, 0–9, - and _ (up to 40 characters).' };
  const c = ctxOf(req);
  const svc = await getService(col);
  if (c.owner) return { ok: true, svc, anonymous: false };
  if (c.key) {
    if (c.services.length && !c.services.includes(col)) return { ok: false, status: 403, error: `This key only works for: ${c.services.join(', ')}.` };
    const scope = action === 'read' ? 'read' : 'write';
    if (!c.scopes.includes(scope)) return { ok: false, status: 403, error: `This key can't ${scope}.` };
    return { ok: true, svc, anonymous: false };
  }
  if (action === 'read' && svc?.publicRead) return { ok: true, svc, anonymous: true };
  if (action === 'create' && svc?.publicCreate) {
    const wait = hit(`v1pub:${clientIp(req)}:${col}`, 30, 10 * 60_000);
    if (wait) return { ok: false, status: 429, error: `Too many submissions. Try again in ${wait}s.` };
    return { ok: true, svc, anonymous: true };
  }
  return { ok: false, status: 401, error: 'Send your API key: Authorization: Bearer kp_…' };
}

const record = (d: any) => ({ id: d.id, ...d.data, _createdAt: d.createdAt, _updatedAt: d.updatedAt });
function cleanBody(b: any, svc: Service | null, max = MAX_DOC) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw err(400, 'Each record must be a JSON object, like {"title": "Hello"}');
  const { id, _id, _createdAt, _updatedAt, ...data } = b;
  if (JSON.stringify(data).length > max) throw err(413, `Records can be at most ${Math.round(max / 1024)} KB`);
  const missing = (svc?.required || []).filter((f) => data[f] === undefined || data[f] === '' || data[f] === null);
  if (missing.length) throw err(400, `Missing required field${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}`);
  return data;
}
const textOf = (data: any) => JSON.stringify(data).toLowerCase().slice(0, 4000);

// ---- query string → database filter ----
//   ?done=false  ?price[gt]=10  ?tags[in]=a,b  ?title[contains]=milk  ?owner[exists]=true  ?status[ne]=sold
const RESERVED = new Set(['limit', 'skip', 'page', 'sort', 'q', 'fields', 'key']);
const typed = (v: string): unknown => (v === 'true' ? true : v === 'false' ? false : v === 'null' ? null : v !== '' && !isNaN(Number(v)) && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v);
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const fieldPath = (f: string) => (f === 'id' ? 'id' : f === '_createdAt' || f === 'createdAt' ? 'createdAt' : f === '_updatedAt' || f === 'updatedAt' ? 'updatedAt' : `data.${f}`);
function buildQuery(col: string, query: Record<string, any>) {
  const filter: Record<string, any> = { collection: col };
  for (const [raw, value] of Object.entries(query)) {
    const m = /^([A-Za-z_][\w.-]{0,60})(?:\[(eq|ne|gt|gte|lt|lte|in|contains|exists)\])?$/.exec(raw);
    if (!m || RESERVED.has(m[1])) continue;
    const vals = Array.isArray(value) ? value.map(String) : [String(value)];
    const path = fieldPath(m[1]);
    const op = m[2] || 'eq';
    const v = vals[0];
    const cond = filter[path] && typeof filter[path] === 'object' && !Array.isArray(filter[path]) ? filter[path] : {};
    if (op === 'eq') { filter[path] = { ...cond, $in: [...new Set([v, typed(v)])] }; continue; }
    if (op === 'in') { filter[path] = { ...cond, $in: v.split(',').flatMap((x) => [x, typed(x)]) }; continue; }
    if (op === 'contains') { filter[path] = { ...cond, $regex: esc(v) }; continue; }
    if (op === 'exists') { filter[path] = { ...cond, $exists: v !== 'false' }; continue; }
    filter[path] = { ...cond, [`$${op}`]: typed(v) };
  }
  if (query.q) filter.text = { $regex: esc(String(query.q).toLowerCase().slice(0, 100)) };
  const s = String(query.sort || '-_createdAt');
  const sort = { [fieldPath(s.replace(/^-/, ''))]: s.startsWith('-') ? -1 : 1 } as Record<string, 1 | -1>;
  const limit = Math.min(500, Math.max(1, Number(query.limit) || 50));
  const page = Math.max(1, Number(query.page) || 1);
  const skip = query.skip !== undefined ? Math.max(0, Number(query.skip) || 0) : (page - 1) * limit;
  const fields = String(query.fields || '').split(',').map((x) => x.trim()).filter(Boolean);
  return { filter, sort, limit, skip, page: Math.floor(skip / limit) + 1, fields };
}
const pick = (r: any, fields: string[]) => (fields.length ? Object.fromEntries(Object.entries(r).filter(([k]) => k === 'id' || fields.includes(k))) : r);

export const apiV1 = Router();
apiV1.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-API-Key');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Expose-Headers', 'X-Total-Count, Retry-After');
  if (req.method === 'OPTIONS') return res.status(204).end();
  next();
});

/** Anyone: is the API up? */
apiV1.get('/ping', (_req, res) => res.json({ ok: true, time: new Date().toISOString(), docs: '/me/api', sdk: '/api/v1/sdk.js' }));
/** Anyone: the JavaScript client. */
apiV1.get('/sdk.js', (_req, res) => { res.type('application/javascript').setHeader('Cache-Control', 'public, max-age=3600'); res.send(SDK); });

apiV1.use(identify);

apiV1.get('/', async (req, res) => {
  const c = ctxOf(req);
  if (!c.owner && !c.key) return res.status(401).json({ error: 'Send your API key: Authorization: Bearer kp_…' });
  res.json({ ok: true, key: c.key ? publicKey(c.key) : 'owner session', scopes: c.scopes, services: c.services.length ? c.services : 'all', docs: '/me/api' });
});

// ---- services (collections) ----
apiV1.get(['/services', '/data'], need('read'), async (req, res) => {
  const c = ctxOf(req);
  const [all, settings] = await Promise.all([db.find<any>('me_data', { limit: 500_000 }), db.list<Service>('me_services')]);
  const counts = new Map<string, number>();
  for (const d of all) counts.set(d.collection, (counts.get(d.collection) || 0) + 1);
  const names = new Set([...counts.keys(), ...settings.map((s) => s.id)]);
  const byId = new Map(settings.map((s) => [s.id, s]));
  res.json([...names].filter((n) => !c.services.length || c.services.includes(n)).sort().map((name) => {
    const s = byId.get(name);
    return { name, count: counts.get(name) || 0, description: s?.description || '', publicRead: !!s?.publicRead, publicCreate: !!s?.publicCreate, required: s?.required || [], endpoint: `/api/v1/data/${name}` };
  }));
});
apiV1.put('/services/:name', need('write'), async (req, res) => {
  const name = String(req.params.name);
  if (!COL.test(name)) return res.status(400).json({ error: 'Service names use a–z, 0–9, - and _' });
  const c = ctxOf(req);
  if (c.services.length && !c.services.includes(name)) return res.status(403).json({ error: 'This key cannot change that service.' });
  const s = await ensureService(name);
  const b = req.body || {};
  if (typeof b.description === 'string') s.description = b.description.slice(0, 300);
  // Only the owner can open a service to the public.
  if (c.owner && 'publicRead' in b) s.publicRead = Boolean(b.publicRead);
  if (c.owner && 'publicCreate' in b) s.publicCreate = Boolean(b.publicCreate);
  if (Array.isArray(b.required)) s.required = b.required.map(String).filter((x: string) => /^[A-Za-z_][\w-]{0,60}$/.test(x)).slice(0, 30);
  s.updatedAt = new Date().toISOString();
  await db.put('me_services', s);
  res.json(s);
});
apiV1.delete('/services/:name', async (req, res) => {
  if (!ctxOf(req).owner) return res.status(403).json({ error: 'Only the owner can delete a whole service (sign in on /me/api).' });
  const name = String(req.params.name);
  const removed = await db.removeWhere('me_data', { collection: name });
  await db.remove('me_services', name);
  res.json({ ok: true, removed });
});

// ---- records ----
apiV1.get('/data/:col', async (req, res) => {
  const col = String(req.params.col);
  const a = await allowed(req, col, 'read');
  if (!a.ok) return res.status(a.status).json({ error: a.error });
  const q = buildQuery(col, req.query as any);
  const [items, total] = await Promise.all([db.find<any>('me_data', { filter: q.filter, sort: q.sort, skip: q.skip, limit: q.limit }), db.count('me_data', q.filter)]);
  res.setHeader('X-Total-Count', String(total));
  res.json({ items: items.map((d) => pick(record(d), q.fields)), total, page: q.page, pages: Math.max(1, Math.ceil(total / q.limit)), limit: q.limit, skip: q.skip });
});
apiV1.get('/data/:col/count', async (req, res) => {
  const col = String(req.params.col);
  const a = await allowed(req, col, 'read');
  if (!a.ok) return res.status(a.status).json({ error: a.error });
  res.json({ count: await db.count('me_data', buildQuery(col, req.query as any).filter) });
});
apiV1.post('/data/:col', async (req, res) => {
  const col = String(req.params.col);
  const a = await allowed(req, col, 'create');
  if (!a.ok) return res.status(a.status).json({ error: a.error });
  const many = Array.isArray(req.body);
  const list = many ? req.body : [req.body];
  if (!list.length) return res.status(400).json({ error: 'Send a record, or a list of records' });
  if (list.length > (a.anonymous ? 1 : 500)) return res.status(400).json({ error: a.anonymous ? 'Send one record at a time' : 'At most 500 records at once' });
  const svc = a.svc || (await ensureService(col));
  const now = new Date().toISOString();
  const docs = list.map((b: any) => { const data = cleanBody(b, svc, a.anonymous ? MAX_PUBLIC_DOC : MAX_DOC); return { id: newId(), collection: col, data, text: textOf(data), createdAt: now, updatedAt: now, ...(a.anonymous ? { anonymous: true } : {}) }; });
  if (docs.length === 1) await db.put('me_data', docs[0]); else await db.putMany('me_data', docs);
  res.status(201).json(many ? { created: docs.length, items: docs.map(record) } : record(docs[0]));
});
async function one(req: Request) {
  const d = await db.get<any>('me_data', String(req.params.id));
  return d && d.collection === String(req.params.col) ? d : null;
}
apiV1.get('/data/:col/:id', async (req, res) => {
  const a = await allowed(req, String(req.params.col), 'read');
  if (!a.ok) return res.status(a.status).json({ error: a.error });
  const d = await one(req);
  return d ? res.json(record(d)) : res.status(404).json({ error: 'Record not found' });
});
for (const method of ['put', 'patch'] as const) {
  apiV1[method]('/data/:col/:id', async (req, res) => {
    const a = await allowed(req, String(req.params.col), 'change');
    if (!a.ok) return res.status(a.status).json({ error: a.error });
    const d = await one(req);
    if (!d) return res.status(404).json({ error: 'Record not found' });
    const body = cleanBody(method === 'put' ? req.body : { ...d.data, ...(req.body && typeof req.body === 'object' ? req.body : {}) }, a.svc);
    d.data = body;
    d.text = textOf(body);
    d.updatedAt = new Date().toISOString();
    await db.put('me_data', d);
    res.json(record(d));
  });
}
apiV1.delete('/data/:col/:id', async (req, res) => {
  const a = await allowed(req, String(req.params.col), 'change');
  if (!a.ok) return res.status(a.status).json({ error: a.error });
  const d = await one(req);
  if (!d) return res.status(404).json({ error: 'Record not found' });
  await db.remove('me_data', d.id);
  res.json({ ok: true, id: d.id });
});

// ---- files ----
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });
apiV1.get('/files', need('read'), async (_req, res) => {
  const files = await db.find<any>('me_files', { sort: { createdAt: -1 }, limit: 1000 });
  res.json(files.map(({ fileId, ...f }) => ({ ...f, download: `/api/v1/files/${f.id}` })));
});
apiV1.post('/files', need('write'), upload.single('file'), async (req, res) => {
  const file = req.file;
  if (!file) return res.status(400).json({ error: 'Send the file as multipart form field “file”' });
  const ext = (file.originalname.match(/\.[a-z0-9]{1,6}$/i)?.[0] || '').toLowerCase();
  const fileId = await saveFile(file.buffer, `drive-${newId()}${ext}`, file.mimetype || 'application/octet-stream');
  const doc = { id: newId(), fileId, name: file.originalname.slice(0, 200), size: file.size, type: file.mimetype || 'application/octet-stream', folder: String(req.body?.folder || 'API').slice(0, 40), public: req.body?.public === 'true', createdAt: new Date().toISOString() };
  await db.put('me_files', doc);
  const { fileId: _f, ...out } = doc;
  res.status(201).json({ ...out, download: `/api/v1/files/${doc.id}` });
});
apiV1.get('/files/:id', need('read'), async (req, res) => {
  const f = await db.get<any>('me_files', String(req.params.id));
  const stored = f && (await openFile(f.fileId));
  if (!f || !stored) return res.status(404).json({ error: 'File not found' });
  res.setHeader('Content-Type', f.type);
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`);
  res.setHeader('Content-Length', stored.size);
  stored.stream(0, stored.size - 1).on('error', () => res.end()).pipe(res);
});

// ---- projects ----
apiV1.get('/projects', need('read'), async (_req, res) => res.json(await projectList(true)));
apiV1.get('/projects/:name/history', need('read'), async (req, res) => res.json(await history(String(req.params.name))));

apiV1.use((err: any, _req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) return next(err);
  res.status(err.status || (err.type === 'entity.parse.failed' ? 400 : 500)).json({ error: err.type === 'entity.parse.failed' ? 'The body is not valid JSON' : err.message || 'Something went wrong' });
});

/**
 * The JavaScript client, served at /api/v1/sdk.js. Works with a <script> tag (window.KamoAPI),
 * as an ES module (import KamoAPI from '…/api/v1/sdk.js'), and in Node 18+ (copy the file).
 */
const SDK = String.raw`/* KamoAPI client: store, read, change and delete your data. Docs: /me/api */
(function (root) {
  function KamoAPI(opts) {
    if (!(this instanceof KamoAPI)) return new KamoAPI(opts);
    opts = typeof opts === 'string' ? { key: opts } : opts || {};
    var here = typeof location !== 'undefined' ? location.origin : '';
    this.url = String(opts.url || here).replace(/\/+$/, '') + '/api/v1';
    this.key = opts.key || '';
  }
  KamoAPI.prototype.request = function (method, path, body, isForm) {
    var headers = {};
    if (this.key) headers.Authorization = 'Bearer ' + this.key;
    if (body !== undefined && !isForm) headers['Content-Type'] = 'application/json';
    return fetch(this.url + path, { method: method, headers: headers, body: body === undefined ? undefined : isForm ? body : JSON.stringify(body) })
      .then(function (r) {
        return r.text().then(function (t) {
          var data; try { data = t ? JSON.parse(t) : null; } catch (e) { data = t; }
          if (!r.ok) { var e = new Error((data && data.error) || r.statusText); e.status = r.status; throw e; }
          return data;
        });
      });
  };
  function qs(o) {
    var out = [];
    o = o || {};
    var where = o.where || {};
    Object.keys(where).forEach(function (f) {
      var v = where[f];
      if (v && typeof v === 'object' && !Array.isArray(v)) Object.keys(v).forEach(function (op) { out.push(encodeURIComponent(f + '[' + op + ']') + '=' + encodeURIComponent(Array.isArray(v[op]) ? v[op].join(',') : v[op])); });
      else if (Array.isArray(v)) out.push(encodeURIComponent(f + '[in]') + '=' + encodeURIComponent(v.join(',')));
      else out.push(encodeURIComponent(f) + '=' + encodeURIComponent(v));
    });
    ['limit', 'page', 'skip', 'sort', 'q'].forEach(function (k) { if (o[k] !== undefined) out.push(k + '=' + encodeURIComponent(o[k])); });
    if (o.fields) out.push('fields=' + encodeURIComponent([].concat(o.fields).join(',')));
    return out.length ? '?' + out.join('&') : '';
  }
  function Collection(api, name) { this.api = api; this.name = name; this.base = '/data/' + encodeURIComponent(name); }
  Collection.prototype.list = function (o) { return this.api.request('GET', this.base + qs(o)); };
  Collection.prototype.all = function (o) {
    var self = this, out = [], page = 1;
    function next() { return self.list(Object.assign({}, o, { limit: 500, page: page })).then(function (r) { out = out.concat(r.items); if (page++ < r.pages) return next(); return out; }); }
    return next();
  };
  Collection.prototype.find = function (where, o) { return this.list(Object.assign({}, o, { where: where })).then(function (r) { return r.items; }); };
  Collection.prototype.findOne = function (where) { return this.list({ where: where, limit: 1 }).then(function (r) { return r.items[0] || null; }); };
  Collection.prototype.count = function (where) { return this.api.request('GET', this.base + '/count' + qs({ where: where })).then(function (r) { return r.count; }); };
  Collection.prototype.get = function (id) { return this.api.request('GET', this.base + '/' + encodeURIComponent(id)); };
  Collection.prototype.create = function (record) { return this.api.request('POST', this.base, record); };
  Collection.prototype.createMany = function (records) { return this.api.request('POST', this.base, records).then(function (r) { return r.items; }); };
  Collection.prototype.update = function (id, changes) { return this.api.request('PATCH', this.base + '/' + encodeURIComponent(id), changes); };
  Collection.prototype.replace = function (id, record) { return this.api.request('PUT', this.base + '/' + encodeURIComponent(id), record); };
  Collection.prototype.remove = function (id) { return this.api.request('DELETE', this.base + '/' + encodeURIComponent(id)); };
  Collection.prototype.settings = function (s) { return this.api.request('PUT', '/services/' + encodeURIComponent(this.name), s); };
  KamoAPI.prototype.collection = function (name) { return new Collection(this, name); };
  KamoAPI.prototype.services = function () { return this.request('GET', '/services'); };
  KamoAPI.prototype.ping = function () { return this.request('GET', '/ping'); };
  KamoAPI.prototype.me = function () { return this.request('GET', '/'); };
  KamoAPI.prototype.files = function () {
    var api = this;
    return {
      list: function () { return api.request('GET', '/files'); },
      upload: function (file, o) { var fd = new FormData(); fd.append('file', file, (o && o.name) || file.name); if (o && o.folder) fd.append('folder', o.folder); if (o && o.public) fd.append('public', 'true'); return api.request('POST', '/files', fd, true); },
      download: function (id) { return fetch(api.url + '/files/' + encodeURIComponent(id), { headers: api.key ? { Authorization: 'Bearer ' + api.key } : {} }).then(function (r) { if (!r.ok) throw new Error('Download failed'); return r.blob(); }); },
    };
  };
  KamoAPI.prototype.projects = function () { return this.request('GET', '/projects'); };
  KamoAPI.prototype.projectHistory = function (name) { return this.request('GET', '/projects/' + encodeURIComponent(name) + '/history'); };
  if (typeof module === 'object' && module.exports) module.exports = KamoAPI;
  root.KamoAPI = KamoAPI;
})(typeof globalThis !== 'undefined' ? globalThis : this);
export default globalThis.KamoAPI;
`;
