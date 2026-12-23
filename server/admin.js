// 서버 관리 CLI. 컨테이너 안에서 실행:
//   docker exec storeweb node --no-warnings server/admin.js create-admin <username> <email>
//   docker exec storeweb node --no-warnings server/admin.js reset-password <username>
//   docker exec storeweb node --no-warnings server/admin.js token <username> [이름]
//   docker exec storeweb node --no-warnings server/admin.js tokens <username>
//   docker exec storeweb node --no-warnings server/admin.js revoke-tokens <username>
import crypto from 'node:crypto';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const db = openDb(path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data')));
const scrypt = promisify(crypto.scrypt);

async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  return `scrypt$${salt.toString('hex')}$${(await scrypt(pw, salt, 64)).toString('hex')}`;
}
const genPassword = () => crypto.randomBytes(12).toString('base64url');
const getUser = (name) => {
  const u = db.prepare('SELECT * FROM users WHERE username = ?').get(name);
  if (!u) { console.error(`사용자 없음: ${name}`); process.exit(1); }
  return u;
};

const [cmd, a1, a2] = process.argv.slice(2);
switch (cmd) {
  case 'create-admin': {
    if (!a1 || !a2) { console.error('usage: create-admin <username> <email>'); process.exit(1); }
    const existing = db.prepare('SELECT * FROM users WHERE username = ?').get(a1);
    if (existing) {
      db.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').run(existing.id);
      console.log(`기존 사용자 ${a1} 에게 관리자 권한을 부여했습니다.`);
      break;
    }
    const pw = genPassword();
    db.prepare('INSERT INTO users (username, email, password_hash, is_admin, created_at) VALUES (?, ?, ?, 1, ?)')
      .run(a1, a2, await hashPassword(pw), Date.now());
    console.log(JSON.stringify({ username: a1, password: pw }));
    break;
  }
  case 'reset-password': {
    const u = getUser(a1);
    const pw = genPassword();
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(await hashPassword(pw), u.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
    console.log(JSON.stringify({ username: u.username, password: pw }));
    break;
  }
  case 'token': {
    const u = getUser(a1);
    const token = 'st_' + crypto.randomBytes(32).toString('base64url');
    db.prepare('INSERT INTO api_tokens (token_hash, user_id, name, created_at) VALUES (?, ?, ?, ?)')
      .run(crypto.createHash('sha256').update(token).digest('hex'), u.id, a2 || '', Date.now());
    console.log(JSON.stringify({ username: u.username, token }));
    break;
  }
  case 'tokens': {
    const u = getUser(a1);
    console.table(db.prepare('SELECT substr(token_hash,1,12) AS id, name, created_at, last_used_at FROM api_tokens WHERE user_id = ?').all(u.id));
    break;
  }
  case 'revoke-tokens': {
    const u = getUser(a1);
    console.log(db.prepare('DELETE FROM api_tokens WHERE user_id = ?').run(u.id).changes, '개 토큰 폐기');
    break;
  }
  default:
    console.error('commands: create-admin | reset-password | token | tokens | revoke-tokens');
    process.exit(1);
}
