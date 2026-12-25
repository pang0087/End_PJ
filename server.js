const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const {
  db,
  DB_PATH,
  hashPassword,
  verifyPassword,
  getLocalDateString,
  evaluateCaseUrgency,
  isCaseOverdue,
} = require('./db');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const SESSION_COOKIE_NAME = 'session_token';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

const ASSESSMENT_QUESTIONS = [
  {
    id: 'q1',
    text: '1. ในช่วง 2 สัปดาห์ที่ผ่านมา คุณรู้สึกเครียด กังวล หรือไม่สบายใจบ่อยแค่ไหน?',
    options: [
      { value: 0, label: 'ไม่เลย (0 คะแนน)' },
      { value: 1, label: 'เป็นบางวัน (1 คะแนน)' },
      { value: 2, label: 'บ่อยครั้ง (2 คะแนน)' },
      { value: 3, label: 'เกือบทุกวัน (3 คะแนน)' },
    ],
  },
  {
    id: 'q2',
    text: '2. คุณมีปัญหานอนไม่หลับ หลับไม่สนิท หรือพักผ่อนไม่เพียงพอหรือไม่?',
    options: [
      { value: 0, label: 'นอนหลับปกติ (0 คะแนน)' },
      { value: 1, label: 'มีปัญหาเล็กน้อย (1 คะแนน)' },
      { value: 2, label: 'มีปัญหาบ่อยครั้ง (2 คะแนน)' },
      { value: 3, label: 'นอนแทบไม่หลับทุกคืน (3 คะแนน)' },
    ],
  },
  {
    id: 'q3',
    text: '3. คุณรู้สึกเบื่อหน่าย ท้อแท้ หรือหมดพลังในการทำกิจวัตรประจำวันหรือไม่?',
    options: [
      { value: 0, label: 'ไม่รู้สึกเลย (0 คะแนน)' },
      { value: 1, label: 'เป็นบางครั้ง (1 คะแนน)' },
      { value: 2, label: 'เป็นค่อนข้างบ่อย (2 คะแนน)' },
      { value: 3, label: 'เป็นตลอดเวลา (3 คะแนน)' },
    ],
  },
  {
    id: 'q4',
    text: '4. คุณมีอาการทางกายที่กระทบชีวิตประจำวัน เช่น ใจสั่น ปวดศีรษะ หรืออ่อนเพลียเรื้อรังหรือไม่?',
    options: [
      { value: 0, label: 'ไม่มีอาการ (0 คะแนน)' },
      { value: 1, label: 'มีอาการเล็กน้อย (1 คะแนน)' },
      { value: 2, label: 'มีอาการปานกลาง (2 คะแนน)' },
      { value: 3, label: 'มีอาการรุนแรง/ต่อเนื่อง (3 คะแนน)' },
    ],
  },
  {
    id: 'q5',
    text: '5. คุณต้องการให้เจ้าหน้าที่ติดต่อพูดคุยหรือให้ความช่วยเหลือเร่งด่วนหรือไม่?',
    options: [
      { value: 0, label: 'ยังไม่จำเป็น (0 คะแนน)' },
      { value: 1, label: 'รับคำแนะนำทั่วไป (1 คะแนน)' },
      { value: 2, label: 'อยากให้เจ้าหน้าที่ติดต่อกลับ (2 คะแนน)' },
      { value: 3, label: 'ต้องการความช่วยเหลือเร่งด่วน (3 คะแนน)' },
    ],
  },
];

const SIMULATED_NAMES = [
  'คุณสมศักดิ์ วงศ์สุวรรณ',
  'คุณวิภาดา จันทร์เพ็ญ',
  'คุณอนันต์ ศรีสวัสดิ์',
  'คุณพิมพ์ชนก แสงทอง',
  'คุณธีรภัทร บุญมี',
  'คุณชลธิชา ประเสริฐ',
  'คุณณัฐวุฒิ รัตนชัย',
  'คุณสุนิสา พงษ์ไพบูลย์',
  'คุณภาคภูมิ กิตติคุณ',
  'คุณกมลชนก อุดมสุข',
];

app.use(express.json());
const { readFileSync } = require('node:fs');
const viewsDirectory = path.join(__dirname, 'views');
const layout = readFileSync(path.join(viewsDirectory, 'layout.html'), 'utf8');
const applicationPage = layout.replace(/<!-- include:([\w/-]+) -->/g, (_, name) =>
  readFileSync(path.join(viewsDirectory, name + '.html'), 'utf8')
);

app.get(['/', '/index.html', '/login', '/staff/:page', '/citizen/:page'], (_req, res) => {
  res.type('html').send(applicationPage);
});

app.use('/fonts/sarabun', express.static(path.join(__dirname, 'node_modules', '@fontsource', 'sarabun', 'files')));
app.use(express.static(path.join(__dirname, 'public')));

// ==================== Real-time SSE Hub ====================

const sseClients = new Set();

function sendSseFrame(res, eventName, data) {
  res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
}

const sseHeartbeat = setInterval(() => {
  for (const client of sseClients) {
    try {
      client.res.write(': ping\n\n');
    } catch {
      sseClients.delete(client);
    }
  }
}, 25000);
sseHeartbeat.unref();

/**
 * Broadcast a real-time update to connected authenticated clients while
 * respecting role & coordinator visibility boundaries.
 */
function broadcastRealtimeEvent(payload) {
  for (const client of sseClients) {
    try {
      const u = client.user;
      if (u.role === 'user') {
        const affectsCitizen =
          payload.citizen_user_id === u.id ||
          (Array.isArray(payload.affected_citizen_ids) &&
            payload.affected_citizen_ids.includes(u.id));
        if (!affectsCitizen) continue;
        sendSseFrame(client.res, 'state_changed', {
          type: payload.type,
          timestamp: new Date().toISOString(),
        });
        continue;
      }

      if (u.role !== 'staff') continue;

      if (u.is_coordinator) {
        sendSseFrame(client.res, 'state_changed', {
          ...payload,
          timestamp: new Date().toISOString(),
        });
        continue;
      }

      // Regular staff receive only their own assigned/removed info + non-private queue/duty status
      const myDistributed = Array.isArray(payload.distributed_cases)
        ? payload.distributed_cases.filter((c) => c.to_staff_id === u.id)
        : [];
      const toMe = payload.to_staff_id === u.id;
      const fromMe = payload.from_staff_id === u.id;

      sendSseFrame(client.res, 'state_changed', {
        type: payload.type,
        staff_id: payload.staff_id || null,
        staff_name: payload.staff_name || null,
        is_on_duty: payload.is_on_duty,
        date: payload.date || null,
        auto_assign_enabled: payload.auto_assign_enabled,
        case_id: toMe || fromMe ? payload.case_id : null,
        case_code: toMe || fromMe ? payload.case_code : null,
        to_staff_id: toMe ? u.id : null,
        from_staff_id: fromMe ? u.id : null,
        distributed_to_me: myDistributed,
        timestamp: new Date().toISOString(),
      });
    } catch {
      sseClients.delete(client);
    }
  }
}

app.closeRealtimeConnections = function closeRealtimeConnections() {
  for (const client of sseClients) {
    try {
      client.res.end();
    } catch {
      // Ignore close errors
    }
  }
  sseClients.clear();
};

function withTransaction(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback errors
    }
    throw err;
  }
}

function isValidDateString(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function evaluateRisk(score) {
  if (score >= 10) {
    return { risk_level: 'high', risk_label: 'เสี่ยงมาก' };
  }
  if (score >= 5) {
    return { risk_level: 'medium', risk_label: 'เสี่ยงปานกลาง' };
  }
  return { risk_level: 'low', risk_label: 'เสี่ยงน้อย' };
}

function serializeUser(row) {
  return {
    id: row.id,
    username: row.username,
    display_name: row.display_name,
    role: row.role,
    is_on_duty: Boolean(row.is_on_duty),
    is_coordinator: Boolean(row.is_coordinator),
    created_at: row.created_at,
  };
}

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
      `SELECT u.id, u.username, u.display_name, u.role, u.is_on_duty, u.is_coordinator, u.created_at, s.expires_at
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
    user: serializeUser(row),
  };
}

function requireAuth(req, res, next) {
  const auth = getAuthenticatedUser(req);
  if (!auth) {
    return res.status(401).json({ error: 'กรุณาเข้าสู่ระบบก่อนดำเนินการ' });
  }
  req.auth = auth;
  return next();
}

function requireStaff(req, res, next) {
  const auth = getAuthenticatedUser(req);
  if (!auth) {
    return res.status(401).json({ error: 'กรุณาเข้าสู่ระบบก่อนดำเนินการ' });
  }
  if (auth.user.role !== 'staff') {
    return res.status(403).json({ error: 'เฉพาะเจ้าหน้าที่เท่านั้นที่เข้าถึงส่วนนี้ได้' });
  }
  req.auth = auth;
  return next();
}

function requireCoordinator(req, res, next) {
  const auth = getAuthenticatedUser(req);
  if (!auth) {
    return res.status(401).json({ error: 'กรุณาเข้าสู่ระบบก่อนดำเนินการ' });
  }
  if (auth.user.role !== 'staff' || !auth.user.is_coordinator) {
    return res
      .status(403)
      .json({ error: 'เฉพาะผู้ดูแลระบบ (Coordinator) เท่านั้นที่ดำเนินการนี้ได้' });
  }
  req.auth = auth;
  return next();
}

function writeAuditLog({
  user = null,
  action,
  targetType,
  targetId = null,
  details = null,
}) {
  db.prepare(
    `INSERT INTO audit_log (user_id, username, action, target_type, target_id, details_json)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    user ? user.id : null,
    user ? user.username : null,
    action,
    targetType,
    targetId != null ? String(targetId) : null,
    details ? JSON.stringify(details) : null
  );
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

