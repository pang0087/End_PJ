const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.join(__dirname, 'data');
const DB_PATH = process.env.DB_PATH
  ? path.resolve(process.env.DB_PATH)
  : path.join(DATA_DIR, 'app.db');

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new DatabaseSync(DB_PATH);

// Enable foreign keys and WAL mode for reliable local concurrency
db.exec(`
  PRAGMA foreign_keys = ON;
  PRAGMA journal_mode = WAL;

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    display_name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user',
    is_on_duty INTEGER NOT NULL DEFAULT 0,
    is_coordinator INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS daily_settings (
    setting_date TEXT PRIMARY KEY,
    auto_assign_enabled INTEGER NOT NULL DEFAULT 1,
    updated_by INTEGER,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS cases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    case_code TEXT NOT NULL UNIQUE,
    citizen_user_id INTEGER,
    citizen_name TEXT NOT NULL,
    phone TEXT,
    score INTEGER NOT NULL,
    risk_level TEXT NOT NULL,
    risk_label TEXT NOT NULL,
    urgency_group TEXT NOT NULL DEFAULT 'C',
    contact_due_date TEXT,
    answers_json TEXT,
    is_simulated INTEGER NOT NULL DEFAULT 0,
    case_date TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    assigned_staff_id INTEGER,
    assignment_mode TEXT,
    assigned_at TEXT,
    close_reason TEXT,
    closed_at TEXT,
    updated_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (citizen_user_id) REFERENCES users(id) ON DELETE SET NULL,
    FOREIGN KEY (assigned_staff_id) REFERENCES users(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS case_contacts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    case_id INTEGER NOT NULL,
    staff_id INTEGER NOT NULL,
    contacted_at TEXT NOT NULL DEFAULT (datetime('now')),
    outcome TEXT NOT NULL,
    action_taken TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    FOREIGN KEY (case_id) REFERENCES cases(id) ON DELETE CASCADE,
    FOREIGN KEY (staff_id) REFERENCES users(id) ON DELETE RESTRICT
  );

  CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    username TEXT,
    action TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT,
    details_json TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
  );
`);

/**
 * Return local calendar date in YYYY-MM-DD format.
 */
