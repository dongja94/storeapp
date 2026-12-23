'use strict';

const state = { user: null, meta: null };
const $view = document.getElementById('view');
const PLATFORM_LABEL = { windows: 'PC (Windows)', android: 'Android' };

// ---------- utils ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtSize = (n) => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`;
const fmtDate = (t) => new Date(t).toLocaleDateString('ko-KR', { year: 'numeric', month: 'short', day: 'numeric' });
const fmtNum = (n) => Number(n || 0).toLocaleString('ko-KR');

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
function uploadWithProgress(path, form, method, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, path);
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

function iconHtml(app, lg = false) {
  const cls = `icon${lg ? ' lg' : ''}`;
  if (app.icon) return `<img class="${cls}" src="${esc(app.icon)}" alt="">`;
  let h = 0;
  for (const c of app.name) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `<div class="${cls}" style="background:hsl(${h} 60% 48%)">${esc([...app.name][0] || '?')}</div>`;
}
const platformTags = (ps) => ps.map((p) => `<span class="tag ${p}">${PLATFORM_LABEL[p]}</span>`).join('');

function detectPlatform() {
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return 'android';
  if (/Windows/i.test(ua)) return 'windows';
  return null;
}

// ---------- nav ----------
function renderNav() {
  const nav = document.getElementById('nav');
  if (state.user) {
    nav.innerHTML = `
      <a href="#/">둘러보기</a>
      <a href="#/my">${state.user.isAdmin ? '전체 앱 관리' : '내 앱'}</a>
      <a href="#/new" class="btn btn-primary btn-sm" style="color:#fff">+ 앱 등록</a>
      <span class="who">${esc(state.user.username)}</span>
      <button class="link" id="logout">로그아웃</button>`;
    document.getElementById('logout').onclick = async () => {
      await api('/api/auth/logout', { method: 'POST' });
      state.user = null;
      renderNav();
      toast('로그아웃되었습니다.');
      location.hash = '#/';
    };
  } else {
    nav.innerHTML = `<a href="#/">둘러보기</a><a href="#/login">로그인</a><a href="#/register" class="btn btn-primary btn-sm" style="color:#fff">가입하기</a>`;
  }
}

