'use strict';

const state = { user: null, meta: null };
const $view = document.getElementById('view');
const PLATFORM_LABEL = { windows: 'PC (Windows)', android: 'Android', web: '웹앱', ebook: '전자책', music: '음악', video: '동영상' };
const KIND_TEXT = {
  app:   { label: '앱',     name: '앱 이름',        creator: '개발사 / 제작자', icon: '아이콘',     add: '새 버전 업로드', items: '모든 버전' },
  ebook: { label: '전자책', name: '책 제목',        creator: '저자',            icon: '표지 이미지', add: '파일 추가',      items: '파일' },
  music: { label: '음악',   name: '앨범 / 곡 제목', creator: '아티스트',        icon: '앨범 아트',   add: '트랙 추가',      items: '트랙 목록' },
  video: { label: '동영상', name: '영상 제목',      creator: '제작자 / 채널',   icon: '썸네일',      add: '영상 추가',      items: '영상 목록' },
};
// 이 스토어의 소스 저장소 (직접 운영하려면 받아서 쓰도록 안내)
const SOURCE_URL = 'https://github.com/dongja94/storeapp';
const TYPE_TABS = [['', '전체'], ['windows', 'PC'], ['android', 'Android'], ['web', '웹앱'], ['ebook', '전자책'], ['music', '음악'], ['video', '동영상']];
// 콘텐츠(전자책·음악·동영상) 저작권 안내와 승인 정책
const RIGHTS_CONFIRM = '올리는 모든 파일은 제가 직접 만들었거나 저작권자로부터 배포 허락을 받은 것이며, 다른 사람의 저작권·초상권 등 어떤 권리도 침해하지 않음을 확인합니다.';
const REVIEW_POLICY = '전자책·음악·동영상은 관리자 승인 후 공개됩니다. 저작권에 문제가 있거나 권리 관계를 확인할 수 없는 콘텐츠는 승인되지 않으며, 승인된 뒤에도 문제가 확인되면 비공개 처리되거나 삭제될 수 있습니다.';
const DEFAULT_REJECT = '저작권 등 권리 관계를 확인할 수 없어 승인되지 않았습니다.';
const statusTag = (r) => (r.status === 'pending' ? '<span class="tag st-pending">검토 중</span>'
  : r.status === 'rejected' ? '<span class="tag st-rejected">반려됨</span>' : '');
const rejectNote = (r) => (r.status === 'rejected' && r.review_note ? `<div class="notes reject-note">반려 사유: ${esc(r.review_note)}</div>` : '');
const typeKind = (t) => (['windows', 'android', 'web'].includes(t) ? 'app' : t || null);

// ---------- utils ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtSize = (n) => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`;
const fmtDate = (t) => new Date(t).toLocaleDateString('ko-KR', { year: 'numeric', month: 'short', day: 'numeric' });
const fmtNum = (n) => Number(n || 0).toLocaleString('ko-KR');
const hostOf = (u) => { try { return new URL(u).host; } catch { return u; } };
const enc = encodeURIComponent;

function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('on');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove('on'), 2600);
}

async function api(path, { method = 'GET', body, form } = {}) {
  const headers = { 'X-Requested-With': 'storeweb' };
  let payload;
  if (form) payload = form;
  else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await fetch(path, { method, headers, body: payload, credentials: 'same-origin' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `요청 실패 (${res.status})`), { status: res.status });
  return data;
}

// 업로드 진행률이 필요한 요청은 XHR 사용
function uploadWithProgress(path, form, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', path);
    xhr.setRequestHeader('X-Requested-With', 'storeweb');
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      let data = {};
      try { data = JSON.parse(xhr.responseText); } catch { /* empty */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data);
      else reject(new Error(data.error || (xhr.status === 413 ? '파일이 너무 큽니다.' : `업로드 실패 (${xhr.status})`)));
    };
    xhr.onerror = () => reject(new Error('네트워크 오류로 업로드에 실패했습니다.'));
    xhr.send(form);
  });
}

function iconHtml(app, size = '') {
  const cls = `icon ${size} kind-${app.kind}`;
  if (app.icon) return `<img class="${cls}" src="${esc(app.icon)}" alt="">`;
  let h = 0;
  for (const c of app.name) h = (h * 31 + c.charCodeAt(0)) % 360;
  const glyph = { ebook: '📖', music: '♪', video: '▶' }[app.kind] || esc([...app.name][0] || '?');
  return `<div class="${cls}" style="background:hsl(${h} 60% 48%)">${glyph}</div>`;
}
const platformTags = (ps) => ps.map((p) => `<span class="tag ${p}">${PLATFORM_LABEL[p] || esc(p)}</span>`).join('');

function detectPlatform() {
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return 'android';
  if (/Windows/i.test(ua)) return 'windows';
  return null;
}
// Begent 계정(SSO) 로그인 주소. 로그인 후 돌아올 SPA 경로(hash)를 넘긴다
function ssoLoginHref(next) {
  const h = next && !/^#\/(login|register|sso-link)/.test(next) ? next : '#/my';
  return `/auth/sso/start?return=${enc('/' + h)}`;
}
function hashQuery() {
  const q = location.hash.split('?')[1];
  return new URLSearchParams(q || '');
}

// ---------- nav ----------
function renderNav() {
  const nav = document.getElementById('nav');
  if (state.user) {
    nav.innerHTML = `
      <a href="#/">둘러보기</a>
      <a href="#/my">${state.user.isAdmin ? '전체 관리' : '내 항목'}</a>
      ${state.user.isAdmin ? `<a href="#/review">승인 대기${state.user.pendingReviews ? ` <span class="count">${state.user.pendingReviews}</span>` : ''}</a>` : ''}
      <a href="#/new" class="btn btn-primary btn-sm" style="color:#fff">+ 등록</a>
      <a href="#/account" class="who" title="계정">${esc(state.user.username)}</a>
      <button class="link" id="logout">로그아웃</button>`;
    document.getElementById('logout').onclick = async () => {
      const r = await api('/api/auth/logout', { method: 'POST' });
      state.user = null;
      localStorage.removeItem(REMEMBER_KEY);   // 직접 로그아웃하면 자동 로그인하지 않는다
      if (r.redirect) { location.href = r.redirect; return; }   // Begent 계정에서도 로그아웃
      renderNav();
      toast('로그아웃되었습니다.');
      location.hash = '#/';
    };
  } else {
    nav.innerHTML = `<a href="#/">둘러보기</a><a href="#/login" class="btn btn-primary btn-sm" style="color:#fff" id="navLogin">로그인</a>`;
    document.getElementById('navLogin').onclick = (e) => {
      if (!state.meta?.sso.enabled) return;
      e.preventDefault();
      location.href = ssoLoginHref(location.hash);
    };
  }
}

// ---------- router ----------
const routes = [
  [/^\/?$/, pageHome],
  [/^\/app\/([^/]+)$/, pageDetail],
  [/^\/app\/([^/]+)\/edit$/, pageEdit, true],
  [/^\/app\/([^/]+)\/release$/, pageRelease, true],
  [/^\/new$/, pageEdit, true],
  [/^\/my$/, pageMy, true],
  [/^\/review$/, pageReview, true],
  [/^\/account$/, pageAccount, true],
  [/^\/login$/, pageLogin],
  [/^\/register$/, pageLogin],
  [/^\/sso-link$/, pageSsoLink],
];