function getDailySetting(dateStr) {
  const row = db
    .prepare(
      `SELECT ds.setting_date, ds.auto_assign_enabled, ds.updated_at, u.display_name AS updated_by_name
       FROM daily_settings ds
       LEFT JOIN users u ON u.id = ds.updated_by
       WHERE ds.setting_date = ?`
    )
    .get(dateStr);

  if (!row) {
    return {
      date: dateStr,
      auto_assign_enabled: true,
      has_explicit_setting: false,
      updated_at: null,
      updated_by_name: null,
    };
  }

  return {
    date: row.setting_date,
    auto_assign_enabled: Boolean(row.auto_assign_enabled),
    has_explicit_setting: true,
    updated_at: row.updated_at,
    updated_by_name: row.updated_by_name || null,
  };
}

/**
 * Pick the on-duty staff member who should receive the next unowned case,
 * so that each on-duty staff member receives an equal number per day:
 * 1. Fewest cases received today (by assigned_at, local time)
 * 2. Fewest open cases in hand
 * 3. Oldest last_assigned_at (NULL first)
 * 4. Lowest user id
 * Cases that already have an owner are never moved by this function.
 */
function pickEqualOnDutyStaff() {
  return db
    .prepare(
      `SELECT
         u.id,
         u.username,
         u.display_name,
         COUNT(CASE WHEN date(c.assigned_at, 'localtime') = ? THEN 1 END) AS received_today,
         COUNT(CASE WHEN c.status != 'closed' THEN 1 END) AS open_count,
         MAX(c.assigned_at) AS last_assigned_at
       FROM users u
       LEFT JOIN cases c ON c.assigned_staff_id = u.id
       WHERE u.role = 'staff' AND u.is_on_duty = 1
       GROUP BY u.id
       ORDER BY
         received_today ASC,
         open_count ASC,
         (last_assigned_at IS NOT NULL) ASC,
         last_assigned_at ASC,
         u.id ASC
       LIMIT 1`
    )
    .get(getLocalDateString());
}

function enrichCaseRow(row, todayStr = getLocalDateString()) {
  if (!row) return null;
  const contactCount = Number(row.contact_count || 0);
  const successfulContactCount = Number(row.successful_contact_count || 0);
  const failedContactCount = Number(row.failed_contact_count || 0);
  const isOverdue = isCaseOverdue(row, successfulContactCount, todayStr);
  return {
    ...row,
    is_simulated: Boolean(row.is_simulated),
    assigned_staff_on_duty:
      row.assigned_staff_id != null ? Boolean(row.assigned_staff_on_duty) : null,
    contact_count: contactCount,
    successful_contact_count: successfulContactCount,
    failed_contact_count: failedContactCount,
    is_overdue: isOverdue,
    suggest_unreachable:
      failedContactCount >= 3 &&
      row.status !== 'unreachable' &&
      row.status !== 'closed',
  };
}

function getCaseById(caseId) {
  const row = db
    .prepare(
      `SELECT
         c.*,
         u.username AS assigned_staff_username,
         u.display_name AS assigned_staff_name,
         u.is_on_duty AS assigned_staff_on_duty,
         (SELECT COUNT(*) FROM case_contacts cc WHERE cc.case_id = c.id) AS contact_count,
         (SELECT COUNT(*) FROM case_contacts cc WHERE cc.case_id = c.id AND cc.outcome = 'ติดต่อได้') AS successful_contact_count,
         (SELECT COUNT(*) FROM case_contacts cc WHERE cc.case_id = c.id AND cc.outcome IN ('ไม่รับสาย', 'เบอร์ผิด')) AS failed_contact_count
       FROM cases c
       LEFT JOIN users u ON u.id = c.assigned_staff_id
       WHERE c.id = ?`
    )
    .get(caseId);

  return enrichCaseRow(row);
}

/**
 * Distribute pending cases in priority order (Group A -> B -> C, nearest due date)
 * to currently on-duty staff. Must be invoked inside an active transaction.
 * Idempotent: only targets rows with status='pending' AND assigned_staff_id IS NULL.
 */
function distributePendingCasesInTx({
  caseDate = null,
  maxCaseDate = null,
  actor = null,
  trigger = 'auto',
} = {}) {
  const conditions = ["status = 'pending'", 'assigned_staff_id IS NULL'];
  const params = [];

  if (caseDate) {
    conditions.push('case_date = ?');
    params.push(caseDate);
  } else if (maxCaseDate) {
    conditions.push('case_date <= ?');
    params.push(maxCaseDate);
  }

  const pendingCases = db
    .prepare(
      `SELECT id, case_date, urgency_group, contact_due_date
       FROM cases
       WHERE ${conditions.join(' AND ')}
       ORDER BY
         CASE urgency_group WHEN 'A' THEN 1 WHEN 'B' THEN 2 ELSE 3 END ASC,
         (contact_due_date IS NULL) ASC,
         contact_due_date ASC,
         case_date ASC,
         id ASC`
    )
    .all(...params);

  if (pendingCases.length === 0) {
    return { distributed: [], noOnDuty: false, remainingPending: 0 };
  }

  const updateStmt = db.prepare(
    `UPDATE cases
     SET assigned_staff_id = ?, assignment_mode = 'auto', status = 'assigned', assigned_at = ?, updated_at = datetime('now')
     WHERE id = ? AND status = 'pending' AND assigned_staff_id IS NULL`
  );

  const distributed = [];
  let noOnDuty = false;

  for (const item of pendingCases) {
    const picked = pickEqualOnDutyStaff();
    if (!picked) {
      noOnDuty = true;
      break;
    }
    const nowIso = new Date().toISOString();
    const info = updateStmt.run(picked.id, nowIso, item.id);
    if (info.changes > 0) {
      writeAuditLog({
        user: actor,
        action: 'auto_assign_case',
        targetType: 'case',
        targetId: item.id,
        details: {
          to_staff_id: picked.id,
          to_staff_username: picked.username,
          urgency_group: item.urgency_group,
          trigger,
        },
      });
      distributed.push(getCaseById(item.id));
    }
  }

  const remainingRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM cases WHERE ${conditions.join(' AND ')}`
    )
    .get(...params);

  return {
    distributed,
    noOnDuty,
    remainingPending: remainingRow ? remainingRow.cnt : 0,
  };
}

const CONTACT_OUTCOMES = [
  'ติดต่อได้',
  'ไม่รับสาย',
  'เบอร์ผิด',
  'ปฏิเสธ',
  'อื่นๆ',
];

const CLOSE_REASONS = [
  'ดูแลแล้ว',
  'ส่งต่อหน่วยงานอื่นแล้ว',
  'ติดต่อไม่ได้ครบเกณฑ์',
  'ผู้รับบริการปฏิเสธการดูแล',
  'เคสซ้ำซ้อน / อื่นๆ',
];

function getCaseContacts(caseId) {
  return db
    .prepare(
      `SELECT cc.*, u.username AS staff_username, u.display_name AS staff_name
       FROM case_contacts cc
       JOIN users u ON u.id = cc.staff_id
       WHERE cc.case_id = ?
       ORDER BY cc.id DESC`
    )
    .all(caseId);
}

function listEnrichedCases({ whereClause = '', params = [], todayStr = getLocalDateString() } = {}) {
  return db
    .prepare(
      `SELECT
         c.*,
         u.username AS assigned_staff_username,
         u.display_name AS assigned_staff_name,
         u.is_on_duty AS assigned_staff_on_duty,
         (SELECT COUNT(*) FROM case_contacts cc WHERE cc.case_id = c.id) AS contact_count,
         (SELECT COUNT(*) FROM case_contacts cc WHERE cc.case_id = c.id AND cc.outcome = 'ติดต่อได้') AS successful_contact_count,
         (SELECT COUNT(*) FROM case_contacts cc WHERE cc.case_id = c.id AND cc.outcome IN ('ไม่รับสาย', 'เบอร์ผิด')) AS failed_contact_count
       FROM cases c
       LEFT JOIN users u ON u.id = c.assigned_staff_id
       ${whereClause}
       ORDER BY
         CASE c.urgency_group WHEN 'A' THEN 1 WHEN 'B' THEN 2 ELSE 3 END ASC,
         (c.contact_due_date IS NULL) ASC,
         c.contact_due_date ASC,
         c.id DESC`
    )
    .all(...params)
    .map((row) => enrichCaseRow(row, todayStr));
}

const GROUP_META = {
  A: { rank: 3, risk_level: 'high', risk_label: 'เสี่ยงมาก' },
  B: { rank: 2, risk_level: 'medium', risk_label: 'เสี่ยงปานกลาง' },
  C: { rank: 1, risk_level: 'low', risk_label: 'เสี่ยงน้อย' },
};

function submitOrUpdateAssessmentCase({
  citizenUserId,
  citizenName,
  phone,
  score,
  answers,
  caseDate,
}) {
  return withTransaction(() => {
    const newEval = evaluateCaseUrgency(score, answers, caseDate);
    const setting = getDailySetting(caseDate);

    const existingOpen = db
      .prepare(
        `SELECT * FROM cases
         WHERE citizen_user_id = ? AND citizen_name = ? AND status != 'closed'
         ORDER BY id DESC
         LIMIT 1`
      )
      .get(citizenUserId, citizenName);

    if (existingOpen) {
      const oldGroup = existingOpen.urgency_group || 'C';
      const finalGroup =
        GROUP_META[newEval.urgency_group].rank >= GROUP_META[oldGroup].rank
          ? newEval.urgency_group
          : oldGroup;
      const finalMeta = GROUP_META[finalGroup];

      let finalDueDate = existingOpen.contact_due_date || null;
      if (!finalDueDate) {
        finalDueDate = newEval.contact_due_date;
      } else if (
        newEval.contact_due_date &&
        newEval.contact_due_date < finalDueDate
      ) {
        finalDueDate = newEval.contact_due_date;
      }

      let history = [];
      if (existingOpen.answers_json) {
        try {
          const parsed = JSON.parse(existingOpen.answers_json);
          if (Array.isArray(parsed.history)) {
            history = parsed.history;
          } else if (Array.isArray(parsed.answers)) {
            history = [{ answers: parsed.answers, score: existingOpen.score }];
          }
        } catch {
          // Ignore legacy JSON parse error
        }
      }
      history.push({ answers, score, submitted_at: new Date().toISOString() });

      let assignedStaffId = existingOpen.assigned_staff_id;
      let assignmentMode = existingOpen.assignment_mode;
      let status = existingOpen.status;
      let assignedAt = existingOpen.assigned_at;
      let trackedCaseDate = existingOpen.case_date;

      // A recorded (green) case that turns yellow/red enters the queue as of today.
      if (status === 'recorded' && finalGroup !== 'C') {
        status = 'pending';
        trackedCaseDate = caseDate;
      }

      if (status === 'pending' && !assignedStaffId && setting.auto_assign_enabled) {
        const picked = pickEqualOnDutyStaff();
        if (picked) {
          assignedStaffId = picked.id;
          assignmentMode = 'auto';
          status = 'assigned';
          assignedAt = new Date().toISOString();
        }
      }

      db.prepare(
        `UPDATE cases
         SET phone = ?, score = ?, risk_level = ?, risk_label = ?,
             urgency_group = ?, contact_due_date = ?, answers_json = ?,
             case_date = ?, status = ?, assigned_staff_id = ?, assignment_mode = ?, assigned_at = ?,
             updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        phone,
        score,
        finalMeta.risk_level,
        finalMeta.risk_label,
        finalGroup,
        finalDueDate,
        JSON.stringify({ answers, history }),
        trackedCaseDate,
        status,
        assignedStaffId,
        assignmentMode,
        assignedAt,
        existingOpen.id
      );

      return {
        createdCase: getCaseById(existingOpen.id),
        updatedExisting: true,
        autoAssignEnabled: setting.auto_assign_enabled,
      };
    }

    const res = createCaseAndMaybeAutoAssignInTx({
      citizenUserId,
      citizenName,
      phone,
      score,
      answers,
      answersJson: JSON.stringify({ answers }),
      isSimulated: false,
      caseDate,
    });
    return { ...res, updatedExisting: false };
  });
}