// ---------- pages ----------
const routes = [
  [/^\/?$/, pageHome],
  [/^\/app\/([^/]+)$/, pageDetail],
  [/^\/app\/([^/]+)\/edit$/, pageEdit, true],
  [/^\/app\/([^/]+)\/release$/, pageRelease, true],
  [/^\/new$/, pageEdit, true],
  [/^\/my$/, pageMy, true],
  [/^\/login$/, pageLogin],
  [/^\/register$/, pageRegister],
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

const homeFilter = { platform: '', q: '', category: '', sort: 'recent' };

async function pageHome() {
  document.title = 'Begent Store — PC · Android 앱 다운로드';
  $view.innerHTML = `
    <div class="hero">
      <div>
        <h1>PC · Android 앱 스토어</h1>
        <div class="muted">필요한 앱을 내려받고, 직접 만든 앱도 가입 후 바로 배포해 보세요.</div>
      </div>
      <div class="seg" id="seg">
        <button data-p="">전체</button><button data-p="windows">PC (Windows)</button><button data-p="android">Android</button>
      </div>
    </div>
    <div class="toolbar">
      <input type="search" id="q" placeholder="앱 이름으로 검색" value="${esc(homeFilter.q)}">
      <select id="cat"><option value="">모든 카테고리</option>${state.meta.categories.map((c) => `<option ${c === homeFilter.category ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
      <select id="sort"><option value="recent">최근 업데이트순</option><option value="popular" ${homeFilter.sort === 'popular' ? 'selected' : ''}>다운로드순</option></select>
    </div>
    <div id="list"><div class="muted">불러오는 중…</div></div>`;

  const seg = document.getElementById('seg');
  const syncSeg = () => seg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.p === homeFilter.platform));
  syncSeg();
  seg.onclick = (e) => { const b = e.target.closest('button'); if (!b) return; homeFilter.platform = b.dataset.p; syncSeg(); load(); };
  let t;
  document.getElementById('q').oninput = (e) => { clearTimeout(t); t = setTimeout(() => { homeFilter.q = e.target.value.trim(); load(); }, 250); };
  document.getElementById('cat').onchange = (e) => { homeFilter.category = e.target.value; load(); };
  document.getElementById('sort').onchange = (e) => { homeFilter.sort = e.target.value; load(); };

  async function load() {
    const params = new URLSearchParams(Object.entries(homeFilter).filter(([, v]) => v));
    const { apps } = await api(`/api/apps?${params}`);
    const list = document.getElementById('list');
    if (!list) return;
    if (!apps.length) {
      const filtered = homeFilter.q || homeFilter.platform || homeFilter.category;
      list.innerHTML = `<div class="empty">${filtered ? '조건에 맞는 앱이 없습니다.' : '아직 등록된 앱이 없습니다.'}<br><br>
        <a href="${state.user ? '#/new' : '#/register'}" class="btn btn-primary" style="color:#fff">첫 번째 앱 배포하기</a></div>`;
      return;
    }
    list.innerHTML = `<div class="grid">${apps.map((a) => `
      <a class="app-card" href="#/app/${encodeURIComponent(a.slug)}">
        ${iconHtml(a)}
        <div class="meta">
          <div class="name">${esc(a.name)}</div>
          <div class="summary">${esc(a.summary || a.category)}</div>
          <div class="tags">${platformTags(a.platforms)}<span class="tag">↓ ${fmtNum(a.downloads)}</span></div>
        </div>
      </a>`).join('')}</div>`;
  }
  await load();
}

async function pageDetail(slug) {
  const { app, releases, isOwner } = await api(`/api/apps/${encodeURIComponent(slug)}`);
  document.title = `${app.name} — Begent Store`;
  const latest = {};
  for (const r of releases) if (!latest[r.platform]) latest[r.platform] = r;
  const mine = detectPlatform();
  const order = ['windows', 'android'].sort((a, b) => (b === mine) - (a === mine));
  const dlButtons = order.filter((p) => latest[p]).map((p) => {
    const r = latest[p];
    return `<a class="dl-btn ${p} ${p === mine ? 'recommended' : ''}" href="${r.url}">
      <span>⬇ ${PLATFORM_LABEL[p]} 다운로드</span>
      <small>v${esc(r.version)} · ${fmtSize(r.size)} · ${esc(r.file_name.split('.').pop().toUpperCase())}${p === mine ? ' · 내 기기' : ''}</small></a>`;
  }).join('');

  $view.innerHTML = `
    <div class="detail-head">
      ${iconHtml(app, true)}
      <div class="info">
        <h1>${esc(app.name)}</h1>
        <div class="by">${esc(app.owner)} · ${esc(app.category)} · 다운로드 ${fmtNum(app.downloads)}회 · 업데이트 ${fmtDate(app.updated_at)}</div>
        <div class="tags">${platformTags(app.platforms)}</div>
        ${app.summary ? `<p>${esc(app.summary)}</p>` : ''}
        <div class="dl-box">${dlButtons || '<span class="muted">아직 올라온 배포 파일이 없습니다.</span>'}</div>
        ${latest.android ? '<p class="muted" style="font-size:13px">Android: APK 설치 시 “출처를 알 수 없는 앱 설치” 허용이 필요할 수 있습니다.</p>' : ''}
        ${isOwner ? `<div class="dl-box">
          <a class="btn btn-primary" href="#/app/${encodeURIComponent(app.slug)}/release" style="color:#fff">+ 새 버전 업로드</a>
          <a class="btn" href="#/app/${encodeURIComponent(app.slug)}/edit">앱 정보 수정</a></div>` : ''}
      </div>
    </div>
    ${app.description ? `<h2>소개</h2><div class="card desc">${esc(app.description)}</div>` : ''}
    ${app.website ? `<p>웹사이트: <a href="${esc(app.website)}" target="_blank" rel="noopener noreferrer nofollow">${esc(app.website)}</a></p>` : ''}
    <h2>모든 버전</h2>
    ${releases.length ? `<div class="table-scroll"><table class="releases">
      <thead><tr><th>버전</th><th>플랫폼</th><th>파일</th><th>날짜</th><th>다운로드</th><th></th></tr></thead>
      <tbody>${releases.map((r) => `
        <tr>
          <td><strong>v${esc(r.version)}</strong>${r.notes ? `<div class="notes">${esc(r.notes)}</div>` : ''}</td>
          <td><span class="tag ${r.platform}">${PLATFORM_LABEL[r.platform]}</span></td>
          <td>${esc(r.file_name)} <span class="muted">(${fmtSize(r.size)})</span><div class="hash" title="SHA-256">SHA-256 ${esc(r.sha256)}</div></td>
          <td style="white-space:nowrap">${fmtDate(r.created_at)}</td>
          <td>${fmtNum(r.downloads)}</td>
          <td style="white-space:nowrap"><a class="btn btn-sm" href="${r.url}">받기</a>
            ${isOwner ? `<button class="btn btn-sm btn-danger" data-del="${r.id}">삭제</button>` : ''}</td>
        </tr>`).join('')}</tbody></table></div>` : '<div class="empty">등록된 버전이 없습니다.</div>'}`;

  $view.querySelectorAll('[data-del]').forEach((b) => b.onclick = async () => {
    if (!confirm('이 배포 파일을 삭제할까요? 되돌릴 수 없습니다.')) return;
    try { await api(`/api/releases/${b.dataset.del}`, { method: 'DELETE' }); toast('삭제되었습니다.'); pageDetail(slug); }
    catch (e) { toast(e.message); }
  });
}

async function pageEdit(slug) {
  const editing = Boolean(slug);
  let app = { name: '', summary: '', description: '', category: '기타', website: '' };
  if (editing) {
    const data = await api(`/api/apps/${encodeURIComponent(slug)}`);
    if (!data.isOwner) throw new Error('이 앱을 수정할 권한이 없습니다.');
    app = data.app;
  }
  document.title = `${editing ? '앱 정보 수정' : '새 앱 등록'} — Begent Store`;
  $view.innerHTML = `
    <h1>${editing ? '앱 정보 수정' : '새 앱 등록'}</h1>
    <p class="muted">${editing ? '' : '앱 정보를 먼저 등록한 뒤, 다음 단계에서 PC/Android 배포 파일을 올립니다.'}</p>
    <form class="form card" id="f">
      <label class="field"><span>앱 이름 *</span><input type="text" name="name" maxlength="60" required value="${esc(app.name)}"></label>
      <label class="field"><span>한 줄 소개 <small>(140자)</small></span><input type="text" name="summary" maxlength="140" value="${esc(app.summary)}"></label>
      <label class="field"><span>카테고리</span><select name="category">${state.meta.categories.map((c) => `<option ${c === app.category ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
      <label class="field"><span>상세 설명</span><textarea name="description" maxlength="10000">${esc(app.description)}</textarea></label>
      <label class="field"><span>웹사이트 <small>(선택)</small></span><input type="url" name="website" placeholder="https://" value="${esc(app.website)}"></label>
      <label class="field"><span>아이콘 <small>(PNG/JPG/WEBP, 2MB 이하, 정사각형 권장)</small></span>
        <input type="file" name="icon" accept="image/png,image/jpeg,image/webp"></label>
      <div class="error" id="err"></div>
      <div style="display:flex;gap:10px;justify-content:space-between;flex-wrap:wrap">
        <button class="btn-primary" type="submit">${editing ? '저장' : '등록하고 배포 파일 올리기'}</button>
        ${editing ? '<button type="button" class="btn-danger" id="delApp">앱 삭제</button>' : ''}
      </div>
    </form>`;
  const f = document.getElementById('f');
  f.onsubmit = async (e) => {
    e.preventDefault();
    const btn = f.querySelector('[type=submit]');
    btn.disabled = true;
    const form = new FormData(f);
    if (!form.get('icon')?.size) form.delete('icon');
    try {
      const r = await api(editing ? `/api/apps/${encodeURIComponent(slug)}` : '/api/apps', { method: editing ? 'PUT' : 'POST', form });
      toast(editing ? '저장되었습니다.' : '앱이 등록되었습니다. 배포 파일을 올려 주세요.');
      location.hash = editing ? `#/app/${encodeURIComponent(r.slug)}` : `#/app/${encodeURIComponent(r.slug)}/release`;
    } catch (err) {
      document.getElementById('err').textContent = err.message;
      btn.disabled = false;
    }
  };
  const del = document.getElementById('delApp');
  if (del) del.onclick = async () => {
    if (!confirm(`'${app.name}' 앱과 모든 배포 파일을 삭제할까요? 되돌릴 수 없습니다.`)) return;
    try { await api(`/api/apps/${encodeURIComponent(slug)}`, { method: 'DELETE' }); toast('앱이 삭제되었습니다.'); location.hash = '#/my'; }
    catch (err) { toast(err.message); }
  };
}

async function pageRelease(slug) {
  const { app, isOwner } = await api(`/api/apps/${encodeURIComponent(slug)}`);
  if (!isOwner) throw new Error('이 앱에 업로드할 권한이 없습니다.');
  document.title = `새 버전 업로드 — ${app.name}`;
  const ext = state.meta.extensions;
  const guess = detectPlatform() || 'windows';
  $view.innerHTML = `
    <h1>새 버전 업로드</h1>
    <p class="muted">${esc(app.name)} — 최대 ${fmtNum(state.meta.maxUploadMb)}MB</p>
    <form class="form card" id="f">
      <div class="field"><span>플랫폼 *</span>
        <div class="seg" id="plat"><button type="button" data-p="windows">PC (Windows)</button><button type="button" data-p="android">Android</button></div>
        <input type="hidden" name="platform" value="${guess}">
      </div>
      <label class="field"><span>버전 *</span><input type="text" name="version" maxlength="40" placeholder="예: 1.0.0" required></label>
      <label class="field"><span>변경 사항 <small>(선택)</small></span><textarea name="notes" maxlength="5000" placeholder="이번 버전에서 바뀐 점"></textarea></label>
      <div class="field"><span>배포 파일 *</span>
        <label class="dropzone" id="drop"><input type="file" name="file" id="file"><span id="dropText"></span></label>
      </div>
      <div class="progress" id="prog"><div></div></div>
      <div class="error" id="err"></div>
      <button class="btn-primary" type="submit">업로드</button>
      <a class="btn" href="#/app/${encodeURIComponent(app.slug)}" style="margin-left:6px">취소</a>
    </form>`;

  const f = document.getElementById('f');
  const fileInput = document.getElementById('file');
  const dropText = document.getElementById('dropText');
  const plat = document.getElementById('plat');
  const setPlat = (p) => {
    f.platform.value = p;
    plat.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.p === p));
    fileInput.accept = ext[p].join(',');
    updateDropText();
  };
  const updateDropText = () => {
    const file = fileInput.files[0];
    dropText.innerHTML = file ? `<strong>${esc(file.name)}</strong> (${fmtSize(file.size)})`
      : `클릭하거나 파일을 끌어다 놓으세요<br><small>${ext[f.platform.value].join(', ')}</small>`;
  };
  plat.onclick = (e) => { const b = e.target.closest('button'); if (b) setPlat(b.dataset.p); };
  fileInput.onchange = () => {
    const file = fileInput.files[0];
    if (file) {
      const dot = '.' + file.name.split('.').pop().toLowerCase();
      if (ext.android.includes(dot)) setPlat('android');
      else if (ext.windows.includes(dot)) setPlat('windows');
    }
    updateDropText();
  };
  const drop = document.getElementById('drop');
  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer.files.length) { fileInput.files = e.dataTransfer.files; fileInput.onchange(); } };
  setPlat(guess);

  f.onsubmit = async (e) => {
    e.preventDefault();
    const err = document.getElementById('err');
    err.textContent = '';
    const file = fileInput.files[0];
    if (!file) { err.textContent = '배포 파일을 선택해 주세요.'; return; }
    if (file.size > state.meta.maxUploadMb * 1048576) { err.textContent = `파일 크기는 ${state.meta.maxUploadMb}MB 를 넘을 수 없습니다.`; return; }
    const btn = f.querySelector('[type=submit]');
    btn.disabled = true;
    const prog = document.getElementById('prog');
    prog.classList.add('on');
    const form = new FormData(f);
    try {
      await uploadWithProgress(`/api/apps/${encodeURIComponent(slug)}/releases`, form, 'POST', (p) => {
        prog.firstElementChild.style.width = `${Math.round(p * 100)}%`;
        btn.textContent = p < 1 ? `업로드 중… ${Math.round(p * 100)}%` : '처리 중…';
      });
      toast('새 버전이 배포되었습니다.');
      location.hash = `#/app/${encodeURIComponent(slug)}`;
    } catch (ex) {
      err.textContent = ex.message;
      btn.disabled = false;
      btn.textContent = '업로드';
      prog.classList.remove('on');
    }
  };
}

