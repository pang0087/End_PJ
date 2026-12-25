const state = {
  user: null,
  selectedDate: getTodayLocal(),
  dailySetting: null,
  dailyHistory: [],
  staffList: [],
  dashboardSummary: null,
  offDutyKeptCases: [],
  myTodaySummary: null,
  myTodayCases: [],
  cases: [],
  caseSummary: null,
  auditLogs: [],
  activeModalCaseId: null,
  activeModalCase: null,
  questions: [],
  eventSource: null,
  realtimeTimer: null,
};

// Views
const authView = document.getElementById('auth-view');
const staffView = document.getElementById('staff-view');
const citizenView = document.getElementById('citizen-view');

// Auth elements
const tabLogin = document.getElementById('tab-login');
const tabRegister = document.getElementById('tab-register');
const loginForm = document.getElementById('login-form');
const registerForm = document.getElementById('register-form');
const authAlert = document.getElementById('auth-alert');
const fillStaffBtn = document.getElementById('fill-staff-btn');
const fillStaff02Btn = document.getElementById('fill-staff02-btn');
const fillCitizenBtn = document.getElementById('fill-citizen-btn');

// Staff elements
const staffAlert = document.getElementById('staff-alert');
const dashboardWarnings = document.getElementById('dashboard-warnings');
const myDutyToggleBtn = document.getElementById('my-duty-toggle-btn');
const staffLogoutBtn = document.getElementById('staff-logout-btn');
const selectedDateInput = document.getElementById('selected-date');
const dailyModeBadge = document.getElementById('daily-mode-badge');
const toggleDailyAutoBtn = document.getElementById('toggle-daily-auto-btn');
const autoDistributeBtn = document.getElementById('auto-distribute-btn');
const dailySettingMeta = document.getElementById('daily-setting-meta');
const dailyHistoryList = document.getElementById('daily-history-list');
const simulateForm = document.getElementById('simulate-form');
const rosterDateLabel = document.getElementById('roster-date-label');
const staffRosterGrid = document.getElementById('staff-roster-grid');
const toggleAddStaffBtn = document.getElementById('toggle-add-staff-btn');
const addStaffForm = document.getElementById('add-staff-form');
const casesTbody = document.getElementById('cases-tbody');
const focusMyCasesBtn = document.getElementById('focus-my-cases-btn');
const myTodayList = document.getElementById('my-today-list');
const auditTbody = document.getElementById('audit-tbody');
const refreshAuditBtn = document.getElementById('refresh-audit-btn');
const staffRealtimePill = document.getElementById('staff-realtime-pill');
const citizenRealtimePill = document.getElementById('citizen-realtime-pill');
const realtimeToastStack = document.getElementById('realtime-toast-stack');

// Staff filters
const filterDateMode = document.getElementById('filter-date-mode');
const filterGroup = document.getElementById('filter-group');
const filterStatus = document.getElementById('filter-status');
const filterOverdue = document.getElementById('filter-overdue');
const filterStaff = document.getElementById('filter-staff');

// Modal elements
const caseModal = document.getElementById('case-modal');
const closeModalBtn = document.getElementById('close-modal-btn');
const modalAlert = document.getElementById('modal-alert');
const modalCaseInfo = document.getElementById('modal-case-info');
const modalUnreachableBanner = document.getElementById('modal-unreachable-banner');
const modalSetUnreachableBtn = document.getElementById('modal-set-unreachable-btn');
const modalContactSection = document.getElementById('modal-contact-section');
const modalStatusSection = document.getElementById('modal-status-section');
const contactForm = document.getElementById('contact-form');
const contactOutcomeSelect = document.getElementById('contact-outcome');
const contactActionSelect = document.getElementById('contact-action');
const contactReferCheckbox = document.getElementById('contact-refer');
const contactNoteInput = document.getElementById('contact-note');
const contactNoteCounter = document.getElementById('contact-note-counter');
const statusForm = document.getElementById('status-form');
const modalStatusSelect = document.getElementById('modal-status-select');
const closeReasonWrap = document.getElementById('close-reason-wrap');
const modalCloseReasonSelect = document.getElementById('modal-close-reason');
const closeReasonHint = document.getElementById('close-reason-hint');
const modalContactsList = document.getElementById('modal-contacts-list');

// Citizen elements
const citizenAlert = document.getElementById('citizen-alert');
const citizenLogoutBtn = document.getElementById('citizen-logout-btn');
const assessmentForm = document.getElementById('assessment-form');
const questionsContainer = document.getElementById('questions-container');
const assessmentResultCard = document.getElementById('assessment-result-card');
const assessmentResultBody = document.getElementById('assessment-result-body');
const myCasesList = document.getElementById('my-cases-list');

function getTodayLocal() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function showAlert(el, message, type = 'error') {
  el.textContent = message;
  el.className = `alert ${type}`;
}

function clearAlert(el) {
  el.textContent = '';
  el.className = 'alert hidden';
}

async function apiJson(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'เกิดข้อผิดพลาดในการเชื่อมต่อ');
  }
  return data;
}

function switchAuthTab(mode) {
  clearAlert(authAlert);
  const isLogin = mode === 'login';
  tabLogin.classList.toggle('active', isLogin);
  tabRegister.classList.toggle('active', !isLogin);
  tabLogin.setAttribute('aria-selected', String(isLogin));
  tabRegister.setAttribute('aria-selected', String(!isLogin));
  loginForm.classList.toggle('hidden', !isLogin);
  registerForm.classList.toggle('hidden', isLogin);
}

function statusLabel(status) {
  const map = {
    pending: 'รอจัดสรร',
    recorded: 'บันทึกไว้',
    assigned: 'มอบหมายแล้ว',
    in_progress: 'กำลังดำเนินการ',
    referred: 'ส่งต่อ',
    unreachable: 'ติดต่อไม่ได้',
    closed: 'ปิดเคสแล้ว',
  };
  return map[status] || status;
}

function groupLabel(group) {
  if (group === 'A') return 'กลุ่ม A (ด่วน)';
  if (group === 'B') return 'กลุ่ม B';
  return 'กลุ่ม C';
}

function dueDateLabel(dueDate) {
  return dueDate ? dueDate : 'ไม่กำหนด';
}

function riskClass(level) {
  if (level === 'high') return 'risk-high';
  if (level === 'medium') return 'risk-medium';
  return 'risk-low';
}

function auditActionLabel(action) {
  const map = {
    view_cases: 'ดูรายการเคส',
    view_my_today_cases: 'ดูงานของฉันวันนี้',
    view_case_detail: 'เปิดดูรายละเอียดเคส',
    view_case_contacts: 'ดูประวัติการติดต่อ',
    assign_case: 'มอบหมายเคส',
    transfer_case: 'โอนเคส',
    auto_assign_case: 'แจกเคสอัตโนมัติ',
    requeue_case: 'คืนเคสเข้าคิว',
    update_case_status: 'เปลี่ยนสถานะเคส',
    add_contact: 'บันทึกการติดต่อ',
    toggle_duty: 'เปลี่ยนสถานะเข้า/ออกเวร',
    toggle_daily_auto: 'เปิด/ปิดแจกอัตโนมัติรายวัน',
    add_staff: 'เพิ่มเจ้าหน้าที่',
  };
  return map[action] || action;
}

// ==================== Real-time SSE Client ====================

