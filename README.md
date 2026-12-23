# Begent Store (storeweb)

PC(Windows)·Android 앱을 내려받는 스토어. 누구나 가입한 뒤 앱을 등록하고 배포 파일을 올릴 수 있다.

- 서버: Node 24 + Express 5 + 내장 SQLite(`node:sqlite`) + multer
- 프런트: `public/` 의 의존성 없는 SPA (hash 라우팅)
- 데이터: `DATA_DIR` (기본 `./data`, 컨테이너에서는 `/data` 볼륨) — `store.db`, `files/`, `icons/`
- 허용 형식: Windows `.exe .msi .msix .zip .7z` / Android `.apk`, 기본 최대 1024MB (`MAX_UPLOAD_MB`)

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

- 관리자(`is_admin`)는 모든 앱을 수정·삭제할 수 있고, 웹의 "전체 앱 관리"에서 전체 목록을 본다.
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
