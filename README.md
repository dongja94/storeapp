# Begent Store (storeweb)

앱(PC·Android·웹앱), 전자책, 음악, 동영상을 내려받거나 바로 재생하는 스토어. 누구나 가입한 뒤 항목을 등록하고 파일을 올릴 수 있다.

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

## 로컬 실행

```sh
npm install
npm run dev        # http://localhost:3000
```

## 운영 (store.begentgroup.com)

- 서버: SSH 별칭 `guest`, 소스 `/opt/storeweb`, docker 컨테이너 `storeweb` (127.0.0.1:8097 → 3000), 볼륨 `storeweb_storeweb-data`
- nginx: `/etc/nginx/sites-available/store.begentgroup.com` (원본 `deploy/store.begentgroup.com.conf`)
- 인증서: Let's Encrypt webroot `/var/www/store.begentgroup.com`, 자동 갱신

재배포:

```sh
tar czf - --exclude=node_modules --exclude=data package.json package-lock.json Dockerfile docker-compose.yml .dockerignore server public deploy \
  | ssh guest 'tar xzf - -C /opt/storeweb && cd /opt/storeweb && sudo docker compose up -d --build'
```

업로드 한도를 바꾸면 `docker-compose.yml` 의 `MAX_UPLOAD_MB` 와 nginx 의 `client_max_body_size` 를 함께 맞춘다.

## 관리자 · API 토큰

- 관리자(`is_admin`)는 모든 앱을 수정·삭제할 수 있고, 웹의 "전체 관리"에서 전체 목록을, "승인 대기"(`#/review`)에서 콘텐츠 승인을 처리한다.
- API 는 `Authorization: Bearer st_...` 토큰으로도 인증된다 (CSRF 헤더 불필요). DB 에는 토큰의 SHA-256 만 저장.
- 서버 관리 명령 (`server/admin.js`):

```sh
ssh guest 'sudo docker exec storeweb node --no-warnings server/admin.js create-admin <username> <email>'
ssh guest 'sudo docker exec storeweb node --no-warnings server/admin.js reset-password <username>'
ssh guest 'sudo docker exec storeweb node --no-warnings server/admin.js token <username> [이름]'
ssh guest 'sudo docker exec storeweb node --no-warnings server/admin.js tokens <username>'
ssh guest 'sudo docker exec storeweb node --no-warnings server/admin.js revoke-tokens <username>'
```

## 배포 CLI

`cli/store.mjs` (의존성 없음). 설정은 `~/.begent-store/config.json` `{"url","token"}`.
이 PC에는 `~/.claude/skills/begent-store-deploy/` 에 복사본과 SKILL.md 가 설치되어 있어, 모든 프로젝트의 Claude 가 사용한다.
`cli/store.mjs` 를 고치면 그 폴더에도 복사한다.