function setRealtimePillStatus(status) {
  const labelMap = {
    connected: 'เรียลไทม์: เชื่อมต่อแล้ว',
    reconnecting: 'เรียลไทม์: กำลังเชื่อมต่อใหม่...',
    disconnected: 'เรียลไทม์: ตัดการเชื่อมต่อ',
  };
  const text = labelMap[status] || status;
  [staffRealtimePill, citizenRealtimePill].forEach((pill) => {
    if (!pill) return;
    pill.textContent = text;
    pill.className = `realtime-pill ${status === 'connected' ? 'connected' : status === 'reconnecting' ? 'reconnecting' : ''}`;
  });
}

function showRealtimeToast(title, body, variant = 'info') {
  if (!realtimeToastStack) return;
  const toast = document.createElement('div');
  toast.className = `realtime-toast ${variant}`;

  const titleEl = document.createElement('div');
  titleEl.className = 'realtime-toast-title';
  titleEl.textContent = title;

  const bodyEl = document.createElement('div');
  bodyEl.textContent = body;

  toast.appendChild(titleEl);
  toast.appendChild(bodyEl);
  realtimeToastStack.appendChild(toast);

  setTimeout(() => {
    toast.remove();
  }, 6500);
}

function disconnectRealtimeStream() {
  if (state.realtimeTimer) {
    clearTimeout(state.realtimeTimer);
    state.realtimeTimer = null;
  }
  if (state.eventSource) {
    state.eventSource.close();
    state.eventSource = null;
  }
  setRealtimePillStatus('disconnected');
}

function scheduleRealtimeRefresh() {
  if (state.realtimeTimer) {
    clearTimeout(state.realtimeTimer);
  }
  state.realtimeTimer = setTimeout(async () => {
    state.realtimeTimer = null;
    if (!state.user) return;
    if (state.user.role === 'staff') {
      await refreshStaffDashboard();
      if (state.activeModalCaseId) {
        try {
          const data = await apiJson(`/api/cases/${state.activeModalCaseId}`);
          state.activeModalCase = data.case;
          renderCaseModal(data.case, data.contacts || []);
        } catch {
          // Modal case may no longer be accessible if transferred away
        }
      }
    } else {
      try {
        const myRes = await apiJson('/api/assessments/my');
        renderMyCases(myRes.cases || []);
      } catch {
        // Ignore transient refresh failure
      }
    }
  }, 150);
}

function describeRealtimeNotification(evt) {
  if (!state.user) return;
  if (state.user.role === 'user') {
    showRealtimeToast(
      'อัปเดตสถานะเคสของคุณ',
      'มีการอัปเดตข้อมูลเคสหรือผู้รับผิดชอบล่าสุดแล้ว',
      'success'
    );
    return;
  }

  const distributedList = Array.isArray(evt.distributed_to_me)
    ? evt.distributed_to_me
    : Array.isArray(evt.distributed_cases)
      ? evt.distributed_cases
      : [];
  const toMeCases = distributedList.filter((c) => c.to_staff_id === state.user.id);

  if (evt.type === 'duty_changed') {
    const actorName = evt.staff_name || 'เจ้าหน้าที่';
    if (!evt.is_on_duty) {
      if (evt.kept_cases_count > 0 && state.user.is_coordinator) {
        showRealtimeToast(
          `${actorName} ออกเวร (มีเคสค้าง ${evt.kept_cases_count} เคส)`,
          evt.warning || 'เคสยังอยู่กับเจ้าหน้าที่เดิม',
          'warn'
        );
      } else {
        showRealtimeToast(`${actorName} ออกเวรแล้ว`, 'อัปเดตสถานะเวรล่าสุดแล้ว', 'info');
      }
    } else if (toMeCases.length > 0) {
      const codes = toMeCases.map((c) => c.case_code).slice(0, 4).join(', ');
      showRealtimeToast(
        `${actorName} เข้าเวร — คุณได้รับเคส ${toMeCases.length} เคส`,
        `${codes}${toMeCases.length > 4 ? ' ...' : ''}`,
        'success'
      );
    } else {
      showRealtimeToast(`${actorName} เข้าเวรแล้ว`, 'อัปเดตภาระงานล่าสุดแล้ว', 'info');
    }
    return;
  }

  if (toMeCases.length > 0) {
    const codes = toMeCases.map((c) => c.case_code).slice(0, 4).join(', ');
    showRealtimeToast(
      `คุณได้รับเคสใหม่ ${toMeCases.length} เคส`,
      `${codes}${toMeCases.length > 4 ? ' ...' : ''}`,
      'success'
    );
    return;
  }

  if (evt.type === 'case_created' || evt.type === 'cases_simulated') {
    showRealtimeToast('มีเคสใหม่เข้าสู่ระบบ', 'อัปเดตตารางและคิวงานล่าสุดแล้ว', 'info');
  } else if (evt.type === 'case_transferred' || evt.type === 'case_assigned') {
    showRealtimeToast('มีการมอบหมาย/โอนเคส', `เคส ${evt.case_code || ''} อัปเดตแล้ว`, 'info');
  } else if (evt.type === 'case_contact_added' || evt.type === 'case_status_changed') {
    showRealtimeToast('อัปเดตความคืบหน้าเคส', `เคส ${evt.case_code || ''} มีการเปลี่ยนแปลงสถานะ`, 'info');
  } else if (evt.type === 'daily_setting_changed') {
    showRealtimeToast(
      'เปลี่ยนโหมดจ่ายเคสอัตโนมัติ',
      `วันที่ ${evt.date}: ${evt.auto_assign_enabled ? 'เปิดอัตโนมัติ' : 'ปิด (แมนวล)'}`,
      'info'
    );
  }
}

function connectRealtimeStream() {
  disconnectRealtimeStream();
  if (typeof EventSource === 'undefined' || !state.user) return;

  const es = new EventSource('/api/events');
  state.eventSource = es;

  es.addEventListener('connected', () => {
    setRealtimePillStatus('connected');
  });

  es.addEventListener('state_changed', (event) => {
    try {
      const payload = JSON.parse(event.data || '{}');
      describeRealtimeNotification(payload);
    } catch {
      // Ignore malformed SSE JSON
    }
    scheduleRealtimeRefresh();
  });

  es.onerror = () => {
    if (state.eventSource === es) {
      setRealtimePillStatus('reconnecting');
    }
  };
}

// ==================== View Routing ====================

function showAuthView() {
  state.user = null;
  disconnectRealtimeStream();
  closeCaseModal();
  staffView.classList.add('hidden');
  citizenView.classList.add('hidden');
  authView.classList.remove('hidden');
}

async function enterAuthenticatedView(user) {
  state.user = user;
  authView.classList.add('hidden');

  if (user.role === 'staff') {
    citizenView.classList.add('hidden');
    staffView.classList.remove('hidden');
    renderStaffHeader();
    selectedDateInput.value = state.selectedDate;
    await refreshStaffDashboard();
  } else {
    staffView.classList.add('hidden');
    citizenView.classList.remove('hidden');
    renderCitizenHeader();
    await loadCitizenView();
  }

  connectRealtimeStream();
}

// ==================== Staff Dashboard ====================

