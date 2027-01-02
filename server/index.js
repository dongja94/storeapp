import express from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { openDb } from './db.js';
import * as sso from './sso.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
const MAX_UPLOAD_MB = Number(process.env.MAX_UPLOAD_MB || 4096);
const SESSION_DAYS = 30;
// Begent SSO (sso.begentgroup.com). 비밀 값은 서버의 /opt/storeweb/.env 에만 둔다.
const PUBLIC_URL = (process.env.PUBLIC_URL || 'https://store.begentgroup.com').replace(/\/$/, '');
const SSO_REDIRECT = `${PUBLIC_URL}/auth/sso/callback`;   // SSO 에 등록한 값과 정확히 같아야 한다
const SSO_ENABLED = Boolean(process.env.SSO_CLIENT_ID);

const DIRS = {
  files: path.join(DATA_DIR, 'files'),
  icons: path.join(DATA_DIR, 'icons'),
  tmp: path.join(DATA_DIR, 'tmp'),
};
for (const d of Object.values(DIRS)) fs.mkdirSync(d, { recursive: true });

const db = openDb(DATA_DIR);
const scrypt = promisify(crypto.scrypt);

// 항목 종류별 카테고리와 허용 플랫폼
const KINDS = {
  app:   { label: '앱',     platforms: ['windows', 'android', 'web'],
           categories: ['생산성', '유틸리티', '개발 도구', '게임', '교육', '멀티미디어', '커뮤니케이션', '비즈니스', '기타'] },
  ebook: { label: '전자책', platforms: ['ebook'],
           categories: ['소설', '에세이', '인문·사회', '경제·경영', '자기계발', 'IT·컴퓨터', '과학', '학습·교재', '만화', '어린이', '기타'] },
  music: { label: '음악',   platforms: ['music'],
           categories: ['K-POP', '발라드', '팝', '록·인디', '힙합·R&B', '일렉트로닉', '재즈', '클래식', 'OST', '뉴에이지', '기타'] },
  video: { label: '동영상', platforms: ['video'],
           categories: ['강의·교육', '튜토리얼', '다큐멘터리', '영화·단편', '애니메이션', '뮤직비디오', '브이로그', '게임', '기타'] },
};
// 파일 확장자 → 다운로드/재생 시 Content-Type
const PLATFORM_EXT = {
  windows: { '.exe': 'application/octet-stream', '.msi': 'application/octet-stream', '.msix': 'application/octet-stream',
             '.zip': 'application/zip', '.7z': 'application/x-7z-compressed' },
  android: { '.apk': 'application/vnd.android.package-archive' },
  web: {},
  ebook:   { '.epub': 'application/epub+zip', '.pdf': 'application/pdf', '.mobi': 'application/x-mobipocket-ebook',
             '.azw3': 'application/vnd.amazon.ebook', '.cbz': 'application/vnd.comicbook+zip', '.txt': 'text/plain; charset=utf-8' },
  music:   { '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.flac': 'audio/flac', '.ogg': 'audio/ogg',
             '.opus': 'audio/ogg', '.wav': 'audio/wav' },
  video:   { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska' },
};
// 브라우저 안에서 바로 열 수 있는 형식 (재생/읽기)
const INLINE_EXT = new Set(['.pdf', '.txt', '.mp3', '.m4a', '.aac', '.flac', '.ogg', '.opus', '.wav', '.mp4', '.m4v', '.webm', '.mov']);
// "01 - 제목.mp3", "1. 제목.mp4" → "제목" (번호는 목록 순서로 표시)
const defaultTitle = (fileName) => {
  const base = path.basename(fileName, path.extname(fileName));
  return base.replace(/^\s*\d{1,3}\s*[.\-_)]\s*/, '').trim() || base;
};
// 관리자 승인 후 공개되는 콘텐츠 (앱·웹앱은 바로 공개)
const REVIEWED_PLATFORMS = new Set(['ebook', 'music', 'video']);
const RIGHTS_MSG = '저작권 확인이 필요합니다. 직접 만들었거나 배포 권한이 있는 콘텐츠인지 확인해 주세요.';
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
  // SSO 로 만든 사용자('!sso')는 로컬 비밀번호가 없다
  if (!String(stored).startsWith('scrypt$')) return false;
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
function addCookie(req, res, name, value, { path: cookiePath = '/', maxAge }) {
  const secure = req.secure ? '; Secure' : '';
  res.append('Set-Cookie', `${name}=${value}; Path=${cookiePath}; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`);
}
function setSessionCookie(req, res, token, maxAgeSec) {
  addCookie(req, res, 'sid', token, { maxAge: maxAgeSec });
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
    slug: a.slug, kind: a.kind, name: a.name, creator: a.creator, summary: a.summary, description: a.description,
    category: a.category, website: a.website,
    icon: a.icon_file ? `/icons/${a.icon_file}` : null,
    owner: a.owner_name, created_at: a.created_at, updated_at: a.updated_at,
    platforms: a.platforms ? a.platforms.split(',') : [],
    downloads: a.downloads ?? 0,
  };
}
const appRowWithReview = (a) => ({ ...appRow(a), pending: a.pending_count ?? 0, rejected: a.rejected_count ?? 0 });
function releaseRow(r, withReview = false) {
  const row = releaseBase(r);
  if (withReview) Object.assign(row, { status: r.status, review_note: r.review_note, reviewed_at: r.reviewed_at });
  return row;
}
function releaseBase(r) {
  if (r.platform === 'web') {
    return {
      id: r.id, platform: 'web', version: r.version, title: r.title, notes: r.notes,
      link: r.external_url, downloads: r.downloads, created_at: r.created_at, url: `/go/${r.id}`,
    };
  }
  const ext = path.extname(r.stored_name).toLowerCase();
  return {
    id: r.id, platform: r.platform, version: r.version, title: r.title, notes: r.notes,
    file_name: r.file_name, format: ext.slice(1), size: r.size, sha256: r.sha256,
    downloads: r.downloads, created_at: r.created_at, url: `/dl/${r.id}`,
    stream: INLINE_EXT.has(ext) ? `/media/${r.id}` : null,
  };
}

