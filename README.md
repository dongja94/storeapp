# Begent Store (storeweb)

**AI로 만든 앱과 콘텐츠를 배포하는 스토어.**

AI 코딩 도구로 만든 앱(PC·Android·웹앱), AI와 함께 쓴 전자책, AI로 만든 음악·동영상처럼 **AI로 만든 결과물을 올리고 나누는 것**이 이 스토어의 목적이다. 누구나 Begent 계정으로 로그인해 올릴 수 있고, 방문자는 무료로 받거나 브라우저에서 바로 실행·재생한다. 전자책·음악·동영상은 저작권 확인과 관리자 승인을 거쳐 공개된다.

- 운영: <https://store.begentgroup.com> · 소스: <https://github.com/dongja94/storeapp> · 라이선스: [MIT](LICENSE)
- 직접 운영하려면 받아서 아래 "로컬 실행"부터 시작한다. 로그인은 Begent SSO(OIDC) 기준이다. `SSO_CLIENT_ID` 를 비워 두면 아이디·비밀번호 로그인으로 동작하는데, 이때 계정은 `server/admin.js create-admin` 으로만 만든다 (웹 가입은 SSO 에서만).

- 서버: Node 24 + Express 5 + 내장 SQLite(`node:sqlite`) + multer
- 프런트: `public/` 의 의존성 없는 SPA (hash 라우팅)
- 데이터: `DATA_DIR` (기본 `./data`, 컨테이너에서는 `/data` 볼륨) — `store.db`, `files/`, `icons/`
- 파일당 기본 최대 4096MB (`MAX_UPLOAD_MB`)

| 종류 (`apps.kind`) | 플랫폼 (`releases.platform`) | 허용 형식 |
|---|---|---|
| `app` | `windows` / `android` / `web` | `.exe .msi .msix .zip .7z` / `.apk` / URL (파일 없음, 앱당 하나) |
| `ebook` | `ebook` | `.epub .pdf .mobi .azw3 .cbz .txt` |
| `music` | `music` | `.mp3 .m4a .aac .flac .ogg .opus .wav` |
| `video` | `video` | `.mp4 .m4v .webm .mov .mkv` |

- `/dl/:id` 다운로드(횟수 집계), `/media/:id` 브라우저 안 재생·읽기(Range 지원, PDF·TXT·오디오·MP4/WEBM/MOV), `/go/:id` 웹앱으로 이동(횟수 집계)
- 음악·동영상·전자책은 한 항목에 여러 파일을 올리면 올린 순서대로 트랙·회차·권이 된다
- 예전 DB 는 시작할 때 자동 마이그레이션된다 (`server/db.js`)

### 콘텐츠 승인

- 전자책·음악·동영상 파일(`releases.status`)은 `pending` 으로 들어오고, 관리자가 승인(`approved`)해야 목록·다운로드·재생에 나온다. 앱·웹앱은 바로 `approved`.
- 올릴 때 저작권 확인(`rights_confirmed=1`)이 필수이며, 확인 시각을 `rights_confirmed_at` 에 남긴다. 관리자가 올린 파일은 바로 승인된다.
- 승인 전·반려된 파일은 올린 사람과 관리자만 볼 수 있다 (미리 보기 가능, 다운로드 수 미집계).
- 관리자 화면 `#/review`: 검토 대기 / 반려됨 / 승인됨. 반려 사유(`review_note`)는 올린 사람에게 보인다. 승인된 것을 다시 반려하면 비공개로 내려간다.
- API: `GET /api/admin/reviews?status=pending|rejected|approved`, `POST /api/admin/reviews {ids, action: approve|reject, note}`
- 마이그레이션 전부터 있던 파일은 `approved` 로 유지된다.

## 업데이트 확인 API (앱용, 공개)