async function router() {
  const path = decodeURIComponent(location.hash.replace(/^#/, '').split('?')[0]) || '/';
  for (const [re, fn, auth] of routes) {
    const m = path.match(re);
    if (!m) continue;
    if (auth && !state.user) { sessionStorage.setItem('next', location.hash); location.hash = '#/login'; return; }
    window.scrollTo(0, 0);
    try { await fn(...m.slice(1)); }
    catch (e) { $view.innerHTML = `<div class="empty">${esc(e.message)}<br><br><a href="#/">처음으로</a></div>`; }
    return;
  }
  $view.innerHTML = `<div class="empty">페이지를 찾을 수 없습니다.<br><br><a href="#/">처음으로</a></div>`;
}

// ---------- home ----------
const homeFilter = { type: '', q: '', category: '', sort: 'recent' };

async function pageHome() {
  document.title = 'Begent Store — AI로 만든 앱과 콘텐츠';
  $view.innerHTML = `
    <div class="hero">
      <div>
        <h1>Begent Store</h1>
        <div class="tagline">AI로 만든 앱과 콘텐츠를 나누는 스토어</div>
        <div class="muted">AI와 함께 만든 앱(PC · Android · 웹앱), 전자책, 음악, 동영상을 올리고 받아 보는 곳입니다.<br>
          아이디어를 AI로 직접 만들어 냈다면 여기에 올려 다른 사람들과 나누고, 다른 사람이 만든 것도 써 보세요.</div>
      </div>
      <div class="source-box">
        <a class="btn btn-sm gh-link" href="${SOURCE_URL}" target="_blank" rel="noopener"><svg class="gh-mark" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg> 소스 코드</a>
        <a class="btn btn-sm" href="${SOURCE_URL}/archive/refs/heads/main.zip">⬇ ZIP 다운로드</a>
        <div class="muted" style="font-size:12px">이 스토어는 오픈 소스입니다. 받아서 직접 운영해 보세요.</div>
      </div>
    </div>
    <div class="about-strip">
      <div><strong>🤖 AI로 만든 결과물</strong><span>AI 코딩 도구로 만든 앱, AI와 함께 쓴 책, AI로 만든 음악·영상을 모읍니다.</span></div>
      <div><strong>⬇ 무료로 받기</strong><span>설치 파일·APK 를 받거나, 웹앱·음악·영상·PDF 는 브라우저에서 바로 실행·재생합니다.</span></div>
      <div><strong>⬆ 누구나 올리기</strong><span>Begent 계정으로 로그인하면 바로 올릴 수 있습니다. 전자책·음악·동영상은 저작권 확인 후 공개됩니다.</span></div>
    </div>
    <div class="seg seg-scroll" id="seg">${TYPE_TABS.map(([t, l]) => `<button data-t="${t}">${l}</button>`).join('')}</div>
    <div class="toolbar">
      <input type="search" id="q" placeholder="이름, 저자, 아티스트로 검색" value="${esc(homeFilter.q)}">
      <select id="cat"></select>
      <select id="sort"><option value="recent">최근 업데이트순</option><option value="popular" ${homeFilter.sort === 'popular' ? 'selected' : ''}>인기순</option></select>
    </div>
    <div id="list"><div class="muted">불러오는 중…</div></div>`;

  const seg = document.getElementById('seg');
  const cat = document.getElementById('cat');
  const sync = () => {
    seg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.t === homeFilter.type));
    const kind = typeKind(homeFilter.type);
    cat.hidden = !kind;
    if (kind) {
      const cats = state.meta.kinds[kind].categories;
      if (!cats.includes(homeFilter.category)) homeFilter.category = '';
      cat.innerHTML = `<option value="">모든 카테고리</option>${cats.map((c) => `<option ${c === homeFilter.category ? 'selected' : ''}>${esc(c)}</option>`).join('')}`;
    } else homeFilter.category = '';
  };
  sync();
  seg.onclick = (e) => { const b = e.target.closest('button'); if (!b) return; homeFilter.type = b.dataset.t; sync(); load(); };
  let t;
  document.getElementById('q').oninput = (e) => { clearTimeout(t); t = setTimeout(() => { homeFilter.q = e.target.value.trim(); load(); }, 250); };
  cat.onchange = (e) => { homeFilter.category = e.target.value; load(); };
  document.getElementById('sort').onchange = (e) => { homeFilter.sort = e.target.value; load(); };

  async function load() {
    const params = new URLSearchParams(Object.entries(homeFilter).filter(([, v]) => v));
    const { apps } = await api(`/api/apps?${params}`);
    const list = document.getElementById('list');
    if (!list) return;
    if (!apps.length) {
      const filtered = homeFilter.q || homeFilter.type || homeFilter.category;
      list.innerHTML = `<div class="empty">${filtered ? '조건에 맞는 항목이 없습니다.' : '아직 등록된 항목이 없습니다.'}<br><br>
        <a href="${state.user ? '#/new' : '#/login'}" class="btn btn-primary" style="color:#fff">첫 번째로 올려 보기</a></div>`;
      return;
    }
    list.innerHTML = `<div class="grid">${apps.map((a) => `
      <a class="app-card" href="#/app/${enc(a.slug)}">
        ${iconHtml(a)}
        <div class="meta">
          <div class="name">${esc(a.name)}</div>
          <div class="summary">${esc(a.creator ? `${a.creator}${a.summary ? ' · ' + a.summary : ''}` : (a.summary || a.category))}</div>
          <div class="tags">${platformTags(a.platforms)}<span class="tag">${a.kind === 'app' && a.platforms.length === 1 && a.platforms[0] === 'web' ? '▶' : '↓'} ${fmtNum(a.downloads)}</span></div>
        </div>
      </a>`).join('')}</div>`;
  }
  await load();
}

// ---------- detail ----------
async function pageDetail(slug) {
  const { app, releases, isOwner } = await api(`/api/apps/${enc(slug)}`);
  const K = KIND_TEXT[app.kind] || KIND_TEXT.app;
  document.title = `${app.name} — Begent Store`;
  const waiting = isOwner && app.kind !== 'app' && (app.pending || app.rejected) ? `<div class="notice ${app.rejected && !app.pending ? 'bad' : ''}">
      ${app.pending ? `검토 중인 파일 <strong>${app.pending}개</strong>는 관리자 승인 후 공개됩니다. ` : ''}
      ${app.rejected ? `반려된 파일 <strong>${app.rejected}개</strong>는 공개되지 않습니다. 사유는 아래 목록에서 확인하세요. ` : ''}
      ${state.user?.isAdmin && app.pending ? '<a href="#/review">승인하러 가기 →</a>' : ''}</div>` : '';
  const ownerBar = isOwner ? `<div class="dl-box">
      <a class="btn btn-primary" href="#/app/${enc(app.slug)}/release" style="color:#fff">+ ${K.add}</a>
      <a class="btn" href="#/app/${enc(app.slug)}/edit">정보 수정</a></div>` : '';

  let main = '';
  let list = '';
  if (app.kind === 'app') [main, list] = renderAppBody(app, releases, isOwner);
  else if (app.kind === 'music') [main, list] = renderMusicBody(releases, isOwner);
  else if (app.kind === 'video') [main, list] = renderVideoBody(releases, isOwner);
  else [main, list] = renderEbookBody(releases, isOwner);

  $view.innerHTML = `
    <div class="detail-head">
      ${iconHtml(app, 'lg')}
      <div class="info">
        <div class="kind-label">${K.label} · ${esc(app.category)}</div>
        <h1>${esc(app.name)}</h1>
        <div class="by">${app.creator ? `<strong>${esc(app.creator)}</strong> · ` : ''}올린 사람 ${esc(app.owner)} · ${app.kind === 'app' ? '다운로드' : '받기'} ${fmtNum(app.downloads)}회 · 업데이트 ${fmtDate(app.updated_at)}</div>
        <div class="tags">${platformTags(app.platforms)}</div>
        ${app.summary ? `<p>${esc(app.summary)}</p>` : ''}
        ${app.kind === 'app' ? main : ''}
        ${ownerBar}
      </div>
    </div>
    ${waiting}
    ${app.kind !== 'app' ? main : ''}
    ${isOwner && app.kind === 'app' ? updateApiBox(app) : ''}
    ${app.description ? `<h2>소개</h2><div class="card desc">${esc(app.description)}</div>` : ''}
    ${app.website ? `<p>웹사이트: <a href="${esc(app.website)}" target="_blank" rel="noopener noreferrer nofollow">${esc(app.website)}</a></p>` : ''}
    <h2>${K.items}</h2>
    ${releases.length ? list : '<div class="empty">아직 올라온 파일이 없습니다.</div>'}`;

  $view.querySelectorAll('[data-del]').forEach((b) => b.onclick = async () => {
    if (!confirm('이 항목을 삭제할까요? 되돌릴 수 없습니다.')) return;
    try { await api(`/api/releases/${b.dataset.del}`, { method: 'DELETE' }); toast('삭제되었습니다.'); pageDetail(slug); }
    catch (e) { toast(e.message); }
  });
  if (app.kind === 'music') wireMusic(releases);
  if (app.kind === 'video') wireVideo(releases);
}