const APP_SELECT = `
  SELECT a.*, u.username AS owner_name,
    (SELECT group_concat(DISTINCT platform) FROM releases r WHERE r.app_id = a.id AND r.status = 'approved') AS platforms,
    (SELECT COALESCE(SUM(downloads),0) FROM releases r WHERE r.app_id = a.id AND r.status = 'approved') AS downloads,
    (SELECT COUNT(*) FROM releases r WHERE r.app_id = a.id AND r.status = 'pending') AS pending_count,
    (SELECT COUNT(*) FROM releases r WHERE r.app_id = a.id AND r.status = 'rejected') AS rejected_count
  FROM apps a JOIN users u ON u.id = a.owner_id`;

function getOwnedApp(req, slug) {
  const app = db.prepare('SELECT * FROM apps WHERE slug = ?').get(slug);
  if (!app) throw new HttpError(404, '항목을 찾을 수 없습니다.');
  if (!canManage(req, app)) throw new HttpError(403, '이 항목을 관리할 권한이 없습니다.');
  return app;
}
const requireAdmin = (req, _res, next) => (req.user?.isAdmin ? next() : next(new HttpError(403, '관리자만 할 수 있습니다.')));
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
const toUser = (row) => ({ id: row.id, username: row.username, email: row.email, isAdmin: Boolean(row.is_admin), sso: Boolean(row.sso_sub) });
app.use((req, res, next) => {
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
    // 대리: 허가된 서비스 계정(can_delegate)이 X-On-Behalf-Of-Sub 로 Begent 사용자를 대신한다.
    // 그 사용자가 스토어에 없으면 SSO 사용자로 만든다. 대리 요청은 관리자 권한 없이 그 사용자 권한만 가진다.
    const sub = req.get('X-On-Behalf-Of-Sub');
    if (sub !== undefined) {
      if (!row.can_delegate) return next(new HttpError(403, '대리 권한이 없는 계정입니다.'));
      if (!/^[A-Za-z0-9_.:-]{1,100}$/.test(sub)) return next(new HttpError(400, 'X-On-Behalf-Of-Sub 형식이 올바르지 않습니다.'));
      let target = db.prepare('SELECT * FROM users WHERE sso_sub = ?').get(sub);
      if (!target) {
        const id = createSsoUser({ sub, username: str(req.get('X-On-Behalf-Of-Username'), 40) });
        target = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
        console.log(`대리 가입: ${target.username} (by ${row.username})`);
      }
      req.user = { ...toUser(target), isAdmin: false };
      req.delegatedBy = row.username;
    }
    return next();
  }
  const token = parseCookies(req.headers.cookie).sid;
  if (token && /^[a-f0-9]{64}$/.test(token)) {
    const row = db.prepare(`SELECT u.*, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?`).get(token);
    if (row && row.expires_at > now()) {
      req.user = toUser(row); req.sid = token;
      // 쓰는 동안은 로그인이 계속 유지되게: 남은 기간이 절반 아래로 내려가면 다시 30일로 늘린다
      if (row.expires_at - now() < (SESSION_DAYS / 2) * 86400000) {
        db.prepare('UPDATE sessions SET expires_at = ? WHERE token = ?').run(now() + SESSION_DAYS * 86400000, token);
        setSessionCookie(req, res, token, SESSION_DAYS * 86400);
      }
    }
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

// ----- 인증: Begent 계정(SSO) -----
// 로그인·가입·비밀번호·탈퇴는 sso.begentgroup.com 에서 한다. 이 앱은 SSO 가 알려 준 sub 로 로컬 사용자를 찾아
// 원래 쓰던 세션(sid 쿠키)을 발급한다. API 토큰(st_...)은 그대로.
const SSO_INVALID_EMAIL = '@sso.invalid';   // 이메일이 없거나 이미 다른 계정이 쓰는 SSO 사용자의 자리표시
const publicEmail = (e) => (e && !e.endsWith(SSO_INVALID_EMAIL) ? e : null);

function startSession(req, res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(token, userId, now() + SESSION_DAYS * 86400000);
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now());
  setSessionCookie(req, res, token, SESSION_DAYS * 86400);
}

// SSO 에서 받은 이메일을 쓸 수 있으면 그것, 아니면 자리표시 (users.email 은 NOT NULL UNIQUE)
function ssoEmail(claims, exceptUserId = 0) {
  const e = str(claims.email, 120);
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && !db.prepare('SELECT 1 FROM users WHERE email = ? AND id != ?').get(e, exceptUserId)) return e;
  return null;
}
function syncSsoProfile(user, claims) {
  const e = ssoEmail(claims, user.id);
  if (e && e.toLowerCase() !== String(user.email).toLowerCase()) db.prepare('UPDATE users SET email = ? WHERE id = ?').run(e, user.id);
}
function createSsoUser(p) {
  const base = String(p.username || '').replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 28);
  const root = base.length >= 3 ? base : `user_${p.sub.replace(/-/g, '').slice(0, 8)}`;
  let username = root;
  for (let n = 2; db.prepare('SELECT 1 FROM users WHERE username = ?').get(username); n++) username = `${root}_${n}`;
  const email = ssoEmail(p) || `${p.sub}${SSO_INVALID_EMAIL}`;
  const { lastInsertRowid } = db.prepare("INSERT INTO users (username, email, password_hash, created_at, sso_sub) VALUES (?, ?, '!sso', ?, ?)")
    .run(username, email, now(), p.sub);
  return Number(lastInsertRowid);
}

