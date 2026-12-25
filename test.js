const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'end-pj-test-'));
process.env.DB_PATH = path.join(tempDir, 'test-app.db');

const { db, getLocalDateString, addDaysToDateString } = require('./db');
const app = require('./server');

let server;
let baseUrl;

async function loginAs(username, password) {
  const res = await fetch(`${baseUrl}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const data = await res.json();
  const setCookie = res.headers.get('set-cookie');
  const cookie = setCookie ? setCookie.split(';')[0] : '';
  return { res, data, cookie };
}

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
  if (typeof app.closeRealtimeConnections === 'function') {
    app.closeRealtimeConnections();
  }
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  try {
    db.close();
  } catch {
    // Ignore close errors
  }
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('usertest is seeded as an on-duty coordinator staff user', () => {
  const user = db
    .prepare('SELECT username, display_name, role, is_on_duty, is_coordinator FROM users WHERE username = ?')
    .get('usertest');
  assert.ok(user);
  assert.equal(user.username, 'usertest');
  assert.equal(user.role, 'staff');
  assert.equal(user.is_on_duty, 1);
  assert.equal(user.is_coordinator, 1);

  const staff02 = db
    .prepare('SELECT role, is_on_duty, is_coordinator FROM users WHERE username = ?')
    .get('staff02');
  const staff03 = db
    .prepare('SELECT role, is_on_duty, is_coordinator FROM users WHERE username = ?')
    .get('staff03');
  assert.equal(staff02.role, 'staff');
  assert.equal(staff02.is_on_duty, 1);
  assert.equal(staff02.is_coordinator, 0);
  assert.equal(staff03.role, 'staff');
  assert.equal(staff03.is_on_duty, 0);
  assert.equal(staff03.is_coordinator, 0);
});

test('GET / serves the main page', async () => {
  const res = await fetch(`${baseUrl}/`);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /ระบบประเมินความเสี่ยง/);
});

test('general user submits low and high risk assessments and cannot access staff endpoints', async () => {
  const { res: loginRes, data: loginData, cookie } = await loginAs('citizen01', 'user123');
  assert.equal(loginRes.status, 200);
  assert.equal(loginData.user.role, 'user');

  // Blocked from staff endpoints
  const forbiddenRes = await fetch(`${baseUrl}/api/staff`, {
    headers: { Cookie: cookie },
  });
  assert.equal(forbiddenRes.status, 403);

  // Missing/invalid phone rejected
  const badPhoneRes = await fetch(`${baseUrl}/api/assessments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({
      citizenName: 'ผู้ประเมิน เบอร์ผิด',
      phone: '08123',
      answers: [0, 1, 0, 1, 0],
    }),
  });
  assert.equal(badPhoneRes.status, 400);

  // Low risk assessment (score = 2, group C)
  const lowRes = await fetch(`${baseUrl}/api/assessments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({
      citizenName: 'ผู้ประเมิน เสี่ยงน้อย',
      phone: '0812345678',
      answers: [0, 1, 0, 1, 0],
    }),
  });
  assert.equal(lowRes.status, 201);
  const lowData = await lowRes.json();
  assert.equal(lowData.case.score, 2);
  assert.equal(lowData.case.risk_level, 'low');
  assert.equal(lowData.case.risk_label, 'เสี่ยงน้อย');
  assert.equal(lowData.case.urgency_group, 'C');
  assert.equal(lowData.case.contact_due_date, null);
  assert.equal(lowData.case.phone, '0812345678');
  assert.equal(lowData.case.status, 'recorded'); // green is recorded only
  assert.equal(lowData.case.assigned_staff_id, null);

  // High risk assessment (score = 13, group A)
  const highRes = await fetch(`${baseUrl}/api/assessments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({
      citizenName: 'ผู้ประเมิน เสี่ยงมาก',
      phone: '0898765432',
      answers: [3, 3, 2, 3, 2],
    }),
  });
  assert.equal(highRes.status, 201);
  const highData = await highRes.json();
  assert.equal(highData.case.score, 13);
  assert.equal(highData.case.risk_level, 'high');
  assert.equal(highData.case.risk_label, 'เสี่ยงมาก');
  assert.equal(highData.case.urgency_group, 'A');
  assert.equal(highData.case.contact_due_date, addDaysToDateString(getLocalDateString(), 1));
  assert.ok(highData.case.assigned_staff_id);
});