async function pageMy() {
  document.title = '내 앱 — Begent Store';
  const admin = state.user.isAdmin;
  const { apps } = await api(admin ? '/api/my/apps?all=1' : '/api/my/apps');
  $view.innerHTML = `
    <div class="hero"><div><h1>${admin ? '전체 앱 관리' : '내 앱'}</h1><div class="muted">${admin ? '관리자 계정: 모든 개발자의 앱을 수정·삭제할 수 있습니다.' : '내가 등록한 앱과 배포 파일을 관리합니다.'}</div></div>
      <a class="btn btn-primary" href="#/new" style="color:#fff">+ 새 앱 등록</a></div>
    ${apps.length ? `<div class="my-list">${apps.map((a) => `
      <div class="my-row">
        ${iconHtml(a)}
        <div class="meta">
          <a href="#/app/${encodeURIComponent(a.slug)}"><strong>${esc(a.name)}</strong></a>${admin ? ` <span class="muted" style="font-size:13px">· ${esc(a.owner)}</span>` : ''}
          <div class="tags" style="margin-top:4px">${a.platforms.length ? platformTags(a.platforms) : '<span class="tag">배포 파일 없음 · 목록에 표시되지 않음</span>'}
            <span class="tag">↓ ${fmtNum(a.downloads)}</span></div>
        </div>
        <div class="actions">
          <a class="btn btn-sm btn-primary" style="color:#fff" href="#/app/${encodeURIComponent(a.slug)}/release">새 버전 업로드</a>
          <a class="btn btn-sm" href="#/app/${encodeURIComponent(a.slug)}/edit">수정</a>
        </div>
      </div>`).join('')}</div>`
    : `<div class="empty">아직 등록한 앱이 없습니다.<br><br><a class="btn btn-primary" href="#/new" style="color:#fff">첫 앱 등록하기</a></div>`}`;
}

