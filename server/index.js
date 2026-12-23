import express from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { openDb } from './db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
const MAX_UPLOAD_MB = Number(process.env.MAX_UPLOAD_MB || 1024);
const SESSION_DAYS = 30;

const DIRS = {
  files: path.join(DATA_DIR, 'files'),
  icons: path.join(DATA_DIR, 'icons'),
  tmp: path.join(DATA_DIR, 'tmp'),
};
for (const d of Object.values(DIRS)) fs.mkdirSync(d, { recursive: true });

const db = openDb(DATA_DIR);
const scrypt = promisify(crypto.scrypt);

export const CATEGORIES = ['생산성', '유틸리티', '개발 도구', '게임', '교육', '멀티미디어', '커뮤니케이션', '비즈니스', '기타'];
const PLATFORM_EXT = {
  windows: ['.exe', '.msi', '.msix', '.zip', '.7z'],
  android: ['.apk'],
};
const ICON_EXT = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' };

// ---------- helpers ----------
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const now = () => Date.now();
const str = (v, max) => String(v ?? '').trim().slice(0, max);

async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(pw, salt, 64);
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
}
async function verifyPassword(pw, stored) {
  const [, saltHex, keyHex] = stored.split('$');
  const key = await scrypt(pw, Buffer.from(saltHex, 'hex'), 64);
  return crypto.timingSafeEqual(key, Buffer.from(keyHex, 'hex'));
}

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function setSessionCookie(req, res, token, maxAgeSec) {
  const secure = req.secure ? '; Secure' : '';
  res.setHeader('Set-Cookie', `sid=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure}`);
}

function makeSlug(name) {
  let base = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  if (base.length < 2) base = 'app-' + crypto.randomBytes(3).toString('hex');
  let slug = base;
  for (let n = 2; db.prepare('SELECT 1 FROM apps WHERE slug = ?').get(slug); n++) slug = `${base}-${n}`;
  return slug;
}

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file).on('data', (c) => h.update(c)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
  });
}
const rmQuiet = (p) => p && fsp.rm(p, { force: true }).catch(() => {});

function appRow(a) {
  return {
    slug: a.slug, name: a.name, summary: a.summary, description: a.description,
    category: a.category, website: a.website,
    icon: a.icon_file ? `/icons/${a.icon_file}` : null,
    owner: a.owner_name, created_at: a.created_at, updated_at: a.updated_at,
    platforms: a.platforms ? a.platforms.split(',') : [],
    downloads: a.downloads ?? 0,
  };
}
function releaseRow(r) {
  return {
    id: r.id, platform: r.platform, version: r.version, notes: r.notes,
    file_name: r.file_name, size: r.size, sha256: r.sha256,
    downloads: r.downloads, created_at: r.created_at, url: `/dl/${r.id}`,
  };
}

const APP_SELECT = `
  SELECT a.*, u.username AS owner_name,
    (SELECT group_concat(DISTINCT platform) FROM releases r WHERE r.app_id = a.id) AS platforms,
    (SELECT COALESCE(SUM(downloads),0) FROM releases r WHERE r.app_id = a.id) AS downloads
  FROM apps a JOIN users u ON u.id = a.owner_id`;

function getOwnedApp(req, slug) {
  const app = db.prepare('SELECT * FROM apps WHERE slug = ?').get(slug);
  if (!app) throw new HttpError(404, '앱을 찾을 수 없습니다.');
  if (!canManage(req, app)) throw new HttpError(403, '이 앱을 관리할 권한이 없습니다.');
  return app;
}
const canManage = (req, app) => Boolean(req.user && (req.user.isAdmin || app.owner_id === req.user.id));

// 간단한 로그인 시도 제한 (IP 기준, 15분에 20회)
const attempts = new Map();
function rateLimit(req) {
  const key = req.ip;
  const t = now();
  const list = (attempts.get(key) || []).filter((x) => t - x < 15 * 60 * 1000);
  if (list.length >= 20) throw new HttpError(429, '시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.');
  list.push(t);
  attempts.set(key, list);
}

// ---------- app ----------
const app = express();
// nginx → docker 브리지(172.16/12) 경유. 컨테이너 포트는 127.0.0.1 에만 열려 있어 nginx 외에는 접근 불가.
app.set('trust proxy', 'loopback, uniquelocal');
app.disable('x-powered-by');

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  next();
});