function renderStaffHeader() {
  const u = state.user;
  const isCoord = Boolean(u.is_coordinator);

  document.getElementById('staff-avatar').textContent = (
    u.display_name || u.username || 'S'
  )
    .charAt(0)
    .toUpperCase();
  document.getElementById('staff-display-name').textContent = u.display_name;
  document.getElementById('staff-username').textContent = `@${u.username}`;

  const rolePill = document.getElementById('staff-role-pill');
  rolePill.textContent = isCoord ? 'ผู้ดูแลระบบ (COORDINATOR)' : 'เจ้าหน้าที่ (STAFF)';

  document.querySelectorAll('.coordinator-only').forEach((el) => {
    el.classList.toggle('hidden', !isCoord);
  });

  const subtitleEl = document.getElementById('case-table-subtitle');
  subtitleEl.textContent = isCoord
    ? 'แสดงทุกเคสในระบบ (เรียงตามกลุ่ม A → B → C และกำหนดติดต่อที่ใกล้ที่สุด)'
    : 'แสดงเฉพาะเคสของคุณและคิวรอจัดสรร (เรียงตามกลุ่ม A → B → C)';

  if (u.is_on_duty) {
    myDutyToggleBtn.textContent = 'สถานะเวรของฉัน: เข้าเวรอยู่ (คลิกเพื่อออกเวร)';
    myDutyToggleBtn.className = 'btn btn-duty on-duty';
  } else {
    myDutyToggleBtn.textContent = 'สถานะเวรของฉัน: ออกเวร (คลิกเพื่อเข้าเวร)';
    myDutyToggleBtn.className = 'btn btn-duty off-duty';
  }
}

async function refreshStaffDashboard() {
  try {
    const date = state.selectedDate;
    rosterDateLabel.textContent = date;

    const params = new URLSearchParams();
    if (filterDateMode.value === 'selected') {
      params.set('date', date);
    }
    if (filterGroup.value !== 'all') {
      params.set('urgencyGroup', filterGroup.value);
    }
    if (filterStatus.value !== 'all') {
      params.set('status', filterStatus.value);
    }
    if (filterOverdue.value === 'true') {
      params.set('overdue', 'true');
    }
    if (filterStaff.value === 'mine') {
      params.set('staffId', String(state.user.id));
    } else if (filterStaff.value !== 'all') {
      params.set('staffId', filterStaff.value);
    }

    const requests = [
      apiJson('/api/me'),
      apiJson(`/api/settings/daily?date=${encodeURIComponent(date)}`),
      apiJson(`/api/staff?date=${encodeURIComponent(date)}`),
      apiJson(`/api/dashboard/summary?date=${encodeURIComponent(date)}`),
      apiJson(`/api/cases/my-today?date=${encodeURIComponent(date)}`),
      apiJson(`/api/cases?${params.toString()}`),
    ];
    if (state.user && state.user.is_coordinator) {
      requests.push(apiJson('/api/audit-logs?limit=40'));
    }

    const [
      meRes,
      settingRes,
      staffRes,
      dashRes,
      myTodayRes,
      casesRes,
      auditRes,
    ] = await Promise.all(requests);

    state.user = meRes.user;
    state.dailySetting = settingRes.setting;
    state.dailyHistory = settingRes.days || [];
    state.staffList = staffRes.staff || [];
    state.dashboardSummary = dashRes.summary || {};
    state.offDutyKeptCases = dashRes.off_duty_kept_cases || [];
    state.myTodaySummary = myTodayRes.summary || {};
    state.myTodayCases = myTodayRes.cases || [];
    state.cases = casesRes.cases || [];
    state.caseSummary = casesRes.summary || {};
    state.auditLogs = auditRes ? auditRes.logs || [] : [];

    renderStaffHeader();
    renderDashboardSummaryAndWarnings();
    renderMyTodayPanel();
    renderDailySetting();
    renderStaffRoster();
    renderKpis();
    renderFilterStaffOptions();
    renderCasesTable();
    if (state.user.is_coordinator) {
      renderAuditLogs();
    }
  } catch (err) {
    showAlert(staffAlert, err.message, 'error');
  }
}

function renderDashboardSummaryAndWarnings() {
  const ds = state.dashboardSummary || {};
  document.getElementById('dash-pending').textContent = String(ds.pending_count || 0);
  document.getElementById('dash-pending-a').textContent = `กลุ่ม A รอแจก: ${ds.pending_group_a_count || 0}`;
  document.getElementById('dash-overdue').textContent = String(ds.overdue_count || 0);
  document.getElementById('dash-open-a').textContent = String(ds.open_group_a_count || 0);
  document.getElementById('dash-onduty').textContent = String(ds.on_duty_count || 0);
  document.getElementById('dash-offduty-kept').textContent = `เคสค้างคนออกเวร: ${ds.off_duty_kept_count || 0}`;

  dashboardWarnings.textContent = '';
  let hasWarning = false;

  if (ds.no_on_duty_warning) {
    hasWarning = true;
    const warn = document.createElement('div');
    warn.className = 'warning-banner';
    const textDiv = document.createElement('div');
    const aText =
      ds.pending_group_a_count > 0
        ? ` (มีเคสเร่งด่วนกลุ่ม A รออยู่ถึง ${ds.pending_group_a_count} เคส!)`
        : '';
    textDiv.innerHTML = '';
    const strong = document.createElement('strong');
    strong.textContent = 'คำเตือนสำคัญ: ไม่มีเจ้าหน้าที่เข้าเวรในขณะนี้ ';
    const span = document.createElement('span');
    span.textContent = `มีเคสรอจัดสรร ${ds.pending_count} เคส${aText}`;
    textDiv.appendChild(strong);
    textDiv.appendChild(span);
    warn.appendChild(textDiv);
    dashboardWarnings.appendChild(warn);
  }

  if (state.user.is_coordinator && state.offDutyKeptCases.length > 0) {
    hasWarning = true;
    const warn = document.createElement('div');
    warn.className = 'warning-banner amber';
    const textDiv = document.createElement('div');
    const strong = document.createElement('strong');
    strong.textContent = `แจ้งเตือนผู้ดูแล: มีเคสค้างของเจ้าหน้าที่ที่ออกเวรแล้ว ${state.offDutyKeptCases.length} เคส `;
    const codes = state.offDutyKeptCases
      .slice(0, 4)
      .map((c) => `${c.case_code} (${c.assigned_staff_name})`)
      .join(', ');
    const span = document.createElement('span');
    span.textContent = `โอนงานได้หากจำเป็น: ${codes}${state.offDutyKeptCases.length > 4 ? ' ...' : ''}`;
    textDiv.appendChild(strong);
    textDiv.appendChild(span);
    warn.appendChild(textDiv);
    dashboardWarnings.appendChild(warn);
  }

  dashboardWarnings.classList.toggle('hidden', !hasWarning);
}