function afterLogin(user) {
  state.user = user;
  renderNav();
  const next = sessionStorage.getItem('next');
  sessionStorage.removeItem('next');
  location.hash = next || '#/my';
}

function pageLogin() {
  document.title = '로그인 — Begent Store';
  $view.innerHTML = `
    <form class="form narrow card" id="f">
      <h1>로그인</h1>
      <p class="muted">앱을 배포하려면 로그인하세요.</p>
      <label class="field"><span>아이디 또는 이메일</span><input type="text" name="login" autocomplete="username" required></label>
      <label class="field"><span>비밀번호</span><input type="password" name="password" autocomplete="current-password" required></label>
      <div class="error" id="err"></div>
      <button class="btn-primary" type="submit" style="width:100%;justify-content:center">로그인</button>
      <p class="muted" style="text-align:center;margin-bottom:0">계정이 없나요? <a href="#/register">가입하기</a></p>
    </form>`;
  const f = document.getElementById('f');
  f.login.focus();
  f.onsubmit = async (e) => {
    e.preventDefault();
    try { const { user } = await api('/api/auth/login', { method: 'POST', body: Object.fromEntries(new FormData(f)) }); toast(`${user.username}님, 환영합니다.`); afterLogin(user); }
    catch (err) { document.getElementById('err').textContent = err.message; }
  };
}