function createCaseAndMaybeAutoAssignInTx({
  citizenUserId = null,
  citizenName,
  phone = null,
  score,
  answers = null,
  answersJson,
  isSimulated,
  caseDate,
}) {
  const evaluated = evaluateCaseUrgency(score, answers, caseDate);
  const nextRow = db
    .prepare('SELECT COALESCE(MAX(id), 0) + 1 AS next_id FROM cases')
    .get();
  const prefix = isSimulated ? 'SIM' : 'CASE';
  const compactDate = caseDate.replace(/-/g, '');
  const caseCode = `${prefix}-${compactDate}-${String(nextRow.next_id).padStart(4, '0')}`;

  const setting = getDailySetting(caseDate);
  // Group C (green) is recorded only: it never enters the queue and is never auto-assigned.
  const isRecordOnly = evaluated.urgency_group === 'C';
  let pickedStaff = null;
  if (!isRecordOnly && setting.auto_assign_enabled) {
    pickedStaff = pickEqualOnDutyStaff();
  }

  const nowIso = new Date().toISOString();
  const result = db
    .prepare(
      `INSERT INTO cases (
         case_code, citizen_user_id, citizen_name, phone, score, risk_level, risk_label,
         urgency_group, contact_due_date, answers_json, is_simulated, case_date,
         status, assigned_staff_id, assignment_mode, assigned_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      caseCode,
      citizenUserId,
      citizenName,
      phone,
      score,
      evaluated.risk_level,
      evaluated.risk_label,
      evaluated.urgency_group,
      evaluated.contact_due_date,
      answersJson,
      isSimulated ? 1 : 0,
      caseDate,
      pickedStaff ? 'assigned' : isRecordOnly ? 'recorded' : 'pending',
      pickedStaff ? pickedStaff.id : null,
      pickedStaff ? 'auto' : null,
      pickedStaff ? nowIso : null
    );

  if (pickedStaff) {
    writeAuditLog({
      user: null,
      action: 'auto_assign_case',
      targetType: 'case',
      targetId: result.lastInsertRowid,
      details: {
        to_staff_id: pickedStaff.id,
        to_staff_username: pickedStaff.username,
        urgency_group: evaluated.urgency_group,
        trigger: isSimulated ? 'new_simulated_case' : 'new_assessment_case',
      },
    });
  }

  return {
    createdCase: getCaseById(result.lastInsertRowid),
    autoAssignEnabled: setting.auto_assign_enabled,
  };
}

function createCaseAndMaybeAutoAssign(opts) {
  return withTransaction(() => createCaseAndMaybeAutoAssignInTx(opts));
}

// ==================== Auth Routes ====================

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
      'SELECT id, username, password_hash, display_name, role, is_on_duty, is_coordinator, created_at FROM users WHERE username = ?'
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
    user: serializeUser(user),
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
      'INSERT INTO users (username, password_hash, display_name, role, is_on_duty) VALUES (?, ?, ?, ?, 0)'
    )
    .run(cleanUsername, passwordHash, cleanDisplayName, 'user');

  const user = db
    .prepare(
      'SELECT id, username, display_name, role, is_on_duty, is_coordinator, created_at FROM users WHERE id = ?'
    )
    .get(result.lastInsertRowid);

  createSession(res, user.id);

  return res.status(201).json({
    message: 'สมัครสมาชิกสำเร็จ',
    user: serializeUser(user),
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

db.exec(`CREATE TABLE IF NOT EXISTS profile_avatars (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  image BLOB NOT NULL
)`);

app.get('/api/profile', requireAuth, (req, res) => {
  const user = req.auth.user;
  const staff = user.role === 'staff';
  const cases = db.prepare(staff
    ? 'SELECT case_code, case_date, status FROM cases WHERE assigned_staff_id = ? ORDER BY id DESC'
    : 'SELECT case_code, case_date, status, risk_label FROM cases WHERE citizen_user_id = ? ORDER BY id DESC'
  ).all(user.id);
  const contacts = staff ? db.prepare(`
    SELECT c.case_code, cc.contacted_at, cc.outcome
    FROM case_contacts cc JOIN cases c ON c.id = cc.case_id
    WHERE cc.staff_id = ? ORDER BY cc.id DESC
  `).all(user.id) : [];
  res.set('Cache-Control', 'private, no-store').json({ user, cases, contacts });
});

app.get('/api/profile/avatar', requireAuth, (req, res) => {
  const row = db.prepare('SELECT image FROM profile_avatars WHERE user_id = ?').get(req.auth.user.id);
  res.set('Cache-Control', 'private, no-store');
  if (!row) return res.sendStatus(404);
  res.set('X-Content-Type-Options', 'nosniff').type('image/jpeg').send(Buffer.from(row.image));
});

app.put('/api/profile/avatar', requireAuth, express.raw({ type: 'image/jpeg', limit: '256kb' }), (req, res) => {
  const image = req.body;
  if (!Buffer.isBuffer(image) || image.length < 4 || image[0] !== 255 || image[1] !== 216 ||
      image[image.length - 2] !== 255 || image[image.length - 1] !== 217) {
    return res.status(400).json({ error: 'รูปภาพไม่ถูกต้อง' });
  }
  db.prepare(`
    INSERT INTO profile_avatars (user_id, image) VALUES (?, ?)
    ON CONFLICT(user_id) DO UPDATE SET image = excluded.image
  `).run(req.auth.user.id, image);
  res.sendStatus(204);
});

app.get('/api/me', (req, res) => {
  const auth = getAuthenticatedUser(req);
  if (!auth) {
    return res.status(401).json({ error: 'ยังไม่ได้เข้าสู่ระบบ' });
  }
  return res.json({ user: auth.user });
});

app.get('/api/events', requireAuth, (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') {
    res.flushHeaders();
  }

  const client = { res, user: req.auth.user };
  sseClients.add(client);
  sendSseFrame(res, 'connected', {
    userId: req.auth.user.id,
    role: req.auth.user.role,
    is_coordinator: Boolean(req.auth.user.is_coordinator),
    timestamp: new Date().toISOString(),
  });

  req.on('close', () => {
    sseClients.delete(client);
  });
});

// ==================== Assessment Routes ====================

app.get('/api/assessments/questions', (_req, res) => {
  return res.json({
    questions: ASSESSMENT_QUESTIONS,
    thresholds: {
      low: '0-4 คะแนน (เสี่ยงน้อย)',
      medium: '5-9 คะแนน (เสี่ยงปานกลาง)',
      high: '10-15 คะแนน (เสี่ยงมาก)',
    },
  });
});

app.post('/api/assessments', requireAuth, (req, res) => {
  const { answers, citizenName, phone } = req.body || {};

  const cleanPhone = typeof phone === 'string' ? phone.trim() : '';
  if (!/^\d{10}$/.test(cleanPhone)) {
    return res
      .status(400)
      .json({ error: 'กรุณากรอกเบอร์โทรศัพท์เป็นตัวเลข 10 หลัก' });
  }

  if (!Array.isArray(answers) || answers.length !== ASSESSMENT_QUESTIONS.length) {
    return res
      .status(400)
      .json({ error: 'กรุณาตอบแบบประเมินให้ครบทุกข้อ' });
  }

  const normalizedAnswers = [];
  for (const val of answers) {
    const num = Number(val);
    if (!Number.isInteger(num) || num < 0 || num > 3) {
      return res
        .status(400)
        .json({ error: 'ค่าคำตอบแบบประเมินไม่ถูกต้อง' });
    }
    normalizedAnswers.push(num);
  }

  const score = normalizedAnswers.reduce((sum, v) => sum + v, 0);
  const today = getLocalDateString();
  const cleanName =
    typeof citizenName === 'string' && citizenName.trim()
      ? citizenName.trim()
      : req.auth.user.display_name;

  const { createdCase, updatedExisting, autoAssignEnabled } =
    submitOrUpdateAssessmentCase({
      citizenUserId: req.auth.user.id,
      citizenName: cleanName,
      phone: cleanPhone,
      score,
      answers: normalizedAnswers,
      caseDate: today,
    });

  const actionWord = updatedExisting ? 'อัปเดตเคสเดิม' : 'สร้างเคสใหม่';
  const msg = createdCase.assigned_staff_id
    ? `ส่งแบบประเมินสำเร็จ (กลุ่ม ${createdCase.urgency_group} • ${createdCase.risk_label}) ${actionWord}และมอบหมายให้ ${createdCase.assigned_staff_name}`
    : createdCase.status === 'recorded'
      ? `ส่งแบบประเมินสำเร็จ (กลุ่ม C • ${createdCase.risk_label}) บันทึกผลไว้ในระบบแล้ว`
      : `ส่งแบบประเมินสำเร็จ (กลุ่ม ${createdCase.urgency_group} • ${createdCase.risk_label}) ${actionWord}ในคิวรอจัดสรร`;

  broadcastRealtimeEvent({
    type: updatedExisting ? 'case_updated' : 'case_created',
    case_id: createdCase.id,
    case_code: createdCase.case_code,
    citizen_user_id: req.auth.user.id,
    to_staff_id: createdCase.assigned_staff_id || null,
    to_staff_name: createdCase.assigned_staff_name || null,
    distributed_cases: createdCase.assigned_staff_id
      ? [
          {
            id: createdCase.id,
            case_code: createdCase.case_code,
            case_date: createdCase.case_date,
            urgency_group: createdCase.urgency_group,
            to_staff_id: createdCase.assigned_staff_id,
            to_staff_name: createdCase.assigned_staff_name,
          },
        ]
      : [],
  });

  return res.status(updatedExisting ? 200 : 201).json({
    message: msg,
    updatedExisting,
    autoAssignEnabled,
    case: createdCase,
  });
});

app.get('/api/assessments/my', requireAuth, (req, res) => {
  const todayStr = getLocalDateString();
  const rows = db
    .prepare(
      `SELECT
         c.*,
         u.username AS assigned_staff_username,
         u.display_name AS assigned_staff_name,
         u.is_on_duty AS assigned_staff_on_duty,
         (SELECT COUNT(*) FROM case_contacts cc WHERE cc.case_id = c.id) AS contact_count,
         (SELECT COUNT(*) FROM case_contacts cc WHERE cc.case_id = c.id AND cc.outcome = 'ติดต่อได้') AS successful_contact_count,
         (SELECT COUNT(*) FROM case_contacts cc WHERE cc.case_id = c.id AND cc.outcome IN ('ไม่รับสาย', 'เบอร์ผิด')) AS failed_contact_count
       FROM cases c
       LEFT JOIN users u ON u.id = c.assigned_staff_id
       WHERE c.citizen_user_id = ?
       ORDER BY c.id DESC`
    )
    .all(req.auth.user.id)
    .map((row) => enrichCaseRow(row, todayStr));

  return res.json({ cases: rows });
});

// ==================== Staff & Duty Routes ====================

app.get('/api/staff', requireStaff, (req, res) => {
  const targetDate = isValidDateString(req.query.date)
    ? req.query.date
    : getLocalDateString();

  const staffList = db
    .prepare(
      `SELECT
         u.id,
         u.username,
         u.display_name,
         u.role,
         u.is_on_duty,
         u.is_coordinator,
         u.created_at,
         COUNT(CASE WHEN c.case_date = ? THEN 1 END) AS daily_case_count,
         COUNT(CASE WHEN c.case_date = ? AND c.status IN ('assigned', 'in_progress', 'referred', 'unreachable') THEN 1 END) AS daily_todo_count,
         COUNT(CASE WHEN c.case_date = ? AND c.status = 'closed' THEN 1 END) AS daily_closed_count,
         COUNT(CASE WHEN c.case_date = ? AND c.urgency_group = 'A' AND c.status != 'closed' THEN 1 END) AS daily_high_todo_count,
         COUNT(CASE WHEN c.status IN ('assigned', 'in_progress', 'referred', 'unreachable') THEN 1 END) AS active_case_count,
         COUNT(c.id) AS total_case_count
       FROM users u
       LEFT JOIN cases c ON c.assigned_staff_id = u.id
       WHERE u.role = 'staff'
       GROUP BY u.id
       ORDER BY u.id ASC`
    )
    .all(targetDate, targetDate, targetDate, targetDate)
    .map((row) => ({
      ...serializeUser(row),
      daily_case_count: row.daily_case_count,
      daily_todo_count: row.daily_todo_count,
      daily_closed_count: row.daily_closed_count,
      daily_high_todo_count: row.daily_high_todo_count,
      active_case_count: row.active_case_count,
      total_case_count: row.total_case_count,
    }));

  const mySummary =
    staffList.find((s) => s.id === req.auth.user.id) || null;

  return res.json({
    date: targetDate,
    staff: staffList,
    mySummary,
  });
});

app.patch('/api/staff/:id/duty', requireStaff, (req, res) => {
  const staffId = Number(req.params.id);
  const { is_on_duty } = req.body || {};

  if (!Number.isInteger(staffId) || typeof is_on_duty !== 'boolean') {
    return res
      .status(400)
      .json({ error: 'ข้อมูลสถานะเข้าเวรไม่ถูกต้อง' });
  }

  if (!req.auth.user.is_coordinator && staffId !== req.auth.user.id) {
    return res
      .status(403)
      .json({ error: 'เฉพาะผู้ดูแลเท่านั้นที่เปลี่ยนสถานะเวรของเจ้าหน้าที่คนอื่นได้' });
  }

  const target = db
    .prepare('SELECT id, role, display_name FROM users WHERE id = ?')
    .get(staffId);

  if (!target || target.role !== 'staff') {
    return res.status(404).json({ error: 'ไม่พบข้อมูลเจ้าหน้าที่' });
  }

  const result = withTransaction(() => {
    setDutyStatus(staffId, is_on_duty);
    return collectDutyResult(staffId, is_on_duty, req.auth.user, true);
  });
  return res.json(reportDutyChange(staffId, is_on_duty, result));
});

function setDutyStatus(staffId, isOnDuty) {
  db.prepare('UPDATE users SET is_on_duty = ? WHERE id = ?').run(isOnDuty ? 1 : 0, staffId);
}

function collectDutyResult(staffId, is_on_duty, actor, distribute) {
    const todaySetting = getDailySetting(getLocalDateString());
    let distributedCases = [];
    let keptCases = [];
    let noOnDuty = false;

    if (is_on_duty) {
      // Trigger 2: clocking on duty distributes pending queue across ALL dates if today's switch is ON
      if (distribute && todaySetting.auto_assign_enabled) {
        const dist = distributePendingCasesInTx({
          actor: actor,
          trigger: 'staff_clock_on',
        });
        distributedCases = dist.distributed;
        noOnDuty = dist.noOnDuty;
      }
    } else {
      // Off-duty: cases stay with their owner until closed or manually reassigned.
      keptCases = db
        .prepare(
          `SELECT id, case_code, status, assignment_mode, urgency_group
           FROM cases
           WHERE assigned_staff_id = ?
             AND status != 'closed'
           ORDER BY id DESC`
        )
        .all(staffId);
    }

    const updated = db
      .prepare(
        'SELECT id, username, display_name, role, is_on_duty, is_coordinator, created_at FROM users WHERE id = ?'
      )
      .get(staffId);

    const onDutyCountRow = db
      .prepare("SELECT COUNT(*) AS cnt FROM users WHERE role = 'staff' AND is_on_duty = 1")
      .get();

    writeAuditLog({
      user: actor,
      action: 'toggle_duty',
      targetType: 'user',
      targetId: staffId,
      details: {
        target_username: updated.username,
        is_on_duty,
        distributedCount: distributedCases.length,
      },
    });

    return {
      updated,
      distributedCount: distributedCases.length,
      distributedCases,
      keptCases,
      noOnDuty: onDutyCountRow.cnt === 0 || noOnDuty,
      todayAutoEnabled: todaySetting.auto_assign_enabled,
    };
}
function reportDutyChange(staffId, is_on_duty, txResult) {
  let message = is_on_duty
    ? `${txResult.updated.display_name} เข้าเวรแล้ว`
    : `${txResult.updated.display_name} ออกเวรแล้ว`;

  if (is_on_duty && txResult.distributedCount > 0) {
    message += ` (แจกเคสค้างคิวให้อัตโนมัติ ${txResult.distributedCount} เคส)`;
  }

  let warning = null;
  if (!is_on_duty && txResult.keptCases.length > 0) {
    warning = `แจ้งเตือนผู้ดูแล: ${txResult.updated.display_name} ออกเวรโดยยังมีเคสค้างอยู่ ${txResult.keptCases.length} เคส (เคสยังอยู่กับเจ้าหน้าที่เดิม หากต้องการให้คนอื่นดูแลให้โอนงานเอง)`;
  }

  const affectedCitizenIds = txResult.distributedCases
    .map((c) => c.citizen_user_id)
    .filter((id) => id != null);

  broadcastRealtimeEvent({
    type: 'duty_changed',
    staff_id: staffId,
    staff_name: txResult.updated.display_name,
    is_on_duty,
    from_staff_id: !is_on_duty ? staffId : null,
    distributed_count: txResult.distributedCount,
    kept_cases_count: txResult.keptCases.length,
    no_on_duty: txResult.noOnDuty,
    warning,
    affected_citizen_ids: affectedCitizenIds,
    distributed_cases: txResult.distributedCases.map((c) => ({
      id: c.id,
      case_code: c.case_code,
      case_date: c.case_date,
      urgency_group: c.urgency_group,
      to_staff_id: c.assigned_staff_id,
      to_staff_name: c.assigned_staff_name,
    })),
  });

  return {
    message,
    warning,
    staff: serializeUser(txResult.updated),
    distributedCount: txResult.distributedCount,
    distributedCases: txResult.distributedCases,
    keptCases: txResult.keptCases,
    noOnDuty: txResult.noOnDuty,
  };
}

app.patch('/api/staff/bulk-duty', requireCoordinator, (req, res) => {
  const { ids, is_on_duty } = req.body || {};
  if (!Array.isArray(ids) || !ids.length || ids.length > 500 ||
      ids.some(id => !Number.isSafeInteger(id) || id < 1) ||
      new Set(ids).size !== ids.length || typeof is_on_duty !== 'boolean') {
    return res.status(400).json({ error: 'กรุณาตรวจสอบรายชื่อและสถานะเวร' });
  }
  const results = withTransaction(() => {
    const lookup = db.prepare("SELECT is_on_duty FROM users WHERE id = ? AND role = 'staff'");
    const staff = ids.map(id => lookup.get(id));
    if (staff.some(row => !row)) return null;
    const changes = ids.filter((id, index) => Boolean(staff[index].is_on_duty) !== is_on_duty);
    for (const id of changes) setDutyStatus(id, is_on_duty);
    return changes.map((id, index) => ({
      id, result: collectDutyResult(id, is_on_duty, req.auth.user, index === 0)
    }));
  });
  if (!results) return res.status(404).json({ error: 'ไม่พบเจ้าหน้าที่บางราย' });
  const updates = results.map(({ id, result }) => reportDutyChange(id, is_on_duty, result));
  res.json({
    message: 'เปลี่ยนสถานะเวร ' + updates.length + ' คน',
    warning: updates.map(update => update.warning).filter(Boolean).join(' · ')
  });
});

app.post('/api/staff', requireCoordinator, (req, res) => {
  const { username, password, displayName, isOnDuty } = req.body || {};
  const cleanUsername = typeof username === 'string' ? username.trim() : '';
  const cleanPassword =
    typeof password === 'string' && password.length >= 6 ? password : 'staff123';
  const cleanDisplayName =
    typeof displayName === 'string' && displayName.trim()
      ? displayName.trim()
      : cleanUsername;

  if (cleanUsername.length < 3) {
    return res
      .status(400)
      .json({ error: 'ชื่อผู้ใช้เจ้าหน้าที่ต้องมีอย่างน้อย 3 ตัวอักษร' });
  }

  const existing = db
    .prepare('SELECT id FROM users WHERE username = ?')
    .get(cleanUsername);
  if (existing) {
    return res.status(409).json({ error: 'ชื่อผู้ใช้นี้มีอยู่แล้ว' });
  }

  const result = db
    .prepare(
      'INSERT INTO users (username, password_hash, display_name, role, is_on_duty) VALUES (?, ?, ?, ?, ?)'
    )
    .run(
      cleanUsername,
      hashPassword(cleanPassword),
      cleanDisplayName,
      'staff',
      isOnDuty ? 1 : 0
    );

  const created = db
    .prepare(
      'SELECT id, username, display_name, role, is_on_duty, is_coordinator, created_at FROM users WHERE id = ?'
    )
    .get(result.lastInsertRowid);

  writeAuditLog({
    user: req.auth.user,
    action: 'add_staff',
    targetType: 'user',
    targetId: created.id,
    details: { username: created.username, is_on_duty: Boolean(isOnDuty) },
  });

  broadcastRealtimeEvent({
    type: 'staff_added',
    staff_id: created.id,
    staff_name: created.display_name,
    is_on_duty: Boolean(isOnDuty),
  });

  return res.status(201).json({
    message: 'เพิ่มเจ้าหน้าที่ทดสอบสำเร็จ',
    staff: serializeUser(created),
  });
});

// ==================== Daily Auto-Assign Setting Routes ====================

app.get('/api/settings/daily', requireStaff, (req, res) => {
  const targetDate = isValidDateString(req.query.date)
    ? req.query.date
    : getLocalDateString();

  const current = getDailySetting(targetDate);
  const configuredDays = db
    .prepare(
      `SELECT ds.setting_date AS date, ds.auto_assign_enabled, ds.updated_at, u.display_name AS updated_by_name
       FROM daily_settings ds
       LEFT JOIN users u ON u.id = ds.updated_by
       ORDER BY ds.setting_date DESC
       LIMIT 14`
    )
    .all()
    .map((row) => ({
      date: row.date,
      auto_assign_enabled: Boolean(row.auto_assign_enabled),
      updated_at: row.updated_at,
      updated_by_name: row.updated_by_name || null,
    }));

  return res.json({
    setting: current,
    days: configuredDays,
  });
});

app.put('/api/settings/daily', requireCoordinator, (req, res) => {
  const { date, auto_assign_enabled } = req.body || {};
  const targetDate = isValidDateString(date) ? date : getLocalDateString();

  if (typeof auto_assign_enabled !== 'boolean') {
    return res
      .status(400)
      .json({ error: 'กรุณาระบุสถานะเปิดหรือปิดระบบอัตโนมัติ (true/false)' });
  }

  const today = getLocalDateString();
  const txResult = withTransaction(() => {
    db.prepare(
      `INSERT INTO daily_settings (setting_date, auto_assign_enabled, updated_by, updated_at)
       VALUES (?, ?, ?, datetime('now'))
       ON CONFLICT(setting_date) DO UPDATE SET
         auto_assign_enabled = excluded.auto_assign_enabled,
         updated_by = excluded.updated_by,
         updated_at = datetime('now')`
    ).run(targetDate, auto_assign_enabled ? 1 : 0, req.auth.user.id);

    let distributedCases = [];
    let noOnDuty = false;

    // Trigger 3: turning today's auto-assign ON distributes pending queue up to today
    if (auto_assign_enabled && targetDate === today) {
      const dist = distributePendingCasesInTx({
        maxCaseDate: today,
        actor: req.auth.user,
        trigger: 'daily_switch_enabled',
      });
      distributedCases = dist.distributed;
      noOnDuty = dist.noOnDuty;
    }

    writeAuditLog({
      user: req.auth.user,
      action: 'toggle_daily_auto',
      targetType: 'daily_setting',
      targetId: targetDate,
      details: { auto_assign_enabled, distributedCount: distributedCases.length },
    });

    return {
      distributedCount: distributedCases.length,
      distributedCases,
      noOnDuty,
    };
  });

  const setting = getDailySetting(targetDate);
  let message = auto_assign_enabled
    ? `เปิดระบบจ่ายเคสอัตโนมัติสำหรับวันที่ ${targetDate} แล้ว`
    : `ปิดระบบจ่ายเคสอัตโนมัติ (โหมดแมนวล) สำหรับวันที่ ${targetDate} แล้ว`;

  if (txResult.distributedCount > 0) {
    message += ` (แจกเคสค้างคิวให้อัตโนมัติ ${txResult.distributedCount} เคส)`;
  }

  broadcastRealtimeEvent({
    type: 'daily_setting_changed',
    date: targetDate,
    auto_assign_enabled,
    distributed_count: txResult.distributedCount,
    distributed_cases: txResult.distributedCases.map((c) => ({
      id: c.id,
      case_code: c.case_code,
      case_date: c.case_date,
      urgency_group: c.urgency_group,
      to_staff_id: c.assigned_staff_id,
      to_staff_name: c.assigned_staff_name,
    })),
  });

  return res.json({
    message,
    setting,
    distributedCount: txResult.distributedCount,
    noOnDuty: txResult.noOnDuty,
  });
});

// ==================== Case & Simulation Routes ====================

app.get('/api/cases/my-today', requireStaff, (req, res) => {
  const targetDate = isValidDateString(req.query.date)
    ? req.query.date
    : getLocalDateString();
  const todayStr = getLocalDateString();

  const rows = db
    .prepare(
      `SELECT
         c.*,
         u.username AS assigned_staff_username,
         u.display_name AS assigned_staff_name,
         u.is_on_duty AS assigned_staff_on_duty,
         (SELECT COUNT(*) FROM case_contacts cc WHERE cc.case_id = c.id) AS contact_count,
         (SELECT COUNT(*) FROM case_contacts cc WHERE cc.case_id = c.id AND cc.outcome = 'ติดต่อได้') AS successful_contact_count,
         (SELECT COUNT(*) FROM case_contacts cc WHERE cc.case_id = c.id AND cc.outcome IN ('ไม่รับสาย', 'เบอร์ผิด')) AS failed_contact_count
       FROM cases c
       LEFT JOIN users u ON u.id = c.assigned_staff_id
       WHERE c.assigned_staff_id = ? AND c.case_date = ?
       ORDER BY
         CASE WHEN c.status = 'closed' THEN 1 ELSE 0 END ASC,
         CASE c.urgency_group WHEN 'A' THEN 1 WHEN 'B' THEN 2 ELSE 3 END ASC,
         (c.contact_due_date IS NULL) ASC,
         c.contact_due_date ASC,
         c.id DESC`
    )
    .all(req.auth.user.id, targetDate)
    .map((row) => enrichCaseRow(row, todayStr));

  const todoCases = rows.filter((c) => c.status !== 'closed');

  writeAuditLog({
    user: req.auth.user,
    action: 'view_my_today_cases',
    targetType: 'cases',
    details: { date: targetDate, count: rows.length },
  });

  return res.json({
    date: targetDate,
    summary: {
      total_today: rows.length,
      todo_count: todoCases.length,
      assigned_count: rows.filter((c) => c.status === 'assigned').length,
      in_progress_count: rows.filter((c) => c.status === 'in_progress').length,
      referred_count: rows.filter((c) => c.status === 'referred').length,
      unreachable_count: rows.filter((c) => c.status === 'unreachable').length,
      closed_count: rows.filter((c) => c.status === 'closed').length,
      high_risk_todo: todoCases.filter((c) => c.urgency_group === 'A').length,
      overdue_count: rows.filter((c) => c.is_overdue).length,
    },
    cases: rows,
  });
});

app.get('/api/cases', requireStaff, (req, res) => {
  const todayStr = getLocalDateString();
  const conditions = [];
  const params = [];

  if (!req.auth.user.is_coordinator) {
    const requestedSid =
      req.query.staffId === 'mine'
        ? req.auth.user.id
        : req.query.staffId &&
            req.query.staffId !== 'all' &&
            req.query.staffId !== 'unassigned'
          ? Number(req.query.staffId)
          : null;

    if (requestedSid !== null && requestedSid !== req.auth.user.id) {
      return res
        .status(403)
        .json({ error: 'เจ้าหน้าที่ทั่วไปสามารถดูได้เฉพาะเคสของตนเองและคิวรอเท่านั้น' });
    }
    conditions.push(
      "(c.assigned_staff_id = ? OR (c.status = 'pending' AND c.assigned_staff_id IS NULL))"
    );
    params.push(req.auth.user.id);
  }

  if (isValidDateString(req.query.date)) {
    conditions.push('c.case_date = ?');
    params.push(req.query.date);
  }
  if (req.query.status === 'todo') {
    conditions.push("c.status IN ('assigned', 'in_progress', 'referred', 'unreachable')");
  } else if (req.query.status && req.query.status !== 'all') {
    conditions.push('c.status = ?');
    params.push(req.query.status);
  }
  if (req.query.riskLevel && req.query.riskLevel !== 'all') {
    conditions.push('c.risk_level = ?');
    params.push(req.query.riskLevel);
  }
  if (req.query.urgencyGroup && req.query.urgencyGroup !== 'all') {
    conditions.push('c.urgency_group = ?');
    params.push(req.query.urgencyGroup);
  }
  if (req.query.staffId === 'unassigned') {
    conditions.push('c.assigned_staff_id IS NULL');
  } else if (req.query.staffId === 'mine') {
    conditions.push('c.assigned_staff_id = ?');
    params.push(req.auth.user.id);
  } else if (req.query.staffId && req.query.staffId !== 'all') {
    const sid = Number(req.query.staffId);
    if (Number.isInteger(sid)) {
      conditions.push('c.assigned_staff_id = ?');
      params.push(sid);
    }
  }

  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  let rows = db
    .prepare(
      `SELECT
         c.*,
         u.username AS assigned_staff_username,
         u.display_name AS assigned_staff_name,
         u.is_on_duty AS assigned_staff_on_duty,
         (SELECT COUNT(*) FROM case_contacts cc WHERE cc.case_id = c.id) AS contact_count,
         (SELECT COUNT(*) FROM case_contacts cc WHERE cc.case_id = c.id AND cc.outcome = 'ติดต่อได้') AS successful_contact_count,
         (SELECT COUNT(*) FROM case_contacts cc WHERE cc.case_id = c.id AND cc.outcome IN ('ไม่รับสาย', 'เบอร์ผิด')) AS failed_contact_count
       FROM cases c
       LEFT JOIN users u ON u.id = c.assigned_staff_id
       ${whereClause}
       ORDER BY
         CASE c.urgency_group WHEN 'A' THEN 1 WHEN 'B' THEN 2 ELSE 3 END ASC,
         (c.contact_due_date IS NULL) ASC,
         c.contact_due_date ASC,
         c.id DESC`
    )
    .all(...params)
    .map((row) => enrichCaseRow(row, todayStr));

  if (req.query.overdue === 'true') {
    rows = rows.filter((r) => r.is_overdue);
  }

  writeAuditLog({
    user: req.auth.user,
    action: 'view_cases',
    targetType: 'cases',
    details: {
      date: req.query.date || null,
      status: req.query.status || 'all',
      count: rows.length,
    },
  });

  const summary = {
    total: rows.length,
    pending: rows.filter((r) => r.status === 'pending').length,
    assigned: rows.filter((r) => r.status === 'assigned').length,
    in_progress: rows.filter((r) => r.status === 'in_progress').length,
    referred: rows.filter((r) => r.status === 'referred').length,
    unreachable: rows.filter((r) => r.status === 'unreachable').length,
    closed: rows.filter((r) => r.status === 'closed').length,
    overdue: rows.filter((r) => r.is_overdue).length,
    open_group_a: rows.filter((r) => r.urgency_group === 'A' && r.status !== 'closed').length,
    high: rows.filter((r) => r.risk_level === 'high').length,
    medium: rows.filter((r) => r.risk_level === 'medium').length,
    low: rows.filter((r) => r.risk_level === 'low').length,
    simulated: rows.filter((r) => r.is_simulated).length,
  };

  return res.json({ cases: rows, summary });
});

app.post('/api/cases/simulate', requireCoordinator, (req, res) => {
  const { count = 1, riskLevel = 'mixed', caseDate } = req.body || {};
  const safeCount = Math.min(Math.max(Number(count) || 1, 1), 20);
  const targetDate = isValidDateString(caseDate)
    ? caseDate
    : getLocalDateString();

  const scoreForRisk = (level, idx) => {
    const resolvedLevel =
      level === 'mixed'
        ? ['high', 'low', 'medium', 'high', 'low'][idx % 5]
        : level;

    if (resolvedLevel === 'high') return 11 + (idx % 5); // 11..15
    if (resolvedLevel === 'medium') return 5 + (idx % 5); // 5..9
    return 1 + (idx % 4); // 1..4
  };

  const created = [];
  let assignedCount = 0;
  let pendingCount = 0;
  let recordedCount = 0;
  let autoAssignEnabled = true;

  for (let i = 0; i < safeCount; i++) {
    const score = scoreForRisk(riskLevel, i);
    const baseName =
      SIMULATED_NAMES[(Date.now() + i) % SIMULATED_NAMES.length];
    const uniqueNum = Math.floor(100 + Math.random() * 900);
    const citizenName = `จำลอง: ${baseName} #${uniqueNum}`;
    const fakePhone = `08${String(10000000 + Math.floor(Math.random() * 89999999))}`;

    const result = createCaseAndMaybeAutoAssign({
      citizenUserId: null,
      citizenName,
      phone: fakePhone,
      score,
      answers: null,
      answersJson: JSON.stringify({
        simulatedNote: 'เคสจำลองสำหรับทดสอบการกระจายงานเจ้าหน้าที่',
      }),
      isSimulated: true,
      caseDate: targetDate,
    });

    autoAssignEnabled = result.autoAssignEnabled;
    created.push(result.createdCase);
    if (result.createdCase.assigned_staff_id) {
      assignedCount += 1;
    } else if (result.createdCase.status === 'recorded') {
      recordedCount += 1;
    } else {
      pendingCount += 1;
    }
  }

  let message = `สร้างเคสจำลอง ${created.length} เคสสำเร็จ`;
  if (!autoAssignEnabled) {
    message += ` (ระบบอัตโนมัติวันที่ ${targetDate} ปิดอยู่ — รอจัดสรรแบบแมนวล ${pendingCount} เคส)`;
  } else if (pendingCount > 0) {
    message += ` (จ่ายอัตโนมัติ ${assignedCount} เคส, รอจัดสรร ${pendingCount} เคสเนื่องจากไม่มีเจ้าหน้าที่เข้าเวร)`;
  } else {
    message += ` (กระจายให้เจ้าหน้าที่เข้าเวรเท่ากันอัตโนมัติแล้ว ${assignedCount} เคส)`;
  }
  if (recordedCount > 0) {
    message += ` (กลุ่ม C บันทึกไว้ ${recordedCount} เคส ไม่แจก)`;
  }

  broadcastRealtimeEvent({
    type: 'cases_simulated',
    date: targetDate,
    distributed_count: assignedCount,
    pending_count: pendingCount,
    distributed_cases: created
      .filter((c) => c.assigned_staff_id != null)
      .map((c) => ({
        id: c.id,
        case_code: c.case_code,
        case_date: c.case_date,
        urgency_group: c.urgency_group,
        to_staff_id: c.assigned_staff_id,
        to_staff_name: c.assigned_staff_name,
      })),
  });

  return res.status(201).json({
    message,
    autoAssignEnabled,
    assignedCount,
    pendingCount,
    recordedCount,
    cases: created,
  });
});