function renderMyTodayPanel() {
  const s = state.myTodaySummary || {};
  const todoCount = s.todo_count || 0;
  const totalToday = s.total_today || 0;
  const closedCount = s.closed_count || 0;
  const highRiskTodo = s.high_risk_todo || 0;
  const overdueCount = s.overdue_count || 0;

  document.getElementById('my-today-date').textContent = state.selectedDate;
  document.getElementById('my-today-todo-badge').textContent = `ต้องทำ ${todoCount} เคส`;
  document.getElementById('my-stat-todo').textContent = String(todoCount);
  document.getElementById('my-stat-total').textContent = String(totalToday);
  document.getElementById('my-stat-closed').textContent = String(closedCount);
  document.getElementById('my-stat-high').textContent = `${highRiskTodo} / ${overdueCount}`;

  myTodayList.textContent = '';
  if (state.myTodayCases.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'muted-text';
    empty.textContent = `ยังไม่มีเคสที่ได้รับมอบหมายสำหรับคุณในวันที่ ${state.selectedDate}`;
    myTodayList.appendChild(empty);
    return;
  }

  for (const c of state.myTodayCases) {
    const item = document.createElement('div');
    item.className = `my-todo-item ${c.status === 'closed' ? 'is-closed' : ''}`;

    const top = document.createElement('div');
    top.className = 'my-todo-top';
    const codeWrap = document.createElement('div');
    codeWrap.style.display = 'flex';
    codeWrap.style.alignItems = 'center';
    codeWrap.style.gap = '0.4rem';
    codeWrap.style.flexWrap = 'wrap';
    const code = document.createElement('strong');
    code.textContent = c.case_code;
    codeWrap.appendChild(code);
    if (c.is_overdue) {
      const ov = document.createElement('span');
      ov.className = 'overdue-pill';
      ov.textContent = 'เลยกำหนด';
      codeWrap.appendChild(ov);
    }

    const group = document.createElement('span');
    group.className = `group-pill group-${c.urgency_group || 'C'}`;
    group.textContent = `${groupLabel(c.urgency_group)} • ${c.score}/15`;
    top.appendChild(codeWrap);
    top.appendChild(group);

    const citizen = document.createElement('div');
    citizen.style.fontSize = '0.88rem';
    citizen.textContent = `${c.citizen_name} • โทร: ${c.phone || '-'}`;

    const dueInfo = document.createElement('div');
    dueInfo.className = 'username-tag';
    dueInfo.textContent = `กำหนดติดต่อ: ${dueDateLabel(c.contact_due_date)} • ติดต่อแล้ว ${c.contact_count || 0} ครั้ง`;

    const actions = document.createElement('div');
    actions.className = 'my-todo-actions';

    const statusTag = document.createElement('span');
    statusTag.className = `status-pill status-${c.status}`;
    statusTag.textContent = statusLabel(c.status);
    actions.appendChild(statusTag);

    const btns = document.createElement('div');
    btns.className = 'my-todo-btns';

    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'btn btn-ghost btn-sm';
    openBtn.textContent = 'เปิดเคส / บันทึกติดต่อ';
    openBtn.addEventListener('click', () => openCaseModal(c.id));
    btns.appendChild(openBtn);

    actions.appendChild(btns);
    item.appendChild(top);
    item.appendChild(citizen);
    item.appendChild(dueInfo);
    item.appendChild(actions);
    myTodayList.appendChild(item);
  }
}

function renderDailySetting() {
  const s = state.dailySetting;
  if (!s) return;

  if (s.auto_assign_enabled) {
    dailyModeBadge.textContent = 'เปิดอัตโนมัติ';
    dailyModeBadge.className = 'status-badge badge-on';
    toggleDailyAutoBtn.textContent = 'ปิดระบบอัตโนมัติ (ใช้แมนวล)';
    toggleDailyAutoBtn.className = 'btn btn-danger-outline';
    autoDistributeBtn.disabled = false;
  } else {
    dailyModeBadge.textContent = 'ปิด (โหมดแมนวล)';
    dailyModeBadge.className = 'status-badge badge-off';
    toggleDailyAutoBtn.textContent = 'เปิดระบบอัตโนมัติสำหรับวันนี้';
    toggleDailyAutoBtn.className = 'btn btn-primary';
    autoDistributeBtn.disabled = true;
  }

  dailySettingMeta.textContent = s.has_explicit_setting
    ? `ตั้งค่าล่าสุดโดย ${s.updated_by_name || 'ระบบ'} (${s.updated_at})`
    : `ยังไม่ได้ตั้งค่าเฉพาะวันที่ ${s.date} (ค่าเริ่มต้น: เปิดระบบอัตโนมัติ)`;

  dailyHistoryList.textContent = '';
  for (const day of state.dailyHistory) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `day-pill ${day.date === state.selectedDate ? 'active' : ''}`;
    btn.textContent = `${day.date}: ${day.auto_assign_enabled ? 'อัตโนมัติ' : 'แมนวล'}`;
    btn.addEventListener('click', async () => {
      state.selectedDate = day.date;
      selectedDateInput.value = day.date;
      await refreshStaffDashboard();
    });
    dailyHistoryList.appendChild(btn);
  }
}

function renderStaffRoster() {
  staffRosterGrid.textContent = '';
  const maxOpen = Math.max(
    1,
    ...state.staffList.map((s) => Number(s.active_case_count) || 0)
  );
  const isCoord = Boolean(state.user && state.user.is_coordinator);

  for (const staff of state.staffList) {
    const card = document.createElement('div');
    card.className = `roster-card ${staff.is_on_duty ? 'is-on-duty' : ''}`;

    const top = document.createElement('div');
    top.className = 'roster-top';

    const info = document.createElement('div');
    const nameEl = document.createElement('div');
    nameEl.className = 'roster-name';
    nameEl.textContent = `${staff.display_name}${staff.is_coordinator ? ' (ผู้ดูแล)' : ''}`;
    const userEl = document.createElement('div');
    userEl.className = 'username-tag';
    userEl.textContent = `@${staff.username}`;
    info.appendChild(nameEl);
    info.appendChild(userEl);

    const canToggleDuty = isCoord || staff.id === state.user.id;
    const dutyBtn = document.createElement('button');
    dutyBtn.type = 'button';
    dutyBtn.className = `btn btn-sm ${staff.is_on_duty ? 'btn-duty on-duty' : 'btn-duty off-duty'}`;
    dutyBtn.textContent = staff.is_on_duty ? 'เข้าเวร' : 'ออกเวร';
    dutyBtn.disabled = !canToggleDuty;
    if (canToggleDuty) {
      dutyBtn.addEventListener('click', () =>
        toggleStaffDuty(staff.id, !staff.is_on_duty)
      );
    }

    top.appendChild(info);
    top.appendChild(dutyBtn);

    const stats = document.createElement('div');
    stats.className = 'roster-stats';
    const openSpan = document.createElement('span');
    openSpan.textContent = `เปิดในมือ: ${staff.active_case_count} เคส`;
    const dailySpan = document.createElement('span');
    dailySpan.textContent = `วันนี้ ${staff.daily_case_count} (ปิด ${staff.daily_closed_count ?? 0})`;
    stats.appendChild(openSpan);
    stats.appendChild(dailySpan);

    const bar = document.createElement('div');
    bar.className = 'load-bar';
    const fill = document.createElement('div');
    fill.className = 'load-bar-fill';
    fill.style.width = `${Math.round((staff.active_case_count / maxOpen) * 100)}%`;
    bar.appendChild(fill);

    card.appendChild(top);
    card.appendChild(stats);
    card.appendChild(bar);
    staffRosterGrid.appendChild(card);
  }
}

function renderKpis() {
  const s = state.caseSummary || {};
  document.getElementById('kpi-total').textContent = String(s.total || 0);
  document.getElementById('kpi-pending').textContent = String(s.pending || 0);
  document.getElementById('kpi-high').textContent = `${s.open_group_a || 0} / ${s.overdue || 0}`;
  document.getElementById('kpi-med-low').textContent = String(s.closed || 0);
}

