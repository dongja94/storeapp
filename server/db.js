import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';

export function openDb(dataDir) {
  const db = new DatabaseSync(path.join(dataDir, 'store.db'));
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS users (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
      email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      created_at    INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token      TEXT PRIMARY KEY,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS apps (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      owner_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      slug        TEXT NOT NULL UNIQUE,
      name        TEXT NOT NULL,
      summary     TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      category    TEXT NOT NULL DEFAULT '기타',
      website     TEXT NOT NULL DEFAULT '',
      icon_file   TEXT,
      created_at  INTEGER NOT NULL,
      updated_at  INTEGER NOT NULL
    );

    -- platform: windows | android | web (URL만) | ebook | music | video
    CREATE TABLE IF NOT EXISTS releases (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      app_id       INTEGER NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
      platform     TEXT NOT NULL,
      version      TEXT NOT NULL DEFAULT '',
      title        TEXT NOT NULL DEFAULT '',
      notes        TEXT NOT NULL DEFAULT '',
      file_name    TEXT NOT NULL DEFAULT '',
      stored_name  TEXT NOT NULL DEFAULT '',
      size         INTEGER NOT NULL DEFAULT 0,
      sha256       TEXT NOT NULL DEFAULT '',
      external_url TEXT NOT NULL DEFAULT '',
      downloads    INTEGER NOT NULL DEFAULT 0,
      created_at   INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_apps_owner ON apps(owner_id);

    -- CLI/자동화용 API 토큰 (원문은 저장하지 않고 SHA-256 만 보관)
    CREATE TABLE IF NOT EXISTS api_tokens (
      token_hash   TEXT PRIMARY KEY,
      user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name         TEXT NOT NULL DEFAULT '',
      created_at   INTEGER NOT NULL,
      last_used_at INTEGER
    );
  `);
  // 마이그레이션: 관리자 플래그
  const cols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
  if (!cols.includes('is_admin')) db.exec('ALTER TABLE users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0');
  // 마이그레이션: Begent SSO 사용자 연결 (sso_sub = SSO 의 영구 사용자 ID, OIDC sub)
  // SSO 로 새로 만든 사용자의 password_hash 는 '!sso' (로컬 로그인 불가)
  if (!cols.includes('sso_sub')) db.exec('ALTER TABLE users ADD COLUMN sso_sub TEXT');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_sso_sub ON users(sso_sub) WHERE sso_sub IS NOT NULL');
  // 마이그레이션: 대리 서비스 계정 (Begent 서비스가 SSO 사용자를 대신해 올리기, admin.js delegate)
  if (!cols.includes('can_delegate')) db.exec('ALTER TABLE users ADD COLUMN can_delegate INTEGER NOT NULL DEFAULT 0');

  // 마이그레이션: 항목 종류(앱/전자책/음악/동영상)와 저자·아티스트
  const appCols = db.prepare('PRAGMA table_info(apps)').all().map((c) => c.name);
  if (!appCols.includes('kind')) db.exec("ALTER TABLE apps ADD COLUMN kind TEXT NOT NULL DEFAULT 'app'");
  if (!appCols.includes('creator')) db.exec("ALTER TABLE apps ADD COLUMN creator TEXT NOT NULL DEFAULT ''");

  // 마이그레이션: 예전 releases (platform CHECK windows/android, title/external_url 없음) 재구성
  const relCols = db.prepare('PRAGMA table_info(releases)').all().map((c) => c.name);
  if (!relCols.includes('external_url')) {
    db.exec(`
      BEGIN;
      CREATE TABLE releases_new (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        app_id       INTEGER NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
        platform     TEXT NOT NULL,
        version      TEXT NOT NULL DEFAULT '',
        title        TEXT NOT NULL DEFAULT '',
        notes        TEXT NOT NULL DEFAULT '',
        file_name    TEXT NOT NULL DEFAULT '',
        stored_name  TEXT NOT NULL DEFAULT '',
        size         INTEGER NOT NULL DEFAULT 0,
        sha256       TEXT NOT NULL DEFAULT '',
        external_url TEXT NOT NULL DEFAULT '',
        downloads    INTEGER NOT NULL DEFAULT 0,
        created_at   INTEGER NOT NULL
      );
      INSERT INTO releases_new (id, app_id, platform, version, notes, file_name, stored_name, size, sha256, downloads, created_at)
        SELECT id, app_id, platform, version, notes, file_name, stored_name, size, sha256, downloads, created_at FROM releases;
      DROP TABLE releases;
      ALTER TABLE releases_new RENAME TO releases;
      COMMIT;
    `);
  }
  // 마이그레이션: 콘텐츠 승인 절차. 기존 파일은 승인된 것으로 둔다.
  // status: approved | pending | rejected
  const relCols2 = db.prepare('PRAGMA table_info(releases)').all().map((c) => c.name);
  if (!relCols2.includes('status')) db.exec("ALTER TABLE releases ADD COLUMN status TEXT NOT NULL DEFAULT 'approved'");
  if (!relCols2.includes('review_note')) db.exec("ALTER TABLE releases ADD COLUMN review_note TEXT NOT NULL DEFAULT ''");
  if (!relCols2.includes('reviewed_at')) db.exec('ALTER TABLE releases ADD COLUMN reviewed_at INTEGER');
  if (!relCols2.includes('reviewed_by')) db.exec('ALTER TABLE releases ADD COLUMN reviewed_by INTEGER');
  if (!relCols2.includes('rights_confirmed_at')) db.exec('ALTER TABLE releases ADD COLUMN rights_confirmed_at INTEGER');
  db.exec('CREATE INDEX IF NOT EXISTS idx_releases_status ON releases(status)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_releases_app ON releases(app_id, platform, created_at DESC)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_apps_kind ON apps(kind)');
  return db;
}