app.post('/api/cases/auto-distribute', requireCoordinator, (req, res) => {
  const { caseDate } = req.body || {};
  const targetDate = isValidDateString(caseDate)
    ? caseDate
    : getLocalDateString();

  const setting = getDailySetting(targetDate);
  if (!setting.auto_assign_enabled) {
    return res.status(400).json({
      error: `ระบบจ่ายเคสอัตโนมัติสำหรับวันที่ ${targetDate} ปิดอยู่ กรุณาเปิดระบบอัตโนมัติก่อนหรือมอบหมายแบบแมนวล`,
    });
  }

  const distributed = withTransaction(() => {
    const resDist = distributePendingCasesInTx({
      caseDate: targetDate,
      actor: req.auth.user,
      trigger: 'manual_auto_distribute',
    });
    return {
      count: resDist.distributed.length,
      noOnDuty: resDist.noOnDuty && resDist.distributed.length === 0,
      updated: resDist.distributed,
    };
  });

  if (distributed.noOnDuty) {
    return res.status(400).json({
      error: 'ไม่มีเจ้าหน้าที่อยู่ในสถานะเข้าเวร ไม่สามารถจ่ายเคสอัตโนมัติได้',
    });
  }

  if (distributed.count > 0) {
    broadcastRealtimeEvent({
      type: 'cases_distributed',
      date: targetDate,
      distributed_count: distributed.count,
      distributed_cases: distributed.updated.map((c) => ({
        id: c.id,
        case_code: c.case_code,
        case_date: c.case_date,
        urgency_group: c.urgency_group,
        to_staff_id: c.assigned_staff_id,
        to_staff_name: c.assigned_staff_name,
      })),
    });
  }

  return res.json({
    message:
      distributed.count > 0
        ? `กระจายเคสที่รออยู่ ${distributed.count} เคสให้เจ้าหน้าที่เข้าเวรเท่ากันแล้ว`
        : `ไม่มีเคสที่รอจัดสรรในวันที่ ${targetDate}`,
    distributedCount: distributed.count,
    cases: distributed.updated,
  });
});