// 앱 주인에게: 앱에서 새 버전을 확인할 때 쓰는 ID 와 API 주소 (규격: /docs/update-api)
function updateApiBox(app) {
  const base = location.origin;
  const api = `${base}/api/v1/apps/${enc(app.slug)}/version`;
  return `<details class="card api-box">
    <summary><strong>업데이트 확인 API</strong> <span class="muted">— 앱에서 새 버전 알림을 띄울 때</span></summary>
    <div class="api-rows">
      <div><span class="muted">앱 ID (slug)</span><code>${esc(app.slug)}</code></div>
      <div><span class="muted">버전 확인</span><code>GET ${esc(api)}?platform=android&amp;current=1.0.0</code></div>
      <div><span class="muted">다운로드 페이지</span><code>${esc(`${base}/app/${enc(app.slug)}`)}</code></div>
      <div><span class="muted">최신 파일 바로 받기</span><code>${esc(`${base}/app/${enc(app.slug)}/download/{windows|android}`)}</code></div>
    </div>
    <p class="muted" style="font-size:13px;margin:8px 0 0">앱의 버전 문자열을 스토어에 올리는 버전(예: 1.2.0)과 같게 맞추세요. <a href="/docs/update-api" target="_blank" rel="noopener">API 규격서</a></p>
  </details>`;
}

const delBtn = (r, isOwner) => (isOwner ? `<button class="btn btn-sm btn-danger" data-del="${r.id}">삭제</button>` : '');
const hashLine = (r) => `<div class="hash" title="SHA-256">SHA-256 ${esc(r.sha256)}</div>`;

function renderAppBody(app, releases, isOwner) {
  const latest = {};
  for (const r of releases) if (!latest[r.platform]) latest[r.platform] = r;
  const mine = detectPlatform();
  const order = ['windows', 'android'].sort((a, b) => (b === mine) - (a === mine));
  let buttons = order.filter((p) => latest[p]).map((p) => {
    const r = latest[p];
    return `<a class="dl-btn ${p} ${p === mine ? 'recommended' : ''}" href="${r.url}">
      <span>⬇ ${PLATFORM_LABEL[p]} 다운로드</span>
      <small>v${esc(r.version)} · ${fmtSize(r.size)} · ${esc(r.format.toUpperCase())}${p === mine ? ' · 내 기기' : ''}</small></a>`;
  }).join('');
  if (latest.web) {
    buttons = `<a class="dl-btn web" href="${latest.web.url}" target="_blank" rel="noopener">
      <span>▶ 웹에서 실행</span><small>${esc(hostOf(latest.web.link))}${latest.web.version ? ` · v${esc(latest.web.version)}` : ''} · 설치 필요 없음</small></a>` + buttons;
  }
  const main = `<div class="dl-box">${buttons || '<span class="muted">아직 올라온 배포 파일이 없습니다.</span>'}</div>
    ${latest.android ? '<p class="muted" style="font-size:13px">Android: APK 설치 시 “출처를 알 수 없는 앱 설치” 허용이 필요할 수 있습니다.</p>' : ''}`;
  const list = `<div class="table-scroll"><table class="releases">
    <thead><tr><th>버전</th><th>플랫폼</th><th>파일</th><th>날짜</th><th>${'이용'}</th><th></th></tr></thead>
    <tbody>${releases.map((r) => `
      <tr>
        <td><strong>${r.version ? 'v' + esc(r.version) : '—'}</strong>${r.notes ? `<div class="notes">${esc(r.notes)}</div>` : ''}</td>
        <td><span class="tag ${r.platform}">${PLATFORM_LABEL[r.platform]}</span></td>
        <td>${r.platform === 'web'
          ? `<a href="${r.url}" target="_blank" rel="noopener">${esc(r.link)}</a>`
          : `${esc(r.file_name)} <span class="muted">(${fmtSize(r.size)})</span>${hashLine(r)}`}</td>
        <td style="white-space:nowrap">${fmtDate(r.created_at)}</td>
        <td>${fmtNum(r.downloads)}</td>
        <td style="white-space:nowrap"><a class="btn btn-sm" href="${r.url}" ${r.platform === 'web' ? 'target="_blank" rel="noopener"' : ''}>${r.platform === 'web' ? '열기' : '받기'}</a> ${delBtn(r, isOwner)}</td>
      </tr>`).join('')}</tbody></table></div>`;
  return [main, list];
}

function renderEbookBody(releases, isOwner) {
  const first = releases[0];
  const readable = releases.find((r) => r.stream);
  const main = first ? `<div class="dl-box">
      ${readable ? `<a class="dl-btn ebook" href="${readable.stream}" target="_blank" rel="noopener"><span>📖 바로 읽기</span><small>${esc(readable.format.toUpperCase())} · 브라우저에서 열기</small></a>` : ''}
      <a class="dl-btn ebook-dl" href="${first.url}"><span>⬇ 다운로드</span><small>${esc(first.format.toUpperCase())} · ${fmtSize(first.size)}</small></a>
    </div>` : '';
  const list = `<div class="item-list">${releases.map((r) => `
    <div class="item-row">
      <div class="meta"><strong>${esc(r.title || r.file_name)}</strong> <span class="tag">${esc(r.format.toUpperCase())}</span> ${statusTag(r)}
        <div class="muted" style="font-size:13px">${fmtSize(r.size)} · ${fmtDate(r.created_at)} · 받기 ${fmtNum(r.downloads)}</div>
        ${r.notes ? `<div class="notes">${esc(r.notes)}</div>` : ''}${rejectNote(r)}${hashLine(r)}</div>
      <div class="actions">${r.stream ? `<a class="btn btn-sm" href="${r.stream}" target="_blank" rel="noopener">읽기</a>` : ''}
        <a class="btn btn-sm" href="${r.url}">다운로드</a> ${delBtn(r, isOwner)}</div>
    </div>`).join('')}</div>`;
  return [main, list];
}