// 인증: API 토큰(Authorization: Bearer st_...) 또는 세션 쿠키
const toUser = (row) => ({ id: row.id, username: row.username, email: row.email, isAdmin: Boolean(row.is_admin) });
app.use((req, _res, next) => {
  req.user = null;
  const auth = req.get('Authorization') || '';
  const bearer = auth.match(/^Bearer\s+(st_[A-Za-z0-9_-]{20,100})$/);
  if (bearer) {
    const hash = crypto.createHash('sha256').update(bearer[1]).digest('hex');
    const row = db.prepare(`SELECT u.* FROM api_tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = ?`).get(hash);
    if (!row) return next(new HttpError(401, 'API 토큰이 올바르지 않습니다.'));
    db.prepare('UPDATE api_tokens SET last_used_at = ? WHERE token_hash = ?').run(now(), hash);
    req.user = toUser(row);
    req.viaToken = true;
    return next();
  }
  const token = parseCookies(req.headers.cookie).sid;
  if (token && /^[a-f0-9]{64}$/.test(token)) {
    const row = db.prepare(`SELECT u.*, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?`).get(token);
    if (row && row.expires_at > now()) { req.user = toUser(row); req.sid = token; }
  }
  next();
});

// CSRF 방어: 쿠키 인증의 상태 변경 API 는 커스텀 헤더 필수 (교차 출처에서는 preflight 없이 보낼 수 없음).
// Bearer 토큰은 브라우저가 자동으로 붙이지 않으므로 CSRF 대상이 아님.
app.use('/api', (req, _res, next) => {
  if (!req.viaToken && !['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.get('X-Requested-With') !== 'storeweb') {
    return next(new HttpError(403, '잘못된 요청입니다.'));
  }
  next();
});
app.use('/api', express.json({ limit: '100kb' }));

const requireAuth = (req, _res, next) => (req.user ? next() : next(new HttpError(401, '로그인이 필요합니다.')));
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// 업로드
const upload = multer({
  dest: DIRS.tmp,
  limits: { fileSize: MAX_UPLOAD_MB * 1024 * 1024, files: 1, fields: 20 },
});

// ----- 인증 -----
app.post('/api/auth/register', wrap(async (req, res) => {
  rateLimit(req);
  const username = str(req.body.username, 32);
  const email = str(req.body.email, 120);
  const password = String(req.body.password ?? '');
  if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(username)) throw new HttpError(400, '아이디는 영문/숫자/._- 3~32자로 입력해 주세요.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, '올바른 이메일을 입력해 주세요.');
  if (password.length < 8 || password.length > 200) throw new HttpError(400, '비밀번호는 8자 이상이어야 합니다.');
  if (db.prepare('SELECT 1 FROM users WHERE username = ? OR email = ?').get(username, email)) {
    throw new HttpError(409, '이미 사용 중인 아이디 또는 이메일입니다.');
  }
  const hash = await hashPassword(password);
  const { lastInsertRowid } = db.prepare('INSERT INTO users (username, email, password_hash, created_at) VALUES (?, ?, ?, ?)').run(username, email, hash, now());
  startSession(req, res, Number(lastInsertRowid));
  res.json({ user: { username, email } });
}));

app.post('/api/auth/login', wrap(async (req, res) => {
  rateLimit(req);
  const login = str(req.body.login, 120);
  const password = String(req.body.password ?? '');
  const user = db.prepare('SELECT * FROM users WHERE username = ? OR email = ?').get(login, login);
  if (!user || !(await verifyPassword(password, user.password_hash))) throw new HttpError(401, '아이디 또는 비밀번호가 올바르지 않습니다.');
  startSession(req, res, user.id);
  res.json({ user: { username: user.username, email: user.email } });
}));

function startSession(req, res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(token, userId, now() + SESSION_DAYS * 86400000);
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now());
  setSessionCookie(req, res, token, SESSION_DAYS * 86400);
}

app.post('/api/auth/logout', (req, res) => {
  if (req.sid) db.prepare('DELETE FROM sessions WHERE token = ?').run(req.sid);
  setSessionCookie(req, res, '', 0);
  res.json({ ok: true });
});

app.get('/api/me', (req, res) => res.json({ user: req.user ? { username: req.user.username, email: req.user.email, isAdmin: req.user.isAdmin } : null }));

app.get('/api/meta', (_req, res) => res.json({ categories: CATEGORIES, extensions: PLATFORM_EXT, maxUploadMb: MAX_UPLOAD_MB }));

// ----- 앱 조회 -----
app.get('/api/apps', (req, res) => {
  const where = ['EXISTS (SELECT 1 FROM releases r WHERE r.app_id = a.id)'];
  const params = [];
  const q = str(req.query.q, 100);
  if (q) { where.push('(a.name LIKE ? OR a.summary LIKE ?)'); params.push(`%${q}%`, `%${q}%`); }
  const platform = req.query.platform;
  if (platform === 'windows' || platform === 'android') {
    where.push('EXISTS (SELECT 1 FROM releases r WHERE r.app_id = a.id AND r.platform = ?)'); params.push(platform);
  }
  const category = str(req.query.category, 40);
  if (category && CATEGORIES.includes(category)) { where.push('a.category = ?'); params.push(category); }
  const order = req.query.sort === 'popular' ? 'downloads DESC' : 'a.updated_at DESC';
  const rows = db.prepare(`${APP_SELECT} WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT 200`).all(...params);
  res.json({ apps: rows.map(appRow) });
});