app.get('/api/dashboard/summary', requireStaff, (req, res) => {
  const targetDate = isValidDateString(req.query.date)
    ? req.query.date
    : getLocalDateString();
  const todayStr = getLocalDateString();

  const allCases = listEnrichedCases({ todayStr });
  const visibleCases = req.auth.user.is_coordinator
    ? allCases
    : allCases.filter(
        (c) =>
          c.assigned_staff_id === req.auth.user.id ||
          (c.status === 'pending' && c.assigned_staff_id === null)
      );

  const riskCounts = { high: 0, medium: 0, low: 0 };
  const daily = { total: 0, closed: 0, recorded: 0, pending: 0, active: 0 };
  for (const item of visibleCases) {
    if (Object.hasOwn(riskCounts, item.risk_level)) riskCounts[item.risk_level]++;
    if (item.case_date !== targetDate) continue;
    daily.total++;
    if (item.status === 'closed') daily.closed++;
    else if (item.status === 'recorded') daily.recorded++;
    else if (item.status === 'pending') daily.pending++;
    else daily.active++;
  }

  const pendingCases = allCases.filter((c) => c.status === 'pending');
  const pendingGroupACases = pendingCases.filter((c) => c.urgency_group === 'A');
  const overdueCases = visibleCases.filter((c) => c.is_overdue);
  const openGroupACases = visibleCases.filter(
    (c) => c.urgency_group === 'A' && c.status !== 'closed'
  );

  const staffRows = db
    .prepare(
      "SELECT id, username, display_name, is_on_duty, is_coordinator FROM users WHERE role = 'staff' ORDER BY id ASC"
    )
    .all();

  const onDutyCount = staffRows.filter((s) => s.is_on_duty === 1).length;
  const offDutyKeptCases = allCases.filter(
    (c) =>
      c.status !== 'closed' &&
      c.assigned_staff_id != null &&
      c.assigned_staff_on_duty === false
  );

  const workload = staffRows.map((s) => {
    const owned = allCases.filter((c) => c.assigned_staff_id === s.id);
    const openOwned = owned.filter((c) => c.status !== 'closed');
    const dailyOwned = owned.filter((c) => c.case_date === targetDate);
    return {
      id: s.id,
      username: s.username,
      display_name: s.display_name,
      is_on_duty: Boolean(s.is_on_duty),
      is_coordinator: Boolean(s.is_coordinator),
      open_count: openOwned.length,
      daily_count: dailyOwned.length,
      daily_todo_count: dailyOwned.filter((c) => c.status !== 'closed').length,
      daily_closed_count: dailyOwned.filter((c) => c.status === 'closed').length,
      overdue_count: openOwned.filter((c) => c.is_overdue).length,
    };
  });

  return res.json({
    date: targetDate,
    summary: {
      risk_counts: riskCounts,
      daily,
      pending_count: pendingCases.length,
      pending_group_a_count: pendingGroupACases.length,
      overdue_count: overdueCases.length,
      open_group_a_count: openGroupACases.length,
      on_duty_count: onDutyCount,
      no_on_duty_warning: onDutyCount === 0 && pendingCases.length > 0,
      off_duty_kept_count: offDutyKeptCases.length,
    },
    off_duty_kept_cases: req.auth.user.is_coordinator ? offDutyKeptCases : [],
    workload,
  });
});