function renderMusicBody(releases, isOwner) {
  const playable = releases.filter((r) => r.stream);
  const main = playable.length ? `<div class="player card">
      <div class="now"><span class="muted">재생 중</span> <strong id="nowTitle">${esc(playable[0].title)}</strong></div>
      <audio id="audio" controls preload="none" src="${playable[0].stream}"></audio>
    </div>` : '';
  const list = `<div class="item-list tracks">${releases.map((r, i) => `
    <div class="item-row track" data-id="${r.id}">
      ${r.stream ? `<button class="play" data-play="${r.id}" aria-label="재생">▶</button>` : `<span class="play off">${i + 1}</span>`}
      <div class="meta"><span class="num">${i + 1}.</span> <strong>${esc(r.title || r.file_name)}</strong>
        <span class="muted" style="font-size:13px">${esc(r.format.toUpperCase())} · ${fmtSize(r.size)}</span> ${statusTag(r)}
        ${r.notes ? `<div class="notes">${esc(r.notes)}</div>` : ''}${rejectNote(r)}</div>
      <div class="actions"><a class="btn btn-sm" href="${r.url}">다운로드</a> ${delBtn(r, isOwner)}</div>
    </div>`).join('')}</div>`;
  return [main, list];
}

function wireMusic(releases) {
  const audio = document.getElementById('audio');
  if (!audio) return;
  const playable = releases.filter((r) => r.stream);
  let idx = 0;
  const mark = () => $view.querySelectorAll('.track').forEach((el) => el.classList.toggle('playing', Number(el.dataset.id) === playable[idx].id));
  const play = (i) => {
    idx = i;
    audio.src = playable[i].stream;
    document.getElementById('nowTitle').textContent = playable[i].title;
    audio.play().catch(() => {});
    mark();
  };
  $view.querySelectorAll('[data-play]').forEach((b) => b.onclick = () => play(playable.findIndex((r) => r.id === Number(b.dataset.play))));
  audio.onended = () => { if (idx + 1 < playable.length) play(idx + 1); };
  mark();
}

function renderVideoBody(releases, isOwner) {
  const playable = releases.filter((r) => r.stream);
  const main = playable.length ? `<div class="video-wrap">
      <video id="video" controls preload="metadata" playsinline src="${playable[0].stream}"></video>
      <div class="now"><strong id="nowTitle">${esc(playable[0].title)}</strong></div>
    </div>` : '';
  const list = `<div class="item-list">${releases.map((r, i) => `
    <div class="item-row track" data-id="${r.id}">
      ${r.stream ? `<button class="play" data-play="${r.id}" aria-label="재생">▶</button>` : `<span class="play off">${i + 1}</span>`}
      <div class="meta"><strong>${esc(r.title || r.file_name)}</strong> ${statusTag(r)}
        <div class="muted" style="font-size:13px">${esc(r.format.toUpperCase())} · ${fmtSize(r.size)} · ${fmtDate(r.created_at)}${r.stream ? '' : ' · 브라우저 재생 불가, 다운로드해서 보세요'}</div>
        ${r.notes ? `<div class="notes">${esc(r.notes)}</div>` : ''}${rejectNote(r)}</div>
      <div class="actions"><a class="btn btn-sm" href="${r.url}">다운로드</a> ${delBtn(r, isOwner)}</div>
    </div>`).join('')}</div>`;
  return [main, list];
}

function wireVideo(releases) {
  const video = document.getElementById('video');
  if (!video) return;
  const playable = releases.filter((r) => r.stream);
  let cur = playable[0].id;
  const mark = () => $view.querySelectorAll('.track').forEach((el) => el.classList.toggle('playing', Number(el.dataset.id) === cur));
  $view.querySelectorAll('[data-play]').forEach((b) => b.onclick = () => {
    const r = playable.find((x) => x.id === Number(b.dataset.play));
    cur = r.id;
    video.src = r.stream;
    document.getElementById('nowTitle').textContent = r.title;
    video.play().catch(() => {});
    mark();
    video.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
  mark();
}

// ---------- create / edit ----------
async function pageEdit(slug) {
  const editing = Boolean(slug);
  let app = { kind: hashQuery().get('kind') || 'app', name: '', creator: '', summary: '', description: '', category: '기타', website: '' };
  if (!state.meta.kinds[app.kind]) app.kind = 'app';
  if (editing) {
    const data = await api(`/api/apps/${enc(slug)}`);
    if (!data.isOwner) throw new Error('이 항목을 수정할 권한이 없습니다.');
    app = data.app;
  }
  document.title = `${editing ? '정보 수정' : '새로 등록'} — Begent Store`;
  $view.innerHTML = `
    <h1>${editing ? '정보 수정' : '새로 등록'}</h1>
    <p class="muted">${editing ? '' : 'AI로 만든 앱이나 콘텐츠를 올려 주세요. 먼저 정보를 등록한 뒤, 다음 단계에서 파일(또는 웹앱 URL)을 올립니다.'}</p>
    <form class="form card" id="f">
      ${editing ? '' : `<div class="field"><span>종류</span>
        <div class="seg" id="kindSeg">${Object.entries(KIND_TEXT).map(([k, t]) => `<button type="button" data-k="${k}">${t.label}</button>`).join('')}</div>
        <div class="muted" style="font-size:13px;margin-top:6px" id="kindHint"></div></div>`}
      <label class="field"><span id="lName"></span><input type="text" name="name" maxlength="80" required value="${esc(app.name)}"></label>
      <label class="field"><span id="lCreator"></span><input type="text" name="creator" maxlength="80" value="${esc(app.creator)}"></label>
      <label class="field"><span>한 줄 소개 <small>(140자)</small></span><input type="text" name="summary" maxlength="140" value="${esc(app.summary)}"></label>
      <label class="field"><span>카테고리</span><select name="category" id="catSel"></select></label>
      <label class="field"><span>상세 설명</span><textarea name="description" maxlength="10000">${esc(app.description)}</textarea></label>
      <label class="field"><span>웹사이트 <small>(선택)</small></span><input type="url" name="website" placeholder="https://" value="${esc(app.website)}"></label>
      <label class="field"><span id="lIcon"></span><input type="file" name="icon" accept="image/png,image/jpeg,image/webp"></label>
      <div class="error" id="err"></div>
      <div style="display:flex;gap:10px;justify-content:space-between;flex-wrap:wrap">
        <button class="btn-primary" type="submit">${editing ? '저장' : '등록하고 파일 올리기'}</button>
        ${editing ? '<button type="button" class="btn-danger" id="delApp">삭제</button>' : ''}
      </div>
    </form>`;
  const f = document.getElementById('f');
  const HINT = {
    app: 'PC(Windows) 설치 파일, Android APK, 또는 웹앱 URL 을 올릴 수 있습니다.',
    ebook: 'EPUB, PDF, MOBI, AZW3, CBZ, TXT 파일을 올릴 수 있습니다. PDF 는 브라우저에서 바로 읽을 수 있습니다.',
    music: 'MP3, M4A, FLAC, OGG, WAV 등. 여러 곡을 올리면 앨범 트랙 목록이 되고 페이지에서 바로 재생됩니다.',
    video: 'MP4, WEBM, MOV, MKV 등. 여러 개를 올리면 회차 목록이 됩니다. MP4·WEBM 은 페이지에서 바로 재생됩니다.',
  };
  const applyKind = (kind) => {
    app.kind = kind;
    const K = KIND_TEXT[kind];
    document.getElementById('lName').innerHTML = `${K.name} *`;
    document.getElementById('lCreator').innerHTML = `${K.creator} <small>(선택)</small>`;
    document.getElementById('lIcon').innerHTML = `${K.icon} <small>(PNG/JPG/WEBP, 5MB 이하${kind === 'ebook' ? ', 세로 2:3 권장' : ', 정사각형 권장'})</small>`;
    const cats = state.meta.kinds[kind].categories;
    document.getElementById('catSel').innerHTML = cats.map((c) => `<option ${c === app.category ? 'selected' : ''}>${esc(c)}</option>`).join('');
    const seg = document.getElementById('kindSeg');
    if (seg) {
      seg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.k === kind));
      document.getElementById('kindHint').textContent = HINT[kind] + (kind === 'app' ? '' : ' 올린 파일은 관리자 승인 후 공개되며, 저작권에 문제가 있는 콘텐츠는 승인되지 않습니다.');
    }
  };
  const seg = document.getElementById('kindSeg');
  if (seg) seg.onclick = (e) => { const b = e.target.closest('button'); if (b) applyKind(b.dataset.k); };
  applyKind(app.kind);

  f.onsubmit = async (e) => {
    e.preventDefault();
    const btn = f.querySelector('[type=submit]');
    btn.disabled = true;
    const form = new FormData(f);
    if (!editing) form.set('kind', app.kind);
    if (!form.get('icon')?.size) form.delete('icon');
    try {
      const r = await api(editing ? `/api/apps/${enc(slug)}` : '/api/apps', { method: editing ? 'PUT' : 'POST', form });
      toast(editing ? '저장되었습니다.' : '등록되었습니다. 파일을 올려 주세요.');
      location.hash = editing ? `#/app/${enc(r.slug)}` : `#/app/${enc(r.slug)}/release`;
    } catch (err) {
      document.getElementById('err').textContent = err.message;
      btn.disabled = false;
    }
  };
  const del = document.getElementById('delApp');
  if (del) del.onclick = async () => {
    if (!confirm(`'${app.name}' 과(와) 올라간 모든 파일을 삭제할까요? 되돌릴 수 없습니다.`)) return;
    try { await api(`/api/apps/${enc(slug)}`, { method: 'DELETE' }); toast('삭제되었습니다.'); location.hash = '#/my'; }
    catch (err) { toast(err.message); }
  };
}

