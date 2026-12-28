#!/usr/bin/env node
// Begent Store 배포 CLI (의존성 없음, Node 20+)
// 설정: ~/.begent-store/config.json {"url": "...", "token": "st_..."}  (환경변수 BEGENT_STORE_URL / BEGENT_STORE_TOKEN 우선)
//
// 종류(kind): app(PC·Android·웹앱) | ebook | music | video
//
//   node store.mjs whoami
//   node store.mjs categories                       # 종류별 카테고리, 허용 확장자, 최대 크기
//   node store.mjs apps [--all] [--kind ..]
//   node store.mjs app <slug>
//   node store.mjs create-app --name "이름" [--kind app|ebook|music|video] [--creator 저자/아티스트] [--summary ..] [--category ..]
//                             [--description ..|--description-file f] [--website ..] [--icon f.png]
//   node store.mjs update-app <slug> [같은 옵션들, --kind 제외]
//   앱:     node store.mjs deploy <slug> --file <path> --version <ver> [--platform windows|android] [--notes ..|--notes-file f]
//   웹앱:   node store.mjs deploy <slug> --url https://... [--version ..] [--notes ..]      (다시 하면 URL 갱신)
//   미디어: node store.mjs deploy <slug> <파일1> [파일2 ...] --confirm-rights [--title ..] [--notes ..]
//           (ebook/music/video, 파일 이름순 업로드. --confirm-rights = 직접 만들었거나 배포 권한이 있어
//            저작권 침해가 없음을 확인. 관리자가 아닌 계정은 관리자 승인 후 공개)
//   node store.mjs reviews [--status pending|rejected|approved]   (관리자: 콘텐츠 승인 목록)
//   node store.mjs approve <id> [id ...]                          (관리자: 승인 → 공개)
//   node store.mjs reject <id> [id ...] [--reason "사유"]          (관리자: 반려 / 승인된 것 내리기)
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

// process.exit() 는 열린 fetch 연결이 있으면 Windows 에서 libuv assertion 을 낸다 → 예외로 빠져나가 exitCode 만 설정
class CliError extends Error {}
function die(msg) { throw new CliError(msg); }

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
    creator: opt.creator ?? base.creator ?? '',
    category: opt.category ?? base.category ?? '기타',
    website: opt.website ?? base.website ?? '',
  };
  if (!fields.name) die('--name 이 필요합니다.');
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, String(v));
  if (!base.slug) fd.set('kind', opt.kind || 'app');
  if (opt.icon) {
    const ext = path.extname(opt.icon).toLowerCase();
    const type = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' }[ext];
    if (!type) die('아이콘은 PNG/JPG/WEBP 만 가능합니다.');
    fd.set('icon', new Blob([await fileBlob(opt.icon)], { type }), path.basename(opt.icon));
  }
  return fd;
}

const { pos: [cmd, ...pos], opt } = parseArgs(process.argv.slice(2));