app.patch('/api/cases/:id/assign', requireCoordinator, (req, res) => {
  const caseId = Number(req.params.id);
  const { staffId } = req.body || {};
  const targetStaffId = Number(staffId);

  if (!Number.isInteger(caseId) || !Number.isInteger(targetStaffId)) {
    return res.status(400).json({ error: 'ข้อมูลการมอบหมายเคสไม่ถูกต้อง' });
  }

  const existingCase = db
    .prepare('SELECT id, status, assigned_staff_id FROM cases WHERE id = ?')
    .get(caseId);
  if (!existingCase) {
    return res.status(404).json({ error: 'ไม่พบเคสที่ต้องการมอบหมาย' });
  }
  if (existingCase.status === 'closed') {
    return res.status(400).json({ error: 'เคสนี้ปิดไปแล้ว ไม่สามารถโอนงานได้' });
  }

  const staff = db
    .prepare('SELECT id, username, display_name, role, is_on_duty FROM users WHERE id = ?')
    .get(targetStaffId);

  if (!staff || staff.role !== 'staff') {
    return res.status(404).json({ error: 'ไม่พบเจ้าหน้าที่ปลายทาง' });
  }

  if (!staff.is_on_duty) {
    return res.status(400).json({
      error: `${staff.display_name} ยังไม่ได้อยู่ในสถานะเข้าเวร ไม่สามารถรับเคสได้`,
    });
  }

  const nextStatus = ['in_progress', 'referred', 'unreachable'].includes(
    existingCase.status
  )
    ? existingCase.status
    : 'assigned';

  const isTransfer =
    existingCase.assigned_staff_id != null &&
    existingCase.assigned_staff_id !== targetStaffId;

  db.prepare(
    `UPDATE cases
     SET assigned_staff_id = ?, assignment_mode = 'manual', status = ?, assigned_at = ?, updated_at = datetime('now')
     WHERE id = ?`
  ).run(targetStaffId, nextStatus, new Date().toISOString(), caseId);

  writeAuditLog({
    user: req.auth.user,
    action: isTransfer ? 'transfer_case' : 'assign_case',
    targetType: 'case',
    targetId: caseId,
    details: {
      from_staff_id: existingCase.assigned_staff_id,
      to_staff_id: targetStaffId,
      to_staff_username: staff.username,
      mode: 'manual',
    },
  });

  const updatedCase = getCaseById(caseId);

  broadcastRealtimeEvent({
    type: isTransfer ? 'case_transferred' : 'case_assigned',
    case_id: caseId,
    case_code: updatedCase.case_code,
    citizen_user_id: updatedCase.citizen_user_id,
    from_staff_id: existingCase.assigned_staff_id,
    to_staff_id: targetStaffId,
    to_staff_name: staff.display_name,
    distributed_cases: [
      {
        id: updatedCase.id,
        case_code: updatedCase.case_code,
        case_date: updatedCase.case_date,
        urgency_group: updatedCase.urgency_group,
        to_staff_id: targetStaffId,
        to_staff_name: staff.display_name,
      },
    ],
  });

  return res.json({
    message: `${isTransfer ? 'โอนเคส' : 'มอบหมายเคส'}ให้ ${staff.display_name} แบบแมนวลสำเร็จ`,
    case: updatedCase,
  });
});