// 처음 들어온 SSO 사용자의 정보는 "기존 계정 연결 / 새로 시작" 을 고를 때까지 HMAC 서명 쿠키(10분)에 둔다
const PENDING_KEY = crypto.createHash('sha256').update('storeweb-sso-pending:' + (process.env.SSO_CLIENT_SECRET || crypto.randomBytes(32).toString('hex'))).digest();
const signPending = (obj) => {
  const payload = Buffer.from(JSON.stringify({ ...obj, exp: now() + 10 * 60_000 })).toString('base64url');
  return `${payload}.${crypto.createHmac('sha256', PENDING_KEY).update(payload).digest('base64url')}`;
};
function readPending(req) {
  const [payload, sig] = String(parseCookies(req.headers.cookie).sso_pending || '').split('.');
  if (!payload || !sig) return null;
  const want = crypto.createHmac('sha256', PENDING_KEY).update(payload).digest('base64url');
  if (want.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(sig))) return null;
  const p = JSON.parse(Buffer.from(payload, 'base64url'));
  return p.exp > now() && p.sub ? p : null;
}
const clearPending = (req, res) => addCookie(req, res, 'sso_pending', '', { maxAge: 0 });

const ssoErrorPage = (res, message) => res.status(400).type('html').set('Cache-Control', 'no-store').send(`<!DOCTYPE html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>로그인 실패 — Begent Store</title><link rel="stylesheet" href="/style.css"></head>
<body><main class="wrap"><div class="form narrow card" style="margin-top:48px"><h1>로그인하지 못했습니다</h1>
<p class="error">${String(message).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))}</p>
<p><a class="btn btn-primary" style="color:#fff" href="/auth/sso/start">다시 시도</a> <a class="btn" href="/">처음으로</a></p></div></main></body></html>`);

// 로그인 시작: ?return=/#/my 처럼 돌아올 경로 (SPA hash 포함)
// ?prompt=none: 조용한 로그인. SSO 에 로그인돼 있으면 화면 없이 통과, 아니면 return 경로로 조용히 돌아온다
const safeReturn = (p) => { const v = String(p || '/'); return v.startsWith('/') && !v.startsWith('//') && !v.includes('\\') ? v : '/'; };
app.get('/auth/sso/start', (req, res) => {
  if (!SSO_ENABLED) return ssoErrorPage(res, 'Begent 계정 로그인이 설정되지 않았습니다 (SSO_CLIENT_ID).');
  const returnTo = safeReturn(req.query.return);
  const silent = req.query.prompt === 'none';
  const { url, txCookie } = sso.startLogin({ redirectUri: SSO_REDIRECT, returnTo, prompt: silent ? 'none' : undefined });
  addCookie(req, res, 'sso_tx', txCookie, { path: '/auth/sso', maxAge: 600 });
  addCookie(req, res, 'sso_silent', silent ? encodeURIComponent(returnTo) : '', { path: '/auth/sso', maxAge: silent ? 600 : 0 });
  res.set('Cache-Control', 'no-store').redirect(302, url);
});

app.get('/auth/sso/callback', wrap(async (req, res) => {
  let claims, returnTo;
  const silentReturn = parseCookies(req.headers.cookie).sso_silent;
  addCookie(req, res, 'sso_silent', '', { path: '/auth/sso', maxAge: 0 });
  // 조용한 로그인이 실패(SSO 에 로그인돼 있지 않음)하면 오류 화면 없이 원래 페이지로
  if (silentReturn && req.query.error) {
    addCookie(req, res, 'sso_tx', '', { path: '/auth/sso', maxAge: 0 });
    return res.set('Cache-Control', 'no-store').redirect(302, safeReturn(silentReturn));
  }
  try {
    ({ claims, returnTo } = await sso.finishLogin({ query: req.query, txCookie: parseCookies(req.headers.cookie).sso_tx, redirectUri: SSO_REDIRECT }));
  } catch (e) {
    addCookie(req, res, 'sso_tx', '', { path: '/auth/sso', maxAge: 0 });
    return ssoErrorPage(res, e.message);
  }
  addCookie(req, res, 'sso_tx', '', { path: '/auth/sso', maxAge: 0 });
  res.set('Cache-Control', 'no-store');
  const user = db.prepare('SELECT * FROM users WHERE sso_sub = ?').get(claims.sub);
  if (user) {
    syncSsoProfile(user, claims);
    startSession(req, res, user.id);
    return res.redirect(302, returnTo);
  }
  // 처음 들어온 사람: 기존 Begent Store 계정 연결 또는 새로 시작
  addCookie(req, res, 'sso_pending', signPending({
    sub: claims.sub, name: str(claims.name, 80), username: str(claims.preferred_username, 40), email: str(claims.email, 120), returnTo,
  }), { maxAge: 600 });
  res.redirect(302, '/#/sso-link');
}));