test('equal auto-distribution only assigns to on-duty staff and respects daily manual toggle', async () => {
  const { res: staffLoginRes, data: staffLoginData, cookie } = await loginAs(
    'usertest',
    'usertest123'
  );
  assert.equal(staffLoginRes.status, 200);
  assert.equal(staffLoginData.user.role, 'staff');
  assert.equal(staffLoginData.user.is_on_duty, true);

  // Use a dedicated far-future test date so seeded cases don't interfere with exact counts
  const testDate = '2099-01-15';

  // Ensure staff03 is off-duty and usertest + staff02 are on-duty
  const staffRes = await fetch(`${baseUrl}/api/staff?date=${testDate}`, {
    headers: { Cookie: cookie },
  });
  assert.equal(staffRes.status, 200);
  const { staff } = await staffRes.json();
  const usertest = staff.find((s) => s.username === 'usertest');
  const staff02 = staff.find((s) => s.username === 'staff02');
  const staff03 = staff.find((s) => s.username === 'staff03');
  assert.ok(usertest && staff02 && staff03);

  // Turn auto-assign ON for testDate and simulate 4 cases -> must split 2 / 2 / 0
  await fetch(`${baseUrl}/api/settings/daily`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ date: testDate, auto_assign_enabled: true }),
  });

  const sim1 = await fetch(`${baseUrl}/api/cases/simulate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ count: 4, riskLevel: 'high', caseDate: testDate }),
  });
  assert.equal(sim1.status, 201);
  const sim1Data = await sim1.json();
  assert.equal(sim1Data.assignedCount, 4);
  assert.equal(sim1Data.pendingCount, 0);

  const staffAfterSim1 = await (
    await fetch(`${baseUrl}/api/staff?date=${testDate}`, {
      headers: { Cookie: cookie },
    })
  ).json();
  const u1 = staffAfterSim1.staff.find((s) => s.username === 'usertest');
  const u2 = staffAfterSim1.staff.find((s) => s.username === 'staff02');
  const u3 = staffAfterSim1.staff.find((s) => s.username === 'staff03');
  assert.equal(u1.daily_case_count, 2);
  assert.equal(u2.daily_case_count, 2);
  assert.equal(u3.daily_case_count, 0); // off duty receives none

  // Toggle auto-assign OFF (manual mode) for testDate -> simulated cases stay pending
  const toggleOffRes = await fetch(`${baseUrl}/api/settings/daily`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ date: testDate, auto_assign_enabled: false }),
  });
  assert.equal(toggleOffRes.status, 200);
  const toggleOffData = await toggleOffRes.json();
  assert.equal(toggleOffData.setting.auto_assign_enabled, false);

  const sim2 = await fetch(`${baseUrl}/api/cases/simulate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ count: 3, riskLevel: 'high', caseDate: testDate }),
  });
  assert.equal(sim2.status, 201);
  const sim2Data = await sim2.json();
  assert.equal(sim2Data.assignedCount, 0);
  assert.equal(sim2Data.pendingCount, 3);
  assert.equal(sim2Data.cases[0].status, 'pending');

  // Trying manual assign to off-duty staff03 must be rejected
  const manualFailRes = await fetch(
    `${baseUrl}/api/cases/${sim2Data.cases[0].id}/assign`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ staffId: staff03.id }),
    }
  );
  assert.equal(manualFailRes.status, 400);

  // Put staff03 ON DUTY (with today's auto-assign ON, Trigger 2 distributes the 3 pending cases across all dates!),
  // then turn auto-assign ON for testDate and verify /api/cases/auto-distribute is idempotent (0 left to distribute).
  const clockOnRes = await fetch(`${baseUrl}/api/staff/${staff03.id}/duty`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ is_on_duty: true }),
  });
  assert.equal(clockOnRes.status, 200);
  const clockOnData = await clockOnRes.json();
  assert.equal(clockOnData.distributedCount, 3);

  await fetch(`${baseUrl}/api/settings/daily`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ date: testDate, auto_assign_enabled: true }),
  });

  const distRes = await fetch(`${baseUrl}/api/cases/auto-distribute`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ caseDate: testDate }),
  });
  assert.equal(distRes.status, 200);
  const distData = await distRes.json();
  assert.equal(distData.distributedCount, 0);

  const staffAfterBalance = await (
    await fetch(`${baseUrl}/api/staff?date=${testDate}`, {
      headers: { Cookie: cookie },
    })
  ).json();
  const counts = staffAfterBalance.staff.map((s) => s.daily_case_count).sort((a, b) => a - b);
  // Total 7 cases across 3 on-duty staff => [2, 2, 3]
  assert.deepEqual(counts, [2, 2, 3]);

  // Also check today's default daily setting exists
  const today = getLocalDateString();
  const todaySettingRes = await fetch(`${baseUrl}/api/settings/daily?date=${today}`, {
    headers: { Cookie: cookie },
  });
  assert.equal(todaySettingRes.status, 200);

  // Check my-today endpoint and todo counts for usertest on testDate
  const myTodayBeforeRes = await fetch(
    `${baseUrl}/api/cases/my-today?date=${testDate}`,
    { headers: { Cookie: cookie } }
  );
  assert.equal(myTodayBeforeRes.status, 200);
  const myTodayBefore = await myTodayBeforeRes.json();
  assert.ok(myTodayBefore.summary.total_today >= 2);
  assert.equal(myTodayBefore.summary.todo_count, myTodayBefore.summary.total_today);
  assert.equal(myTodayBefore.summary.closed_count, 0);

  // Record a successful contact then close one case and verify todo_count decrements while closed_count increments
  const firstCaseId = myTodayBefore.cases[0].id;
  const contactForCloseRes = await fetch(
    `${baseUrl}/api/cases/${firstCaseId}/contacts`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        outcome: 'ติดต่อได้',
        action_taken: 'โทรติดตาม',
        note: 'ให้คำปรึกษาเรียบร้อย',
      }),
    }
  );
  assert.equal(contactForCloseRes.status, 201);

  const closeRes = await fetch(`${baseUrl}/api/cases/${firstCaseId}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ status: 'closed', close_reason: 'ดูแลแล้ว' }),
  });
  assert.equal(closeRes.status, 200);

  const myTodayAfterRes = await fetch(
    `${baseUrl}/api/cases/my-today?date=${testDate}`,
    { headers: { Cookie: cookie } }
  );
  const myTodayAfter = await myTodayAfterRes.json();
  assert.equal(myTodayAfter.summary.closed_count, 1);
  assert.equal(
    myTodayAfter.summary.todo_count,
    myTodayBefore.summary.todo_count - 1
  );

  // Check status=todo filter on /api/cases
  const todoFilterRes = await fetch(
    `${baseUrl}/api/cases?date=${testDate}&staffId=${usertest.id}&status=todo`,
    { headers: { Cookie: cookie } }
  );
  assert.equal(todoFilterRes.status, 200);
  const todoFilterData = await todoFilterRes.json();
  assert.equal(todoFilterData.cases.length, myTodayAfter.summary.todo_count);
});

test('Part 1: auto-assign priority, no-staff pending -> clock on distributes all dates, off-duty keeps every case with its owner, and switch-off blocks distribution', async () => {
  const { cookie } = await loginAs('usertest', 'usertest123');
  const staffRes = await fetch(`${baseUrl}/api/staff`, { headers: { Cookie: cookie } });
  const { staff } = await staffRes.json();
  const usertest = staff.find((s) => s.username === 'usertest');
  const staff02 = staff.find((s) => s.username === 'staff02');
  const staff03 = staff.find((s) => s.username === 'staff03');

  // Set ALL staff OFF duty and verify new cases become pending
  for (const s of [usertest, staff02, staff03]) {
    await fetch(`${baseUrl}/api/staff/${s.id}/duty`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ is_on_duty: false }),
    });
  }

  const futureA = '2099-02-01';
  const futureB = '2099-02-02';
  // Ensure auto-assign is ON for futureA, futureB, and today
  const today = getLocalDateString();
  for (const d of [today, futureA, futureB]) {
    await fetch(`${baseUrl}/api/settings/daily`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ date: d, auto_assign_enabled: true }),
    });
  }

  // Create Group C on futureA, Group B on futureB, Group A on futureB while 0 staff on duty -> A/B pending, C recorded
  const simC = await (
    await fetch(`${baseUrl}/api/cases/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ count: 1, riskLevel: 'low', caseDate: futureA }),
    })
  ).json();
  const simB = await (
    await fetch(`${baseUrl}/api/cases/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ count: 1, riskLevel: 'medium', caseDate: futureB }),
    })
  ).json();
  const simA = await (
    await fetch(`${baseUrl}/api/cases/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ count: 1, riskLevel: 'high', caseDate: futureB }),
    })
  ).json();

  assert.equal(simC.cases[0].status, 'recorded');
  assert.equal(simB.cases[0].status, 'pending');
  assert.equal(simA.cases[0].status, 'pending');

  // Turn today's switch OFF -> clocking ON duty must NOT auto-distribute
  await fetch(`${baseUrl}/api/settings/daily`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ date: today, auto_assign_enabled: false }),
  });

  const onDutyWhileOffRes = await fetch(`${baseUrl}/api/staff/${staff03.id}/duty`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ is_on_duty: true }),
  });
  const onDutyWhileOff = await onDutyWhileOffRes.json();
  assert.equal(onDutyWhileOff.distributedCount, 0);

  // Turn today's switch back ON -> triggers auto-distribution!
  // Also test Trigger 2 explicitly by creating a pending case while everyone is off, then turning staff ON
  await fetch(`${baseUrl}/api/staff/${staff03.id}/duty`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ is_on_duty: false }),
  });
  await fetch(`${baseUrl}/api/settings/daily`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ date: today, auto_assign_enabled: true }),
  });

  // Trigger 2: staff03 clocks ON duty -> pending cases across ALL dates (futureA & futureB) get distributed!
  const clockOnRes = await fetch(`${baseUrl}/api/staff/${staff03.id}/duty`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ is_on_duty: true }),
  });
  const clockOnData = await clockOnRes.json();
  assert.ok(clockOnData.distributedCount >= 2);

  // Verify priority order: simA (Group A) was assigned before simB (Group B) before simC (Group C)
  const allAfterClockOn = await (
    await fetch(`${baseUrl}/api/cases?staffId=${staff03.id}`, {
      headers: { Cookie: cookie },
    })
  ).json();
  const cA = allAfterClockOn.cases.find((c) => c.id === simA.cases[0].id);
  const cB = allAfterClockOn.cases.find((c) => c.id === simB.cases[0].id);
  const cC = allAfterClockOn.cases.find((c) => c.id === simC.cases[0].id);
  assert.equal(cA.status, 'assigned');
  assert.equal(cB.status, 'assigned');
  assert.equal(cC, undefined); // group C is never assigned
  assert.ok(new Date(cA.assigned_at).getTime() <= new Date(cB.assigned_at).getTime());

  // Now put staff02 ON duty too -> must NOT rebalance existing cases owned by staff03!
  await fetch(`${baseUrl}/api/staff/${staff02.id}/duty`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ is_on_duty: true }),
  });
  const checkAStillStaff03 = (
    await (await fetch(`${baseUrl}/api/cases?date=${futureB}`, { headers: { Cookie: cookie } })).json()
  ).cases.find((c) => c.id === simA.cases[0].id);
  assert.equal(checkAStillStaff03.assigned_staff_id, staff03.id);

  // Mark simA as in_progress, manually assign simB? 
  await fetch(`${baseUrl}/api/cases/${simA.cases[0].id}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ status: 'in_progress' }),
  });
  // Make simB manual
  await fetch(`${baseUrl}/api/cases/${simB.cases[0].id}/assign`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ staffId: staff03.id }),
  });

  // staff03 goes OFF duty -> every case stays with staff03 and the coordinator is warned
  const offDutyRes = await fetch(`${baseUrl}/api/staff/${staff03.id}/duty`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ is_on_duty: false }),
  });
  const offDutyData = await offDutyRes.json();
  assert.equal(offDutyData.distributedCount, 0);
  assert.ok(offDutyData.warning && offDutyData.warning.includes('แจ้งเตือนผู้ดูแล'));

  const afterOffA = (
    await (await fetch(`${baseUrl}/api/cases?date=${futureB}`, { headers: { Cookie: cookie } })).json()
  ).cases.find((c) => c.id === simA.cases[0].id);
  const afterOffB = (
    await (await fetch(`${baseUrl}/api/cases?date=${futureB}`, { headers: { Cookie: cookie } })).json()
  ).cases.find((c) => c.id === simB.cases[0].id);

  assert.equal(afterOffA.assigned_staff_id, staff03.id);
  assert.equal(afterOffB.assigned_staff_id, staff03.id);

  // Restore usertest back ON duty for subsequent tests
  await fetch(`${baseUrl}/api/staff/${usertest.id}/duty`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ is_on_duty: true }),
  });
});

test('Part 2: Q5=3 becomes Group A preserving total score, due dates follow 2d/5d/none, and repeat assessment updates open case without downgrading', async () => {
  const { cookie: citizenCookie } = await loginAs('citizen01', 'user123');
  const { cookie: staffCookie } = await loginAs('usertest', 'usertest123');
  const today = getLocalDateString();

  // 1) Q5 = 3 with others 0 => score 3, Group A, 2 days (today + 1)
  const q5Res = await fetch(`${baseUrl}/api/assessments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: citizenCookie },
    body: JSON.stringify({
      citizenName: 'ทดสอบข้อ5เร่งด่วน',
      phone: '0822223333',
      answers: [0, 0, 0, 0, 3],
    }),
  });
  assert.equal(q5Res.status, 201);
  const q5Data = await q5Res.json();
  assert.equal(q5Data.case.score, 3);
  assert.equal(q5Data.case.urgency_group, 'A');
  assert.equal(q5Data.case.risk_level, 'high');
  assert.equal(q5Data.case.contact_due_date, addDaysToDateString(today, 1));

  // 2) Repeat assessment by same user+name: C -> B -> A upgrades, A -> C never downgrades
  const repeatC = await fetch(`${baseUrl}/api/assessments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: citizenCookie },
    body: JSON.stringify({
      citizenName: 'ทดสอบอัปเดตเคสซ้ำ',
      phone: '0833334444',
      answers: [1, 0, 0, 0, 0],
    }),
  });
  assert.equal(repeatC.status, 201);
  const c1 = (await repeatC.json()).case;
  assert.equal(c1.urgency_group, 'C');
  assert.equal(c1.contact_due_date, null);

  // Upgrade C -> B (5 days => today + 4)
  const repeatB = await fetch(`${baseUrl}/api/assessments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: citizenCookie },
    body: JSON.stringify({
      citizenName: 'ทดสอบอัปเดตเคสซ้ำ',
      phone: '0833334444',
      answers: [2, 2, 1, 1, 0],
    }),
  });
  assert.equal(repeatB.status, 200);
  const bData = await repeatB.json();
  assert.equal(bData.updatedExisting, true);
  assert.equal(bData.case.id, c1.id);
  assert.equal(bData.case.urgency_group, 'B');
  assert.equal(bData.case.contact_due_date, addDaysToDateString(today, 4));

  // Upgrade B -> A (due date moves earlier from +4 to +1)
  const repeatA = await fetch(`${baseUrl}/api/assessments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: citizenCookie },
    body: JSON.stringify({
      citizenName: 'ทดสอบอัปเดตเคสซ้ำ',
      phone: '0833334444',
      answers: [0, 0, 0, 0, 3],
    }),
  });
  assert.equal(repeatA.status, 200);
  const aData = await repeatA.json();
  assert.equal(aData.case.id, c1.id);
  assert.equal(aData.case.urgency_group, 'A');
  assert.equal(aData.case.contact_due_date, addDaysToDateString(today, 1));

  // Submit low score (C) again while still open -> MUST NOT downgrade group A or due date!
  const repeatLow = await fetch(`${baseUrl}/api/assessments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: citizenCookie },
    body: JSON.stringify({
      citizenName: 'ทดสอบอัปเดตเคสซ้ำ',
      phone: '0833334444',
      answers: [0, 0, 0, 0, 0],
    }),
  });
  assert.equal(repeatLow.status, 200);
  const lowAfterA = await repeatLow.json();
  assert.equal(lowAfterA.case.id, c1.id);
  assert.equal(lowAfterA.case.urgency_group, 'A');
  assert.equal(lowAfterA.case.contact_due_date, addDaysToDateString(today, 1));

  // Close existing case with valid close_reason, then next assessment creates a NEW case row
  await fetch(`${baseUrl}/api/cases/${c1.id}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: staffCookie },
    body: JSON.stringify({
      status: 'closed',
      close_reason: 'ผู้รับบริการปฏิเสธการดูแล',
    }),
  });

  const afterCloseRes = await fetch(`${baseUrl}/api/assessments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: citizenCookie },
    body: JSON.stringify({
      citizenName: 'ทดสอบอัปเดตเคสซ้ำ',
      phone: '0833334444',
      answers: [1, 0, 0, 0, 0],
    }),
  });
  assert.equal(afterCloseRes.status, 201);
  const afterCloseData = await afterCloseRes.json();
  assert.equal(afterCloseData.updatedExisting, false);
  assert.notEqual(afterCloseData.case.id, c1.id);
  assert.equal(afterCloseData.case.urgency_group, 'C');
});

