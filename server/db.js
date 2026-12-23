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

    CREATE TABLE IF NOT EXISTS releases (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      app_id      INTEGER NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
      platform    TEXT NOT NULL CHECK (platform IN ('windows','android')),
      version     TEXT NOT NULL,
      notes       TEXT NOT NULL DEFAULT '',
      file_name   TEXT NOT NULL,
      stored_name TEXT NOT NULL,
      size        INTEGER NOT NULL,
      sha256      TEXT NOT NULL,
      downloads   INTEGER NOT NULL DEFAULT 0,
      created_at  INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_releases_app ON releases(app_id, platform, created_at DESC);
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
  return db;
}