async function main() {
const cfg = cmd && cmd !== 'help' ? loadConfig() : null;
switch (cmd) {
  case 'whoami': out((await call(cfg, 'GET', '/api/me')).user); break;
  case 'categories': {
    const m = await call(cfg, 'GET', '/api/meta');
    out({ kinds: Object.fromEntries(Object.entries(m.kinds).map(([k, v]) => [k, { platforms: v.platforms, categories: v.categories }])), extensions: m.extensions, maxUploadMb: m.maxUploadMb });
    break;
  }
  case 'apps': {
    const { apps } = await call(cfg, 'GET', `/api/my/apps${opt.all ? '?all=1' : ''}`);
    out(apps.filter((a) => !opt.kind || a.kind === opt.kind)
      .map(({ slug, kind, name, creator, owner, platforms, downloads, pending, rejected, updated_at }) => ({ slug, kind, name, creator, owner, platforms, downloads, pending, rejected, updated: new Date(updated_at).toISOString() })));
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
    if (!slug) die('usage: deploy <slug> ... (help 참고)');
    const { app } = await call(cfg, 'GET', `/api/apps/${encodeURIComponent(slug)}`);
    const page = `${cfg.url}/#/app/${slug}`;
    const notes = readText(opt, 'notes') || '';

    // 웹앱 URL 등록/갱신
    if (opt.url) {
      if (app.kind !== 'app') die('웹앱 URL 은 kind=app 항목에만 등록할 수 있습니다.');
      const fd = new FormData();
      fd.set('platform', 'web');
      fd.set('url', String(opt.url));
      fd.set('version', opt.version ? String(opt.version) : '');
      fd.set('notes', notes);
      const r = await call(cfg, 'POST', `/api/apps/${encodeURIComponent(slug)}/releases`, fd);
      out({ ok: true, updated: r.updated, page, url: opt.url });
      break;
    }

    const files = opt.file ? [opt.file] : pos.slice(1);
    if (!files.length) die('올릴 파일이 없습니다. --file <path> (앱) 또는 파일 경로들 (미디어), 웹앱은 --url');
    if (app.kind !== 'app' && !opt['confirm-rights']) {
      die('전자책·음악·동영상은 --confirm-rights 가 필요합니다: 직접 만들었거나 저작권자에게 배포 허락을 받아 다른 사람의 권리를 침해하지 않는 콘텐츠일 때만 붙이세요. 저작권에 문제가 있는 콘텐츠는 승인되지 않습니다.');
    }
    const upload = async (file, platform, title) => {
      const fd = new FormData();
      fd.set('platform', platform);
      fd.set('version', opt.version ? String(opt.version) : '');
      if (title) fd.set('title', title);
      fd.set('notes', notes);
      if (opt['confirm-rights']) fd.set('rights_confirmed', '1');
      fd.set('file', await fileBlob(file), path.basename(file));
      const size = fs.statSync(file).size;
      console.error(`업로드 중: ${path.basename(file)} (${(size / 1048576).toFixed(1)} MB, ${platform}) …`);
      return call(cfg, 'POST', `/api/apps/${encodeURIComponent(slug)}/releases`, fd);
    };

    if (app.kind === 'app') {
      if (files.length !== 1) die('앱은 한 번에 파일 하나만 올립니다.');
      if (!opt.version) die('--version 이 필요합니다.');
      const platform = opt.platform || (path.extname(files[0]).toLowerCase() === '.apk' ? 'android' : 'windows');
      await upload(files[0], platform);
      const d = await call(cfg, 'GET', `/api/apps/${encodeURIComponent(slug)}`);
      const r = d.releases.find((x) => x.platform === platform && x.version === String(opt.version));
      out({ ok: true, page, download: cfg.url + r.url, sha256: r.sha256, size: r.size });
      break;
    }

    // ebook / music / video: 파일 이름순으로 하나씩
    const sorted = [...files].sort((x, y) => path.basename(x).localeCompare(path.basename(y), 'ko', { numeric: true }));
    const results = [];
    for (const file of sorted) {
      const title = sorted.length === 1 && opt.title ? String(opt.title) : '';
      const { id, status } = await upload(file, app.kind, title);
      results.push({ id, status, file: path.basename(file) });
    }
    const d = await call(cfg, 'GET', `/api/apps/${encodeURIComponent(slug)}`);
    const byId = new Map(d.releases.map((r) => [r.id, r]));
    out({ ok: true, page,
      note: results.some((x) => x.status === 'pending') ? '관리자 승인 후 공개됩니다.' : undefined,
      uploaded: results.map(({ id, status, file }) => {
        const r = byId.get(id);
        return { id, status, file, title: r?.title, download: r && cfg.url + r.url, stream: r?.stream ? cfg.url + r.stream : null };
      }) });
    break;
  }
  case 'reviews': {
    const status = opt.status || 'pending';
    const { items } = await call(cfg, 'GET', `/api/admin/reviews?status=${encodeURIComponent(status)}`);
    out(items.map((it) => ({
      id: it.id, status: it.status, item: it.app.name, slug: it.app.slug, kind: it.app.kind, owner: it.app.owner,
      title: it.title, file: it.file_name, size: it.size, uploaded: new Date(it.created_at).toISOString(),
      rights_confirmed: Boolean(it.rights_confirmed_at), review_note: it.review_note || undefined,
      preview: it.stream ? cfg.url + it.stream : cfg.url + it.url,
    })));
    break;
  }
  case 'approve':
  case 'reject': {
    if (!pos.length) die(`usage: ${cmd} <id> [id ...]${cmd === 'reject' ? ' [--reason "사유"]' : ''}`);
    const body = JSON.stringify({ ids: pos.map(Number), action: cmd, note: opt.reason ? String(opt.reason) : '' });
    const res = await fetch(cfg.url + '/api/admin/reviews', { method: 'POST', headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json' }, body });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) die(`${data.error || res.statusText} (HTTP ${res.status})`);
    out(data);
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
}

main().catch((e) => {
  if (!(e instanceof CliError)) throw e;
  console.error(`오류: ${e.message}`);
  process.exitCode = 1;
});