app.patch('/api/cases/:id/status', requireStaff, (req, res) => {
  const caseId = Number(req.params.id);
  const { status, close_reason } = req.body || {};
  const allowedStatuses = [
    'assigned',
    'in_progress',
    'referred',
    'unreachable',
    'closed',
  ];

  if (!Number.isInteger(caseId) || !allowedStatuses.includes(status)) {
    return res.status(400).json({ error: 'สถานะเคสไม่ถูกต้อง' });
  }

  const existingCase = db
    .prepare('SELECT id, assigned_staff_id, status FROM cases WHERE id = ?')
    .get(caseId);
  if (!existingCase) {
    return res.status(404).json({ error: 'ไม่พบเคส' });
  }

  if (!existingCase.assigned_staff_id) {
    return res
      .status(400)
      .json({ error: 'กรุณามอบหมายเคสให้เจ้าหน้าที่ก่อนเปลี่ยนสถานะ' });
  }

  if (
    !req.auth.user.is_coordinator &&
    existingCase.assigned_staff_id !== req.auth.user.id
  ) {
    return res
      .status(403)
      .json({ error: 'คุณสามารถเปลี่ยนสถานะได้เฉพาะเคสที่ตนเองรับผิดชอบเท่านั้น' });
  }

  if (status === 'closed') {
    const cleanReason =
      typeof close_reason === 'string' ? close_reason.trim() : '';
    if (!CLOSE_REASONS.includes(cleanReason)) {
      return res.status(400).json({
        error: `กรุณาเลือกเหตุผลในการปิดเคส (${CLOSE_REASONS.join(' / ')})`,
      });
    }

    if (cleanReason === 'ดูแลแล้ว') {
      const successRow = db
        .prepare(
          "SELECT COUNT(*) AS cnt FROM case_contacts WHERE case_id = ? AND outcome = 'ติดต่อได้'"
        )
        .get(caseId);
      if (!successRow || successRow.cnt < 1) {
        return res.status(400).json({
          error:
            "ไม่สามารถเลือกเหตุผล 'ดูแลแล้ว' ได้ ต้องมีประวัติการติดต่อได้จริงอย่างน้อย 1 ครั้ง",
        });
      }
    }

    db.prepare(
      `UPDATE cases
       SET status = 'closed', close_reason = ?, closed_at = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(cleanReason, new Date().toISOString(), caseId);

    writeAuditLog({
      user: req.auth.user,
      action: 'update_case_status',
      targetType: 'case',
      targetId: caseId,
      details: {
        from_status: existingCase.status,
        to_status: 'closed',
        close_reason: cleanReason,
      },
    });
  } else {
    db.prepare(
      `UPDATE cases
       SET status = ?, close_reason = NULL, closed_at = NULL, updated_at = datetime('now')
       WHERE id = ?`
    ).run(status, caseId);

    writeAuditLog({
      user: req.auth.user,
      action: 'update_case_status',
      targetType: 'case',
      targetId: caseId,
      details: {
        from_status: existingCase.status,
        to_status: status,
      },
    });
  }

  const updatedCase = getCaseById(caseId);

  broadcastRealtimeEvent({
    type: 'case_status_changed',
    case_id: caseId,
    case_code: updatedCase.case_code,
    citizen_user_id: updatedCase.citizen_user_id,
    to_staff_id: updatedCase.assigned_staff_id,
    status: updatedCase.status,
  });

  return res.json({
    message: 'อัปเดตสถานะเคสสำเร็จ',
    case: updatedCase,
  });
});

app.get('/api/cases/:id', requireStaff, (req, res) => {
  const caseId = Number(req.params.id);
  if (!Number.isInteger(caseId)) {
    return res.status(400).json({ error: 'รหัสเคสไม่ถูกต้อง' });
  }

  const found = getCaseById(caseId);
  if (!found) {
    return res.status(404).json({ error: 'ไม่พบข้อมูลเคส' });
  }

  if (
    !req.auth.user.is_coordinator &&
    found.assigned_staff_id !== req.auth.user.id &&
    !(found.status === 'pending' && found.assigned_staff_id === null)
  ) {
    return res
      .status(403)
      .json({ error: 'คุณไม่มีสิทธิ์ดูรายละเอียดเคสของเจ้าหน้าที่คนอื่น' });
  }

  writeAuditLog({
    user: req.auth.user,
    action: 'view_case_detail',
    targetType: 'case',
    targetId: caseId,
  });

  const contacts = getCaseContacts(caseId);
  return res.json({
    case: found,
    contacts,
    close_reasons: CLOSE_REASONS,
    contact_outcomes: CONTACT_OUTCOMES,
  });
});

app.get('/api/cases/:id/contacts', requireStaff, (req, res) => {
  const caseId = Number(req.params.id);
  if (!Number.isInteger(caseId)) {
    return res.status(400).json({ error: 'รหัสเคสไม่ถูกต้อง' });
  }

  const found = getCaseById(caseId);
  if (!found) {
    return res.status(404).json({ error: 'ไม่พบข้อมูลเคส' });
  }

  if (
    !req.auth.user.is_coordinator &&
    found.assigned_staff_id !== req.auth.user.id &&
    !(found.status === 'pending' && found.assigned_staff_id === null)
  ) {
    return res
      .status(403)
      .json({ error: 'คุณไม่มีสิทธิ์ดูประวัติการติดต่อเคสของเจ้าหน้าที่คนอื่น' });
  }

  writeAuditLog({
    user: req.auth.user,
    action: 'view_case_contacts',
    targetType: 'case',
    targetId: caseId,
  });

  return res.json({
    case: found,
    contacts: getCaseContacts(caseId),
  });
});

app.post('/api/cases/:id/contacts', requireStaff, (req, res) => {
  const caseId = Number(req.params.id);
  const { outcome, action_taken, note = '', refer = false } = req.body || {};

  if (!Number.isInteger(caseId)) {
    return res.status(400).json({ error: 'รหัสเคสไม่ถูกต้อง' });
  }

  const cleanOutcome = typeof outcome === 'string' ? outcome.trim() : '';
  if (!CONTACT_OUTCOMES.includes(cleanOutcome)) {
    return res.status(400).json({
      error: `ผลติดต่อไม่ถูกต้อง (${CONTACT_OUTCOMES.join(' / ')})`,
    });
  }

  const cleanAction =
    typeof action_taken === 'string' ? action_taken.trim() : '';
  if (!cleanAction || cleanAction.length > 200) {
    return res.status(400).json({
      error: 'กรุณาระบุการดำเนินการ (ไม่เกิน 200 ตัวอักษร)',
    });
  }

  const cleanNote = typeof note === 'string' ? note.trim() : '';
  if (cleanNote.length > 500) {
    return res.status(400).json({
      error: 'บันทึกการติดต่อต้องไม่เกิน 500 ตัวอักษร',
    });
  }

  const existingCase = db
    .prepare('SELECT id, assigned_staff_id, status FROM cases WHERE id = ?')
    .get(caseId);

  if (!existingCase) {
    return res.status(404).json({ error: 'ไม่พบข้อมูลเคส' });
  }
  if (!existingCase.assigned_staff_id) {
    return res.status(400).json({
      error: 'เคสยังไม่ได้มอบหมายให้เจ้าหน้าที่ ไม่สามารถบันทึกการติดต่อได้',
    });
  }
  if (
    !req.auth.user.is_coordinator &&
    existingCase.assigned_staff_id !== req.auth.user.id
  ) {
    return res
      .status(403)
      .json({ error: 'คุณสามารถบันทึกการติดต่อได้เฉพาะเคสของตนเองเท่านั้น' });
  }
  if (existingCase.status === 'closed') {
    return res.status(400).json({
      error: 'เคสนี้ปิดไปแล้ว ไม่สามารถบันทึกการติดต่อเพิ่มได้',
    });
  }

  const result = withTransaction(() => {
    const prevCountRow = db
      .prepare('SELECT COUNT(*) AS cnt FROM case_contacts WHERE case_id = ?')
      .get(caseId);
    const isFirstContact = prevCountRow.cnt === 0;

    db.prepare(
      `INSERT INTO case_contacts (case_id, staff_id, contacted_at, outcome, action_taken, note)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      caseId,
      req.auth.user.id,
      new Date().toISOString(),
      cleanOutcome,
      cleanAction,
      cleanNote
    );

    const isReferral = Boolean(refer) || cleanAction.includes('ส่งต่อ');
    let nextStatus = existingCase.status;
    if (isReferral) {
      nextStatus = 'referred';
    } else if (
      isFirstContact ||
      existingCase.status === 'assigned' ||
      (existingCase.status === 'unreachable' && cleanOutcome === 'ติดต่อได้')
    ) {
      nextStatus = 'in_progress';
    }

    if (nextStatus !== existingCase.status) {
      db.prepare(
        "UPDATE cases SET status = ?, updated_at = datetime('now') WHERE id = ?"
      ).run(nextStatus, caseId);
    } else {
      db.prepare("UPDATE cases SET updated_at = datetime('now') WHERE id = ?").run(
        caseId
      );
    }

    writeAuditLog({
      user: req.auth.user,
      action: 'add_contact',
      targetType: 'case',
      targetId: caseId,
      details: {
        outcome: cleanOutcome,
        action_taken: cleanAction,
        from_status: existingCase.status,
        to_status: nextStatus,
      },
    });

    return {
      updatedCase: getCaseById(caseId),
      contacts: getCaseContacts(caseId),
    };
  });

  let message = `บันทึกการติดต่อ (${cleanOutcome}) สำเร็จ`;
  if (result.updatedCase.suggest_unreachable) {
    message += ' — ไม่รับสาย/เบอร์ผิดครบ 3 ครั้งแล้ว แนะนำให้พิจารณาตั้งสถานะเป็นติดต่อไม่ได้ (unreachable)';
  }

  broadcastRealtimeEvent({
    type: 'case_contact_added',
    case_id: caseId,
    case_code: result.updatedCase.case_code,
    citizen_user_id: result.updatedCase.citizen_user_id,
    to_staff_id: result.updatedCase.assigned_staff_id,
    status: result.updatedCase.status,
  });

  return res.status(201).json({
    message,
    case: result.updatedCase,
    contacts: result.contacts,
    suggest_unreachable: result.updatedCase.suggest_unreachable,
  });
});