// ---------- upload ----------
async function pageRelease(slug) {
  const { app, releases, isOwner } = await api(`/api/apps/${enc(slug)}`);
  if (!isOwner) throw new Error('이 항목에 올릴 권한이 없습니다.');
  document.title = `${KIND_TEXT[app.kind].add} — ${app.name}`;
  if (app.kind === 'app') return renderAppUpload(app, releases);
  return renderMediaUpload(app);
}

function dropzoneHtml(multiple) {
  return `<label class="dropzone" id="drop"><input type="file" id="file" ${multiple ? 'multiple' : ''}><span id="dropText"></span></label>`;
}
function wireDropzone(onFiles) {
  const drop = document.getElementById('drop');
  const input = document.getElementById('file');
  input.onchange = () => onFiles(input.files);
  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer.files.length) { input.files = e.dataTransfer.files; onFiles(input.files); } };
  return input;
}

function renderAppUpload(app, releases) {
  const ext = state.meta.extensions;
  const web = releases.find((r) => r.platform === 'web');
  const guess = detectPlatform() || 'windows';
  $view.innerHTML = `
    <h1>${KIND_TEXT.app.add}</h1>
    <p class="muted">${esc(app.name)} — 파일은 최대 ${fmtNum(state.meta.maxUploadMb)}MB</p>
    <form class="form card" id="f">
      <div class="field"><span>플랫폼 *</span>
        <div class="seg" id="plat"><button type="button" data-p="windows">PC (Windows)</button><button type="button" data-p="android">Android</button><button type="button" data-p="web">웹앱 (URL)</button></div>
      </div>
      <div id="webFields" hidden>
        <label class="field"><span>웹앱 주소 *</span><input type="url" name="url" placeholder="https://myapp.example.com" value="${esc(web?.link || '')}"></label>
        <p class="muted" style="font-size:13px;margin-top:-8px">${web ? '이미 등록된 URL 이 있습니다. 저장하면 새 주소로 바뀝니다.' : '사용자는 “웹에서 실행” 버튼으로 이 주소를 엽니다.'}</p>
      </div>
      <label class="field"><span id="lVer">버전 *</span><input type="text" name="version" maxlength="40" placeholder="예: 1.0.0"></label>
      <label class="field"><span>변경 사항 <small>(선택)</small></span><textarea name="notes" maxlength="5000" placeholder="이번 버전에서 바뀐 점"></textarea></label>
      <div class="field" id="fileField"><span>배포 파일 *</span>${dropzoneHtml(false)}</div>
      <div class="progress" id="prog"><div></div></div>
      <div class="error" id="err"></div>
      <button class="btn-primary" type="submit">업로드</button>
      <a class="btn" href="#/app/${enc(app.slug)}" style="margin-left:6px">취소</a>
    </form>`;

  const f = document.getElementById('f');
  let platform = guess;
  const dropText = document.getElementById('dropText');
  const input = wireDropzone((files) => {
    const file = files[0];
    if (file) {
      const dot = '.' + file.name.split('.').pop().toLowerCase();
      if (ext.android.includes(dot)) setPlat('android');
      else if (ext.windows.includes(dot)) setPlat('windows');
    }
    updateDropText();
  });
  const updateDropText = () => {
    const file = input.files[0];
    if (platform === 'web') return;
    dropText.innerHTML = file ? `<strong>${esc(file.name)}</strong> (${fmtSize(file.size)})`
      : `클릭하거나 파일을 끌어다 놓으세요<br><small>${ext[platform].join(', ')}</small>`;
  };
  const setPlat = (p) => {
    platform = p;
    document.getElementById('plat').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.p === p));
    const isWeb = p === 'web';
    document.getElementById('webFields').hidden = !isWeb;
    document.getElementById('fileField').hidden = isWeb;
    document.getElementById('lVer').innerHTML = isWeb ? '버전 <small>(선택)</small>' : '버전 *';
    f.querySelector('[type=submit]').textContent = isWeb ? (web ? 'URL 변경' : 'URL 등록') : '업로드';
    if (!isWeb) input.accept = ext[p].join(',');
    updateDropText();
  };
  document.getElementById('plat').onclick = (e) => { const b = e.target.closest('button'); if (b) setPlat(b.dataset.p); };
  setPlat(guess);

  f.onsubmit = async (e) => {
    e.preventDefault();
    const err = document.getElementById('err');
    err.textContent = '';
    const btn = f.querySelector('[type=submit]');
    const form = new FormData();
    form.set('platform', platform);
    form.set('version', f.version.value.trim());
    form.set('notes', f.notes.value);
    if (platform === 'web') {
      if (!f.url.value.trim()) { err.textContent = '웹앱 주소를 입력해 주세요.'; return; }
      form.set('url', f.url.value.trim());
      btn.disabled = true;
      try { await api(`/api/apps/${enc(app.slug)}/releases`, { method: 'POST', form }); toast('웹앱 URL 이 등록되었습니다.'); location.hash = `#/app/${enc(app.slug)}`; }
      catch (ex) { err.textContent = ex.message; btn.disabled = false; }
      return;
    }
    const file = input.files[0];
    if (!form.get('version')) { err.textContent = '버전을 입력해 주세요.'; return; }
    if (!file) { err.textContent = '배포 파일을 선택해 주세요.'; return; }
    if (file.size > state.meta.maxUploadMb * 1048576) { err.textContent = `파일 크기는 ${state.meta.maxUploadMb}MB 를 넘을 수 없습니다.`; return; }
    form.set('file', file);
    btn.disabled = true;
    const prog = document.getElementById('prog');
    prog.classList.add('on');
    try {
      await uploadWithProgress(`/api/apps/${enc(app.slug)}/releases`, form, (p) => {
        prog.firstElementChild.style.width = `${Math.round(p * 100)}%`;
        btn.textContent = p < 1 ? `업로드 중… ${Math.round(p * 100)}%` : '처리 중…';
      });
      toast('새 버전이 배포되었습니다.');
      location.hash = `#/app/${enc(app.slug)}`;
    } catch (ex) {
      err.textContent = ex.message;
      btn.disabled = false;
      btn.textContent = '업로드';
      prog.classList.remove('on');
    }
  };
}

