const test = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('./db');
const app = require('./server');

let server;
let baseUrl;

test.before(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, () => {
      const { port } = server.address();
      baseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });
});

test.after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('usertest is seeded in local SQLite database', () => {
  const user = db
    .prepare('SELECT username, display_name, role FROM users WHERE username = ?')
    .get('usertest');
  assert.ok(user);
  assert.equal(user.username, 'usertest');
  assert.equal(user.display_name, 'User Test');
  assert.equal(user.role, 'tester');
});

test('GET / serves the login page', async () => {
  const res = await fetch(`${baseUrl}/`);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /ระบบยืนยันตัวตน/);
});

test('login fails with wrong password and succeeds with usertest', async () => {
  const badRes = await fetch(`${baseUrl}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'usertest', password: 'wrong' }),
  });
  assert.equal(badRes.status, 401);

  const loginRes = await fetch(`${baseUrl}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'usertest', password: 'usertest123' }),
  });
  assert.equal(loginRes.status, 200);
  const loginData = await loginRes.json();
  assert.equal(loginData.user.username, 'usertest');

  const setCookie = loginRes.headers.get('set-cookie');
  assert.ok(setCookie && setCookie.includes('session_token='));
  const cookiePair = setCookie.split(';')[0];

  const meRes = await fetch(`${baseUrl}/api/me`, {
    headers: { Cookie: cookiePair },
  });
  assert.equal(meRes.status, 200);
  const meData = await meRes.json();
  assert.equal(meData.user.username, 'usertest');

  const logoutRes = await fetch(`${baseUrl}/api/logout`, {
    method: 'POST',
    headers: { Cookie: cookiePair },
  });
  assert.equal(logoutRes.status, 200);

  const meAfterLogout = await fetch(`${baseUrl}/api/me`, {
    headers: { Cookie: cookiePair },
  });
  assert.equal(meAfterLogout.status, 401);
});