// SSO 웹훅: 탈퇴·정보 수정·통합 로그아웃 (서명으로 인증, CSRF·로그인 검사 없음)
app.post('/auth/sso/webhook', express.text({ type: '*/*', limit: '256kb' }), (req, res) => {
  let ev;
  try { ev = sso.verifyWebhook(typeof req.body === 'string' ? req.body : '', req.get('X-SSO-Signature')); } catch { return res.status(401).end(); }
  const user = ev?.data?.sub ? db.prepare('SELECT * FROM users WHERE sso_sub = ?').get(ev.data.sub) : null;
  if (user) {
    if (ev.type === 'user.deleted') {
      // Begent 계정 탈퇴: 로그인·API 토큰을 모두 끊고 로그인할 수 없게 한다. 올린 항목은 남아 관리자가 정리한다.
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
      db.prepare('DELETE FROM api_tokens WHERE user_id = ?').run(user.id);
      db.prepare("UPDATE users SET sso_sub = NULL, password_hash = '!sso' WHERE id = ?").run(user.id);
    } else if (ev.type === 'user.updated') {
      syncSsoProfile(user, ev.data);
    }
    // user.logout(다른 앱이나 SSO 화면에서 로그아웃)은 무시한다. 스토어 로그인은 스토어에서 로그아웃할 때까지 유지.
  }
  res.status(200).end();
});

// 연결 대기 중인 SSO 정보 (sso-link 화면용)
app.get('/api/auth/sso/pending', (req, res) => {
  const p = readPending(req);
  res.json({ pending: p ? { name: p.name, username: p.username, email: p.email } : null });
});

// { mode: 'existing', login, password } — 기존 Begent Store 계정에 연결 (예전 아이디·비밀번호 1회 확인)
// { mode: 'new' } — 새 계정으로 시작
app.post('/api/auth/sso/link', wrap(async (req, res) => {
  const p = readPending(req);
  if (!p) throw new HttpError(400, '로그인 정보가 만료되었습니다. 다시 로그인해 주세요.');
  if (db.prepare('SELECT 1 FROM users WHERE sso_sub = ?').get(p.sub)) throw new HttpError(409, '이미 연결된 Begent 계정입니다. 다시 로그인해 주세요.');
  let userId;
  if (req.body.mode === 'existing') {
    rateLimit(req);
    const login = str(req.body.login, 120);
    const user = db.prepare('SELECT * FROM users WHERE username = ? OR email = ?').get(login, login);
    if (!user || !(await verifyPassword(String(req.body.password ?? ''), user.password_hash))) {
      throw new HttpError(401, '아이디 또는 비밀번호가 올바르지 않습니다.');
    }
    if (user.sso_sub) throw new HttpError(409, '이 계정은 이미 다른 Begent 계정과 연결되어 있습니다.');
    db.prepare('UPDATE users SET sso_sub = ? WHERE id = ?').run(p.sub, user.id);
    syncSsoProfile({ ...user }, p);
    userId = user.id;
  } else if (req.body.mode === 'new') {
    userId = createSsoUser(p);
  } else {
    throw new HttpError(400, "mode 는 'existing' 또는 'new' 여야 합니다.");
  }
  clearPending(req, res);
  startSession(req, res, userId);
  const u = db.prepare('SELECT username FROM users WHERE id = ?').get(userId);
  res.json({ ok: true, username: u.username, returnTo: p.returnTo || '/' });
}));

// 아이디·비밀번호 로그인은 막았다. 관리자 계정의 비상용으로만 남긴다 (SSO 를 설정하지 않은 개발 환경에서는 모두 허용)
app.post('/api/auth/login', wrap(async (req, res) => {
  rateLimit(req);
  const login = str(req.body.login, 120);
  const password = String(req.body.password ?? '');
  const user = db.prepare('SELECT * FROM users WHERE username = ? OR email = ?').get(login, login);
  if (!user || !(await verifyPassword(password, user.password_hash))) throw new HttpError(401, '아이디 또는 비밀번호가 올바르지 않습니다.');
  if (SSO_ENABLED && !user.is_admin) throw new HttpError(403, 'Begent 계정으로 로그인해 주세요.');
  startSession(req, res, user.id);
  res.json({ user: { username: user.username, email: publicEmail(user.email) } });
}));

app.post('/api/auth/register', () => {
  throw new HttpError(410, `가입은 Begent 계정(${sso.ssoSignupUrl})에서 합니다.`);
});
app.post('/api/auth/password', () => {
  throw new HttpError(410, `비밀번호는 Begent 계정 관리(${sso.ssoAccountUrl})에서 바꿉니다.`);
});

// 앱 세션을 지우고, 프런트가 redirect 로 이동해 SSO 로그아웃까지 한다
app.post('/api/auth/logout', (req, res) => {
  if (req.sid) db.prepare('DELETE FROM sessions WHERE token = ?').run(req.sid);
  setSessionCookie(req, res, '', 0);
  res.json({ ok: true, redirect: SSO_ENABLED ? sso.logoutUrl(`${PUBLIC_URL}/`) : null });
});

app.get('/api/me', (req, res) => {
  if (!req.user) return res.json({ user: null });
  const user = { username: req.user.username, email: publicEmail(req.user.email), isAdmin: req.user.isAdmin, sso: req.user.sso };
  if (req.user.isAdmin) user.pendingReviews = db.prepare("SELECT COUNT(*) AS n FROM releases WHERE status = 'pending'").get().n;
  res.json({ user });
});

app.get('/api/meta', (_req, res) => {
  const extensions = Object.fromEntries(Object.entries(PLATFORM_EXT).map(([p, m]) => [p, Object.keys(m)]));
  res.json({ kinds: KINDS, extensions, maxUploadMb: MAX_UPLOAD_MB,
    sso: { enabled: SSO_ENABLED, accountUrl: sso.ssoAccountUrl, signupUrl: sso.ssoSignupUrl } });
});