function renderMediaUpload(app) {
  const K = KIND_TEXT[app.kind];
  const exts = state.meta.extensions[app.kind];
  $view.innerHTML = `
    <h1>${K.add}</h1>
    <p class="muted">${esc(app.name)} — 파일당 최대 ${fmtNum(state.meta.maxUploadMb)}MB, 여러 개를 한 번에 올릴 수 있습니다.
      ${app.kind === 'music' ? '파일 이름 순서대로 트랙 번호가 매겨집니다.' : app.kind === 'video' ? '파일 이름 순서대로 회차가 정렬됩니다.' : ''}</p>
    <form class="form card" id="f">
      <div class="field"><span>파일 *</span>${dropzoneHtml(true)}</div>
      <div id="queue" class="queue"></div>
      <label class="field"><span>메모 <small>(선택, 이번에 올리는 모든 파일에 적용)</small></span><input type="text" name="notes" maxlength="500"></label>
      <div class="rights">
        <div class="rights-title">저작권 확인 및 승인 안내</div>
        <p>${REVIEW_POLICY}</p>
        <label class="check"><input type="checkbox" name="rights" required> <span><strong>(필수)</strong> ${RIGHTS_CONFIRM}</span></label>
        ${state.user.isAdmin ? '<p class="muted" style="margin:8px 0 0">관리자 계정으로 올린 파일은 바로 공개됩니다.</p>' : ''}
      </div>
      <div class="error" id="err"></div>
      <button class="btn-primary" type="submit">${state.user.isAdmin ? '업로드' : '업로드하고 승인 요청'}</button>
      <a class="btn" href="#/app/${enc(app.slug)}" style="margin-left:6px">취소</a>
    </form>`;
  const dropText = document.getElementById('dropText');
  dropText.innerHTML = `클릭하거나 파일들을 끌어다 놓으세요<br><small>${exts.join(', ')}</small>`;
  let files = [];
  const queue = document.getElementById('queue');
  const renderQueue = () => {
    queue.innerHTML = files.map((it, i) => `
      <div class="q-item">
        <input type="text" value="${esc(it.title)}" data-i="${i}" maxlength="200" aria-label="제목">
        <span class="muted">${fmtSize(it.file.size)}</span>
        <span class="q-status" id="qs${i}">${it.status || ''}</span>
      </div>`).join('');
    queue.querySelectorAll('input').forEach((el) => el.oninput = () => { files[el.dataset.i].title = el.value; });
  };
  wireDropzone((list) => {
    const bad = [];
    files = [...list].filter((file) => {
      const ok = exts.includes('.' + file.name.split('.').pop().toLowerCase());
      if (!ok) bad.push(file.name);
      return ok;
    }).sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }))
      .map((file) => {
        const base = file.name.replace(/\.[^.]+$/, '');
        return { file, title: base.replace(/^\s*\d{1,3}\s*[.\-_)]\s*/, '').trim() || base };
      });
    document.getElementById('err').textContent = bad.length ? `형식이 맞지 않아 뺀 파일: ${bad.join(', ')}` : '';
    dropText.innerHTML = files.length ? `<strong>${files.length}개 파일 선택됨</strong> · 제목은 아래에서 고칠 수 있습니다` : `클릭하거나 파일들을 끌어다 놓으세요<br><small>${exts.join(', ')}</small>`;
    renderQueue();
  });

  const f = document.getElementById('f');
  f.onsubmit = async (e) => {
    e.preventDefault();
    const err = document.getElementById('err');
    if (!files.length) { err.textContent = '올릴 파일을 선택해 주세요.'; return; }
    if (!f.rights.checked) { err.textContent = '저작권 확인에 동의해야 올릴 수 있습니다.'; return; }
    const tooBig = files.find((it) => it.file.size > state.meta.maxUploadMb * 1048576);
    if (tooBig) { err.textContent = `${tooBig.file.name}: ${state.meta.maxUploadMb}MB 를 넘습니다.`; return; }
    err.textContent = '';
    const btn = f.querySelector('[type=submit]');
    btn.disabled = true;
    let failed = 0;
    for (let i = 0; i < files.length; i++) {
      const it = files[i];
      if (it.done) continue;
      const st = document.getElementById(`qs${i}`);
      const form = new FormData();
      form.set('platform', app.kind);
      form.set('title', it.title.trim());
      form.set('notes', f.notes.value);
      form.set('rights_confirmed', '1');
      form.set('file', it.file);
      try {
        await uploadWithProgress(`/api/apps/${enc(app.slug)}/releases`, form, (p) => { st.textContent = p < 1 ? `${Math.round(p * 100)}%` : '처리 중…'; });
        it.done = true;
        st.textContent = '✓ 완료';
        st.className = 'q-status ok';
      } catch (ex) {
        failed++;
        st.textContent = ex.message;
        st.className = 'q-status fail';
      }
    }
    if (failed) { err.textContent = `${failed}개 파일이 실패했습니다. 다시 누르면 실패한 파일만 올립니다.`; btn.disabled = false; return; }
    toast(state.user.isAdmin ? `${files.length}개 파일을 올렸습니다.` : `${files.length}개 파일을 올렸습니다. 관리자 승인 후 공개됩니다.`);
    if (state.user.isAdmin) refreshMe();
    location.hash = `#/app/${enc(app.slug)}`;
  };
}

// ---------- my items ----------
async function pageMy() {
  const admin = state.user.isAdmin;
  document.title = `${admin ? '전체 관리' : '내 항목'} — Begent Store`;
  const { apps } = await api(admin ? '/api/my/apps?all=1' : '/api/my/apps');
  $view.innerHTML = `
    <div class="hero"><div><h1>${admin ? '전체 관리' : '내 항목'}</h1><div class="muted">${admin ? '관리자 계정: 모든 사용자의 항목을 수정·삭제할 수 있습니다.' : '내가 올린 앱, 전자책, 음악, 동영상을 관리합니다.'}</div></div>
      <a class="btn btn-primary" href="#/new" style="color:#fff">+ 새로 등록</a></div>
    ${apps.length ? `<div class="my-list">${apps.map((a) => `
      <div class="my-row">
        ${iconHtml(a)}
        <div class="meta">
          <span class="tag">${KIND_TEXT[a.kind]?.label || a.kind}</span>
          <a href="#/app/${enc(a.slug)}"><strong>${esc(a.name)}</strong></a>${admin ? ` <span class="muted" style="font-size:13px">· ${esc(a.owner)}</span>` : ''}
          <div class="tags" style="margin-top:4px">${a.platforms.length ? platformTags(a.platforms) : (a.pending || a.rejected ? '<span class="tag">공개된 파일 없음</span>' : '<span class="tag">파일 없음 · 목록에 표시되지 않음</span>')}
            <span class="tag">↓ ${fmtNum(a.downloads)}</span>
            ${a.pending ? `<span class="tag st-pending">검토 중 ${a.pending}</span>` : ''}${a.rejected ? `<span class="tag st-rejected">반려 ${a.rejected}</span>` : ''}</div>
        </div>
        <div class="actions">
          <a class="btn btn-sm btn-primary" style="color:#fff" href="#/app/${enc(a.slug)}/release">${KIND_TEXT[a.kind]?.add || '업로드'}</a>
          <a class="btn btn-sm" href="#/app/${enc(a.slug)}/edit">수정</a>
        </div>
      </div>`).join('')}</div>`
    : `<div class="empty">아직 등록한 항목이 없습니다.<br><br><a class="btn btn-primary" href="#/new" style="color:#fff">처음 등록하기</a></div>`}`;
}

