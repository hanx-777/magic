import { createHash, randomBytes, randomUUID } from "crypto";
import type Database from "better-sqlite3";
import { getDb } from "@/lib/db";
import { hashPassword, validatePassword, verifyPassword } from "./password";

export type AccountRole = "teacher" | "student";

export interface AccountLogin {
  id: string;
  username: string;
  role: AccountRole;
  studentId: string | null;
  displayName: string;
  hasPassword: boolean;
}

interface LoginRow {
  id: string;
  username: string;
  password_hash: string | null;
  role: AccountRole;
  student_id: string | null;
  display_name: string | null;
}

interface SessionAccountRow {
  id: string;
  username: string;
  role: AccountRole;
  student_id: string | null;
  display_name: string | null;
}

export interface RegisterAccountInput {
  username: string;
  password: string;
  role: AccountRole;
  displayName?: string;
  inviteCode?: string;
}

export interface RegisteredAccount extends AccountLogin {
  id: string;
}

export interface RegistrationInvite {
  id: string;
  studentId: string;
  code: string;
  expiresAt: number;
}

export interface AuthSessionRecord {
  id: string;
  accountId: string;
  token: string;
  sub: string;
  role: AccountRole;
  name: string;
  createdAt: number;
  expiresAt: number;
  lastSeenAt: number;
}

const USERNAME_RE = /^[\p{L}\p{N}][\p{L}\p{N}_.-]{2,31}$/u;
const RESERVED_USERNAMES = new Set(["admin", "administrator", "root"]);
const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const SESSION_MAX_AGE_MS = 12 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_LOCK_MS = 15 * 60 * 1000;
const LOGIN_FAILURE_LIMIT = 5;

function normalizeUsername(username: string): string {
  return username.trim().toLowerCase();
}

function displayUsername(username: string): string {
  return username.trim();
}

function usernameKey(username: string): string {
  return username.trim().toLocaleLowerCase("en-US");
}

function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function validateUsername(username: unknown): asserts username is string {
  if (typeof username !== "string") throw new Error("用户名格式不正确");
  const normalized = usernameKey(username);
  if (!USERNAME_RE.test(normalized) || RESERVED_USERNAMES.has(normalized)) {
    throw new Error("用户名需为 3-32 位字母、数字或 ._-，且不能使用保留名称");
  }
}

function toAccount(row: LoginRow): AccountLogin {
  return {
    id: row.id,
    username: row.username,
    role: row.role,
    studentId: row.student_id,
    displayName: row.display_name ?? row.username,
    hasPassword: row.password_hash !== null,
  };
}

function accountById(id: string, db: Database.Database): RegisteredAccount {
  const row = db
    .prepare(
      `SELECT ua.id, ua.username, ua.password_hash, ua.role, ua.student_id,
              CASE WHEN ua.role = 'student' THEN s.display_name ELSE ua.username END AS display_name
         FROM user_accounts ua
         LEFT JOIN students s ON s.id = ua.student_id
        WHERE ua.id = ?`,
    )
    .get(id) as (LoginRow & { id: string }) | undefined;
  if (!row) throw new Error("账号创建失败");
  return toAccount(row);
}