app.get('/api/audit-logs', requireCoordinator, (req, res) => {
  const limit = Math.min(Math.max(Math.trunc(Number(req.query.limit)) || 100, 1), 300);
  const requestedPage = Number(req.query.page ?? 1);
  if (!Number.isSafeInteger(requestedPage) || requestedPage < 1) {
    return res.status(400).json({ error: 'เลขหน้าไม่ถูกต้อง' });
  }
  const total = db.prepare('SELECT COUNT(*) AS total FROM audit_log').get().total;
  const page = Math.min(requestedPage, Math.max(1, Math.ceil(total / limit)));
  const rows = db
    .prepare(
      `SELECT a.*, u.display_name
       FROM audit_log a
       LEFT JOIN users u ON u.id = a.user_id
       ORDER BY a.id DESC
       LIMIT ? OFFSET ?`
    )
    .all(limit, (page - 1) * limit)
    .map((r) => {
      let details = null;
      if (r.details_json) {
        try {
          details = JSON.parse(r.details_json);
        } catch {
          details = r.details_json;
        }
      }
      return {
        id: r.id,
        user_id: r.user_id,
        username: r.username,
        display_name: r.display_name || r.username || 'system',
        action: r.action,
        target_type: r.target_type,
        target_id: r.target_id,
        details,
        created_at: r.created_at,
      };
    });

  return res.json({ logs: rows, page, total, limit });
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Server running at http://localhost:${PORT}`);
    console.log(`Local SQLite DB: ${DB_PATH}`);
  });
}

module.exports = app;