app.get('/api/apps/:slug', (req, res, next) => {
  const a = db.prepare(`${APP_SELECT} WHERE a.slug = ?`).get(req.params.slug);
  if (!a) return next(new HttpError(404, '앱을 찾을 수 없습니다.'));
  const releases = db.prepare('SELECT * FROM releases WHERE app_id = ? ORDER BY created_at DESC').all(a.id);
  res.json({ app: appRow(a), releases: releases.map(releaseRow), isOwner: canManage(req, a) });
});

// 내 앱 목록 (관리자는 ?all=1 로 전체 앱)
app.get('/api/my/apps', requireAuth, (req, res) => {
  const all = req.user.isAdmin && req.query.all === '1';
  const rows = all
    ? db.prepare(`${APP_SELECT} ORDER BY a.updated_at DESC`).all()
    : db.prepare(`${APP_SELECT} WHERE a.owner_id = ? ORDER BY a.updated_at DESC`).all(req.user.id);
  res.json({ apps: rows.map(appRow) });
});

// ----- 앱 등록/수정/삭제 -----
async function saveIcon(file) {
  if (!file) return null;
  const ext = ICON_EXT[file.mimetype];
  if (!ext) { await rmQuiet(file.path); throw new HttpError(400, '아이콘은 PNG, JPG, WEBP 이미지만 가능합니다.'); }
  if (file.size > 2 * 1024 * 1024) { await rmQuiet(file.path); throw new HttpError(400, '아이콘은 2MB 이하여야 합니다.'); }
  const name = crypto.randomBytes(12).toString('hex') + ext;
  await fsp.rename(file.path, path.join(DIRS.icons, name));
  return name;
}