test('Part 3: case_contacts workflow, unreachable suggestion at 3 failed attempts, close rules, and consistent overdue counts across APIs', async () => {
  const { cookie: staffCookie, data: staffLogin } = await loginAs(
    'usertest',
    'usertest123'
  );
  const { cookie: citizenCookie } = await loginAs('citizen01', 'user123');

  // Create a fresh Group A case via simulated endpoint for an old past date (2020-01-01 => due 2020-01-02 => overdue!)
  const pastDate = '2020-01-01';
  const simPastRes = await fetch(`${baseUrl}/api/cases/simulate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: staffCookie },
    body: JSON.stringify({ count: 1, riskLevel: 'high', caseDate: pastDate }),
  });
  assert.equal(simPastRes.status, 201);
  const pastCase = (await simPastRes.json()).cases[0];

  // Assign to usertest explicitly if assigned to someone else so we can test my-today + contacts as usertest
  await fetch(`${baseUrl}/api/cases/${pastCase.id}/assign`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: staffCookie },
    body: JSON.stringify({ staffId: staffLogin.user.id }),
  });

  // Also create a real assessment case owned by citizen01 on pastDate directly via DB update to test /api/assessments/my overdue parity
  const realPastRes = await fetch(`${baseUrl}/api/assessments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: citizenCookie },
    body: JSON.stringify({
      citizenName: 'ทดสอบเลยกำหนดทุกAPI',
      phone: '0844445555',
      answers: [3, 3, 2, 2, 2],
    }),
  });
  const realPastCase = (await realPastRes.json()).case;
  db.prepare(
    'UPDATE cases SET case_date = ?, contact_due_date = ?, assigned_staff_id = ? WHERE id = ?'
  ).run(pastDate, '2020-01-02', staffLogin.user.id, realPastCase.id);

  // Verify overdue consistency across ALL APIs: /api/cases, /api/cases/:id, /api/cases/my-today, /api/assessments/my, /api/dashboard/summary
  const listPast = await (
    await fetch(`${baseUrl}/api/cases?date=${pastDate}&overdue=true`, {
      headers: { Cookie: staffCookie },
    })
  ).json();
  assert.ok(listPast.cases.some((c) => c.id === pastCase.id));
  assert.ok(listPast.cases.some((c) => c.id === realPastCase.id));
  assert.equal(listPast.summary.overdue, listPast.cases.length);

  const detailPast = await (
    await fetch(`${baseUrl}/api/cases/${realPastCase.id}`, {
      headers: { Cookie: staffCookie },
    })
  ).json();
  assert.equal(detailPast.case.is_overdue, true);

  const myTodayPast = await (
    await fetch(`${baseUrl}/api/cases/my-today?date=${pastDate}`, {
      headers: { Cookie: staffCookie },
    })
  ).json();
  assert.equal(
    myTodayPast.summary.overdue_count,
    myTodayPast.cases.filter((c) => c.is_overdue).length
  );
  assert.ok(myTodayPast.summary.overdue_count >= 2);

  const myCitizenCases = await (
    await fetch(`${baseUrl}/api/assessments/my`, {
      headers: { Cookie: citizenCookie },
    })
  ).json();
  const citizenFound = myCitizenCases.cases.find((c) => c.id === realPastCase.id);
  assert.equal(citizenFound.is_overdue, true);

  const dashSummaryBefore = await (
    await fetch(`${baseUrl}/api/dashboard/summary`, {
      headers: { Cookie: staffCookie },
    })
  ).json();
  const allOverdueCases = await (
    await fetch(`${baseUrl}/api/cases?overdue=true`, {
      headers: { Cookie: staffCookie },
    })
  ).json();
  assert.equal(dashSummaryBefore.summary.overdue_count, allOverdueCases.cases.length);

  // Note > 500 chars must be rejected
  const longNoteRes = await fetch(
    `${baseUrl}/api/cases/${pastCase.id}/contacts`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: staffCookie },
      body: JSON.stringify({
        outcome: 'ไม่รับสาย',
        action_taken: 'โทรติดตาม',
        note: 'ก'.repeat(501),
      }),
    }
  );
  assert.equal(longNoteRes.status, 400);

  // Attempt 1 (ไม่รับสาย) => first contact sets status to 'in_progress', still overdue, no suggest_unreachable yet
  const c1Res = await fetch(`${baseUrl}/api/cases/${pastCase.id}/contacts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: staffCookie },
    body: JSON.stringify({
      outcome: 'ไม่รับสาย',
      action_taken: 'โทรติดตามครั้งที่ 1',
      note: 'ไม่มีผู้รับสาย',
    }),
  });
  assert.equal(c1Res.status, 201);
  const c1Data = await c1Res.json();
  assert.equal(c1Data.case.status, 'in_progress');
  assert.equal(c1Data.case.is_overdue, true);
  assert.equal(c1Data.suggest_unreachable, false);

  // Cannot close with 'ดูแลแล้ว' when never successfully contacted
  const badCloseRes = await fetch(`${baseUrl}/api/cases/${pastCase.id}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: staffCookie },
    body: JSON.stringify({ status: 'closed', close_reason: 'ดูแลแล้ว' }),
  });
  assert.equal(badCloseRes.status, 400);

  // Attempt 2 (เบอร์ผิด) and Attempt 3 (ไม่รับสาย) => suggest_unreachable = true, status MUST NOT auto-change!
  await fetch(`${baseUrl}/api/cases/${pastCase.id}/contacts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: staffCookie },
    body: JSON.stringify({ outcome: 'เบอร์ผิด', action_taken: 'โทรติดตามครั้งที่ 2' }),
  });
  const c3Res = await fetch(`${baseUrl}/api/cases/${pastCase.id}/contacts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: staffCookie },
    body: JSON.stringify({ outcome: 'ไม่รับสาย', action_taken: 'โทรติดตามครั้งที่ 3' }),
  });
  const c3Data = await c3Res.json();
  assert.equal(c3Data.suggest_unreachable, true);
  assert.equal(c3Data.case.status, 'in_progress'); // NOT auto-changed!

  // Staff explicitly sets unreachable
  const unreachRes = await fetch(`${baseUrl}/api/cases/${pastCase.id}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: staffCookie },
    body: JSON.stringify({ status: 'unreachable' }),
  });
  assert.equal(unreachRes.status, 200);
  assert.equal((await unreachRes.json()).case.status, 'unreachable');

  // Test referral action sets status to 'referred'
  const referRes = await fetch(`${baseUrl}/api/cases/${realPastCase.id}/contacts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: staffCookie },
    body: JSON.stringify({
      outcome: 'ติดต่อได้',
      action_taken: 'ส่งต่อ',
      note: 'ติดต่อได้และส่งต่อทีมแพทย์แล้ว',
    }),
  });
  assert.equal(referRes.status, 201);
  const referData = await referRes.json();
  assert.equal(referData.case.status, 'referred');
  // Once contacted successfully ('ติดต่อได้'), is_overdue becomes FALSE across all APIs!
  assert.equal(referData.case.is_overdue, false);

  const dashSummaryAfter = await (
    await fetch(`${baseUrl}/api/dashboard/summary`, {
      headers: { Cookie: staffCookie },
    })
  ).json();
  assert.equal(
    dashSummaryAfter.summary.overdue_count,
    dashSummaryBefore.summary.overdue_count - 1
  );

  // Now closing realPastCase with 'ดูแลแล้ว' succeeds!
  const closeSuccessRes = await fetch(
    `${baseUrl}/api/cases/${realPastCase.id}/status`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: staffCookie },
      body: JSON.stringify({ status: 'closed', close_reason: 'ดูแลแล้ว' }),
    }
  );
  assert.equal(closeSuccessRes.status, 200);
  assert.equal((await closeSuccessRes.json()).case.close_reason, 'ดูแลแล้ว');
});

