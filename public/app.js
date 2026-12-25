const authView = document.getElementById('auth-view');
const dashboardView = document.getElementById('dashboard-view');

const tabLogin = document.getElementById('tab-login');
const tabRegister = document.getElementById('tab-register');
const loginForm = document.getElementById('login-form');
const registerForm = document.getElementById('register-form');
const alertBox = document.getElementById('alert-box');

const fillDemoBtn = document.getElementById('fill-demo-btn');
const logoutBtn = document.getElementById('logout-btn');

function showAlert(message, type = 'error') {
  alertBox.textContent = message;
  alertBox.className = `alert ${type}`;
}

function clearAlert() {
  alertBox.textContent = '';
  alertBox.className = 'alert hidden';
}

function switchTab(mode) {
  clearAlert();
  const isLogin = mode === 'login';
  tabLogin.classList.toggle('active', isLogin);
  tabRegister.classList.toggle('active', !isLogin);
  tabLogin.setAttribute('aria-selected', String(isLogin));
  tabRegister.setAttribute('aria-selected', String(!isLogin));
  loginForm.classList.toggle('hidden', !isLogin);
  registerForm.classList.toggle('hidden', isLogin);
}

function showDashboard(user) {
  document.getElementById('user-avatar').textContent = (
    user.display_name ||
    user.username ||
    'U'
  )
    .charAt(0)
    .toUpperCase();
  document.getElementById('user-display-name').textContent = user.display_name;
  document.getElementById('user-username').textContent = `@${user.username}`;
  document.getElementById('user-role').textContent = user.role;
  document.getElementById('user-id').textContent = `#${user.id}`;
  document.getElementById('user-created-at').textContent = user.created_at;

  authView.classList.add('hidden');
  dashboardView.classList.remove('hidden');
}

function showAuth() {
  dashboardView.classList.add('hidden');
  authView.classList.remove('hidden');
}

async function checkSession() {
  try {
    const res = await fetch('/api/me');
    if (res.ok) {
      const data = await res.json();
      showDashboard(data.user);
      return;
    }
  } catch {
    // Ignore network errors on initial check
  }
  showAuth();
}

tabLogin.addEventListener('click', () => switchTab('login'));
tabRegister.addEventListener('click', () => switchTab('register'));

fillDemoBtn.addEventListener('click', () => {
  document.getElementById('login-username').value = 'usertest';
  document.getElementById('login-password').value = 'usertest123';
  clearAlert();
});

loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearAlert();

  const username = document.getElementById('login-username').value.trim();
  const password = document.getElementById('login-password').value;

  try {
    const res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json();

    if (!res.ok) {
      showAlert(data.error || 'เข้าสู่ระบบไม่สำเร็จ', 'error');
      return;
    }

    loginForm.reset();
    showDashboard(data.user);
  } catch {
    showAlert('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้', 'error');
  }
});

registerForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearAlert();

  const username = document.getElementById('reg-username').value.trim();
  const displayName = document.getElementById('reg-display-name').value.trim();
  const password = document.getElementById('reg-password').value;

  try {
    const res = await fetch('/api/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, displayName, password }),
    });
    const data = await res.json();

    if (!res.ok) {
      showAlert(data.error || 'สมัครสมาชิกไม่สำเร็จ', 'error');
      return;
    }

    registerForm.reset();
    showDashboard(data.user);
  } catch {
    showAlert('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้', 'error');
  }
});

logoutBtn.addEventListener('click', async () => {
  try {
    await fetch('/api/logout', { method: 'POST' });
  } finally {
    showAuth();
    switchTab('login');
  }
});

checkSession();