function getLocalDateString(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Add calendar days to a YYYY-MM-DD string using UTC to avoid DST drift.
 */
function addDaysToDateString(dateStr, days) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/**
 * Evaluate urgency group (A/B/C), risk level/label, and contact due date
 * counting creation date as Day 1 (A: 2 days => +1, B: 5 days => +4, C: null).
 */
function evaluateCaseUrgency(score, answers, caseDate) {
  const isQ5Urgent = Array.isArray(answers) && Number(answers[4]) === 3;

  if (score >= 10 || isQ5Urgent) {
    return {
      urgency_group: 'A',
      risk_level: 'high',
      risk_label: 'เสี่ยงมาก',
      contact_due_date: addDaysToDateString(caseDate, 1),
    };
  }
  if (score >= 5) {
    return {
      urgency_group: 'B',
      risk_level: 'medium',
      risk_label: 'เสี่ยงปานกลาง',
      contact_due_date: addDaysToDateString(caseDate, 4),
    };
  }
  return {
    urgency_group: 'C',
    risk_level: 'low',
    risk_label: 'เสี่ยงน้อย',
    contact_due_date: null,
  };
}

/**
 * Single source of truth for overdue status across all APIs and UI:
 * overdue = not closed AND past contact_due_date AND never contacted successfully.
 */
function isCaseOverdue(caseRow, successfulContactCount, todayStr = getLocalDateString()) {
  if (!caseRow || caseRow.status === 'closed') return false;
  if (!caseRow.contact_due_date) return false;
  if (Number(successfulContactCount) > 0) return false;
  return todayStr > caseRow.contact_due_date;
}

/**
 * Ensure existing SQLite files from earlier versions have all required columns
 * and backfill missing metadata without deleting any existing records.
 */
function ensureSchemaMigrations() {
  const userColumns = db.prepare('PRAGMA table_info(users)').all();
  const userColNames = new Set(userColumns.map((col) => col.name));

  if (!userColNames.has('is_on_duty')) {
    db.exec('ALTER TABLE users ADD COLUMN is_on_duty INTEGER NOT NULL DEFAULT 0');
  }
  if (!userColNames.has('is_coordinator')) {
    db.exec('ALTER TABLE users ADD COLUMN is_coordinator INTEGER NOT NULL DEFAULT 0');
  }

  const caseColumns = db.prepare('PRAGMA table_info(cases)').all();
  const caseColNames = new Set(caseColumns.map((col) => col.name));

  const addedUrgency = !caseColNames.has('urgency_group');
  if (addedUrgency) {
    db.exec("ALTER TABLE cases ADD COLUMN urgency_group TEXT NOT NULL DEFAULT 'C'");
  }
  if (!caseColNames.has('contact_due_date')) {
    db.exec('ALTER TABLE cases ADD COLUMN contact_due_date TEXT');
  }
  if (!caseColNames.has('phone')) {
    db.exec('ALTER TABLE cases ADD COLUMN phone TEXT');
  }
  if (!caseColNames.has('close_reason')) {
    db.exec('ALTER TABLE cases ADD COLUMN close_reason TEXT');
  }
  if (!caseColNames.has('closed_at')) {
    db.exec('ALTER TABLE cases ADD COLUMN closed_at TEXT');
  }
  if (!caseColNames.has('updated_at')) {
    db.exec('ALTER TABLE cases ADD COLUMN updated_at TEXT');
  }

  // Backfill existing case rows that lack urgency/due date/phone from prior schema
  const rowsToBackfill = db
    .prepare(
      'SELECT id, score, answers_json, case_date, urgency_group, contact_due_date, phone FROM cases'
    )
    .all();

  const updateStmt = db.prepare(
    `UPDATE cases
     SET urgency_group = ?, contact_due_date = ?, phone = COALESCE(phone, ?)
     WHERE id = ?`
  );

  for (const row of rowsToBackfill) {
    const needsBackfill =
      addedUrgency ||
      !row.phone ||
      (row.urgency_group !== 'C' && !row.contact_due_date);

    if (!needsBackfill) continue;

    let answers = null;
    if (row.answers_json) {
      try {
        const parsed = JSON.parse(row.answers_json);
        if (Array.isArray(parsed.answers)) {
          answers = parsed.answers;
        }
      } catch {
        // Ignore malformed legacy JSON
      }
    }

    const evaluated = evaluateCaseUrgency(row.score, answers, row.case_date);
    const fakePhone = `08${String(10000000 + (row.id % 89999999)).padStart(8, '0')}`;
    updateStmt.run(
      evaluated.urgency_group,
      evaluated.contact_due_date,
      fakePhone,
      row.id
    );
  }
}

/**
 * Hash a plaintext password with a random 16-byte salt using scrypt.
 * Format: "<saltHex>:<derivedKeyHex>"
 */
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derivedKey}`;
}

/**
 * Verify a plaintext password against a stored "<saltHex>:<derivedKeyHex>" hash.
 */
function verifyPassword(password, storedHash) {
  const parts = String(storedHash).split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const expectedBuffer = Buffer.from(keyHex, 'hex');
  const actualBuffer = crypto.scryptSync(password, salt, 64);
  if (expectedBuffer.length !== actualBuffer.length) return false;
  return crypto.timingSafeEqual(expectedBuffer, actualBuffer);
}

/**
 * Seed default staff accounts (including `usertest` as coordinator staff),
 * a general user, today's daily setting, and initial simulated cases if none exist.
 */
function seedInitialData() {
  const upsertUser = (
    username,
    password,
    displayName,
    role,
    isOnDuty,
    isCoordinator
  ) => {
    const existing = db
      .prepare('SELECT id, role, is_coordinator FROM users WHERE username = ?')
      .get(username);

    if (!existing) {
      db.prepare(
        'INSERT INTO users (username, password_hash, display_name, role, is_on_duty, is_coordinator) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(
        username,
        hashPassword(password),
        displayName,
        role,
        isOnDuty ? 1 : 0,
        isCoordinator ? 1 : 0
      );
      return;
    }

    // Upgrade legacy `usertest` to coordinator staff while preserving existing password/cases
    if (username.toLowerCase() === 'usertest') {
      if (existing.role !== 'staff' || !existing.is_coordinator) {
        db.prepare(
          'UPDATE users SET role = ?, display_name = ?, is_coordinator = 1 WHERE id = ?'
        ).run('staff', displayName, existing.id);
      }
    }
  };

  upsertUser('usertest', 'usertest123', 'เจ้าหน้าที่ทดสอบ (usertest)', 'staff', true, true);
  upsertUser('staff02', 'staff123', 'เจ้าหน้าที่ สมชาย', 'staff', true, false);
  upsertUser('staff03', 'staff123', 'เจ้าหน้าที่ สมหญิง', 'staff', false, false);
  upsertUser('citizen01', 'user123', 'ผู้ใช้ทั่วไป ทดสอบ', 'user', false, false);

  const today = getLocalDateString();
  const existingTodaySetting = db
    .prepare('SELECT setting_date FROM daily_settings WHERE setting_date = ?')
    .get(today);

  if (!existingTodaySetting) {
    const usertest = db
      .prepare('SELECT id FROM users WHERE username = ?')
      .get('usertest');
    db.prepare(
      'INSERT INTO daily_settings (setting_date, auto_assign_enabled, updated_by) VALUES (?, 1, ?)'
    ).run(today, usertest ? usertest.id : null);
  }

  const caseCountRow = db.prepare('SELECT COUNT(*) AS cnt FROM cases').get();
  if (caseCountRow.cnt === 0) {
    const onDutyStaff = db
      .prepare(
        "SELECT id FROM users WHERE role = 'staff' AND is_on_duty = 1 ORDER BY id ASC"
      )
      .all();

    const seedSamples = [
      {
        citizen_name: 'จำลอง: คุณกิตติพงษ์ ใจดี',
        phone: '0812345001',
        score: 12,
        answers: [3, 2, 2, 2, 3],
        notes: 'เครียดสะสม นอนไม่หลับ ต้องการเจ้าหน้าที่ติดตามเร่งด่วน',
      },
      {
        citizen_name: 'จำลอง: คุณนภาพร สุขใส',
        phone: '0812345002',
        score: 3,
        answers: [1, 1, 0, 1, 0],
        notes: 'ผลประเมินปกติ แนะนำดูแลสุขภาพทั่วไป',
      },
      {
        citizen_name: 'จำลอง: คุณธนกร มั่นคง',
        phone: '0812345003',
        score: 11,
        answers: [2, 3, 2, 2, 2],
        notes: 'มีความกังวลสูง ควรติดต่อให้คำปรึกษาภายในวันนี้',
      },
      {
        citizen_name: 'จำลอง: คุณปิยะดา รุ่งเรือง',
        phone: '0812345004',
        score: 6,
        answers: [2, 1, 1, 1, 1],
        notes: 'มีอาการอ่อนล้าปานกลาง ติดตามอาการต่อเนื่อง',
      },
    ];

    const insertCase = db.prepare(`
      INSERT INTO cases (
        case_code, citizen_user_id, citizen_name, phone, score, risk_level, risk_label,
        urgency_group, contact_due_date, answers_json, is_simulated, case_date,
        status, assigned_staff_id, assignment_mode, assigned_at
      ) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)
    `);

    const dateCompact = today.replace(/-/g, '');
    const nowIso = new Date().toISOString();

    seedSamples.forEach((sample, idx) => {
      const evaluated = evaluateCaseUrgency(sample.score, sample.answers, today);
      const staff =
        evaluated.urgency_group !== 'C' && onDutyStaff.length > 0
          ? onDutyStaff[idx % onDutyStaff.length]
          : null;
      const caseCode = `SIM-${dateCompact}-${String(idx + 1).padStart(4, '0')}`;
      insertCase.run(
        caseCode,
        sample.citizen_name,
        sample.phone,
        sample.score,
        evaluated.risk_level,
        evaluated.risk_label,
        evaluated.urgency_group,
        evaluated.contact_due_date,
        JSON.stringify({ answers: sample.answers, simulatedNote: sample.notes }),
        today,
        staff ? 'assigned' : evaluated.urgency_group === 'C' ? 'recorded' : 'pending',
        staff ? staff.id : null,
        staff ? 'auto' : null,
        staff ? nowIso : null
      );
    });
  }
}

ensureSchemaMigrations();
// Green (C) cases still waiting in the queue become record-only; owned cases are left as is.
db.exec(
  "UPDATE cases SET status = 'recorded' WHERE urgency_group = 'C' AND status = 'pending' AND assigned_staff_id IS NULL"
);
seedInitialData();

module.exports = {
  db,
  DB_PATH,
  hashPassword,
  verifyPassword,
  getLocalDateString,
  addDaysToDateString,
  evaluateCaseUrgency,
  isCaseOverdue,
};