test('Part 4: non-coordinator staff gets 403 on coordinator APIs, cannot access other staff cases, and audit_log records all actions', async () => {
  const { cookie: coordCookie, data: coordLogin } = await loginAs(
    'usertest',
    'usertest123'
  );
  const { cookie: staff02Cookie, data: staff02Login } = await loginAs(
    'staff02',
    'staff123'
  );
  assert.equal(coordLogin.user.is_coordinator, true);
  assert.equal(staff02Login.user.is_coordinator, false);

  const permDate = '2099-03-10';
  await fetch(`${baseUrl}/api/settings/daily`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: coordCookie },
    body: JSON.stringify({ date: permDate, auto_assign_enabled: false }),
  });

  // Coordinator creates 2 pending simulated cases: one assigned to usertest, one left pending
  const simRes = await fetch(`${baseUrl}/api/cases/simulate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: coordCookie },
    body: JSON.stringify({ count: 2, riskLevel: 'high', caseDate: permDate }),
  });
  const simCases = (await simRes.json()).cases;
  const coordOwnedCase = simCases[0];
  const pendingCase = simCases[1];

  await fetch(`${baseUrl}/api/cases/${coordOwnedCase.id}/assign`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: coordCookie },
    body: JSON.stringify({ staffId: coordLogin.user.id }),
  });

  // Non-coordinator (staff02) calling coordinator APIs MUST receive 403
  const forbiddenRequests = [
    fetch(`${baseUrl}/api/staff`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: staff02Cookie },
      body: JSON.stringify({ username: 'unauthstaff', displayName: 'X' }),
    }),
    fetch(`${baseUrl}/api/settings/daily`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: staff02Cookie },
      body: JSON.stringify({ date: permDate, auto_assign_enabled: true }),
    }),
    fetch(`${baseUrl}/api/cases/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: staff02Cookie },
      body: JSON.stringify({ count: 1, caseDate: permDate }),
    }),
    fetch(`${baseUrl}/api/cases/auto-distribute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: staff02Cookie },
      body: JSON.stringify({ caseDate: permDate }),
    }),
    fetch(`${baseUrl}/api/cases/${pendingCase.id}/assign`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: staff02Cookie },
      body: JSON.stringify({ staffId: staff02Login.user.id }),
    }),
    fetch(`${baseUrl}/api/staff/${coordLogin.user.id}/duty`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: staff02Cookie },
      body: JSON.stringify({ is_on_duty: false }),
    }),
    fetch(`${baseUrl}/api/audit-logs`, {
      headers: { Cookie: staff02Cookie },
    }),
    fetch(`${baseUrl}/api/cases?staffId=${coordLogin.user.id}`, {
      headers: { Cookie: staff02Cookie },
    }),
    fetch(`${baseUrl}/api/cases/${coordOwnedCase.id}`, {
      headers: { Cookie: staff02Cookie },
    }),
    fetch(`${baseUrl}/api/cases/${coordOwnedCase.id}/contacts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: staff02Cookie },
      body: JSON.stringify({ outcome: 'ติดต่อได้', action_taken: 'โทร' }),
    }),
    fetch(`${baseUrl}/api/cases/${coordOwnedCase.id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: staff02Cookie },
      body: JSON.stringify({ status: 'in_progress' }),
    }),
  ];

  const responses = await Promise.all(forbiddenRequests);
  for (const r of responses) {
    assert.equal(r.status, 403);
  }

  // Non-coordinator CAN see pending queue and own cases, and CAN toggle own duty
  const staff02List = await (
    await fetch(`${baseUrl}/api/cases?date=${permDate}`, {
      headers: { Cookie: staff02Cookie },
    })
  ).json();
  assert.ok(staff02List.cases.some((c) => c.id === pendingCase.id));
  assert.ok(!staff02List.cases.some((c) => c.id === coordOwnedCase.id));

  const ownDutyRes = await fetch(
    `${baseUrl}/api/staff/${staff02Login.user.id}/duty`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: staff02Cookie },
      body: JSON.stringify({ is_on_duty: true }),
    }
  );
  assert.equal(ownDutyRes.status, 200);

  // Coordinator assigns pendingCase to staff02, then staff02 can view and log contact on own case
  await fetch(`${baseUrl}/api/cases/${pendingCase.id}/assign`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: coordCookie },
    body: JSON.stringify({ staffId: staff02Login.user.id }),
  });
  const ownDetailRes = await fetch(`${baseUrl}/api/cases/${pendingCase.id}`, {
    headers: { Cookie: staff02Cookie },
  });
  assert.equal(ownDetailRes.status, 200);

  const ownContactRes = await fetch(
    `${baseUrl}/api/cases/${pendingCase.id}/contacts`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: staff02Cookie },
      body: JSON.stringify({
        outcome: 'ติดต่อได้',
        action_taken: 'โทรให้คำปรึกษา',
        note: 'บันทึกจากเจ้าหน้าที่เจ้าของเคส',
      }),
    }
  );
  assert.equal(ownContactRes.status, 201);

  // Verify audit_log captured view, assign, contact, status, duty
  const auditRes = await fetch(`${baseUrl}/api/audit-logs?limit=100`, {
    headers: { Cookie: coordCookie },
  });
  assert.equal(auditRes.status, 200);
  const { logs } = await auditRes.json();
  const actions = new Set(logs.map((l) => l.action));
  assert.ok(actions.has('view_cases'));
  assert.ok(actions.has('view_case_detail'));
  assert.ok(actions.has('assign_case'));
  assert.ok(actions.has('add_contact'));
  assert.ok(actions.has('toggle_duty'));
  assert.ok(actions.has('toggle_daily_auto'));
});

test('Part 5 & Priority tie-breaker: auto-assign tie-breaker, and UI contains all Thai workflow panels', async () => {
  const { cookie: coordCookie, data: coordLogin } = await loginAs(
    'usertest',
    'usertest123'
  );
  const staffRes = await fetch(`${baseUrl}/api/staff`, {
    headers: { Cookie: coordCookie },
  });
  const { staff } = await staffRes.json();
  const staff02 = staff.find((s) => s.username === 'staff02');
  const staff03 = staff.find((s) => s.username === 'staff03');

  // Ensure only usertest and staff02 are on duty, and staff03 is off duty
  await fetch(`${baseUrl}/api/staff/${staff03.id}/duty`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: coordCookie },
    body: JSON.stringify({ is_on_duty: false }),
  });

  // Give both usertest and staff02 equal open cases first, then close ALL of staff02's open cases
  // and give staff02 a closed case on targetDate, while usertest holds 1 open case from a prior day.
  // Next auto-assigned case on targetDate MUST go to staff02 (0 open < 1 open), even though staff02 already has a case on targetDate!
  const targetDate = '2099-04-02';
  await fetch(`${baseUrl}/api/settings/daily`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: coordCookie },
    body: JSON.stringify({ date: targetDate, auto_assign_enabled: true }),
  });

  // Close all open cases currently owned by staff02 in test DB
  const staff02Open = db
    .prepare(
      "SELECT id FROM cases WHERE assigned_staff_id = ? AND status != 'closed'"
    )
    .all(staff02.id);
  for (const row of staff02Open) {
    db.prepare(
      "UPDATE cases SET status = 'closed', close_reason = 'ส่งต่อหน่วยงานอื่นแล้ว' WHERE id = ?"
    ).run(row.id);
  }

  // Ensure usertest has at least 1 open case on an earlier date
  const usertestOpen = db
    .prepare(
      "SELECT COUNT(*) AS cnt FROM cases WHERE assigned_staff_id = ? AND status != 'closed'"
    )
    .get(coordLogin.user.id);
  assert.ok(usertestOpen.cnt >= 1);

  // Create 1 case on targetDate -> goes to staff02 (0 open), then close it immediately so staff02 has 0 open & 1 daily!
  const s1 = await (
    await fetch(`${baseUrl}/api/cases/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: coordCookie },
      body: JSON.stringify({ count: 1, riskLevel: 'medium', caseDate: targetDate }),
    })
  ).json();
  assert.equal(s1.cases[0].assigned_staff_id, staff02.id);
  db.prepare(
    "UPDATE cases SET status = 'closed', close_reason = 'ส่งต่อหน่วยงานอื่นแล้ว' WHERE id = ?"
  ).run(s1.cases[0].id);

  // Create another case on targetDate -> staff02 still has 0 open (1 daily) vs usertest >=1 open (0 daily) => MUST pick staff02!
  const s2 = await (
    await fetch(`${baseUrl}/api/cases/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: coordCookie },
      body: JSON.stringify({ count: 1, riskLevel: 'high', caseDate: targetDate }),
    })
  ).json();
  assert.equal(s2.cases[0].assigned_staff_id, staff02.id);

  // UI smoke checks for Thai labels and required panels/inputs + real-time SSE elements
  const html = await (await fetch(`${baseUrl}/`)).text();
  assert.match(html, /id="assess-phone"/);
  assert.match(html, /id="dashboard-kpi-grid"/);
  assert.match(html, /id="case-modal"/);
  assert.match(html, /id="contact-form"/);
  assert.match(html, /id="modal-close-reason"/);
  assert.match(html, /id="audit-log-panel"/);
  assert.match(html, /id="staff-realtime-pill"/);
  assert.match(html, /id="realtime-toast-stack"/);
  assert.match(html, /เฉพาะเลยกำหนด/);
  assert.match(html, /เคสรอแจก/);
});

test('Real-time SSE broadcasts off-duty change without moving cases and respects visibility', async () => {
  const { cookie: coordCookie, data: coordLogin } = await loginAs(
    'usertest',
    'usertest123'
  );
  const { cookie: staff02Cookie, data: staff02Login } = await loginAs(
    'staff02',
    'staff123'
  );

  // Ensure staff02 is on duty and holds case s2 (or a new auto case on 2099-05-01)
  const rtDate = '2099-05-01';
  const today = getLocalDateString();
  await fetch(`${baseUrl}/api/settings/daily`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: coordCookie },
    body: JSON.stringify({ date: today, auto_assign_enabled: true }),
  });
  await fetch(`${baseUrl}/api/settings/daily`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: coordCookie },
    body: JSON.stringify({ date: rtDate, auto_assign_enabled: true }),
  });
  await fetch(`${baseUrl}/api/staff/${staff02Login.user.id}/duty`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: coordCookie },
    body: JSON.stringify({ is_on_duty: true }),
  });

  // Connect both usertest and staff02 to /api/events SSE stream
  const ac1 = new AbortController();
  const ac2 = new AbortController();
  const sseCoord = await fetch(`${baseUrl}/api/events`, {
    headers: { Cookie: coordCookie },
    signal: ac1.signal,
  });
  const sseStaff02 = await fetch(`${baseUrl}/api/events`, {
    headers: { Cookie: staff02Cookie },
    signal: ac2.signal,
  });
  assert.equal(sseCoord.status, 200);
  assert.equal(sseStaff02.status, 200);

  const readSseUntil = async (reader, predicate) => {
    const decoder = new TextDecoder();
    let buffer = '';
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split('\n\n');
      buffer = frames.pop() || '';
      for (const frame of frames) {
        const lines = frame.split('\n');
        let eventName = 'message';
        let dataStr = '';
        for (const line of lines) {
          if (line.startsWith('event:')) eventName = line.slice(6).trim();
          if (line.startsWith('data:')) dataStr += line.slice(5).trim();
        }
        if (dataStr) {
          const parsed = JSON.parse(dataStr);
          if (predicate(eventName, parsed)) {
            return { eventName, data: parsed };
          }
        }
      }
    }
    throw new Error('Timed out waiting for SSE frame');
  };

  const coordReader = sseCoord.body.getReader();
  const staff02Reader = sseStaff02.body.getReader();

  // Consume initial 'connected' frames
  await readSseUntil(coordReader, (ev) => ev === 'connected');
  await readSseUntil(staff02Reader, (ev) => ev === 'connected');

  // Make sure staff02 holds at least 1 uncontacted auto-assigned case
  const staff02Owned = db
    .prepare(
      "SELECT id FROM cases WHERE assigned_staff_id = ? AND status = 'assigned' AND assignment_mode = 'auto'"
    )
    .all(staff02Login.user.id);
  if (staff02Owned.length === 0) {
    // Close staff02 open cases? Ensure staff02 gets next simulated case
    await fetch(`${baseUrl}/api/cases/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: coordCookie },
      body: JSON.stringify({ count: 2, riskLevel: 'high', caseDate: rtDate }),
    });
  }

  // Now staff02 clicks OFF duty -> cases must stay AND the SSE frame is pushed
  const offRes = await fetch(`${baseUrl}/api/staff/${staff02Login.user.id}/duty`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: staff02Cookie },
    body: JSON.stringify({ is_on_duty: false }),
  });
  assert.equal(offRes.status, 200);
  const offData = await offRes.json();
  assert.equal(offData.distributedCount, 0);
  assert.ok(offData.keptCases.length >= 1);

  const coordEvt = await readSseUntil(
    coordReader,
    (ev, d) => ev === 'state_changed' && d.type === 'duty_changed'
  );
  assert.equal(coordEvt.data.staff_id, staff02Login.user.id);
  assert.equal(coordEvt.data.is_on_duty, false);
  assert.equal(coordEvt.data.distributed_cases.length, 0);
  assert.ok(coordEvt.data.kept_cases_count >= 1);

  const staff02Evt = await readSseUntil(
    staff02Reader,
    (ev, d) => ev === 'state_changed' && d.type === 'duty_changed'
  );
  assert.equal(staff02Evt.data.from_staff_id, staff02Login.user.id);
  // Privacy: non-coordinator does not receive cases assigned to usertest
  assert.equal(staff02Evt.data.distributed_to_me.length, 0);

  ac1.abort();
  ac2.abort();
});