function renderFilterStaffOptions() {
  const currentVal = filterStaff.value;
  const isCoord = Boolean(state.user && state.user.is_coordinator);
  filterStaff.textContent = '';

  const baseOptions = [
    { value: 'all', label: isCoord ? 'เจ้าหน้าที่ทุกคน' : 'เคสของฉัน + คิวรอ' },
    { value: 'mine', label: 'เฉพาะเคสของฉัน' },
    { value: 'unassigned', label: 'คิวรอจัดสรร (Pending)' },
  ];

  for (const opt of baseOptions) {
    const o = document.createElement('option');
    o.value = opt.value;
    o.textContent = opt.label;
    filterStaff.appendChild(o);
  }

  if (isCoord) {
    for (const staff of state.staffList) {
      const o = document.createElement('option');
      o.value = String(staff.id);
      o.textContent = `${staff.display_name} (${staff.is_on_duty ? 'เข้าเวร' : 'ออกเวร'})`;
      filterStaff.appendChild(o);
    }
  }

  const validValues = new Set([...filterStaff.options].map((o) => o.value));
  filterStaff.value = validValues.has(currentVal) ? currentVal : 'all';
}

function renderCasesTable() {
  casesTbody.textContent = '';
  const onDutyStaff = state.staffList.filter((s) => s.is_on_duty);
  const isCoord = Boolean(state.user && state.user.is_coordinator);

  if (state.cases.length === 0) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 7;
    td.className = 'muted-text';
    td.textContent = 'ยังไม่มีเคสตามเงื่อนไขที่เลือก';
    tr.appendChild(td);
    casesTbody.appendChild(tr);
    return;
  }

  for (const c of state.cases) {
    const tr = document.createElement('tr');

    // 1. Code & Source
    const tdCode = document.createElement('td');
    const codeStrong = document.createElement('div');
    codeStrong.style.fontWeight = '700';
    codeStrong.textContent = c.case_code;
    const sourceBadge = document.createElement('span');
    sourceBadge.className = `source-tag ${c.is_simulated ? 'source-sim' : 'source-real'}`;
    sourceBadge.textContent = c.is_simulated ? 'เคสจำลอง' : 'แบบประเมินจริง';
    tdCode.appendChild(codeStrong);
    tdCode.appendChild(sourceBadge);

    // 2. Citizen name & phone
    const tdCitizen = document.createElement('td');
    const nameDiv = document.createElement('div');
    nameDiv.textContent = c.citizen_name;
    const phoneDiv = document.createElement('div');
    phoneDiv.className = 'username-tag';
    phoneDiv.textContent = `โทร: ${c.phone || '-'}`;
    tdCitizen.appendChild(nameDiv);
    tdCitizen.appendChild(phoneDiv);

    // 3. Urgency Group & Score
    const tdGroup = document.createElement('td');
    const groupPill = document.createElement('span');
    groupPill.className = `group-pill group-${c.urgency_group || 'C'}`;
    groupPill.textContent = `${groupLabel(c.urgency_group)} (${c.score}/15)`;
    const riskSub = document.createElement('div');
    riskSub.className = 'username-tag';
    riskSub.textContent = c.risk_label;
    tdGroup.appendChild(groupPill);
    tdGroup.appendChild(riskSub);

    // 4. Contact due date & overdue badge
    const tdDue = document.createElement('td');
    const dueDiv = document.createElement('div');
    dueDiv.textContent = dueDateLabel(c.contact_due_date);
    tdDue.appendChild(dueDiv);
    if (c.is_overdue) {
      const ovPill = document.createElement('span');
      ovPill.className = 'overdue-pill';
      ovPill.textContent = 'เลยกำหนด';
      tdDue.appendChild(ovPill);
    }
    const createdSub = document.createElement('div');
    createdSub.className = 'username-tag';
    createdSub.textContent = `สร้าง: ${c.case_date}`;
    tdDue.appendChild(createdSub);

    // 5. Contact attempts count
    const tdContact = document.createElement('td');
    const countDiv = document.createElement('div');
    countDiv.style.fontWeight = '600';
    countDiv.textContent = `${c.contact_count || 0} ครั้ง`;
    tdContact.appendChild(countDiv);
    if (c.suggest_unreachable) {
      const warnTag = document.createElement('div');
      warnTag.className = 'text-danger';
      warnTag.style.fontSize = '0.73rem';
      warnTag.textContent = 'ติดต่อไม่สำเร็จ ≥3 ครั้ง';
      tdContact.appendChild(warnTag);
    }

    // 6. Assigned Staff
    const tdAssigned = document.createElement('td');
    if (c.assigned_staff_name) {
      const sNameDiv = document.createElement('div');
      sNameDiv.style.fontWeight = '600';
      sNameDiv.textContent = c.assigned_staff_name;
      const modeDiv = document.createElement('div');
      modeDiv.className = 'username-tag';
      modeDiv.textContent =
        (c.assignment_mode === 'auto' ? 'จ่ายอัตโนมัติ' : 'จ่ายแบบแมนวล') +
        (c.assigned_staff_on_duty === false ? ' • ออกเวร' : '');
      tdAssigned.appendChild(sNameDiv);
      tdAssigned.appendChild(modeDiv);
    } else {
      const pendingSpan = document.createElement('span');
      pendingSpan.className = 'text-warn';
      pendingSpan.textContent = c.status === 'recorded' ? 'ไม่ต้องจัดสรร' : 'รอจัดสรรเจ้าหน้าที่';
      tdAssigned.appendChild(pendingSpan);
    }

    // 7. Status & Actions
    const tdActions = document.createElement('td');
    const actionWrap = document.createElement('div');
    actionWrap.className = 'action-cell';

    const stPill = document.createElement('span');
    stPill.className = `status-pill status-${c.status}`;
    stPill.textContent = statusLabel(c.status);
    actionWrap.appendChild(stPill);

    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'btn btn-ghost btn-sm';
    openBtn.textContent = 'เปิดเคส';
    openBtn.addEventListener('click', () => openCaseModal(c.id));
    actionWrap.appendChild(openBtn);

    if (isCoord && c.status !== 'closed') {
      if (onDutyStaff.length > 0) {
        const assignSelect = document.createElement('select');
        assignSelect.className = 'inline-select';
        const defaultOpt = document.createElement('option');
        defaultOpt.value = '';
        defaultOpt.textContent = c.assigned_staff_id ? 'โอนให้...' : 'มอบหมายให้...';
        assignSelect.appendChild(defaultOpt);

        for (const s of onDutyStaff) {
          const opt = document.createElement('option');
          opt.value = String(s.id);
          opt.textContent = s.display_name;
          assignSelect.appendChild(opt);
        }

        const assignBtn = document.createElement('button');
        assignBtn.type = 'button';
        assignBtn.className = 'btn btn-ghost btn-sm';
        assignBtn.textContent = c.assigned_staff_id ? 'โอน' : 'มอบหมาย';
        assignBtn.addEventListener('click', async () => {
          if (!assignSelect.value) return;
          await manualAssignCase(c.id, Number(assignSelect.value));
        });

        actionWrap.appendChild(assignSelect);
        actionWrap.appendChild(assignBtn);
      } else {
        const noStaffSpan = document.createElement('span');
        noStaffSpan.className = 'username-tag';
        noStaffSpan.textContent = 'ไม่มีคนเข้าเวร';
        actionWrap.appendChild(noStaffSpan);
      }
    }

    tdActions.appendChild(actionWrap);

    tr.appendChild(tdCode);
    tr.appendChild(tdCitizen);
    tr.appendChild(tdGroup);
    tr.appendChild(tdDue);
    tr.appendChild(tdContact);
    tr.appendChild(tdAssigned);
    tr.appendChild(tdActions);
    casesTbody.appendChild(tr);
  }
}

