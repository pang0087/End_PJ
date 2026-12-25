const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const { db, DB_PATH, hashPassword, verifyPassword } = require('./db');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const SESSION_COOKIE_NAME = 'session_token';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader) return cookies;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

function getAuthenticatedUser(req) {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[SESSION_COOKIE_NAME];
  if (!token) return null;

  const row = db
    .prepare(
      `SELECT u.id, u.username, u.display_name, u.role, u.created_at, s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token = ?`
    )
    .get(token);

  if (!row) return null;

  if (new Date(row.expires_at).getTime() <= Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }

  return {
    token,
    user: {
      id: row.id,
      username: row.username,
      display_name: row.display_name,
      role: row.role,
      created_at: row.created_at,
    },
  };
}

function createSession(res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();

  db.prepare(
    'INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)'
  ).run(token, userId, expiresAt);

  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    maxAge: SESSION_TTL_MS,
    path: '/',
  });
}

app.post('/api/login', (req, res) => {
  const { username, password } = req.body || {};
  const cleanUsername = typeof username === 'string' ? username.trim() : '';
  const cleanPassword = typeof password === 'string' ? password : '';

  if (!cleanUsername || !cleanPassword) {
    return res
      .status(400)
      .json({ error: 'กรุณากรอกชื่อผู้ใช้และรหัสผ่าน' });
  }

  const user = db
    .prepare(
      'SELECT id, username, password_hash, display_name, role, created_at FROM users WHERE username = ?'
    )
    .get(cleanUsername);

  if (!user || !verifyPassword(cleanPassword, user.password_hash)) {
    return res
      .status(401)
      .json({ error: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' });
  }

  createSession(res, user.id);

  return res.json({
    message: 'เข้าสู่ระบบสำเร็จ',
    user: {
      id: user.id,
      username: user.username,
      display_name: user.display_name,
      role: user.role,
      created_at: user.created_at,
    },
  });
});

app.post('/api/register', (req, res) => {
  const { username, password, displayName } = req.body || {};
  const cleanUsername = typeof username === 'string' ? username.trim() : '';
  const cleanPassword = typeof password === 'string' ? password : '';
  const cleanDisplayName =
    typeof displayName === 'string' && displayName.trim()
      ? displayName.trim()
      : cleanUsername;

  if (cleanUsername.length < 3) {
    return res
      .status(400)
      .json({ error: 'ชื่อผู้ใช้ต้องมีอย่างน้อย 3 ตัวอักษร' });
  }

  if (cleanPassword.length < 6) {
    return res
      .status(400)
      .json({ error: 'รหัสผ่านต้องมีอย่างน้อย 6 ตัวอักษร' });
  }

  const existing = db
    .prepare('SELECT id FROM users WHERE username = ?')
    .get(cleanUsername);

  if (existing) {
    return res.status(409).json({ error: 'ชื่อผู้ใช้นี้ถูกใช้งานแล้ว' });
  }

  const passwordHash = hashPassword(cleanPassword);
  const result = db
    .prepare(
      'INSERT INTO users (username, password_hash, display_name, role) VALUES (?, ?, ?, ?)'
    )
    .run(cleanUsername, passwordHash, cleanDisplayName, 'user');

  const user = db
    .prepare(
      'SELECT id, username, display_name, role, created_at FROM users WHERE id = ?'
    )
    .get(result.lastInsertRowid);

  createSession(res, user.id);

  return res.status(201).json({
    message: 'สมัครสมาชิกสำเร็จ',
    user,
  });
});

app.post('/api/logout', (req, res) => {
  const auth = getAuthenticatedUser(req);
  if (auth) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(auth.token);
  }
  res.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
  return res.json({ message: 'ออกจากระบบสำเร็จ' });
});

app.get('/api/me', (req, res) => {
  const auth = getAuthenticatedUser(req);
  if (!auth) {
    return res.status(401).json({ error: 'ยังไม่ได้เข้าสู่ระบบ' });
  }
  return res.json({ user: auth.user });
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Server running at http://localhost:${PORT}`);
    console.log(`Local SQLite DB: ${DB_PATH}`);
  });
}

module.exports = app;