test('cases stay with their owner across duty changes, and new cases are split equally', async () => {
  const { cookie } = await loginAs('usertest', 'usertest123');
  const headers = { 'Content-Type': 'application/json', Cookie: cookie };
  const staff = db.prepare("SELECT id FROM users WHERE role = 'staff'").all();
  const setDuty = (id, on) =>
    fetch(`${baseUrl}/api/staff/${id}/duty`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ is_on_duty: on }),
    });
  const owners = () =>
    db.prepare('SELECT id, assigned_staff_id FROM cases WHERE assigned_staff_id IS NOT NULL ORDER BY id').all();

  for (const s of staff) await setDuty(s.id, true);
  const before = owners();
  for (const s of staff) {
    await setDuty(s.id, false);
    await setDuty(s.id, true);
  }
  assert.deepEqual(owners(), before);

  // Start everyone from the same daily count, then 2 new cases per person => 2 each
  db.prepare('UPDATE cases SET assigned_at = NULL').run();
  const sim = await (
    await fetch(`${baseUrl}/api/cases/simulate`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ count: staff.length * 2, riskLevel: 'high', caseDate: '2099-03-03' }),
    })
  ).json();
  const perStaff = {};
  for (const c of sim.cases) perStaff[c.assigned_staff_id] = (perStaff[c.assigned_staff_id] || 0) + 1;
  assert.deepEqual(Object.values(perStaff), staff.map(() => 2));
});