function renderAuditLogs() {
  auditTbody.textContent = '';
  if (state.auditLogs.length === 0) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 5;
    td.className = 'muted-text';
    td.textContent = 'ยังไม่มีบันทึกตรวจสอบการทำงาน';
    tr.appendChild(td);
    auditTbody.appendChild(tr);
    return;
  }

  for (const log of state.auditLogs) {
    const tr = document.createElement('tr');

    const tdTime = document.createElement('td');
    tdTime.textContent = log.created_at;

    const tdActor = document.createElement('td');
    tdActor.textContent = log.display_name || log.username || 'ระบบ';

    const tdAction = document.createElement('td');
    tdAction.textContent = auditActionLabel(log.action);

    const tdTarget = document.createElement('td');
    tdTarget.textContent = log.target_id
      ? `${log.target_type} #${log.target_id}`
      : log.target_type;

    const tdDetails = document.createElement('td');
    tdDetails.className = 'muted-text';
    tdDetails.textContent = log.details ? JSON.stringify(log.details) : '-';

    tr.appendChild(tdTime);
    tr.appendChild(tdActor);
    tr.appendChild(tdAction);
    tr.appendChild(tdTarget);
    tr.appendChild(tdDetails);
    auditTbody.appendChild(tr);
  }
}

// ==================== Case Detail & Contact Modal ====================

async function openCaseModal(caseId) {
  clearAlert(modalAlert);
  try {
    const data = await apiJson(`/api/cases/${caseId}`);
    state.activeModalCaseId = caseId;
    state.activeModalCase = data.case;
    renderCaseModal(data.case, data.contacts || []);
    caseModal.classList.remove('hidden');
  } catch (err) {
    showAlert(staffAlert, err.message, 'error');
  }
}

function closeCaseModal() {
  state.activeModalCaseId = null;
  state.activeModalCase = null;
  caseModal.classList.add('hidden');
  clearAlert(modalAlert);
}

function renderCaseModal(c, contacts) {
  document.getElementById('modal-case-title').textContent = `${c.case_code} — ${c.citizen_name}`;
  document.getElementById('modal-case-subtitle').textContent =
    `สร้างวันที่ ${c.case_date} • ${c.is_simulated ? 'เคสจำลอง' : 'แบบประเมินจริง'}`;

  modalCaseInfo.textContent = '';
  const infoItems = [
    { label: 'เบอร์โทรศัพท์', value: c.phone || '-' },
    { label: 'กลุ่มความเร่งด่วน', value: `${groupLabel(c.urgency_group)} (${c.risk_label} • ${c.score}/15)` },
    {
      label: 'กำหนดติดต่อ',
      value: `${dueDateLabel(c.contact_due_date)}${c.is_overdue ? ' [เลยกำหนด!]' : ''}`,
    },
    { label: 'สถานะปัจจุบัน', value: statusLabel(c.status) },
    { label: 'ผู้รับผิดชอบ', value: c.assigned_staff_name || (c.status === 'recorded' ? 'ไม่ต้องจัดสรร' : 'รอจัดสรร (Pending)') },
    {
      label: 'ติดต่อได้สำเร็จ / ไม่สำเร็จ',
      value: `ได้ ${c.successful_contact_count || 0} / ไม่ได้ ${c.failed_contact_count || 0} (รวม ${c.contact_count || 0})`,
    },
  ];
  if (c.close_reason) {
    infoItems.push({ label: 'เหตุผลปิดเคส', value: c.close_reason });
  }

  for (const item of infoItems) {
    const box = document.createElement('div');
    box.className = 'modal-info-item';
    const lbl = document.createElement('span');
    lbl.className = 'kpi-label';
    lbl.textContent = item.label;
    const val = document.createElement('strong');
    val.textContent = item.value;
    box.appendChild(lbl);
    box.appendChild(val);
    modalCaseInfo.appendChild(box);
  }

  const canOperate =
    Boolean(c.assigned_staff_id) &&
    c.status !== 'closed' &&
    (state.user.is_coordinator || c.assigned_staff_id === state.user.id);

  modalUnreachableBanner.classList.toggle(
    'hidden',
    !(c.suggest_unreachable && canOperate)
  );

  // Configure contact form state
  contactForm.reset();
  contactNoteCounter.textContent = '(0/500)';
  [...contactForm.elements].forEach((el) => {
    el.disabled = !canOperate;
  });

  // Configure status form & close reason rules
  modalStatusSelect.value = ['pending', 'recorded'].includes(c.status) ? 'assigned' : c.status;
  syncCloseReasonVisibility(c);
  [...statusForm.elements].forEach((el) => {
    if (c.status === 'closed') {
      el.disabled = !state.user.is_coordinator;
    } else {
      el.disabled = !canOperate;
    }
  });
  // Re-enforce "ดูแลแล้ว" rule after enabling elements
  enforceCareGivenOptionRule(c);

  // Render contact history
  document.getElementById('modal-contacts-count').textContent = String(contacts.length);
  modalContactsList.textContent = '';
  if (contacts.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'muted-text';
    empty.textContent = 'ยังไม่มีบันทึกการติดต่อสำหรับเคสนี้';
    modalContactsList.appendChild(empty);
  } else {
    for (const ct of contacts) {
      const card = document.createElement('div');
      card.className = 'contact-item';

      const top = document.createElement('div');
      top.className = 'contact-item-top';
      const outcomeEl = document.createElement('strong');
      outcomeEl.textContent = `${ct.outcome} • ${ct.action_taken}`;
      const timeEl = document.createElement('span');
      timeEl.className = 'username-tag';
      timeEl.textContent = ct.contacted_at;
      top.appendChild(outcomeEl);
      top.appendChild(timeEl);

      const who = document.createElement('div');
      who.className = 'username-tag';
      who.textContent = `ผู้บันทึก: ${ct.staff_name}`;

      card.appendChild(top);
      card.appendChild(who);
      if (ct.note) {
        const noteEl = document.createElement('div');
        noteEl.textContent = ct.note;
        card.appendChild(noteEl);
      }
      modalContactsList.appendChild(card);
    }
  }
}

function enforceCareGivenOptionRule(c) {
  const hasSuccess = Number(c?.successful_contact_count || 0) > 0;
  const careOption = [...modalCloseReasonSelect.options].find(
    (o) => o.value === 'ดูแลแล้ว'
  );
  if (careOption) {
    careOption.disabled = !hasSuccess;
  }
  closeReasonHint.textContent = hasSuccess
    ? 'เคสนี้เคยติดต่อได้สำเร็จแล้ว สามารถเลือก "ดูแลแล้ว" ได้'
    : 'ยังไม่เคยติดต่อได้จริง จึงยังไม่สามารถเลือกเหตุผล "ดูแลแล้ว" ได้';
}

function syncCloseReasonVisibility(c) {
  const isClosing = modalStatusSelect.value === 'closed';
  closeReasonWrap.classList.toggle('hidden', !isClosing);
  if (isClosing) {
    modalCloseReasonSelect.value = c?.close_reason || '';
    enforceCareGivenOptionRule(c);
  }
}

// ==================== Staff API Actions ====================

async function toggleStaffDuty(staffId, isOnDuty) {
  clearAlert(staffAlert);
  try {
    const res = await apiJson(`/api/staff/${staffId}/duty`, {
      method: 'PATCH',
      body: JSON.stringify({ is_on_duty: isOnDuty }),
    });
    const fullMsg = res.warning ? `${res.message} — ${res.warning}` : res.message;
    showAlert(staffAlert, fullMsg, res.warning ? 'error' : 'success');
    await refreshStaffDashboard();
  } catch (err) {
    showAlert(staffAlert, err.message, 'error');
  }
}