// ----- 조회 -----
// type: windows | android | web | ebook | music | video  (해당 플랫폼 파일/URL 이 있는 항목)
app.get('/api/apps', (req, res) => {
  const where = ["EXISTS (SELECT 1 FROM releases r WHERE r.app_id = a.id AND r.status = 'approved')"];
  const params = [];
  const q = str(req.query.q, 100);
  if (q) { where.push('(a.name LIKE ? OR a.summary LIKE ? OR a.creator LIKE ?)'); params.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  const type = req.query.type || req.query.platform;
  if (PLATFORM_EXT[type]) {
    where.push("EXISTS (SELECT 1 FROM releases r WHERE r.app_id = a.id AND r.platform = ? AND r.status = 'approved')"); params.push(type);
  }
  const kind = req.query.kind;
  if (KINDS[kind]) { where.push('a.kind = ?'); params.push(kind); }
  const category = str(req.query.category, 40);
  if (category) { where.push('a.category = ?'); params.push(category); }
  const order = req.query.sort === 'popular' ? 'downloads DESC' : 'a.updated_at DESC';
  const rows = db.prepare(`${APP_SELECT} WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT 200`).all(...params);
  res.json({ apps: rows.map(appRow) });
});

app.get('/api/apps/:slug', (req, res, next) => {
  const a = db.prepare(`${APP_SELECT} WHERE a.slug = ?`).get(req.params.slug);
  if (!a) return next(new HttpError(404, '항목을 찾을 수 없습니다.'));
  // 앱은 최신 버전부터, 음악/동영상/전자책은 올린 순서(트랙·회차 순)대로
  const order = a.kind === 'app' ? 'created_at DESC, id DESC' : 'id ASC';
  // 승인 전·반려된 파일은 올린 사람과 관리자에게만 보인다
  const manager = canManage(req, a);
  const releases = db.prepare(`SELECT * FROM releases WHERE app_id = ? ${manager ? '' : "AND status = 'approved'"} ORDER BY ${order}`).all(a.id);
  res.json({ app: manager ? appRowWithReview(a) : appRow(a), releases: releases.map((r) => releaseRow(r, manager)), isOwner: manager });
});

// ----- 공개 업데이트 확인 API (v1) — 규격: docs/UPDATE_API.md -----
// 앱(Android·PC)이 스토어에 올라간 최신 버전을 확인하고, 새 버전이면 브라우저로 page_url 을 연다.
// 인증 없음, 모든 출처 허용(CORS), 승인된 파일만. 응답 형식을 바꿀 때는 하위 호환을 지키고 규격서도 고칠 것.
const VERSION_PLATFORMS = ['windows', 'android', 'web'];

// 버전 비교: 앞의 'v' 를 떼고 점으로 나눈 숫자를 차례로 비교 (1.10 > 1.9, 1.0 == 1.0.0).
// 숫자가 같으면 접미사 없는 쪽이 최신(1.0.0 > 1.0.0-beta), 둘 다 있으면 문자열(숫자 인식) 비교.
// 숫자로 시작하지 않으면 비교할 수 없어 null.
function parseVersion(v) {
  const m = /^\s*v?(\d+(?:\.\d+)*)(.*)$/i.exec(String(v ?? ''));
  return m ? { nums: m[1].split('.').map(Number), rest: m[2].trim() } : null;
}
function compareVersions(a, b) {
  const pa = parseVersion(a), pb = parseVersion(b);
  if (!pa || !pb) return null;
  for (let i = 0; i < Math.max(pa.nums.length, pb.nums.length); i++) {
    const d = (pa.nums[i] || 0) - (pb.nums[i] || 0);
    if (d) return Math.sign(d);
  }
  if (pa.rest === pb.rest) return 0;
  if (!pa.rest) return 1;
  if (!pb.rest) return -1;
  return Math.sign(pa.rest.localeCompare(pb.rest, 'en', { numeric: true }));
}

const pageUrlOf = (slug) => `${PUBLIC_URL}/app/${encodeURIComponent(slug)}`;
function versionInfo(app, r) {
  const base = {
    platform: r.platform, version: r.version, notes: r.notes,
    released_at: new Date(r.created_at).toISOString(),
    page_url: pageUrlOf(app.slug),
  };
  if (r.platform === 'web') return { ...base, url: r.external_url, download_url: null, open_url: `${PUBLIC_URL}/go/${r.id}` };
  return { ...base, file_name: r.file_name, size: r.size, sha256: r.sha256, download_url: `${PUBLIC_URL}/dl/${r.id}` };
}
// 플랫폼별 최신 = 가장 최근에 올린 승인된 파일 (스토어 페이지의 다운로드 버튼과 같은 파일)
const latestRelease = (appId, platform) => db.prepare(
  "SELECT * FROM releases WHERE app_id = ? AND platform = ? AND status = 'approved' ORDER BY created_at DESC, id DESC LIMIT 1",
).get(appId, platform);

const apiErr = (res, status, code, message) => res.status(status).json({ error: message, code });

app.use('/api/v1', (req, res, next) => {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Access-Control-Allow-Methods', 'GET, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).end();
  next();
});