function readAppFields(body) {
  const f = {
    name: str(body.name, 60),
    summary: str(body.summary, 140),
    description: str(body.description, 10000),
    category: CATEGORIES.includes(body.category) ? body.category : '기타',
    website: str(body.website, 300),
  };
  if (!f.name) throw new HttpError(400, '앱 이름을 입력해 주세요.');
  if (f.website && !/^https?:\/\//i.test(f.website)) throw new HttpError(400, '웹사이트 주소는 http:// 또는 https:// 로 시작해야 합니다.');
  return f;
}

app.post('/api/apps', requireAuth, upload.single('icon'), wrap(async (req, res) => {
  let f;
  try { f = readAppFields(req.body); } catch (e) { await rmQuiet(req.file?.path); throw e; }
  const icon = await saveIcon(req.file);
  const slug = makeSlug(f.name);
  const t = now();
  db.prepare(`INSERT INTO apps (owner_id, slug, name, summary, description, category, website, icon_file, created_at, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(req.user.id, slug, f.name, f.summary, f.description, f.category, f.website, icon, t, t);
  res.json({ slug });
}));

app.put('/api/apps/:slug', requireAuth, upload.single('icon'), wrap(async (req, res) => {
  let a, f;
  try { a = getOwnedApp(req, req.params.slug); f = readAppFields(req.body); } catch (e) { await rmQuiet(req.file?.path); throw e; }
  const icon = await saveIcon(req.file);
  db.prepare(`UPDATE apps SET name=?, summary=?, description=?, category=?, website=?, icon_file=COALESCE(?, icon_file), updated_at=? WHERE id=?`)
    .run(f.name, f.summary, f.description, f.category, f.website, icon, now(), a.id);
  if (icon && a.icon_file) await rmQuiet(path.join(DIRS.icons, a.icon_file));
  res.json({ slug: a.slug });
}));

app.delete('/api/apps/:slug', requireAuth, wrap(async (req, res) => {
  const a = getOwnedApp(req, req.params.slug);
  const files = db.prepare('SELECT stored_name FROM releases WHERE app_id = ?').all(a.id);
  db.prepare('DELETE FROM apps WHERE id = ?').run(a.id);
  await Promise.all(files.map((r) => rmQuiet(path.join(DIRS.files, r.stored_name))));
  if (a.icon_file) await rmQuiet(path.join(DIRS.icons, a.icon_file));
  res.json({ ok: true });
}));

// ----- 배포 파일 업로드/삭제 -----
app.post('/api/apps/:slug/releases', requireAuth, upload.single('file'), wrap(async (req, res) => {
  const file = req.file;
  try {
    const a = getOwnedApp(req, req.params.slug);
    if (!file) throw new HttpError(400, '배포 파일을 선택해 주세요.');
    const platform = req.body.platform;
    if (!PLATFORM_EXT[platform]) throw new HttpError(400, '플랫폼을 선택해 주세요.');
    const originalName = Buffer.from(file.originalname, 'latin1').toString('utf8').replace(/[\\/\r\n"]/g, '_').slice(0, 200);
    const ext = path.extname(originalName).toLowerCase();
    if (!PLATFORM_EXT[platform].includes(ext)) {
      throw new HttpError(400, `${platform === 'windows' ? 'PC(Windows)' : 'Android'} 배포 파일은 ${PLATFORM_EXT[platform].join(', ')} 형식만 가능합니다.`);
    }
    const version = str(req.body.version, 40);
    if (!version) throw new HttpError(400, '버전을 입력해 주세요.');
    if (db.prepare('SELECT 1 FROM releases WHERE app_id = ? AND platform = ? AND version = ?').get(a.id, platform, version)) {
      throw new HttpError(409, `이미 같은 플랫폼에 v${version} 이 올라와 있습니다. 버전을 올리거나 기존 파일을 삭제해 주세요.`);
    }
    const notes = str(req.body.notes, 5000);
    const sha256 = await sha256File(file.path);
    const stored = crypto.randomBytes(16).toString('hex') + ext;
    await fsp.rename(file.path, path.join(DIRS.files, stored));
    const t = now();
    db.prepare(`INSERT INTO releases (app_id, platform, version, notes, file_name, stored_name, size, sha256, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(a.id, platform, version, notes, originalName, stored, file.size, sha256, t);
    db.prepare('UPDATE apps SET updated_at = ? WHERE id = ?').run(t, a.id);
    res.json({ ok: true });
  } catch (e) {
    await rmQuiet(file?.path);
    throw e;
  }
}));

app.delete('/api/releases/:id', requireAuth, wrap(async (req, res) => {
  const r = db.prepare('SELECT r.*, a.owner_id FROM releases r JOIN apps a ON a.id = r.app_id WHERE r.id = ?').get(Number(req.params.id));
  if (!r) throw new HttpError(404, '배포 파일을 찾을 수 없습니다.');
  if (!canManage(req, r)) throw new HttpError(403, '권한이 없습니다.');
  db.prepare('DELETE FROM releases WHERE id = ?').run(r.id);
  await rmQuiet(path.join(DIRS.files, r.stored_name));
  res.json({ ok: true });
}));

// ----- 다운로드 -----
app.get('/dl/:id', (req, res, next) => {
  const r = db.prepare('SELECT * FROM releases WHERE id = ?').get(Number(req.params.id));
  if (!r) return next(new HttpError(404, '파일을 찾을 수 없습니다.'));
  db.prepare('UPDATE releases SET downloads = downloads + 1 WHERE id = ?').run(r.id);
  const type = r.platform === 'android' ? 'application/vnd.android.package-archive' : 'application/octet-stream';
  res.setHeader('Content-Type', type);
  res.download(path.join(DIRS.files, r.stored_name), r.file_name, { headers: { 'Content-Type': type } }, (err) => {
    if (err && !res.headersSent) next(new HttpError(404, '파일을 찾을 수 없습니다.'));
  });
});

app.use('/icons', express.static(DIRS.icons, { maxAge: '30d', immutable: true, fallthrough: false }));
app.use(express.static(path.join(__dirname, '..', 'public'), { index: 'index.html' }));
app.get(/^\/(?!api\/|dl\/|icons\/).*/, (_req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'index.html')));

// 에러 처리
app.use((err, req, res, _next) => {
  let status = err.status || 500;
  let message = err.message;
  if (err instanceof multer.MulterError) {
    status = 400;
    message = err.code === 'LIMIT_FILE_SIZE' ? `파일 크기는 ${MAX_UPLOAD_MB}MB 를 넘을 수 없습니다.` : '업로드 요청이 올바르지 않습니다.';
  }
  if (status >= 500) { console.error(err); message = '서버 오류가 발생했습니다.'; }
  if (req.path.startsWith('/api/')) res.status(status).json({ error: message });
  else res.status(status).type('text/plain; charset=utf-8').send(message);
});

// 남은 임시 파일 정리
for (const f of fs.readdirSync(DIRS.tmp)) fs.rmSync(path.join(DIRS.tmp, f), { force: true });

app.listen(PORT, () => console.log(`storeweb listening on :${PORT} (data: ${DATA_DIR})`));