/** Creates a new account or claims a passwordless legacy student account. */
export function registerAccount(
  input: RegisterAccountInput,
  db = getDb(),
): RegisteredAccount {
  validateUsername(input.username);
  validatePassword(input.password);
  if (input.role !== "student" && input.role !== "teacher") {
    throw new Error("账号角色不正确");
  }

  const username = displayUsername(input.username);
  const normalized = usernameKey(username);
  const displayName = input.displayName?.trim() || username;
  if (displayName.length > 80) throw new Error("显示名称不能超过 80 个字符");
  const now = Date.now();

  return db.transaction(() => {
    const existing = db
      .prepare(
        `SELECT id, role, password_hash, student_id, disabled_at
           FROM user_accounts
          WHERE username = ? COLLATE NOCASE`,
      )
      .get(normalized) as
      | {
          id: string;
          role: AccountRole;
          password_hash: string | null;
          student_id: string | null;
          disabled_at: number | null;
        }
      | undefined;

    if (existing) {
      if (
        input.role !== "student" ||
        existing.role !== "student" ||
        existing.password_hash !== null ||
        !existing.student_id
      ) {
        throw new Error("用户名已存在");
      }
      if (!input.inviteCode?.trim()) throw new Error("该旧学生账号需要一次性邀请码");
      const invite = db
        .prepare(
          `SELECT id FROM registration_invites
            WHERE student_id = ? AND code_hash = ?
              AND consumed_at IS NULL AND expires_at > ?`,
        )
        .get(existing.student_id, digest(input.inviteCode.trim()), now) as
        | { id: string }
        | undefined;
      if (!invite) throw new Error("邀请码无效或已过期");

      db.prepare(
        `UPDATE user_accounts
            SET password_hash = ?, updated_at = ?, disabled_at = NULL
          WHERE id = ?`,
      ).run(hashPassword(input.password), now, existing.id);
      db.prepare("UPDATE students SET display_name = ? WHERE id = ?").run(
        displayName,
        existing.student_id,
      );
      db.prepare(
        "UPDATE registration_invites SET consumed_at = ? WHERE id = ?",
      ).run(now, invite.id);
      return accountById(existing.id, db);
    }

    const id = randomUUID();
    let studentId: string | null = null;
    if (input.role === "student") {
      studentId = randomUUID();
      db.prepare(
        `INSERT INTO students
          (id, class_id, student_no, display_name, created_at)
         VALUES (?, 'self-registered', ?, ?, ?)`,
      ).run(studentId, username, displayName, now);
    }
    db.prepare(
      `INSERT INTO user_accounts
        (id, username, password_hash, role, student_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, username, hashPassword(input.password), input.role, studentId, now, now);
    return accountById(id, db);
  })();
}

/** Creates a one-time invite for a passwordless legacy student account. */
export function createRegistrationInvite(
  studentId: string,
  createdBy: string,
  db = getDb(),
): RegistrationInvite {
  const student = db
    .prepare("SELECT id FROM students WHERE id = ?")
    .get(studentId) as { id: string } | undefined;
  if (!student) throw new Error("学生不存在");
  const teacher = db
    .prepare("SELECT id FROM user_accounts WHERE id = ? AND role = 'teacher'")
    .get(createdBy) as { id: string } | undefined;
  if (!teacher) throw new Error("教师账号不存在");
  const account = db
    .prepare(
      "SELECT password_hash FROM user_accounts WHERE student_id = ? AND role = 'student'",
    )
    .get(studentId) as { password_hash: string | null } | undefined;
  if (!account) throw new Error("学生账号不存在");
  if (account.password_hash) throw new Error("该学生账号已经激活");

  const code = randomBytes(24).toString("base64url");
  const now = Date.now();
  const id = randomUUID();
  db.transaction(() => {
    db.prepare(
      `UPDATE registration_invites
          SET consumed_at = ?
        WHERE student_id = ? AND consumed_at IS NULL`,
    ).run(now, studentId);
    db.prepare(
      `INSERT INTO registration_invites
        (id, student_id, created_by, code_hash, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(id, studentId, createdBy, digest(code), now, now + INVITE_TTL_MS);
  })();
  return { id, studentId, code, expiresAt: now + INVITE_TTL_MS };
}

export function revokeRegistrationInvites(
  studentId: string,
  db = getDb(),
): void {
  db.prepare(
    "UPDATE registration_invites SET consumed_at = ? WHERE student_id = ? AND consumed_at IS NULL",
  ).run(Date.now(), studentId);
}

function sessionRow(tokenHash: string, db: Database.Database): AuthSessionRecord | null {
  const row = db
    .prepare(
      `SELECT s.id, s.account_id, ua.role, ua.student_id,
              CASE WHEN ua.role = 'student' THEN st.display_name ELSE ua.username END AS display_name,
              s.created_at, s.expires_at, s.last_seen_at
         FROM auth_sessions s
         JOIN user_accounts ua ON ua.id = s.account_id
         LEFT JOIN students st ON st.id = ua.student_id
        WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ?
          AND ua.disabled_at IS NULL
          AND (ua.role = 'teacher' OR st.disabled_at IS NULL)`,
    )
    .get(tokenHash, Date.now()) as
    | {
        id: string;
        account_id: string;
        role: AccountRole;
        student_id: string | null;
        display_name: string;
        created_at: number;
        expires_at: number;
        last_seen_at: number;
      }
    | undefined;
  if (!row) return null;
  db.prepare("UPDATE auth_sessions SET last_seen_at = ? WHERE id = ?").run(
    Date.now(),
    row.id,
  );
  return {
    id: row.id,
    accountId: row.account_id,
    token: "",
    sub: row.role === "student" ? row.student_id! : row.account_id,
    role: row.role,
    name: row.display_name,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    lastSeenAt: row.last_seen_at,
  };
}

/** Stores only a hash of the random cookie value. */
export function createAuthSession(
  accountId: string,
  remember: boolean,
  options: { userAgent?: string; ipAddress?: string } = {},
  db = getDb(),
): { token: string; expiresAt: number; id: string } {
  const account = db
    .prepare("SELECT id FROM user_accounts WHERE id = ? AND disabled_at IS NULL")
    .get(accountId) as { id: string } | undefined;
  if (!account) throw new Error("账号不存在或已停用");
  const token = randomBytes(32).toString("hex");
  const now = Date.now();
  const expiresAt = now + (remember ? SESSION_TTL_MS : SESSION_MAX_AGE_MS);
  const id = randomUUID();
  db.prepare(
    `INSERT INTO auth_sessions
      (id, account_id, token_hash, created_at, expires_at, last_seen_at, user_agent, ip_address)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    accountId,
    digest(token),
    now,
    expiresAt,
    now,
    options.userAgent?.slice(0, 512) ?? null,
    options.ipAddress?.slice(0, 128) ?? null,
  );
  return { token, expiresAt, id };
}

export function getAuthSession(token: string, db = getDb()): AuthSessionRecord | null {
  if (!/^[a-f0-9]{64}$/i.test(token)) return null;
  return sessionRow(digest(token), db);
}

export function revokeAuthSession(token: string, db = getDb()): void {
  if (!/^[a-f0-9]{64}$/i.test(token)) return;
  db.prepare(
    "UPDATE auth_sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL",
  ).run(Date.now(), digest(token));
}

export function revokeAllAuthSessions(accountId: string, db = getDb()): void {
  db.prepare(
    "UPDATE auth_sessions SET revoked_at = ? WHERE account_id = ? AND revoked_at IS NULL",
  ).run(Date.now(), accountId);
}

export function revokeStudentAuthSessions(
  studentId: string,
  db = getDb(),
): void {
  db.prepare(
    `UPDATE auth_sessions
        SET revoked_at = ?
      WHERE account_id IN (
        SELECT id FROM user_accounts WHERE student_id = ? AND role = 'student'
      )
        AND revoked_at IS NULL`,
  ).run(Date.now(), studentId);
}

function loginAttemptKey(username: string, ipAddress: string): string {
  return digest(`${usernameKey(username)}\u0000${ipAddress.trim().slice(0, 128)}`);
}

export function isLoginBlocked(
  username: string,
  ipAddress: string,
  db = getDb(),
): boolean {
  const row = db
    .prepare("SELECT locked_until FROM auth_login_attempts WHERE attempt_key = ?")
    .get(loginAttemptKey(username, ipAddress)) as { locked_until: number | null } | undefined;
  return Boolean(row?.locked_until && row.locked_until > Date.now());
}

export function recordLoginFailure(
  username: string,
  ipAddress: string,
  db = getDb(),
): void {
  const key = loginAttemptKey(username, ipAddress);
  const now = Date.now();
  const row = db
    .prepare("SELECT failure_count, first_failed_at FROM auth_login_attempts WHERE attempt_key = ?")
    .get(key) as { failure_count: number; first_failed_at: number } | undefined;
  if (!row || now - row.first_failed_at > LOGIN_WINDOW_MS) {
    db.prepare(
      `INSERT INTO auth_login_attempts
        (attempt_key, failure_count, first_failed_at, locked_until, updated_at)
       VALUES (?, 1, ?, NULL, ?) ON CONFLICT(attempt_key) DO UPDATE SET
        failure_count = 1, first_failed_at = excluded.first_failed_at,
        locked_until = NULL, updated_at = excluded.updated_at`,
    ).run(key, now, now);
    return;
  }
  const failureCount = row.failure_count + 1;
  db.prepare(
    `UPDATE auth_login_attempts
        SET failure_count = ?, locked_until = ?, updated_at = ?
      WHERE attempt_key = ?`,
  ).run(
    failureCount,
    failureCount >= LOGIN_FAILURE_LIMIT ? now + LOGIN_LOCK_MS : null,
    now,
    key,
  );
}

export function clearLoginFailures(
  username: string,
  ipAddress: string,
  db = getDb(),
): void {
  db.prepare("DELETE FROM auth_login_attempts WHERE attempt_key = ?").run(
    loginAttemptKey(username, ipAddress),
  );
}

/** Adds a passwordless student account without changing an existing password. */
export function ensureStudentAccount(
  db: Database.Database,
  studentId: string,
  studentNo: string,
): void {
  const username = displayUsername(studentNo);
  if (!username) throw new Error("学生学号不能为空");
  const now = Date.now();
  db.prepare(
    `INSERT OR IGNORE INTO user_accounts
      (id, username, password_hash, role, student_id, created_at, updated_at)
     VALUES (?, ?, NULL, 'student', ?, ?, ?)`,
  ).run(randomUUID(), username, studentId, now, now);
}

/** Ensures every preserved student row has a new-version binding record. */
export function ensureStudentAccountBindings(db = getDb()): void {
  const students = db
    .prepare("SELECT id, student_no FROM students")
    .all() as Array<{
    id: string;
    student_no: string;
  }>;
  for (const student of students)
    ensureStudentAccount(db, student.id, student.student_no);
}

export function findAccountForLogin(
  username: string,
  db = getDb(),
): AccountLogin | null {
  const normalized = normalizeUsername(username);
  if (!normalized) return null;
  const row = db
    .prepare(
      `SELECT ua.id, ua.username, ua.password_hash, ua.role, ua.student_id,
              CASE WHEN ua.role = 'student' THEN s.display_name ELSE ua.username END AS display_name
         FROM user_accounts ua
         LEFT JOIN students s ON s.id = ua.student_id
        WHERE ua.username = ? COLLATE NOCASE
          AND ua.disabled_at IS NULL
          AND (ua.role = 'teacher' OR (s.id IS NOT NULL AND s.disabled_at IS NULL))`,
    )
    .get(normalized) as LoginRow | undefined;
  return row ? toAccount(row) : null;
}

export function getPasswordHash(username: string, db = getDb()): string | null {
  const normalized = normalizeUsername(username);
  if (!normalized) return null;
  const row = db
    .prepare(
      `SELECT ua.password_hash
         FROM user_accounts ua
         LEFT JOIN students s ON s.id = ua.student_id
        WHERE ua.username = ? COLLATE NOCASE
          AND ua.disabled_at IS NULL
          AND (ua.role = 'teacher' OR (s.id IS NOT NULL AND s.disabled_at IS NULL))`,
    )
    .get(normalized) as { password_hash: string | null } | undefined;
  return row?.password_hash ?? null;
}

export function getAccountPasswordHash(
  accountId: string,
  db = getDb(),
): string | null {
  const row = db
    .prepare(
      "SELECT password_hash FROM user_accounts WHERE id = ? AND disabled_at IS NULL",
    )
    .get(accountId) as { password_hash: string | null } | undefined;
  return row?.password_hash ?? null;
}

export function setAccountPassword(
  accountId: string,
  password: string,
  db = getDb(),
): void {
  validatePassword(password);
  const result = db
    .prepare(
      `UPDATE user_accounts
          SET password_hash = ?, updated_at = ?
        WHERE id = ? AND disabled_at IS NULL`,
    )
    .run(hashPassword(password), Date.now(), accountId);
  if (result.changes !== 1) throw new Error("账号不存在或已停用");
  revokeAllAuthSessions(accountId, db);
}

export function markAccountLogin(id: string, db = getDb()): void {
  db.prepare(
    "UPDATE user_accounts SET last_login_at = ?, updated_at = ? WHERE id = ?",
  ).run(Date.now(), Date.now(), id);
}

export function setStudentPassword(
  studentId: string,
  password: string,
  db?: Database.Database,
): void;
export function setStudentPassword(
  db: Database.Database,
  studentId: string,
  password: string,
): void;
export function setStudentPassword(
  first: string | Database.Database,
  second: string,
  third?: string | Database.Database,
): void {
  const db =
    typeof first === "string"
      ? ((third as Database.Database | undefined) ?? getDb())
      : first;
  const studentId = typeof first === "string" ? first : second;
  const password = typeof first === "string" ? second : (third as string);
  validatePassword(password);
  const result = db
    .prepare(
      `UPDATE user_accounts
          SET password_hash = ?, updated_at = ?
        WHERE student_id = ? AND role = 'student'`,
    )
    .run(hashPassword(password), Date.now(), studentId);
  if (result.changes !== 1) throw new Error("学生账号不存在");
  const account = db
    .prepare("SELECT id FROM user_accounts WHERE student_id = ? AND role = 'student'")
    .get(studentId) as { id: string } | undefined;
  if (account) revokeAllAuthSessions(account.id, db);
}

export function getAccountForSession(
  sub: string,
  role: AccountRole,
  db = getDb(),
): SessionAccountRow | null {
  const row =
    role === "student"
      ? db
          .prepare(
            `SELECT ua.id, ua.username, ua.role, ua.student_id, s.display_name
             FROM user_accounts ua
             JOIN students s ON s.id = ua.student_id
            WHERE ua.student_id = ? AND ua.role = 'student'
              AND ua.disabled_at IS NULL AND s.disabled_at IS NULL`,
          )
          .get(sub)
      : db
          .prepare(
            `SELECT id, username, role, student_id, username AS display_name
             FROM user_accounts
            WHERE id = ? AND role = 'teacher' AND disabled_at IS NULL`,
          )
          .get(sub);
  return (row as SessionAccountRow | undefined) ?? null;
}

export function isSessionAccountActive(
  sub: string,
  role: AccountRole,
  db = getDb(),
): boolean {
  return getAccountForSession(sub, role, db) !== null;
}

export { hashPassword, verifyPassword };
