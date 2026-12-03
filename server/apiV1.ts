/**
 * Your own API, at /api/v1. Data lives in MongoDB (the site's database).
 *
 *   Authorization: Bearer kp_…   (create keys on /me/api; a key is shown once and stored only as a hash)
 *
 *   GET    /api/v1                         what this key can do
 *   GET    /api/v1/data                    your collections and how many records each has
 *   GET    /api/v1/data/:collection        records (?limit=50&skip=0&q=text&sort=-createdAt)
 *   POST   /api/v1/data/:collection        add a record (any JSON object)
 *   GET    /api/v1/data/:collection/:id    one record
 *   PUT    /api/v1/data/:collection/:id    replace a record
 *   PATCH  /api/v1/data/:collection/:id    change some fields
 *   DELETE /api/v1/data/:collection/:id    delete a record
 *   GET    /api/v1/files                   drive files;  POST /api/v1/files (multipart "file", "folder", "public")
 *   GET    /api/v1/files/:id               download a file
 *   GET    /api/v1/projects                your GitHub projects with stats
 *   GET    /api/v1/projects/:name/history  snapshots and change log
 */
import { Router, type NextFunction, type Request, type Response } from 'express';
import crypto from 'crypto';
import multer from 'multer';
import { db, newId, openFile, saveFile } from './db';
import { clientIp, hit } from './auth';
import { projectList } from './me';
import { history } from './meTrack';

export interface ApiKey { id: string; name: string; prefix: string; hash: string; scopes: Array<'read' | 'write'>; createdAt: string; lastUsedAt?: string; uses?: number }
const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

export async function createKey(name: string, scopes: Array<'read' | 'write'>) {
  const secret = 'kp_' + crypto.randomBytes(24).toString('hex');
  const key: ApiKey = { id: newId(), name: name.slice(0, 60) || 'Key', prefix: secret.slice(0, 10), hash: sha(secret), scopes: scopes.length ? scopes : ['read'], createdAt: new Date().toISOString(), uses: 0 };
  await db.put('me_api_keys', key);
  return { ...publicKey(key), secret };
}
export const publicKey = ({ hash, ...k }: ApiKey) => k;

const COL = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const MAX_DOC = 256 * 1024;

async function auth(req: Request, res: Response, next: NextFunction) {
  const user = (req as any).user;
  if (user?.role === 'ADMIN') { (req as any).scopes = ['read', 'write']; return next(); }
  const raw = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '') || String(req.headers['x-api-key'] || '');
  if (!raw.startsWith('kp_')) return res.status(401).json({ error: 'Send your API key: Authorization: Bearer kp_…' });
  const wait = hit(`v1:${clientIp(req)}`, 600, 60_000);
  if (wait) { res.setHeader('Retry-After', String(wait)); return res.status(429).json({ error: `Too many requests. Try again in ${wait}s.` }); }
  const key = await db.findOne<ApiKey>('me_api_keys', { hash: sha(raw) });
  if (!key) return res.status(401).json({ error: 'That API key is not valid (it may have been revoked).' });
  (req as any).scopes = key.scopes;
  (req as any).apiKey = key;
  if (!key.lastUsedAt || Date.now() - Date.parse(key.lastUsedAt) > 60_000) db.put('me_api_keys', { ...key, lastUsedAt: new Date().toISOString(), uses: (key.uses || 0) + 1 }).catch(() => {});
  next();
}
const need = (scope: 'read' | 'write') => (req: Request, res: Response, next: NextFunction) =>
  ((req as any).scopes || []).includes(scope) ? next() : res.status(403).json({ error: `This key can't ${scope}. Create a key with “${scope}” on /me/api.` });

const record = (d: any) => ({ id: d.id, ...d.data, _createdAt: d.createdAt, _updatedAt: d.updatedAt });
const cleanBody = (b: any) => {
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw Object.assign(new Error('Send a JSON object'), { status: 400 });
  const { id, _id, _createdAt, _updatedAt, ...data } = b;
  if (JSON.stringify(data).length > MAX_DOC) throw Object.assign(new Error('Records can be at most 256 KB'), { status: 413 });
  return data;
};

export const apiV1 = Router();
apiV1.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-API-Key');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).end();
  next();
});
apiV1.use(auth);

apiV1.get('/', (req, res) => res.json({ ok: true, key: (req as any).apiKey ? publicKey((req as any).apiKey) : 'owner session', scopes: (req as any).scopes, docs: '/me/api' }));

// ---- data ----
apiV1.get('/data', need('read'), async (_req, res) => {
  const all = await db.find<any>('me_data', { limit: 200_000 });
  const counts = new Map<string, number>();
  for (const d of all) counts.set(d.collection, (counts.get(d.collection) || 0) + 1);
  res.json([...counts.entries()].sort().map(([name, count]) => ({ name, count })));
});
apiV1.get('/data/:col', need('read'), async (req, res) => {
  const col = String(req.params.col);
  if (!COL.test(col)) return res.status(400).json({ error: 'Collection names use a–z, 0–9, - and _' });
  const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 50));
  const skip = Math.max(0, Number(req.query.skip) || 0);
  const sortRaw = String(req.query.sort || '-createdAt');
  const sort = { [sortRaw.replace(/^-/, '') === 'updatedAt' ? 'updatedAt' : 'createdAt']: sortRaw.startsWith('-') ? -1 : 1 } as Record<string, 1 | -1>;
  const q = String(req.query.q || '').toLowerCase().slice(0, 100);
  const filter = { collection: col, ...(q ? { text: { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') } } : {}) };
  const [items, total] = await Promise.all([db.find<any>('me_data', { filter, sort, skip, limit }), db.count('me_data', filter)]);
  res.json({ items: items.map(record), total, limit, skip });
});
apiV1.post('/data/:col', need('write'), async (req, res) => {
  const col = String(req.params.col);
  if (!COL.test(col)) return res.status(400).json({ error: 'Collection names use a–z, 0–9, - and _' });
  const data = cleanBody(req.body);
  const now = new Date().toISOString();
  const doc = { id: newId(), collection: col, data, text: JSON.stringify(data).toLowerCase().slice(0, 4000), createdAt: now, updatedAt: now };
  await db.put('me_data', doc);
  res.status(201).json(record(doc));
});
const one = async (req: Request) => {
  const d = await db.get<any>('me_data', String(req.params.id));
  return d && d.collection === String(req.params.col) ? d : null;
};
apiV1.get('/data/:col/:id', need('read'), async (req, res) => {
  const d = await one(req);
  return d ? res.json(record(d)) : res.status(404).json({ error: 'Record not found' });
});
for (const method of ['put', 'patch'] as const) {
  apiV1[method]('/data/:col/:id', need('write'), async (req, res) => {
    const d = await one(req);
    if (!d) return res.status(404).json({ error: 'Record not found' });
    const body = cleanBody(req.body);
    d.data = method === 'put' ? body : { ...d.data, ...body };
    d.text = JSON.stringify(d.data).toLowerCase().slice(0, 4000);
    d.updatedAt = new Date().toISOString();
    await db.put('me_data', d);
    res.json(record(d));
  });
}
apiV1.delete('/data/:col/:id', need('write'), async (req, res) => {
  const d = await one(req);
  if (!d) return res.status(404).json({ error: 'Record not found' });
  await db.remove('me_data', d.id);
  res.json({ ok: true });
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
