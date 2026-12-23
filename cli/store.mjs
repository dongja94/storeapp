#!/usr/bin/env node
// Begent Store 배포 CLI (의존성 없음, Node 20+)
// 설정: ~/.begent-store/config.json {"url": "...", "token": "st_..."}  (환경변수 BEGENT_STORE_URL / BEGENT_STORE_TOKEN 우선)
//
//   node store.mjs whoami
//   node store.mjs categories
//   node store.mjs apps [--all]
//   node store.mjs app <slug>
//   node store.mjs create-app --name "앱 이름" [--summary ..] [--category ..] [--description ..|--description-file f] [--website ..] [--icon f.png]
//   node store.mjs update-app <slug> [같은 옵션들]
//   node store.mjs deploy <slug> --file <path> --version <ver> [--platform windows|android] [--notes ..|--notes-file f]
//   node store.mjs delete-release <id>
//   node store.mjs delete-app <slug> --yes
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CONFIG_PATH = path.join(os.homedir(), '.begent-store', 'config.json');

function loadConfig() {
  let cfg = {};
  if (fs.existsSync(CONFIG_PATH)) cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  const url = (process.env.BEGENT_STORE_URL || cfg.url || 'https://store.begentgroup.com').replace(/\/+$/, '');
  const token = process.env.BEGENT_STORE_TOKEN || cfg.token;
  if (!token) die(`API 토큰이 없습니다. ${CONFIG_PATH} 에 {"token":"st_..."} 를 넣어 주세요.`);
  return { url, token };
}

function die(msg, code = 1) { console.error(`오류: ${msg}`); process.exit(code); }

function parseArgs(argv) {
  const pos = [], opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) opt[key] = true;
      else { opt[key] = next; i++; }
    } else pos.push(a);
  }
  return { pos, opt };
}

async function call(cfg, method, p, body) {
  const res = await fetch(cfg.url + p, { method, headers: { Authorization: `Bearer ${cfg.token}` }, body });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { error: text.slice(0, 300) }; }
  if (!res.ok) die(`${data.error || res.statusText} (HTTP ${res.status})`);
  return data;
}

const out = (v) => console.log(JSON.stringify(v, null, 2));
const readText = (opt, key) => (opt[`${key}-file`] ? fs.readFileSync(opt[`${key}-file`], 'utf8') : opt[key]);

async function fileBlob(file) {
  if (!fs.existsSync(file)) die(`파일이 없습니다: ${file}`);
  return fs.openAsBlob(file); // 디스크에서 스트리밍 (대용량 OK)
}

async function appForm(opt, base = {}) {
  const fields = {
    name: opt.name ?? base.name,
    summary: opt.summary ?? base.summary ?? '',
    description: readText(opt, 'description') ?? base.description ?? '',
    category: opt.category ?? base.category ?? '기타',
    website: opt.website ?? base.website ?? '',
  };
  if (!fields.name) die('--name 이 필요합니다.');
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, String(v));
  if (opt.icon) {
    const ext = path.extname(opt.icon).toLowerCase();
    const type = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' }[ext];
    if (!type) die('아이콘은 PNG/JPG/WEBP 만 가능합니다.');
    fd.set('icon', new Blob([await fileBlob(opt.icon)], { type }), path.basename(opt.icon));
  }
  return fd;
}

const { pos: [cmd, ...pos], opt } = parseArgs(process.argv.slice(2));
const cfg = cmd && cmd !== 'help' ? loadConfig() : null;

switch (cmd) {
  case 'whoami': out((await call(cfg, 'GET', '/api/me')).user); break;
  case 'categories': out((await call(cfg, 'GET', '/api/meta'))); break;
  case 'apps': {
    const { apps } = await call(cfg, 'GET', `/api/my/apps${opt.all ? '?all=1' : ''}`);
    out(apps.map(({ slug, name, owner, platforms, downloads, updated_at }) => ({ slug, name, owner, platforms, downloads, updated: new Date(updated_at).toISOString() })));
    break;
  }
  case 'app': {
    if (!pos[0]) die('usage: app <slug>');
    const d = await call(cfg, 'GET', `/api/apps/${encodeURIComponent(pos[0])}`);
    out({ ...d.app, page: `${cfg.url}/#/app/${d.app.slug}`, releases: d.releases.map((r) => ({ ...r, url: cfg.url + r.url })) });
    break;
  }
  case 'create-app': {
    const { slug } = await call(cfg, 'POST', '/api/apps', await appForm(opt));
    out({ slug, page: `${cfg.url}/#/app/${slug}` });
    break;
  }
  case 'update-app': {
    if (!pos[0]) die('usage: update-app <slug> [--name ..]');
    const { app } = await call(cfg, 'GET', `/api/apps/${encodeURIComponent(pos[0])}`);
    const { slug } = await call(cfg, 'PUT', `/api/apps/${encodeURIComponent(pos[0])}`, await appForm(opt, app));
    out({ slug, page: `${cfg.url}/#/app/${slug}` });
    break;
  }
  case 'deploy': {
    const slug = pos[0];
    if (!slug || !opt.file || !opt.version) die('usage: deploy <slug> --file <path> --version <ver> [--platform windows|android] [--notes ..]');
    const ext = path.extname(opt.file).toLowerCase();
    const platform = opt.platform || (ext === '.apk' ? 'android' : 'windows');
    const fd = new FormData();
    fd.set('platform', platform);
    fd.set('version', String(opt.version));
    fd.set('notes', readText(opt, 'notes') || '');
    fd.set('file', await fileBlob(opt.file), path.basename(opt.file));
    const size = fs.statSync(opt.file).size;
    console.error(`업로드 중: ${path.basename(opt.file)} (${(size / 1048576).toFixed(1)} MB, ${platform}, v${opt.version}) …`);
    await call(cfg, 'POST', `/api/apps/${encodeURIComponent(slug)}/releases`, fd);
    const d = await call(cfg, 'GET', `/api/apps/${encodeURIComponent(slug)}`);
    const r = d.releases.find((x) => x.platform === platform && x.version === String(opt.version));
    out({ ok: true, page: `${cfg.url}/#/app/${slug}`, download: cfg.url + r.url, sha256: r.sha256, size: r.size });
    break;
  }
  case 'delete-app': {
    if (!pos[0] || !opt.yes) die('usage: delete-app <slug> --yes   (앱과 모든 배포 파일 삭제)');
    out(await call(cfg, 'DELETE', `/api/apps/${encodeURIComponent(pos[0])}`));
    break;
  }
  case 'delete-release': {
    if (!pos[0]) die('usage: delete-release <id>');
    out(await call(cfg, 'DELETE', `/api/releases/${encodeURIComponent(pos[0])}`));
    break;
  }
  default:
    console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//')).map((l) => l.slice(3)).join('\n'));
}