// GET /api/v1/apps/:slug/version?platform=android&current=1.2.0
app.get('/api/v1/apps/:slug/version', (req, res) => {
  res.set('Cache-Control', 'public, max-age=60');
  const a = db.prepare("SELECT * FROM apps WHERE slug = ? AND kind = 'app'").get(req.params.slug);
  if (!a) return apiErr(res, 404, 'app_not_found', '앱을 찾을 수 없습니다.');
  const platforms = {};
  for (const p of VERSION_PLATFORMS) {
    const r = latestRelease(a.id, p);
    if (r) platforms[p] = versionInfo(a, r);
  }
  const out = { slug: a.slug, name: a.name, page_url: pageUrlOf(a.slug), platforms };
  const platform = req.query.platform;
  if (platform === undefined) return res.json(out);
  if (!VERSION_PLATFORMS.includes(platform)) return apiErr(res, 400, 'bad_platform', "platform 은 'windows', 'android', 'web' 중 하나여야 합니다.");
  if (!platforms[platform]) return apiErr(res, 404, 'no_release', `이 앱에는 ${PLATFORM_LABEL[platform]} 버전이 없습니다.`);
  out.platform = platform;
  out.latest = platforms[platform];
  if (req.query.current !== undefined) {
    const current = str(req.query.current, 40);
    const cmp = compareVersions(out.latest.version, current);
    out.current = current;
    out.update_available = cmp === null ? out.latest.version !== current : cmp > 0;
  }
  res.json(out);
});

// 브라우저용 고정 주소: 앱 페이지, 플랫폼별 최신 파일 바로 받기
app.get('/app/:slug', (req, res) => res.redirect(302, `/#/app/${encodeURIComponent(req.params.slug)}`));
app.get('/app/:slug/download/:platform', (req, res, next) => {
  const a = db.prepare("SELECT * FROM apps WHERE slug = ? AND kind = 'app'").get(req.params.slug);
  const r = a && VERSION_PLATFORMS.includes(req.params.platform) ? latestRelease(a.id, req.params.platform) : null;
  if (!r) return next(new HttpError(404, '받을 파일을 찾을 수 없습니다.'));
  res.redirect(302, r.platform === 'web' ? `/go/${r.id}` : `/dl/${r.id}`);
});

// 업데이트 확인 API 규격서
app.get(['/docs/update-api', '/docs/UPDATE_API.md'], (_req, res) => {
  res.type('text/markdown; charset=utf-8').sendFile(path.join(__dirname, '..', 'docs', 'UPDATE_API.md'));
});

// 내 항목 목록 (관리자는 ?all=1 로 전체)
app.get('/api/my/apps', requireAuth, (req, res) => {
  const all = req.user.isAdmin && req.query.all === '1';
  const rows = all
    ? db.prepare(`${APP_SELECT} ORDER BY a.updated_at DESC`).all()
    : db.prepare(`${APP_SELECT} WHERE a.owner_id = ? ORDER BY a.updated_at DESC`).all(req.user.id);
  res.json({ apps: rows.map(appRowWithReview) });
});

// ----- 콘텐츠 승인 (관리자) -----
app.get('/api/admin/reviews', requireAuth, requireAdmin, (req, res) => {
  const status = ['pending', 'rejected', 'approved'].includes(req.query.status) ? req.query.status : 'pending';
  const order = status === 'pending' ? 'r.created_at ASC, r.id ASC' : 'COALESCE(r.reviewed_at, r.created_at) DESC';
  const rows = db.prepare(`
    SELECT r.*, a.slug, a.name AS app_name, a.kind, a.creator, u.username AS owner_name, ru.username AS reviewer_name
    FROM releases r JOIN apps a ON a.id = r.app_id JOIN users u ON u.id = a.owner_id
    LEFT JOIN users ru ON ru.id = r.reviewed_by
    WHERE r.status = ? AND r.platform IN ('ebook', 'music', 'video')
    ORDER BY ${order} LIMIT 300`).all(status);
  res.json({
    status,
    items: rows.map((r) => ({
      ...releaseRow(r, true),
      app: { slug: r.slug, name: r.app_name, kind: r.kind, creator: r.creator, owner: r.owner_name },
      rights_confirmed_at: r.rights_confirmed_at, reviewer: r.reviewer_name,
    })),
  });
});