test('green (C) cases are only recorded; yellow and red are queued and assigned', async () => {
  const { cookie } = await loginAs('usertest', 'usertest123');
  const headers = { 'Content-Type': 'application/json', Cookie: cookie };
  const { cookie: citizen } = await loginAs('citizen01', 'user123');
  const submit = async (answers) =>
    (
      await (
        await fetch(`${baseUrl}/api/assessments`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: citizen },
          body: JSON.stringify({ citizenName: 'ทดสอบสีเขียว', phone: '0844445555', answers }),
        })
      ).json()
    ).case;

  const green = await submit([0, 0, 0, 0, 0]);
  assert.equal(green.status, 'recorded');
  assert.equal(green.assigned_staff_id, null);

  // Clocking on and manual auto-distribute must never pick it up
  const me = db.prepare("SELECT id FROM users WHERE username = 'usertest'").get();
  for (const on of [false, true]) {
    await fetch(`${baseUrl}/api/staff/${me.id}/duty`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ is_on_duty: on }),
    });
  }
  await fetch(`${baseUrl}/api/cases/auto-distribute`, { method: 'POST', headers, body: '{}' });
  assert.equal(db.prepare('SELECT status FROM cases WHERE id = ?').get(green.id).status, 'recorded');

  // Same person turns yellow: same record, now assigned
  const yellow = await submit([2, 2, 1, 1, 0]);
  assert.equal(yellow.id, green.id);
  assert.equal(yellow.status, 'assigned');
  assert.ok(yellow.assigned_staff_id);
});