Android·PC 앱이 스토어의 최신 버전을 확인하고, 새 버전이면 브라우저로 스토어 페이지를 연다. **규격서: [docs/UPDATE_API.md](docs/UPDATE_API.md)** (배포본 <https://store.begentgroup.com/docs/update-api>). 응답 형식을 바꿀 때는 하위 호환을 지키고 규격서도 고친다.

- `GET /api/v1/apps/:slug/version?platform=android|windows|web&current=1.2.0` → `platforms`, `latest`, `update_available` (인증 없음, CORS `*`, 60초 캐시, 승인된 파일만)
- 최신 = 그 플랫폼에 가장 최근 올린 공개 파일 (스토어 페이지 다운로드 버튼과 같음). 버전 비교 규칙은 규격서 §3 (`server/index.js` `compareVersions`)
- 고정 주소: `/app/:slug` → `/#/app/:slug`, `/app/:slug/download/:platform` → 최신 파일
- 앱 주인은 상세 페이지의 "업데이트 확인 API" 상자에서 slug 와 주소를 본다

## 로그인: Begent 계정 (SSO)

로그인·가입·비밀번호·탈퇴는 [Begent SSO](https://sso.begentgroup.com) (OIDC, Authorization Code + PKCE) 에서 한다. 연동 계약은 `../ssologin/docs/SSO_INTEGRATION_GUIDE.md`.

- `server/sso.js` — 가이드 §3.1 모듈 그대로. `users.sso_sub` = SSO 의 `sub`.
- `GET /auth/sso/start?return=/#/...` → SSO → `GET /auth/sso/callback` → 원래 쓰던 `sid` 세션 쿠키 발급.
- 처음 들어온 SSO 사용자는 `#/sso-link` 에서 **기존 계정 연결**(예전 아이디·비밀번호 1회 확인) 또는 **새로 시작**을 고른다. 대기 정보는 HMAC 서명 쿠키 `sso_pending`(10분). 이메일이 같다고 자동 연결하지 않는다.
  - API: `GET /api/auth/sso/pending`, `POST /api/auth/sso/link {mode: 'existing', login, password} | {mode: 'new'}`
  - 새 사용자의 `password_hash` 는 `'!sso'`(비밀번호 로그인 불가). 아이디는 `preferred_username`, 겹치면 `_2`… 이메일이 없거나 이미 쓰이면 `<sub>@sso.invalid` (화면에는 안 보임).
- `POST /auth/sso/webhook` (서명 검증): `user.updated` → 이메일 갱신, `user.deleted` → 세션·API 토큰 삭제 + 연결 해제(로그인 불가, 올린 항목은 남김). `user.logout`(다른 앱·SSO 화면에서 로그아웃)은 **무시**한다 — 스토어 로그인은 스토어에서 로그아웃할 때까지 유지.
- 로그인 유지: 세션 30일, 남은 기간이 15일 아래로 내려가면 쓰는 동안 다시 30일로 연장. 세션이 없더라도 이 브라우저에서 Begent 계정으로 로그인한 적이 있으면(localStorage `ssoRemember`) SPA 가 `/auth/sso/start?prompt=none` 으로 **조용히 다시 로그인**한다 (탭마다 1회, SSO 세션이 없으면 오류 화면 없이 원래 페이지로). 스토어에서 직접 로그아웃하면 이 표시를 지운다.
- 로그아웃은 앱 세션을 지우고 SSO `/logout` 으로 이동.
- `/api/auth/register`, `/api/auth/password` 는 410. `/api/auth/login`(아이디·비밀번호)은 **관리자 비상용**으로만 남아 있다 (로그인 화면의 "관리자 비상 로그인"). `SSO_CLIENT_ID` 가 없는 개발 환경에서는 모두 허용.
- Bearer `st_...` API 토큰과 `cli/store.mjs` 는 그대로.
- 환경 변수: `PUBLIC_URL`, `SSO_ISSUER`, `SSO_CLIENT_ID`, `SSO_CLIENT_SECRET`, `SSO_WEBHOOK_SECRET` — 운영 값은 서버의 `/opt/storeweb/.env` 에만 둔다 (git 금지).
- SSO client: `storeweb`, redirect `https://store.begentgroup.com/auth/sso/callback`, logout `https://store.begentgroup.com/`, webhook `https://store.begentgroup.com/auth/sso/webhook` (`ssh guest 'sudo docker exec sso node src/cli.js client get storeweb'`).

## 로컬 실행

```sh
npm install
npm run dev        # http://localhost:3000  (SSO 미설정: 아이디 로그인)
```

SSO 까지 로컬에서 쓰려면 SSO client 에 `http://localhost:3000/auth/sso/callback` 을 redirect 로 추가하고 `PUBLIC_URL=http://localhost:3000 SSO_CLIENT_ID=... SSO_CLIENT_SECRET=... npm run dev`.

## 운영 (store.begentgroup.com)

- 서버: SSH 별칭 `guest`, 소스 `/opt/storeweb`, docker 컨테이너 `storeweb` (127.0.0.1:8097 → 3000), 볼륨 `storeweb_storeweb-data`
- nginx: `/etc/nginx/sites-available/store.begentgroup.com` (원본 `deploy/store.begentgroup.com.conf`)
- 인증서: Let's Encrypt webroot `/var/www/store.begentgroup.com`, 자동 갱신

재배포:

```sh
tar czf - --exclude=node_modules --exclude=data --exclude=.env package.json package-lock.json Dockerfile docker-compose.yml .dockerignore server public docs deploy \
  | ssh guest 'tar xzf - -C /opt/storeweb && cd /opt/storeweb && sudo docker compose up -d --build'
```

업로드 한도를 바꾸면 `docker-compose.yml` 의 `MAX_UPLOAD_MB` 와 nginx 의 `client_max_body_size` 를 함께 맞춘다.

## 관리자 · API 토큰

- 관리자 지정은 서버 CLI 로만 한다. SSO 로 들어온 사람도 `create-admin <username> <email>` 로 기존 사용자에게 권한을 줄 수 있다.
- 관리자(`is_admin`)는 모든 앱을 수정·삭제할 수 있고, 웹의 "전체 관리"에서 전체 목록을, "승인 대기"(`#/review`)에서 콘텐츠 승인을 처리한다.
- API 는 `Authorization: Bearer st_...` 토큰으로도 인증된다 (CSRF 헤더 불필요). DB 에는 토큰의 SHA-256 만 저장.
- 서버 관리 명령 (`server/admin.js`):

```sh
ssh guest 'sudo docker exec storeweb node --no-warnings server/admin.js create-admin <username> <email>'
ssh guest 'sudo docker exec storeweb node --no-warnings server/admin.js reset-password <username>'
ssh guest 'sudo docker exec storeweb node --no-warnings server/admin.js token <username> [이름]'
ssh guest 'sudo docker exec storeweb node --no-warnings server/admin.js tokens <username>'
ssh guest 'sudo docker exec storeweb node --no-warnings server/admin.js revoke-tokens <username>'
ssh guest 'sudo docker exec storeweb node --no-warnings server/admin.js users'                 # 사용자·SSO 연결 여부
ssh guest 'sudo docker exec storeweb node --no-warnings server/admin.js unlink-sso <username>' # 잘못된 SSO 연결 끊기
ssh guest 'sudo docker exec storeweb node --no-warnings server/admin.js delegate <username> on|off' # 서비스 계정 대리 권한
```

### 서비스 계정 대리 (다른 Begent 서비스가 사용자 이름으로 올리기)

- `delegate <username> on` 을 받은 일반(비관리자) 서비스 계정은 토큰 요청에 `X-On-Behalf-Of-Sub: <Begent SSO sub>` (선택: `X-On-Behalf-Of-Username`) 를 붙여 그 사용자로 동작한다. 예: AI노벨이 사용자의 소설을 그 사용자의 스토어 항목으로 올린다.
- 스토어에 그 sub 의 사용자가 없으면 SSO 사용자로 자동 가입시킨다 (이메일은 그 사람이 스토어에 처음 로그인할 때 채워짐). 그래서 그 사람은 나중에 예전 로컬 계정을 연결할 수 없다 — 필요하면 `unlink-sso` 후 다시 로그인.
- 대리 요청은 대상이 관리자라도 관리자 권한 없이 그 사용자 권한만 가진다. 콘텐츠는 승인 대기로 들어간다. 관리자 계정에는 대리 권한을 줄 수 없다.

## 배포 CLI

`cli/store.mjs` (의존성 없음). 설정은 `~/.begent-store/config.json` `{"url","token"}`.
이 PC에는 `~/.claude/skills/begent-store-deploy/` 에 복사본과 SKILL.md 가 설치되어 있어, 모든 프로젝트의 Claude 가 사용한다.
`cli/store.mjs` 를 고치면 그 폴더에도 복사한다.