async function manualAssignCase(caseId, staffId) {
  clearAlert(staffAlert);
  try {
    const res = await apiJson(`/api/cases/${caseId}/assign`, {
      method: 'PATCH',
      body: JSON.stringify({ staffId }),
    });
    showAlert(staffAlert, res.message, 'success');
    await refreshStaffDashboard();
  } catch (err) {
    showAlert(staffAlert, err.message, 'error');
  }
}

// ==================== Citizen Assessment View ====================

function renderCitizenHeader() {
  const u = state.user;
  document.getElementById('citizen-avatar').textContent = (
    u.display_name || u.username || 'U'
  )
    .charAt(0)
    .toUpperCase();
  document.getElementById('citizen-display-name').textContent = u.display_name;
  document.getElementById('citizen-username').textContent = `@${u.username}`;
  document.getElementById('assess-name').value = u.display_name;
}

async function loadCitizenView() {
  clearAlert(citizenAlert);
  try {
    const [qRes, myRes] = await Promise.all([
      apiJson('/api/assessments/questions'),
      apiJson('/api/assessments/my'),
    ]);
    state.questions = qRes.questions || [];
    renderQuestions();
    renderMyCases(myRes.cases || []);
  } catch (err) {
    showAlert(citizenAlert, err.message, 'error');
  }
}

function renderQuestions() {
  questionsContainer.textContent = '';
  state.questions.forEach((q, qIdx) => {
    const box = document.createElement('div');
    box.className = 'question-box';

    const title = document.createElement('div');
    title.className = 'question-title';
    title.textContent = q.text;
    box.appendChild(title);

    const grid = document.createElement('div');
    grid.className = 'options-grid';

    q.options.forEach((opt, optIdx) => {
      const label = document.createElement('label');
      label.className = 'option-label';

      const input = document.createElement('input');
      input.type = 'radio';
      input.name = `question_${qIdx}`;
      input.value = String(opt.value);
      if (optIdx === 0) input.required = true;

      const span = document.createElement('span');
      span.textContent = opt.label;

      label.appendChild(input);
      label.appendChild(span);
      grid.appendChild(label);
    });

    box.appendChild(grid);
    questionsContainer.appendChild(box);
  });
}

function renderLatestResult(createdCase, updatedExisting) {
  assessmentResultCard.classList.remove('hidden');
  assessmentResultBody.textContent = '';

  const topLine = document.createElement('div');
  topLine.style.display = 'flex';
  topLine.style.justifyContent = 'space-between';
  topLine.style.alignItems = 'center';
  topLine.style.gap = '0.5rem';
  topLine.style.flexWrap = 'wrap';

  const codeSpan = document.createElement('strong');
  codeSpan.textContent = `${createdCase.case_code}${updatedExisting ? ' (อัปเดตเคสเดิม)' : ''}`;
  const groupBadge = document.createElement('span');
  groupBadge.className = `group-pill group-${createdCase.urgency_group}`;
  groupBadge.textContent = `${groupLabel(createdCase.urgency_group)} • ${createdCase.risk_label} (${createdCase.score}/15)`;
  topLine.appendChild(codeSpan);
  topLine.appendChild(groupBadge);

  const detail = document.createElement('p');
  detail.className = 'muted-text';
  detail.textContent = createdCase.assigned_staff_name
    ? `เบอร์ติดต่อ: ${createdCase.phone} • กำหนดติดต่อ: ${dueDateLabel(createdCase.contact_due_date)} • ผู้รับผิดชอบ: ${createdCase.assigned_staff_name} (${statusLabel(createdCase.status)})`
    : createdCase.status === 'recorded'
      ? `เบอร์ติดต่อ: ${createdCase.phone} • บันทึกผลไว้ในระบบแล้ว`
      : `เบอร์ติดต่อ: ${createdCase.phone} • กำหนดติดต่อ: ${dueDateLabel(createdCase.contact_due_date)} • อยู่ในคิวรอจัดสรรเจ้าหน้าที่`;

  assessmentResultBody.appendChild(topLine);
  assessmentResultBody.appendChild(detail);
}

function renderMyCases(cases) {
  myCasesList.textContent = '';
  if (cases.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'muted-text';
    empty.textContent = 'ยังไม่มีประวัติการทำแบบประเมิน';
    myCasesList.appendChild(empty);
    return;
  }

  for (const c of cases) {
    const item = document.createElement('div');
    item.className = 'my-case-item';

    const row = document.createElement('div');
    row.style.display = 'flex';
    row.style.justifyContent = 'space-between';
    row.style.alignItems = 'center';
    row.style.gap = '0.4rem';
    row.style.flexWrap = 'wrap';

    const code = document.createElement('strong');
    code.textContent = `${c.case_code} (${c.case_date})`;
    const pill = document.createElement('span');
    pill.className = `group-pill group-${c.urgency_group}`;
    pill.textContent = `${groupLabel(c.urgency_group)} (${c.score}/15)`;
    row.appendChild(code);
    row.appendChild(pill);

    const meta = document.createElement('div');
    meta.className = 'muted-text';
    meta.textContent =
      `โทร: ${c.phone || '-'} • กำหนดติดต่อ: ${dueDateLabel(c.contact_due_date)} • ` +
      (c.assigned_staff_name
        ? `ผู้รับผิดชอบ: ${c.assigned_staff_name} • สถานะ: ${statusLabel(c.status)}`
        : `สถานะ: ${statusLabel(c.status)}`) +
      (c.close_reason ? ` (${c.close_reason})` : '');

    item.appendChild(row);
    if (c.is_overdue) {
      const ov = document.createElement('span');
      ov.className = 'overdue-pill';
      ov.style.alignSelf = 'flex-start';
      ov.textContent = 'เลยกำหนดติดต่อ';
      item.appendChild(ov);
    }
    item.appendChild(meta);
    myCasesList.appendChild(item);
  }
}

// ==================== Event Listeners ====================

tabLogin.addEventListener('click', () => switchAuthTab('login'));
tabRegister.addEventListener('click', () => switchAuthTab('register'));

fillStaffBtn.addEventListener('click', () => {
  document.getElementById('login-username').value = 'usertest';
  document.getElementById('login-password').value = 'usertest123';
  clearAlert(authAlert);
});

fillStaff02Btn.addEventListener('click', () => {
  document.getElementById('login-username').value = 'staff02';
  document.getElementById('login-password').value = 'staff123';
  clearAlert(authAlert);
});

fillCitizenBtn.addEventListener('click', () => {
  document.getElementById('login-username').value = 'citizen01';
  document.getElementById('login-password').value = 'user123';
  clearAlert(authAlert);
});

loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearAlert(authAlert);

  const username = document.getElementById('login-username').value.trim();
  const password = document.getElementById('login-password').value;

  try {
    const data = await apiJson('/api/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    loginForm.reset();
    await enterAuthenticatedView(data.user);
  } catch (err) {
    showAlert(authAlert, err.message, 'error');
  }
});

registerForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearAlert(authAlert);

  const username = document.getElementById('reg-username').value.trim();
  const displayName = document.getElementById('reg-display-name').value.trim();
  const password = document.getElementById('reg-password').value;

  try {
    const data = await apiJson('/api/register', {
      method: 'POST',
      body: JSON.stringify({ username, displayName, password }),
    });
    registerForm.reset();
    await enterAuthenticatedView(data.user);
  } catch (err) {
    showAlert(authAlert, err.message, 'error');
  }
});