// ---------- review (admin) ----------
async function refreshMe() {
  const { user } = await api('/api/me').catch(() => ({ user: state.user }));
  state.user = user;
  renderNav();
}

const REVIEW_TABS = [['pending', '검토 대기'], ['rejected', '반려됨'], ['approved', '승인됨']];

async function pageReview() {
  if (!state.user.isAdmin) throw new Error('관리자만 볼 수 있습니다.');
  const status = REVIEW_TABS.some(([s]) => s === hashQuery().get('s')) ? hashQuery().get('s') : 'pending';
  document.title = '콘텐츠 승인 — Begent Store';
  const { items } = await api(`/api/admin/reviews?status=${status}`);
  // 항목(앨범·책·시리즈)별로 묶는다
  const groups = new Map();
  for (const it of items) {
    if (!groups.has(it.app.slug)) groups.set(it.app.slug, { app: it.app, items: [] });
    groups.get(it.app.slug).items.push(it);
  }
  const rowActions = (it) => status === 'approved'
    ? `<button class="btn btn-sm btn-danger" data-act="reject" data-ids="${it.id}">내리기</button>`
    : `<button class="btn btn-sm btn-primary" data-act="approve" data-ids="${it.id}">승인</button>
       ${status === 'pending' ? `<button class="btn btn-sm btn-danger" data-act="reject" data-ids="${it.id}">반려</button>` : ''}`;
  $view.innerHTML = `
    <div class="hero"><div><h1>콘텐츠 승인</h1>
      <div class="muted">전자책·음악·동영상은 승인해야 공개됩니다. 저작권에 문제가 있거나 권리 관계를 확인할 수 없으면 반려하세요. 반려 사유는 올린 사람에게 보입니다.</div></div></div>
    <div class="seg" id="tabs">${REVIEW_TABS.map(([s, l]) => `<a class="${s === status ? 'on' : ''}" href="#/review?s=${s}">${l}</a>`).join('')}</div>
    ${groups.size ? [...groups.values()].map(({ app, items: list }) => `
      <div class="card review-group">
        <div class="review-head">
          <div><span class="tag ${app.kind}">${KIND_TEXT[app.kind].label}</span>
            <a href="#/app/${enc(app.slug)}"><strong>${esc(app.name)}</strong></a>
            <span class="muted">${app.creator ? `· ${esc(app.creator)} ` : ''}· 올린 사람 ${esc(app.owner)}</span></div>
          ${list.length > 1 && status !== 'approved' ? `<div class="actions">
            <button class="btn btn-sm btn-primary" data-act="approve" data-ids="${list.map((x) => x.id).join(',')}">${list.length}개 모두 승인</button>
            ${status === 'pending' ? `<button class="btn btn-sm btn-danger" data-act="reject" data-ids="${list.map((x) => x.id).join(',')}">모두 반려</button>` : ''}</div>` : ''}
        </div>
        ${list.map((it) => `
          <div class="item-row">
            <div class="meta"><strong>${esc(it.title || it.file_name)}</strong> <span class="tag">${esc(it.format.toUpperCase())}</span>
              <div class="muted" style="font-size:13px">${esc(it.file_name)} · ${fmtSize(it.size)} · 올린 날 ${fmtDate(it.created_at)}
                ${it.rights_confirmed_at ? ' · 저작권 확인함' : ' · 저작권 확인 기록 없음(이전 업로드)'}
                ${it.reviewed_at ? ` · ${status === 'approved' ? '승인' : '반려'} ${fmtDate(it.reviewed_at)}${it.reviewer ? ` (${esc(it.reviewer)})` : ''}` : ''}</div>
              ${it.notes ? `<div class="notes">${esc(it.notes)}</div>` : ''}${rejectNote(it)}</div>
            <div class="actions">
              ${it.stream ? `<a class="btn btn-sm" href="${it.stream}" target="_blank" rel="noopener">미리 보기</a>` : ''}
              <a class="btn btn-sm" href="${it.url}">받기</a>
              ${rowActions(it)}</div>
          </div>`).join('')}
      </div>`).join('')
    : `<div class="empty">${status === 'pending' ? '승인을 기다리는 콘텐츠가 없습니다.' : '항목이 없습니다.'}</div>`}`;

  $view.querySelectorAll('[data-act]').forEach((b) => b.onclick = async () => {
    const ids = b.dataset.ids.split(',').map(Number);
    const action = b.dataset.act;
    let note = '';
    if (action === 'reject') {
      note = prompt(`${ids.length > 1 ? `${ids.length}개 파일을 ` : ''}${status === 'approved' ? '내리는' : '반려하는'} 사유 (올린 사람에게 보입니다)`, DEFAULT_REJECT);
      if (note === null) return;
    }
    b.disabled = true;
    try {
      const r = await api('/api/admin/reviews', { method: 'POST', body: { ids, action, note } });
      toast(action === 'approve' ? `${r.changed}개 승인되어 공개되었습니다.` : `${r.changed}개를 ${status === 'approved' ? '내렸습니다' : '반려했습니다'}.`);
      await refreshMe();
      pageReview();
    } catch (e) { toast(e.message); b.disabled = false; }
  });
}

// ---------- account ----------
// 이름·이메일·비밀번호·탈퇴는 Begent 계정(SSO)에서 관리한다
function pageAccount() {
  document.title = '계정 — Begent Store';
  const u = state.user;
  $view.innerHTML = `
    <div class="form narrow card">
      <h1>계정</h1>
      <p class="muted">${esc(u.username)}${u.email ? ` · ${esc(u.email)}` : ''}${u.isAdmin ? ' · 관리자' : ''}</p>
      ${u.sso
        ? `<p>이 계정은 <strong>Begent 계정</strong>으로 로그인합니다. 이름·이메일·비밀번호 변경과 탈퇴는 Begent 계정 관리에서 할 수 있습니다.</p>
           <a class="btn btn-primary" style="color:#fff;width:100%;justify-content:center" href="${esc(state.meta.sso.accountUrl)}" target="_blank" rel="noopener">Begent 계정 관리</a>`
        : `<p>이 계정은 아직 Begent 계정과 연결되지 않았습니다. Begent 계정으로 로그인한 뒤 “기존 계정 연결”을 고르면 연결됩니다.</p>
           ${state.meta.sso.enabled ? `<a class="btn btn-primary" style="color:#fff;width:100%;justify-content:center" href="${ssoLoginHref('#/account')}">Begent 계정으로 로그인해서 연결</a>` : ''}`}
      <p class="muted" style="font-size:13px;margin-bottom:0">“올린 사람”으로 표시되는 이름은 <strong>${esc(u.username)}</strong> 입니다. CLI 용 API 토큰은 로그인 방식과 관계없이 그대로 쓸 수 있습니다.</p>
    </div>`;
}