function pageRegister() {
  document.title = '가입하기 — Begent Store';
  $view.innerHTML = `
    <form class="form narrow card" id="f">
      <h1>가입하기</h1>
      <p class="muted">가입하면 누구나 앱을 등록하고 배포 파일을 올릴 수 있습니다.</p>
      <label class="field"><span>아이디 <small>(영문/숫자/._- 3~32자, 개발자 이름으로 표시)</small></span><input type="text" name="username" autocomplete="username" pattern="[A-Za-z0-9_.\\-]{3,32}" required></label>
      <label class="field"><span>이메일</span><input type="email" name="email" autocomplete="email" required></label>
      <label class="field"><span>비밀번호 <small>(8자 이상)</small></span><input type="password" name="password" autocomplete="new-password" minlength="8" required></label>
      <label class="field"><span>비밀번호 확인</span><input type="password" name="password2" autocomplete="new-password" minlength="8" required></label>
      <div class="error" id="err"></div>
      <button class="btn-primary" type="submit" style="width:100%;justify-content:center">가입하기</button>
      <p class="muted" style="text-align:center;margin-bottom:0">이미 계정이 있나요? <a href="#/login">로그인</a></p>
    </form>`;
  const f = document.getElementById('f');
  f.username.focus();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const err = document.getElementById('err');
    const body = Object.fromEntries(new FormData(f));
    if (body.password !== body.password2) { err.textContent = '비밀번호가 일치하지 않습니다.'; return; }
    delete body.password2;
    try { const { user } = await api('/api/auth/register', { method: 'POST', body }); toast('가입이 완료되었습니다.'); afterLogin(user); }
    catch (ex) { err.textContent = ex.message; }
  };
}

// ---------- boot ----------
(async () => {
  const [me, meta] = await Promise.all([api('/api/me'), api('/api/meta')]);
  state.user = me.user;
  state.meta = meta;
  renderNav();
  window.addEventListener('hashchange', router);
  router();
})();