async function handleLogout() {
  try {
    await fetch('/api/logout', { method: 'POST' });
  } finally {
    showAuthView();
    switchAuthTab('login');
  }
}

staffLogoutBtn.addEventListener('click', handleLogout);
citizenLogoutBtn.addEventListener('click', handleLogout);

myDutyToggleBtn.addEventListener('click', async () => {
  if (!state.user) return;
  await toggleStaffDuty(state.user.id, !state.user.is_on_duty);
});

selectedDateInput.addEventListener('change', async () => {
  if (!selectedDateInput.value) return;
  state.selectedDate = selectedDateInput.value;
  await refreshStaffDashboard();
});

toggleDailyAutoBtn.addEventListener('click', async () => {
  if (!state.dailySetting) return;
  clearAlert(staffAlert);
  try {
    const nextEnabled = !state.dailySetting.auto_assign_enabled;
    const res = await apiJson('/api/settings/daily', {
      method: 'PUT',
      body: JSON.stringify({
        date: state.selectedDate,
        auto_assign_enabled: nextEnabled,
      }),
    });
    showAlert(staffAlert, res.message, 'success');
    await refreshStaffDashboard();
  } catch (err) {
    showAlert(staffAlert, err.message, 'error');
  }
});

autoDistributeBtn.addEventListener('click', async () => {
  clearAlert(staffAlert);
  try {
    const res = await apiJson('/api/cases/auto-distribute', {
      method: 'POST',
      body: JSON.stringify({ caseDate: state.selectedDate }),
    });
    showAlert(staffAlert, res.message, 'success');
    await refreshStaffDashboard();
  } catch (err) {
    showAlert(staffAlert, err.message, 'error');
  }
});

simulateForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearAlert(staffAlert);
  const count = Number(document.getElementById('sim-count').value);
  const riskLevel = document.getElementById('sim-risk').value;

  try {
    const res = await apiJson('/api/cases/simulate', {
      method: 'POST',
      body: JSON.stringify({
        count,
        riskLevel,
        caseDate: state.selectedDate,
      }),
    });
    showAlert(staffAlert, res.message, 'success');
    await refreshStaffDashboard();
  } catch (err) {
    showAlert(staffAlert, err.message, 'error');
  }
});

toggleAddStaffBtn.addEventListener('click', () => {
  addStaffForm.classList.toggle('hidden');
});

addStaffForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearAlert(staffAlert);
  const username = document.getElementById('new-staff-username').value.trim();
  const displayName = document.getElementById('new-staff-name').value.trim();
  const isOnDuty = document.getElementById('new-staff-onduty').checked;

  try {
    const res = await apiJson('/api/staff', {
      method: 'POST',
      body: JSON.stringify({ username, displayName, isOnDuty }),
    });
    addStaffForm.reset();
    addStaffForm.classList.add('hidden');
    showAlert(staffAlert, `${res.message} (รหัสผ่านเริ่มต้น: staff123)`, 'success');
    await refreshStaffDashboard();
  } catch (err) {
    showAlert(staffAlert, err.message, 'error');
  }
});

[filterDateMode, filterGroup, filterStatus, filterOverdue, filterStaff].forEach((el) => {
  el.addEventListener('change', () => refreshStaffDashboard());
});

focusMyCasesBtn.addEventListener('click', async () => {
  filterDateMode.value = 'selected';
  filterStaff.value = 'mine';
  filterStatus.value = 'todo';
  await refreshStaffDashboard();
  casesTbody.scrollIntoView({ behavior: 'smooth', block: 'center' });
});

refreshAuditBtn.addEventListener('click', () => refreshStaffDashboard());

// Modal Listeners
closeModalBtn.addEventListener('click', closeCaseModal);
caseModal.addEventListener('click', (e) => {
  if (e.target === caseModal) closeCaseModal();
});

contactNoteInput.addEventListener('input', () => {
  contactNoteCounter.textContent = `(${contactNoteInput.value.length}/500)`;
});

contactActionSelect.addEventListener('change', () => {
  contactReferCheckbox.checked = contactActionSelect.value.includes('ส่งต่อ');
});

modalStatusSelect.addEventListener('change', () => {
  syncCloseReasonVisibility(state.activeModalCase);
});

modalSetUnreachableBtn.addEventListener('click', async () => {
  if (!state.activeModalCaseId) return;
  clearAlert(modalAlert);
  try {
    const res = await apiJson(`/api/cases/${state.activeModalCaseId}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'unreachable' }),
    });
    showAlert(modalAlert, res.message, 'success');
    await openCaseModal(state.activeModalCaseId);
    await refreshStaffDashboard();
  } catch (err) {
    showAlert(modalAlert, err.message, 'error');
  }
});

contactForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!state.activeModalCaseId) return;
  clearAlert(modalAlert);

  try {
    const res = await apiJson(`/api/cases/${state.activeModalCaseId}/contacts`, {
      method: 'POST',
      body: JSON.stringify({
        outcome: contactOutcomeSelect.value,
        action_taken: contactActionSelect.value,
        refer: contactReferCheckbox.checked,
        note: contactNoteInput.value.trim(),
      }),
    });
    showAlert(modalAlert, res.message, 'success');
    state.activeModalCase = res.case;
    renderCaseModal(res.case, res.contacts || []);
    await refreshStaffDashboard();
  } catch (err) {
    showAlert(modalAlert, err.message, 'error');
  }
});

statusForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!state.activeModalCaseId) return;
  clearAlert(modalAlert);

  const nextStatus = modalStatusSelect.value;
  const payload = { status: nextStatus };
  if (nextStatus === 'closed') {
    payload.close_reason = modalCloseReasonSelect.value;
  }

  try {
    const res = await apiJson(`/api/cases/${state.activeModalCaseId}/status`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    showAlert(modalAlert, res.message, 'success');
    await openCaseModal(state.activeModalCaseId);
    await refreshStaffDashboard();
  } catch (err) {
    showAlert(modalAlert, err.message, 'error');
  }
});

// Citizen Assessment Submission
assessmentForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearAlert(citizenAlert);

  const citizenName = document.getElementById('assess-name').value.trim();
  const phone = document.getElementById('assess-phone').value.trim();
  const answers = state.questions.map((_, idx) => {
    const checked = document.querySelector(`input[name="question_${idx}"]:checked`);
    return checked ? Number(checked.value) : null;
  });

  if (!/^\d{10}$/.test(phone)) {
    showAlert(citizenAlert, 'กรุณากรอกเบอร์โทรศัพท์เป็นตัวเลข 10 หลัก', 'error');
    return;
  }

  if (answers.some((a) => a === null)) {
    showAlert(citizenAlert, 'กรุณาตอบแบบประเมินให้ครบทุกข้อ', 'error');
    return;
  }

  try {
    const res = await apiJson('/api/assessments', {
      method: 'POST',
      body: JSON.stringify({ citizenName, phone, answers }),
    });
    showAlert(citizenAlert, res.message, 'success');
    renderLatestResult(res.case, res.updatedExisting);
    assessmentForm.reset();
    document.getElementById('assess-name').value = state.user.display_name;
    document.getElementById('assess-phone').value = phone;
    const myRes = await apiJson('/api/assessments/my');
    renderMyCases(myRes.cases || []);
  } catch (err) {
    showAlert(citizenAlert, err.message, 'error');
  }
});

async function checkSession() {
  try {
    const data = await apiJson('/api/me');
    await enterAuthenticatedView(data.user);
  } catch {
    showAuthView();
  }
}

checkSession();