// { ids: [..], action: 'approve' | 'reject', note }  — 반려 후 다시 승인, 승인 후 반려(내리기)도 가능
app.post('/api/admin/reviews', requireAuth, requireAdmin, (req, res) => {
  const ids = [...new Set((Array.isArray(req.body.ids) ? req.body.ids : [req.body.ids]).map(Number).filter(Number.isInteger))].slice(0, 500);
  const action = req.body.action;
  if (!ids.length) throw new HttpError(400, '처리할 파일 id 가 없습니다.');
  if (!['approve', 'reject'].includes(action)) throw new HttpError(400, "action 은 'approve' 또는 'reject' 여야 합니다.");
  const note = str(req.body.note, 500) || (action === 'reject' ? '저작권 등 권리 관계를 확인할 수 없어 승인되지 않았습니다.' : '');
  const status = action === 'approve' ? 'approved' : 'rejected';
  const t = now();
  const upd = db.prepare(`UPDATE releases SET status = ?, review_note = ?, reviewed_at = ?, reviewed_by = ?
                          WHERE id = ? AND platform IN ('ebook', 'music', 'video')`);
  let changed = 0;
  db.exec('BEGIN');
  try {
    for (const id of ids) changed += Number(upd.run(status, note, t, req.user.id, id).changes);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  if (action === 'approve' && changed) {
    db.prepare(`UPDATE apps SET updated_at = ? WHERE id IN (SELECT app_id FROM releases WHERE id IN (${ids.map(() => '?').join(',')}))`).run(t, ...ids);
  }
  res.json({ ok: true, changed, status });
});

// ----- 항목 등록/수정/삭제 -----
async function saveIcon(file) {
  if (!file) return null;
  const ext = ICON_EXT[file.mimetype];
  if (!ext) { await rmQuiet(file.path); throw new HttpError(400, '아이콘/표지는 PNG, JPG, WEBP 이미지만 가능합니다.'); }
  if (file.size > 5 * 1024 * 1024) { await rmQuiet(file.path); throw new HttpError(400, '아이콘/표지는 5MB 이하여야 합니다.'); }
  const name = crypto.randomBytes(12).toString('hex') + ext;
  await fsp.rename(file.path, path.join(DIRS.icons, name));
  return name;
}

function readAppFields(body, kind) {
  const cats = KINDS[kind].categories;
  const f = {
    name: str(body.name, 80),
    creator: str(body.creator, 80),
    summary: str(body.summary, 140),
    description: str(body.description, 10000),
    category: str(body.category, 40) || '기타',
    website: str(body.website, 300),
  };
  if (!f.name) throw new HttpError(400, '이름(제목)을 입력해 주세요.');
  if (!cats.includes(f.category)) throw new HttpError(400, `카테고리는 다음 중 하나여야 합니다: ${cats.join(', ')}`);
  if (f.website && !/^https?:\/\//i.test(f.website)) throw new HttpError(400, '웹사이트 주소는 http:// 또는 https:// 로 시작해야 합니다.');
  return f;
}

app.post('/api/apps', requireAuth, upload.single('icon'), wrap(async (req, res) => {
  let f, kind;
  try {
    kind = req.body.kind || 'app';
    if (!KINDS[kind]) throw new HttpError(400, '종류는 app, ebook, music, video 중 하나여야 합니다.');
    f = readAppFields(req.body, kind);
  } catch (e) { await rmQuiet(req.file?.path); throw e; }
  const icon = await saveIcon(req.file);
  const slug = makeSlug(f.name);
  const t = now();
  db.prepare(`INSERT INTO apps (owner_id, slug, kind, name, creator, summary, description, category, website, icon_file, created_at, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(req.user.id, slug, kind, f.name, f.creator, f.summary, f.description, f.category, f.website, icon, t, t);
  res.json({ slug });
}));

app.put('/api/apps/:slug', requireAuth, upload.single('icon'), wrap(async (req, res) => {
  let a, f;
  try { a = getOwnedApp(req, req.params.slug); f = readAppFields(req.body, a.kind); } catch (e) { await rmQuiet(req.file?.path); throw e; }
  const icon = await saveIcon(req.file);
  db.prepare(`UPDATE apps SET name=?, creator=?, summary=?, description=?, category=?, website=?, icon_file=COALESCE(?, icon_file), updated_at=? WHERE id=?`)
    .run(f.name, f.creator, f.summary, f.description, f.category, f.website, icon, now(), a.id);
  if (icon && a.icon_file) await rmQuiet(path.join(DIRS.icons, a.icon_file));
  res.json({ slug: a.slug });
}));

app.delete('/api/apps/:slug', requireAuth, wrap(async (req, res) => {
  const a = getOwnedApp(req, req.params.slug);
  const files = db.prepare("SELECT stored_name FROM releases WHERE app_id = ? AND stored_name != ''").all(a.id);
  db.prepare('DELETE FROM apps WHERE id = ?').run(a.id);
  await Promise.all(files.map((r) => rmQuiet(path.join(DIRS.files, r.stored_name))));
  if (a.icon_file) await rmQuiet(path.join(DIRS.icons, a.icon_file));
  res.json({ ok: true });
}));

// ----- 배포 파일 업로드 / 웹앱 URL 등록 / 삭제 -----
const PLATFORM_LABEL = { windows: 'PC(Windows)', android: 'Android', web: '웹앱', ebook: '전자책', music: '음악', video: '동영상' };

app.post('/api/apps/:slug/releases', requireAuth, upload.single('file'), wrap(async (req, res) => {
  const file = req.file;
  try {
    const a = getOwnedApp(req, req.params.slug);
    const allowed = KINDS[a.kind].platforms;
    const platform = req.body.platform || (allowed.length === 1 ? allowed[0] : '');
    if (!allowed.includes(platform)) throw new HttpError(400, `이 항목에는 ${allowed.map((p) => PLATFORM_LABEL[p]).join(', ')} 만 올릴 수 있습니다.`);
    const version = str(req.body.version, 40);
    const notes = str(req.body.notes, 5000);
    const t = now();

    // 웹앱: 파일 없이 URL 만. 앱마다 하나이며 다시 등록하면 갱신된다.
    if (platform === 'web') {
      if (file) await rmQuiet(file.path);
      const url = str(req.body.url, 1000);
      let parsed;
      try { parsed = new URL(url); } catch { /* invalid */ }
      if (!parsed || !['http:', 'https:'].includes(parsed.protocol)) throw new HttpError(400, '웹앱 주소는 http:// 또는 https:// 로 시작하는 URL 이어야 합니다.');
      const existing = db.prepare("SELECT id FROM releases WHERE app_id = ? AND platform = 'web'").get(a.id);
      if (existing) {
        db.prepare('UPDATE releases SET external_url = ?, version = ?, notes = ?, created_at = ? WHERE id = ?').run(parsed.href, version, notes, t, existing.id);
      } else {
        db.prepare(`INSERT INTO releases (app_id, platform, version, notes, external_url, created_at) VALUES (?, 'web', ?, ?, ?, ?)`)
          .run(a.id, version, notes, parsed.href, t);
      }
      db.prepare('UPDATE apps SET updated_at = ? WHERE id = ?').run(t, a.id);
      return res.json({ ok: true, updated: Boolean(existing) });
    }

    if (!file) throw new HttpError(400, '올릴 파일을 선택해 주세요.');
    const originalName = Buffer.from(file.originalname, 'latin1').toString('utf8').replace(/[\\/\r\n"]/g, '_').slice(0, 200);
    const ext = path.extname(originalName).toLowerCase();
    const exts = Object.keys(PLATFORM_EXT[platform]);
    if (!exts.includes(ext)) throw new HttpError(400, `${PLATFORM_LABEL[platform]} 파일은 ${exts.join(', ')} 형식만 가능합니다.`);

    if (platform === 'windows' || platform === 'android') {
      if (!version) throw new HttpError(400, '버전을 입력해 주세요.');
      if (db.prepare('SELECT 1 FROM releases WHERE app_id = ? AND platform = ? AND version = ?').get(a.id, platform, version)) {
        throw new HttpError(409, `이미 같은 플랫폼에 v${version} 이 올라와 있습니다. 버전을 올리거나 기존 파일을 삭제해 주세요.`);
      }
    }
    // 콘텐츠는 저작권 확인 필수, 관리자가 아니면 승인 대기로 들어간다
    const reviewed = REVIEWED_PLATFORMS.has(platform);
    if (reviewed && !['1', 'true', 'on', 'yes'].includes(String(req.body.rights_confirmed ?? '').toLowerCase())) {
      throw new HttpError(400, RIGHTS_MSG);
    }
    const status = reviewed && !req.user.isAdmin ? 'pending' : 'approved';
    // 음악/동영상/전자책: 제목(트랙·회차·권)이 없으면 파일 이름에서
    const title = str(req.body.title, 200) || (platform === 'windows' || platform === 'android' ? '' : defaultTitle(originalName));
    const sha256 = await sha256File(file.path);
    const stored = crypto.randomBytes(16).toString('hex') + ext;
    await fsp.rename(file.path, path.join(DIRS.files, stored));
    const { lastInsertRowid } = db.prepare(`INSERT INTO releases (app_id, platform, version, title, notes, file_name, stored_name, size, sha256, created_at,
                status, rights_confirmed_at, reviewed_at, reviewed_by)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(a.id, platform, version, title, notes, originalName, stored, file.size, sha256, t,
        status, reviewed ? t : null, reviewed && status === 'approved' ? t : null, reviewed && status === 'approved' ? req.user.id : null);
    if (status === 'approved') db.prepare('UPDATE apps SET updated_at = ? WHERE id = ?').run(t, a.id);
    res.json({ ok: true, id: Number(lastInsertRowid), status });
  } catch (e) {
    await rmQuiet(file?.path);
    throw e;
  }
}));

app.delete('/api/releases/:id', requireAuth, wrap(async (req, res) => {
  const r = db.prepare('SELECT r.*, a.owner_id FROM releases r JOIN apps a ON a.id = r.app_id WHERE r.id = ?').get(Number(req.params.id));
  if (!r) throw new HttpError(404, '파일을 찾을 수 없습니다.');
  if (!canManage(req, r)) throw new HttpError(403, '권한이 없습니다.');
  db.prepare('DELETE FROM releases WHERE id = ?').run(r.id);
  if (r.stored_name) await rmQuiet(path.join(DIRS.files, r.stored_name));
  res.json({ ok: true });
}));

// ----- 다운로드 / 재생 / 웹앱 이동 -----
const getRelease = (id) => db.prepare('SELECT r.*, a.owner_id FROM releases r JOIN apps a ON a.id = r.app_id WHERE r.id = ?').get(Number(id));
// 승인되지 않은 파일은 올린 사람과 관리자만 (미리 보기·검토용)
const canAccess = (req, r) => r.status === 'approved' || canManage(req, r);
const mimeOf = (r) => PLATFORM_EXT[r.platform]?.[path.extname(r.stored_name).toLowerCase()] || 'application/octet-stream';

app.get('/dl/:id', (req, res, next) => {
  const r = getRelease(req.params.id);
  if (!r || !canAccess(req, r)) return next(new HttpError(404, '파일을 찾을 수 없습니다.'));
  if (r.platform === 'web') return res.redirect(302, `/go/${r.id}`);
  if (r.status === 'approved') db.prepare('UPDATE releases SET downloads = downloads + 1 WHERE id = ?').run(r.id);
  const type = mimeOf(r);
  res.download(path.join(DIRS.files, r.stored_name), r.file_name, { headers: { 'Content-Type': type } }, (err) => {
    if (err && !res.headersSent) next(new HttpError(404, '파일을 찾을 수 없습니다.'));
  });
});

// 브라우저 안 재생/읽기 (Range 지원). 다운로드 수에는 세지 않는다.
app.get('/media/:id', (req, res, next) => {
  const r = getRelease(req.params.id);
  if (!r || !canAccess(req, r) || !r.stored_name || !INLINE_EXT.has(path.extname(r.stored_name).toLowerCase())) return next(new HttpError(404, '파일을 찾을 수 없습니다.'));
  res.sendFile(path.join(DIRS.files, r.stored_name), {
    headers: {
      'Content-Type': mimeOf(r),
      'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(r.file_name)}`,
      'Cache-Control': r.status === 'approved' ? 'private, max-age=3600' : 'private, no-store',
    },
  }, (err) => { if (err && !res.headersSent) next(new HttpError(404, '파일을 찾을 수 없습니다.')); });
});

app.get('/go/:id', (req, res, next) => {
  const r = getRelease(req.params.id);
  if (!r || r.platform !== 'web') return next(new HttpError(404, '웹앱을 찾을 수 없습니다.'));
  db.prepare('UPDATE releases SET downloads = downloads + 1 WHERE id = ?').run(r.id);
  res.redirect(302, r.external_url);
});

app.use('/icons', express.static(DIRS.icons, { maxAge: '30d', immutable: true, fallthrough: false }));
app.use(express.static(path.join(__dirname, '..', 'public'), { index: 'index.html' }));
app.get(/^\/(?!api\/|auth\/|dl\/|media\/|go\/|icons\/).*/, (_req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'index.html')));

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