// ---------- auth ----------
function afterLogin(user) {
  state.user = user;
  renderNav();
  const next = sessionStorage.getItem('next');
  sessionStorage.removeItem('next');
  location.hash = next || '#/my';
}

function pageLogin() {
  document.title = '로그인 — Begent Store';
  if (state.user) { location.hash = '#/my'; return; }
  const sso = state.meta.sso;
  const href = ssoLoginHref(sessionStorage.getItem('next'));
  $view.innerHTML = `
    <div class="form narrow card">
      <h1>로그인</h1>
      <p class="muted">AI로 만든 앱이나 콘텐츠를 올리려면 Begent 계정으로 로그인하세요. 계정이 없으면 로그인 화면에서 바로 가입할 수 있습니다.</p>
      ${sso.enabled ? `<a class="btn btn-primary" style="color:#fff;width:100%;justify-content:center" href="${href}">Begent 계정으로 로그인</a>
      <p class="muted" style="text-align:center;font-size:13px">처음이신가요? <a href="${esc(sso.signupUrl)}">Begent 계정 만들기</a></p>
      <p class="muted" style="font-size:13px">예전에 Begent Store 아이디로 가입했다면, Begent 계정으로 처음 로그인할 때 “기존 계정 연결”을 골라 올린 항목을 그대로 이어서 쓸 수 있습니다.</p>` : ''}
      <details ${sso.enabled ? '' : 'open'} style="margin-top:12px">
        <summary class="muted" style="cursor:pointer;font-size:13px">${sso.enabled ? '관리자 비상 로그인' : '아이디로 로그인 (SSO 미설정 개발 환경)'}</summary>
        <form id="f" style="margin-top:12px">
          <label class="field"><span>아이디 또는 이메일</span><input type="text" name="login" autocomplete="username" required></label>
          <label class="field"><span>비밀번호</span><input type="password" name="password" autocomplete="current-password" required></label>
          <div class="error" id="err"></div>
          <button class="btn" type="submit" style="width:100%;justify-content:center">로그인</button>
        </form>
      </details>
    </div>`;
  const f = document.getElementById('f');
  f.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api('/api/auth/login', { method: 'POST', body: Object.fromEntries(new FormData(f)) });
      const { user } = await api('/api/me');
      toast(`${user.username}님, 환영합니다.`);
      afterLogin(user);
    } catch (err) { document.getElementById('err').textContent = err.message; }
  };
}

// Begent 계정으로 처음 들어온 사람: 예전 Begent Store 계정에 연결하거나 새로 시작
async function pageSsoLink() {
  document.title = 'Begent 계정 연결 — Begent Store';
  const { pending } = await api('/api/auth/sso/pending');
  if (!pending) {
    $view.innerHTML = `<div class="empty">로그인 정보가 만료되었습니다.<br><br><a class="btn btn-primary" style="color:#fff" href="${ssoLoginHref()}">다시 로그인</a></div>`;
    return;
  }
  const who = pending.name ? `${esc(pending.name)}${pending.username ? ` (${esc(pending.username)})` : ''}` : esc(pending.username || 'Begent 사용자');
  $view.innerHTML = `
    <div class="form narrow card">
      <h1>${who} 님, 환영합니다</h1>
      <p class="muted">Begent 계정으로 Begent Store 에 처음 로그인했습니다. 어떻게 시작할지 골라 주세요.</p>
      <h2 style="margin-top:20px">예전에 Begent Store 를 쓰셨나요?</h2>
      <p class="muted" style="font-size:13px">예전 아이디와 비밀번호를 한 번만 확인하면 그 계정(올린 항목, API 토큰)에 Begent 계정이 연결됩니다. 다음부터는 Begent 계정으로만 로그인합니다.</p>
      <form id="f">
        <label class="field"><span>예전 아이디 또는 이메일</span><input type="text" name="login" autocomplete="username" required></label>
        <label class="field"><span>예전 비밀번호</span><input type="password" name="password" autocomplete="current-password" required></label>
        <div class="error" id="err"></div>
        <button class="btn btn-primary" type="submit" style="width:100%;justify-content:center">기존 계정 연결</button>
      </form>
      <h2 style="margin-top:24px">처음이라면</h2>
      <p class="muted" style="font-size:13px">새 Begent Store 계정을 만듭니다. 올린 사람 이름은 <strong>${esc(pending.username || '자동 지정')}</strong>${pending.username ? ' (이미 쓰는 사람이 있으면 숫자가 붙습니다)' : ''}.</p>
      <div class="error" id="err2"></div>
      <button class="btn" id="startNew" style="width:100%;justify-content:center">새로 시작하기</button>
    </div>`;
  const done = async (r) => {
    sessionStorage.removeItem('next');
    const { user } = await api('/api/me');
    state.user = user;
    renderNav();
    toast(`${r.username}님, 환영합니다.`);
    const back = String(r.returnTo || '/');
    location.hash = back.startsWith('/#/') ? back.slice(1) : '#/my';
  };
  const f = document.getElementById('f');
  f.onsubmit = async (e) => {
    e.preventDefault();
    const btn = f.querySelector('[type=submit]');
    btn.disabled = true;
    try { await done(await api('/api/auth/sso/link', { method: 'POST', body: { mode: 'existing', ...Object.fromEntries(new FormData(f)) } })); }
    catch (err) { document.getElementById('err').textContent = err.message; btn.disabled = false; }
  };
  document.getElementById('startNew').onclick = async (e) => {
    e.target.disabled = true;
    try { await done(await api('/api/auth/sso/link', { method: 'POST', body: { mode: 'new' } })); }
    catch (err) { document.getElementById('err2').textContent = err.message; e.target.disabled = false; }
  };
}

// ---------- boot ----------
// 이 브라우저에서 Begent 계정으로 로그인한 적이 있으면, 스토어 세션이 없을 때 SSO 에 조용히 물어 다시 로그인한다
// (SSO 에 로그인돼 있으면 화면 없이 바로 돌아오고, 아니면 그냥 비로그인으로 돌아온다. 탭마다 한 번만 시도)
const REMEMBER_KEY = 'ssoRemember';
const SILENT_KEY = 'ssoSilentTried';
function trySilentLogin() {
  if (!state.meta.sso.enabled || !localStorage.getItem(REMEMBER_KEY)) return false;
  if (sessionStorage.getItem(SILENT_KEY)) {
    localStorage.removeItem(REMEMBER_KEY);   // 이미 시도했는데 실패 → SSO 에서도 로그아웃된 상태
    return false;
  }
  if (/^#\/(sso-link|login)/.test(location.hash)) return false;
  sessionStorage.setItem(SILENT_KEY, '1');
  location.replace(`/auth/sso/start?prompt=none&return=${enc('/' + (location.hash || '#/'))}`);
  return true;
}

(async () => {
  const [me, meta] = await Promise.all([api('/api/me'), api('/api/meta')]);
  state.user = me.user;
  state.meta = meta;
  if (me.user) {
    sessionStorage.removeItem(SILENT_KEY);
    if (me.user.sso) localStorage.setItem(REMEMBER_KEY, '1');
  } else if (trySilentLogin()) {
    return;
  }
  renderNav();
  window.addEventListener('hashchange', router);
  router();
})();
