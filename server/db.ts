import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hashPassword, setLiveUserResolver, verifyPassword } from './auth.js';
import {
  autoCheckoutGraceMs,
  computeCheckoutDeadline,
  isValidIsoDate,
  isValidTimeZone,
  localDateInZone,
  normalizeZonedDateTime,
  parseCheckoutTime,
  zonedWallTimeToInstant,
} from './time.js';
import type {
  AmenityItem,
  AnalyticsSummary,
  AuditLogEntry,
  DeviceRecord,
  DisplaySchedule,
  DisplayTemplate,
  Guest,
  GuestGuideItem,
  HouseRuleItem,
  MediaAsset,
  Property,
  Reservation,
  ReservationStatus,
  ResolvedScreenMode,
  Room,
  ScreenMode,
  ScreenOverrideRecord,
  ServiceRequest,
  ServiceRequestStatus,
  ServiceRequestType,
  SpecialOccasionRecord,
  Stay,
  User,
  UserRole,
  WifiSecurity,
} from './types.js';

const DATA_DIR = path.resolve(process.cwd(), 'data');
export const UPLOADS_DIR = process.env.UPLOADS_DIR
  ? path.resolve(process.env.UPLOADS_DIR)
  : path.join(DATA_DIR, 'uploads');

const MIGRATIONS_DIR = path.resolve(process.cwd(), 'db', 'migrations');

let dbInstance: DatabaseSync | null = null;
let currentDbPath: string | null = null;

export class ConflictError extends Error {
  statusCode = 409;
  constructor(message: string) {
    super(message);
    this.name = 'ConflictError';
  }
}

/** Invalid client input (HTTP 400). */
export class ValidationError extends Error {
  statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

/** Referenced record does not exist (HTTP 404). */
export class NotFoundError extends Error {
  statusCode = 404;
  constructor(message: string) {
    super(message);
    this.name = 'NotFoundError';
  }
}

const WIFI_SECURITY_VALUES = new Set(['WPA', 'WPA3', 'WEP', 'nopass']);
export const RESOLVED_MODES: readonly ResolvedScreenMode[] = [
  'welcome',
  'occasion',
  'checkout',
  'vacant',
  'maintenance',
];

/** Validate stay/reservation dates and checkout time (AUD-011, plan item 10). */
export function assertValidStayDates(checkIn: unknown, checkOut: unknown, checkoutTime?: unknown): void {
  if (!isValidIsoDate(checkIn) || !isValidIsoDate(checkOut)) {
    throw new ValidationError('Check-in and checkout dates must be valid YYYY-MM-DD dates');
  }
  if (checkOut <= checkIn) {
    throw new ValidationError('Checkout date must be after check-in date');
  }
  if (checkoutTime !== undefined && checkoutTime !== null && checkoutTime !== '' &&
      parseCheckoutTime(String(checkoutTime)) === null) {
    throw new ValidationError('Checkout time must look like "11:00 AM" or "23:15"');
  }
}

export function effectiveWifiSecurity(
  security: string | undefined,
  password: string | undefined
): 'WPA' | 'WPA3' | 'WEP' | 'nopass' {
  if (security && WIFI_SECURITY_VALUES.has(security)) return security as 'WPA' | 'WPA3' | 'WEP' | 'nopass';
  return password ? 'WPA' : 'nopass';
}

function getDbPath(): string {
  return process.env.DB_PATH ? path.resolve(process.env.DB_PATH) : path.join(DATA_DIR, 'hotel-tv.db');
}

function ensureDirs(dbPath: string) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

export function resetDbConnection(): void {
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      // ignore
    }
    dbInstance = null;
    currentDbPath = null;
  }
}

function runMigrations(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);

  if (!fs.existsSync(MIGRATIONS_DIR)) return;
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const appliedRows = db
    .prepare('SELECT version FROM schema_migrations')
    .all() as Array<{ version: string }>;
  const applied = new Set(appliedRows.map((r) => r.version));

  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf-8');
    // Each migration is atomic: a failure rolls back and aborts the boot instead of
    // leaving a half-applied schema behind.
    db.exec('BEGIN');
    try {
      db.exec(sql);
      db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
        file,
        new Date().toISOString()
      );
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw new Error(`Migration ${file} failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

export function getDb(): DatabaseSync {
  const targetPath = getDbPath();
  if (dbInstance && currentDbPath === targetPath) return dbInstance;
  if (dbInstance) resetDbConnection();

  ensureDirs(targetPath);
  const db = new DatabaseSync(targetPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  runMigrations(db);
  dbInstance = db;
  currentDbPath = targetPath;

  // Seed system roles (required in all environments)
  const roleCount = db.prepare('SELECT COUNT(*) as c FROM roles').get() as { c: number };
  if (roleCount.c === 0) {
    const insertRole = db.prepare(
      'INSERT OR IGNORE INTO roles (id, name, permissions_json) VALUES (?, ?, ?)'
    );
    insertRole.run('role-super-admin', 'super_admin', JSON.stringify(['*']));
    insertRole.run(
      'role-manager',
      'manager',
      JSON.stringify(['property:*', 'room:*', 'guest:*', 'reservation:*', 'device:*', 'staff:*'])
    );
    insertRole.run(
      'role-receptionist',
      'receptionist',
      JSON.stringify(['guest:*', 'reservation:*', 'request:*', 'device:wake'])
    );
  }

  // Bootstrap initial super admin only if zero users exist (never seeds guest/property fixtures!)
  bootstrapSuperAdmin(db);
  if (isProduction()) {
    deactivateKnownDefaultPasswordAccounts(db);
  }

  return db;
}

export function isProduction(): boolean {
  return process.env.NODE_ENV === 'production';
}

/** Passwords that have appeared in this repository, its docs or common defaults. Never valid in production. */
export const KNOWN_WEAK_PASSWORDS = [
  'admin123',
  'ChangeMeNow123!',
  'desk123',
  'manager123',
  'password',
  'password123',
  'changeme',
  'change-me',
  '12345678',
  'sweetandsour',
];

export function validateAdminPassword(password: string, production = isProduction()): string | null {
  if (!password) return 'password is empty';
  const lower = password.toLowerCase();
  if (KNOWN_WEAK_PASSWORDS.some((w) => w.toLowerCase() === lower)) {
    return 'password is a known default/weak value';
  }
  if (production && password.length < 12) return 'password must be at least 12 characters in production';
  return null;
}

function bootstrapSuperAdmin(db: DatabaseSync): void {
  const userCount = db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number };
  if (userCount.c > 0) return;

  const adminEmail = (process.env.DEFAULT_ADMIN_EMAIL || 'admin@smarthoteltv.com').trim();
  const configured = process.env.DEFAULT_ADMIN_PASSWORD || '';
  let adminPassword: string;
  if (configured) {
    const problem = validateAdminPassword(configured);
    if (problem) {
      if (isProduction()) {
        throw new Error(
          `Refusing to bootstrap the super admin: DEFAULT_ADMIN_PASSWORD ${problem}. Set a strong unique value.`
        );
      }
      console.warn(`[bootstrap] WARNING: DEFAULT_ADMIN_PASSWORD ${problem} (accepted outside production only).`);
    }
    adminPassword = configured;
  } else {
    adminPassword = crypto.randomBytes(12).toString('base64url');
    console.warn(
      [
        '',
        '================================================================',
        ' Initial super admin created (DEFAULT_ADMIN_PASSWORD not set).',
        `   email:    ${adminEmail}`,
        `   password: ${adminPassword}`,
        ' This one-time password is printed only now. Sign in and change it,',
        ' or reset it with: npm run admin:reset-password -- <email>',
        '================================================================',
        '',
      ].join('\n')
    );
  }

  db.prepare(
    `INSERT INTO users (id, email, name, role, role_id, property_id, password_hash, is_active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`
  ).run(
    'usr-admin',
    adminEmail,
    'Platform Super Admin',
    'super_admin',
    'role-super-admin',
    null,
    hashPassword(adminPassword),
    new Date().toISOString()
  );
}

/** Production safety net (AUD-023): disable any account still using a published default password. */
function deactivateKnownDefaultPasswordAccounts(db: DatabaseSync): void {
  const rows = db
    .prepare('SELECT id, email, password_hash FROM users WHERE is_active = 1')
    .all() as Array<{ id: string; email: string; password_hash: string }>;
  for (const row of rows) {
    const weak = KNOWN_WEAK_PASSWORDS.some((pw) => verifyPassword(pw, row.password_hash));
    if (!weak) continue;
    db.prepare('UPDATE users SET is_active = 0 WHERE id = ?').run(row.id);
    console.warn(
      `[security] Deactivated ${row.email}: it uses a published default password. Reset it with npm run admin:reset-password -- ${row.email}`
    );
    try {
      db.prepare(
        'INSERT INTO audit_logs (timestamp, actor, action, details) VALUES (?, ?, ?, ?)'
      ).run(new Date().toISOString(), 'system', 'DEACTIVATE_DEFAULT_PASSWORD', `Deactivated ${row.email}`);
    } catch {
      // audit table shape differences must never block boot
    }
  }
}

/** Set a new password for a user and re-activate the account (used by the reset CLI). */
export function setUserPassword(email: string, newPassword: string): boolean {
  const problem = validateAdminPassword(newPassword, true);
  if (problem) throw new Error(`New password rejected: ${problem}`);
  const db = getDb();
  const res = db
    .prepare('UPDATE users SET password_hash = ?, is_active = 1 WHERE lower(email) = lower(?)')
    .run(hashPassword(newPassword), email);
  return Number(res.changes) > 0;
}

export function generateGuestToken(): string {
  return crypto.randomBytes(24).toString('base64url');
}

export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

// ---------- USERS & RBAC ----------

export function findUserByEmail(email: string): (User & { passwordHash: string }) | null {
  const db = getDb();
  const row = db
    .prepare(
      'SELECT id, email, name, role, property_id, password_hash, created_at FROM users WHERE lower(email) = lower(?) AND is_active = 1'
    )
    .get(email) as
    | {
        id: string;
        email: string;
        name: string;
        role: UserRole;
        property_id: string | null;
        password_hash: string;
        created_at: string;
      }
    | undefined;
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    propertyId: row.property_id,
    passwordHash: row.password_hash,
    createdAt: row.created_at,
  };
}

// Token checks consult the live account (deactivated staff lose access immediately).
setLiveUserResolver((userId) => {
  const row = getDb().prepare('SELECT role, property_id, is_active FROM users WHERE id = ?').get(userId) as
    | { role: UserRole; property_id: string | null; is_active: number }
    | undefined;
  return row ? { role: row.role, propertyId: row.property_id, isActive: Number(row.is_active) === 1 } : null;
});

export function getUserById(userId: string): User | null {
  const db = getDb();
  const row = db
    .prepare('SELECT id, email, name, role, property_id, created_at FROM users WHERE id = ?')
    .get(userId) as
    | {
        id: string;
        email: string;
        name: string;
        role: UserRole;
        property_id: string | null;
        created_at: string;
      }
    | undefined;
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    propertyId: row.property_id,
    createdAt: row.created_at,
  };
}

export function listUsers(propertyId?: string | null): User[] {
  const db = getDb();
  const rows = propertyId
    ? (db
        .prepare(
          'SELECT id, email, name, role, property_id, created_at FROM users WHERE property_id = ? ORDER BY created_at'
        )
        .all(propertyId) as Array<{
        id: string;
        email: string;
        name: string;
        role: UserRole;
        property_id: string | null;
        created_at: string;
      }>)
    : (db
        .prepare('SELECT id, email, name, role, property_id, created_at FROM users ORDER BY created_at')
        .all() as Array<{
        id: string;
        email: string;
        name: string;
        role: UserRole;
        property_id: string | null;
        created_at: string;
      }>);

  return rows.map((r) => ({
    id: r.id,
    email: r.email,
    name: r.name,
    role: r.role,
    propertyId: r.property_id,
    createdAt: r.created_at,
  }));
}

export function createUser(input: {
  email: string;
  name: string;
  password: string;
  role: UserRole;
  propertyId: string | null;
}): User {
  const db = getDb();
  if (findUserByEmail(input.email)) {
    throw new Error('A user with this email already exists');
  }
  const roleId =
    input.role === 'super_admin'
      ? 'role-super-admin'
      : input.role === 'manager'
        ? 'role-manager'
        : 'role-receptionist';
  const user: User = {
    id: `usr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    email: input.email.trim().toLowerCase(),
    name: input.name.trim(),
    role: input.role,
    propertyId: input.role === 'super_admin' ? null : input.propertyId,
    createdAt: new Date().toISOString(),
  };
  db.prepare(
    `INSERT INTO users (id, email, name, role, role_id, property_id, password_hash, is_active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`
  ).run(
    user.id,
    user.email,
    user.name,
    user.role,
    roleId,
    user.propertyId,
    hashPassword(input.password),
    user.createdAt
  );
  if (user.propertyId) {
    db.prepare(
      `INSERT OR IGNORE INTO property_memberships (id, user_id, property_id, role_id, created_at)
       VALUES (?, ?, ?, ?, ?)`
    ).run(`pm-${Date.now().toString(36)}`, user.id, user.propertyId, roleId, user.createdAt);
  }
  return user;
}

export function deleteUser(userId: string): boolean {
  const db = getDb();
  const res = db.prepare('DELETE FROM users WHERE id = ?').run(userId);
  return Number(res.changes) > 0;
}

// ---------- AUDIT LOGS (PROPERTY-SCOPED) ----------

export function logAudit(input: {
  actor: string;
  action: string;
  roomId?: string | null;
  propertyId?: string | null;
  details?: string | null;
}): void {
  const db = getDb();
  db.prepare(
    'INSERT INTO audit_logs (timestamp, actor, action, room_id, property_id, details) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(
    new Date().toISOString(),
    input.actor,
    input.action,
    input.roomId ?? null,
    input.propertyId ?? null,
    input.details ?? null
  );
}

export function getRecentAuditLogs(limit = 40, propertyId?: string | null): AuditLogEntry[] {
  const db = getDb();
  const rows = propertyId
    ? (db
        .prepare(
          'SELECT id, timestamp, actor, action, room_id, property_id, details FROM audit_logs WHERE property_id = ? ORDER BY id DESC LIMIT ?'
        )
        .all(propertyId, limit) as Array<{
        id: number;
        timestamp: string;
        actor: string;
        action: string;
        room_id: string | null;
        property_id: string | null;
        details: string | null;
      }>)
    : (db
        .prepare(
          'SELECT id, timestamp, actor, action, room_id, property_id, details FROM audit_logs ORDER BY id DESC LIMIT ?'
        )
        .all(limit) as Array<{
        id: number;
        timestamp: string;
        actor: string;
        action: string;
        room_id: string | null;
        property_id: string | null;
        details: string | null;
      }>);

  return rows.map((r) => ({
    id: r.id,
    timestamp: r.timestamp,
    actor: r.actor,
    action: r.action,
    roomId: r.room_id,
    propertyId: r.property_id,
    details: r.details,
  }));
}

// ---------- PROPERTIES & ROOMS ----------

// ---------- PROPERTIES (normalized, REQ-032) ----------
// Settings are columns of `properties`; lists live in amenities, house_rules,
// guest_guide_content, checkout_checklist_items and wifi_configurations (room_id NULL).

type Row = Record<string, string | number | null>;

function rowToProperty(r: Row): Property {
  const db = getDb();
  const id = String(r.id);
  const wifi = db
    .prepare('SELECT ssid, password, security_type, hidden FROM wifi_configurations WHERE property_id = ? AND room_id IS NULL')
    .get(id) as Row | undefined;
  const amenities = db
    .prepare('SELECT id, icon, title, subtitle FROM amenities WHERE property_id = ? ORDER BY sort_order, rowid')
    .all(id) as Row[];
  const houseRules = db
    .prepare('SELECT id, icon, label FROM house_rules WHERE property_id = ? ORDER BY sort_order, rowid')
    .all(id) as Row[];
  const guide = db
    .prepare(
      'SELECT id, category, title, description, highlight FROM guest_guide_content WHERE property_id = ? ORDER BY sort_order, rowid'
    )
    .all(id) as Row[];
  const checklist = db
    .prepare('SELECT label FROM checkout_checklist_items WHERE property_id = ? ORDER BY sort_order, rowid')
    .all(id) as Row[];
  // Child ids are stored as "<propertyId>-<itemId>" so they are unique across properties.
  const localId = (childId: unknown) => {
    const v = String(childId);
    return v.startsWith(`${id}-`) ? v.slice(id.length + 1) : v;
  };
  return {
    id,
    name: String(r.name ?? ''),
    subtitle: String(r.subtitle ?? ''),
    locationLabel: String(r.location_label ?? ''),
    type: r.type === 'hotel' ? 'hotel' : 'shortlet',
    logoText: String(r.logo_text ?? ''),
    ...(r.logo_url ? { logoUrl: String(r.logo_url) } : {}),
    ...(r.archived_at ? { archivedAt: String(r.archived_at), archivedBy: String(r.archived_by ?? '') } : {}),
    latitude: Number(r.latitude ?? 0),
    longitude: Number(r.longitude ?? 0),
    timezone: String(r.timezone ?? 'Africa/Lagos'),
    defaultCheckoutTime: String(r.default_checkout_time ?? '11:00 AM'),
    wifiSsid: wifi ? String(wifi.ssid ?? '') : '',
    wifiPassword: wifi ? String(wifi.password ?? '') : '',
    wifiSecurity: (wifi ? String(wifi.security_type) : 'nopass') as WifiSecurity,
    wifiHidden: wifi ? Number(wifi.hidden) === 1 : false,
    guideInactivitySeconds: Number(r.guide_inactivity_seconds ?? 120),
    whatsappContact: String(r.whatsapp_contact ?? ''),
    accentColor: String(r.accent_color ?? '#9f1239'),
    defaultWelcomeImage: String(r.default_welcome_image ?? ''),
    defaultCheckoutImage: String(r.default_checkout_image ?? ''),
    defaultWelcomeNote: String(r.default_welcome_note ?? ''),
    checkoutChecklist: checklist.map((c) => String(c.label)),
    farewellMessage: String(r.farewell_message ?? ''),
    amenities: amenities.map((a) => ({
      id: localId(a.id),
      icon: String(a.icon) as AmenityItem['icon'],
      title: String(a.title ?? ''),
      subtitle: String(a.subtitle ?? ''),
    })),
    houseRules: houseRules.map((h) => ({
      id: localId(h.id),
      icon: String(h.icon) as HouseRuleItem['icon'],
      label: String(h.label ?? ''),
    })),
    quietHours: String(r.quiet_hours ?? ''),
    guestGuide: guide.map((g) => ({
      id: localId(g.id),
      category: String(g.category) as GuestGuideItem['category'],
      title: String(g.title ?? ''),
      description: String(g.description ?? ''),
      ...(g.highlight ? { highlight: String(g.highlight) } : {}),
    })),
  };
}

export function listProperties(): Property[] {
  const rows = getDb().prepare('SELECT * FROM properties ORDER BY rowid').all() as Row[];
  return rows.map(rowToProperty);
}

export function getPropertyById(propertyId: string): Property | null {
  const row = getDb().prepare('SELECT * FROM properties WHERE id = ?').get(propertyId) as Row | undefined;
  return row ? rowToProperty(row) : null;
}

const PROPERTY_COLUMNS: Array<[column: string, value: (p: Property) => string | number | null]> = [
  ['name', (p) => p.name],
  ['subtitle', (p) => p.subtitle ?? ''],
  ['location_label', (p) => p.locationLabel ?? ''],
  ['type', (p) => (p.type === 'hotel' ? 'hotel' : 'shortlet')],
  ['logo_text', (p) => p.logoText ?? ''],
  ['logo_url', (p) => p.logoUrl || null],
  ['latitude', (p) => Number(p.latitude) || 0],
  ['longitude', (p) => Number(p.longitude) || 0],
  ['timezone', (p) => p.timezone],
  ['default_checkout_time', (p) => p.defaultCheckoutTime],
  ['whatsapp_contact', (p) => p.whatsappContact ?? ''],
  ['accent_color', (p) => p.accentColor ?? '#9f1239'],
  ['default_welcome_image', (p) => p.defaultWelcomeImage ?? ''],
  ['default_checkout_image', (p) => p.defaultCheckoutImage ?? ''],
  ['default_welcome_note', (p) => p.defaultWelcomeNote ?? ''],
  ['farewell_message', (p) => p.farewellMessage ?? ''],
  ['quiet_hours', (p) => p.quietHours ?? ''],
  ['guide_inactivity_seconds', (p) => Number(p.guideInactivitySeconds ?? 120)],
];

function syncNormalizedPropertyTables(property: Property) {
  const db = getDb();
  db.prepare('DELETE FROM amenities WHERE property_id = ?').run(property.id);
  const insAm = db.prepare(
    'INSERT INTO amenities (id, property_id, icon, title, subtitle, sort_order) VALUES (?, ?, ?, ?, ?, ?)'
  );
  (property.amenities || []).forEach((a, i) =>
    insAm.run(`${property.id}-${a.id || `am-${i}`}`, property.id, a.icon, a.title ?? '', a.subtitle ?? '', i)
  );

  db.prepare('DELETE FROM house_rules WHERE property_id = ?').run(property.id);
  const insHr = db.prepare('INSERT INTO house_rules (id, property_id, icon, label, sort_order) VALUES (?, ?, ?, ?, ?)');
  (property.houseRules || []).forEach((h, i) =>
    insHr.run(`${property.id}-${h.id || `hr-${i}`}`, property.id, h.icon, h.label ?? '', i)
  );

  db.prepare('DELETE FROM guest_guide_content WHERE property_id = ?').run(property.id);
  const insGg = db.prepare(
    'INSERT INTO guest_guide_content (id, property_id, category, title, description, highlight, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  (property.guestGuide || []).forEach((g, i) =>
    insGg.run(`${property.id}-${g.id || `gg-${i}`}`, property.id, g.category, g.title ?? '', g.description ?? '', g.highlight ?? null, i)
  );

  db.prepare('DELETE FROM checkout_checklist_items WHERE property_id = ?').run(property.id);
  const insCl = db.prepare('INSERT INTO checkout_checklist_items (id, property_id, label, sort_order) VALUES (?, ?, ?, ?)');
  (property.checkoutChecklist || []).forEach((label, i) => insCl.run(`${property.id}-cl-${i}`, property.id, String(label), i));

  db.prepare('DELETE FROM wifi_configurations WHERE property_id = ? AND room_id IS NULL').run(property.id);
  db.prepare(
    'INSERT INTO wifi_configurations (id, property_id, room_id, ssid, password, security_type, hidden, updated_at) VALUES (?, ?, NULL, ?, ?, ?, ?, ?)'
  ).run(
    `wifi-${property.id}`,
    property.id,
    property.wifiSsid ?? '',
    property.wifiPassword ?? '',
    effectiveWifiSecurity(property.wifiSecurity, property.wifiPassword),
    property.wifiHidden ? 1 : 0,
    new Date().toISOString()
  );
}

function inTransaction<T>(fn: () => T): T {
  const db = getDb();
  if (db.isTransaction) return fn();
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function insertPropertyRecord(property: Property): Property {
  return inTransaction(() => {
    const cols = PROPERTY_COLUMNS.map(([c]) => c);
    getDb()
      .prepare(
        `INSERT INTO properties (id, slug, updated_at, ${cols.join(', ')}) VALUES (?, ?, ?, ${cols.map(() => '?').join(', ')})`
      )
      .run(property.id, property.id, new Date().toISOString(), ...PROPERTY_COLUMNS.map(([, v]) => v(property)));
    syncNormalizedPropertyTables(property);
    return getPropertyById(property.id)!;
  });
}

/** Validate the settings a property patch may change; throws ValidationError. */
export function validatePropertyPatch(patch: Partial<Property>): void {
  if (patch.timezone !== undefined && !isValidTimeZone(patch.timezone)) {
    throw new ValidationError(`Unknown timezone "${String(patch.timezone)}"`);
  }
  if (patch.defaultCheckoutTime !== undefined && parseCheckoutTime(patch.defaultCheckoutTime) === null) {
    throw new ValidationError('Default checkout time must look like "11:00 AM" or "23:15"');
  }
  if (patch.wifiSecurity !== undefined && !WIFI_SECURITY_VALUES.has(String(patch.wifiSecurity))) {
    throw new ValidationError('Wi-Fi security must be one of WPA, WPA3, WEP, nopass');
  }
  if (patch.wifiHidden !== undefined && typeof patch.wifiHidden !== 'boolean') {
    throw new ValidationError('wifiHidden must be a boolean');
  }
  if (patch.guideInactivitySeconds !== undefined) {
    const n = Number(patch.guideInactivitySeconds);
    if (!Number.isInteger(n) || n < 15 || n > 600) {
      throw new ValidationError('Guest-guide inactivity timeout must be a whole number of seconds between 15 and 600');
    }
  }
  for (const key of ['latitude', 'longitude'] as const) {
    if (patch[key] !== undefined && !Number.isFinite(Number(patch[key]))) {
      throw new ValidationError(`${key} must be a number`);
    }
  }
}

export function updateProperty(propertyId: string, patch: Partial<Property>): Property | null {
  const current = getPropertyById(propertyId);
  if (!current) return null;
  assertPropertyActive(propertyId);
  validatePropertyPatch(patch);
  const { id: _ignored, ...safePatch } = patch;
  const updated: Property = { ...current, ...safePatch, id: propertyId };
  if (patch.guideInactivitySeconds !== undefined) updated.guideInactivitySeconds = Number(patch.guideInactivitySeconds);
  return inTransaction(() => {
    getDb()
      .prepare(`UPDATE properties SET updated_at = ?, ${PROPERTY_COLUMNS.map(([c]) => `${c} = ?`).join(', ')} WHERE id = ?`)
      .run(new Date().toISOString(), ...PROPERTY_COLUMNS.map(([, v]) => v(updated)), propertyId);
    syncNormalizedPropertyTables(updated);
    return getPropertyById(propertyId)!;
  });
}

// ---------- PROPERTY LIFECYCLE (REQ-023) ----------

export function isPropertyArchived(propertyId: string): boolean {
  const row = getDb().prepare('SELECT archived_at FROM properties WHERE id = ?').get(propertyId) as Row | undefined;
  return Boolean(row?.archived_at);
}

/** Archived properties are read-only; throws ConflictError for any write. */
export function assertPropertyActive(propertyId: string): void {
  if (isPropertyArchived(propertyId)) {
    throw new ConflictError('This property is archived and read-only. Restore it first.');
  }
}

function openPropertyActivity(propertyId: string): { openReservations: number; residentRooms: number } {
  const db = getDb();
  const open = db
    .prepare(`SELECT COUNT(*) AS c FROM reservations WHERE property_id = ? AND status IN ('created', 'checked_in')`)
    .get(propertyId) as { c: number };
  const resident = listRooms(propertyId).filter((r) => r.stay && r.stay.status === 'active').length;
  return { openReservations: Number(open.c), residentRooms: resident };
}

/**
 * Archive a property: refused while any guest is in residence or any reservation is open.
 * Revokes every TV in the property (they return to pairing) and blocks further writes.
 */
export function archiveProperty(propertyId: string, actor = 'system'): { property: Property; roomIds: string[] } | null {
  const property = getPropertyById(propertyId);
  if (!property) return null;
  if (property.archivedAt) throw new ConflictError('Property is already archived');
  const { openReservations, residentRooms } = openPropertyActivity(propertyId);
  if (residentRooms > 0 || openReservations > 0) {
    throw new ConflictError(
      `Property has ${residentRooms} occupied room(s) and ${openReservations} open reservation(s). Check out or cancel them first.`
    );
  }
  const roomIds = listRooms(propertyId).map((r) => r.id);
  const now = new Date().toISOString();
  inTransaction(() => {
    const db = getDb();
    db.prepare('UPDATE properties SET archived_at = ?, archived_by = ?, updated_at = ? WHERE id = ?').run(now, actor, now, propertyId);
    db.prepare(`UPDATE devices SET status = 'revoked' WHERE property_id = ?`).run(propertyId);
    db.prepare(
      `UPDATE device_sessions SET revoked_at = ? WHERE revoked_at IS NULL AND room_id IN (SELECT id FROM rooms WHERE property_id = ?)`
    ).run(now, propertyId);
    db.prepare(`DELETE FROM screen_overrides WHERE room_id IN (SELECT id FROM rooms WHERE property_id = ?)`).run(propertyId);
  });
  logAudit({ actor, action: 'ARCHIVE_PROPERTY', propertyId, details: `Archived ${property.name}; ${roomIds.length} room display(s) revoked` });
  return { property: getPropertyById(propertyId)!, roomIds };
}

export function restoreProperty(propertyId: string, actor = 'system'): Property | null {
  const property = getPropertyById(propertyId);
  if (!property) return null;
  if (!property.archivedAt) throw new ConflictError('Property is not archived');
  getDb()
    .prepare('UPDATE properties SET archived_at = NULL, archived_by = NULL, updated_at = ? WHERE id = ?')
    .run(new Date().toISOString(), propertyId);
  logAudit({ actor, action: 'RESTORE_PROPERTY', propertyId, details: `Restored ${property.name}; displays must be paired again` });
  return getPropertyById(propertyId);
}

/**
 * Permanently delete an archived property and everything that belongs to it: rooms,
 * devices, guests (PII), reservations, media files, schedules, templates, secrets,
 * service requests and analytics. Staff accounts scoped to it are deactivated.
 * Audit log entries are kept (retention policy: AUD-042 / DEC-014).
 */
export function deletePropertyPermanently(
  propertyId: string,
  confirmName: string,
  actor = 'system'
): { property: Property; roomIds: string[]; deactivatedUsers: number } | null {
  const property = getPropertyById(propertyId);
  if (!property) return null;
  if (!property.archivedAt) throw new ConflictError('Archive the property before deleting it permanently');
  if (String(confirmName ?? '').trim() !== property.name.trim()) {
    throw new ValidationError('Type the property name exactly to confirm permanent deletion');
  }
  const db = getDb();
  const roomIds = listRooms(propertyId).map((r) => r.id);
  const assets = db
    .prepare(
      `SELECT id FROM media_assets WHERE property_id = ? OR room_id IN (SELECT id FROM rooms WHERE property_id = ?)`
    )
    .all(propertyId, propertyId) as Array<{ id: string }>;
  for (const a of assets) deleteMediaAssetFile(a.id);
  let deactivatedUsers = 0;
  inTransaction(() => {
    db.prepare(
      `DELETE FROM media_assets WHERE property_id = ? OR room_id IN (SELECT id FROM rooms WHERE property_id = ?)`
    ).run(propertyId, propertyId);
    db.prepare('DELETE FROM service_requests WHERE property_id = ?').run(propertyId);
    db.prepare('DELETE FROM analytics_events WHERE property_id = ?').run(propertyId);
    deactivatedUsers = Number(
      db.prepare(`UPDATE users SET is_active = 0 WHERE property_id = ? AND role != 'super_admin'`).run(propertyId).changes
    );
    db.prepare('DELETE FROM properties WHERE id = ?').run(propertyId);
  });
  logAudit({
    actor,
    action: 'DELETE_PROPERTY',
    propertyId,
    details: `Permanently deleted ${property.name}: ${roomIds.length} room(s), ${assets.length} media file(s); ${deactivatedUsers} staff account(s) deactivated`,
  });
  return { property, roomIds, deactivatedUsers };
}

export function addProperty(input: {
  name: string;
  subtitle?: string;
  locationLabel?: string;
  type: 'hotel' | 'shortlet';
  wifiSsid?: string;
  wifiPassword?: string;
  whatsappContact?: string;
}): Property {
  const id = `prop-${input.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36).slice(-3)}`;

  const property: Property = {
    id,
    name: input.name,
    subtitle: input.subtitle || (input.type === 'hotel' ? 'LUXURY SUITE' : 'SERVICED APARTMENT'),
    locationLabel: input.locationLabel || 'Plateau State',
    type: input.type,
    logoText:
      input.name
        .split(/\s+/)
        .slice(0, 2)
        .map((w) => w[0]?.toUpperCase() || '')
        .join('') || 'HT',
    latitude: 9.8965,
    longitude: 8.8583,
    timezone: 'Africa/Lagos',
    defaultCheckoutTime: '11:00 AM',
    wifiSsid: input.wifiSsid || 'Guest_WiFi',
    wifiPassword: input.wifiPassword || '',
    wifiSecurity: input.wifiPassword ? 'WPA' : 'nopass',
    wifiHidden: false,
    guideInactivitySeconds: 120,
    whatsappContact: input.whatsappContact || '',
    accentColor: input.type === 'hotel' ? '#1e3a5f' : '#9f1239',
    defaultWelcomeImage:
      '/backgrounds/welcome-suite.svg',
    defaultCheckoutImage:
      '/backgrounds/checkout-morning.svg',
    defaultWelcomeNote:
      'Your comfort is our priority. Please use the Do Not Disturb switch by the door whenever you need uninterrupted privacy.',
    checkoutChecklist: [
      'Check the wardrobe and safe for personal belongings',
      'Return room key card at reception upon departure',
    ],
    farewellMessage: 'Thank you for staying with us. We wish you safe travels.',
    quietHours: '22:00–07:00',
    amenities: [
      { id: 'am-1', icon: 'wifi', title: 'Wi-Fi', subtitle: 'Fast & free' },
      { id: 'am-2', icon: 'tv', title: 'Smart TV', subtitle: 'Apps & streaming' },
      { id: 'am-3', icon: 'concierge', title: 'Concierge', subtitle: '24/7 Support' },
    ],
    houseRules: [
      { id: 'hr-1', icon: 'no-smoking', label: 'No smoking' },
      { id: 'hr-2', icon: 'no-pets', label: 'No pets' },
      { id: 'hr-3', icon: 'quiet', label: 'Keep it quiet at night' },
    ],
    guestGuide: [
      {
        id: 'gg-1',
        category: 'room',
        title: 'Do Not Disturb & Housekeeping',
        description: 'Use the DND switch beside the door for uninterrupted privacy.',
        highlight: 'By main door',
      },
    ],
  };

  return insertPropertyRecord(property);
}

// ---------- ROOMS (normalized, REQ-032) ----------
// Room settings are columns. The live stay is derived from the room's single checked_in
// reservation (unique index), its guest and its active special_occasions row; device
// info comes from the devices table. Nothing about a stay is stored on the room.

const OCCASION_OFF: Stay['occasion'] = { enabled: false, type: 'birthday', headline: '', message: '' };

function deriveStay(roomId: string): Stay | null {
  const db = getDb();
  const r = db
    .prepare(
      `SELECT r.*, g.first_name FROM reservations r JOIN guests g ON g.id = r.guest_id
       WHERE r.room_id = ? AND r.status = 'checked_in' LIMIT 1`
    )
    .get(roomId) as Row | undefined;
  if (!r) return null;
  const o = db
    .prepare(
      `SELECT o.*, CASE WHEN m.id IS NOT NULL AND m.deleted_at IS NULL THEN m.id END AS live_photo
       FROM special_occasions o LEFT JOIN media_assets m ON m.id = o.photo_asset_id
       WHERE o.reservation_id = ? AND o.is_active = 1 ORDER BY o.created_at DESC, o.rowid DESC LIMIT 1`
    )
    .get(String(r.id)) as Row | undefined;
  const imageUrl = o ? (o.live_photo ? `/api/media/${o.live_photo}` : o.image_url ? String(o.image_url) : undefined) : undefined;
  const occasion: Stay['occasion'] = o
    ? {
        id: String(o.id),
        enabled: true,
        type: String(o.type) as Stay['occasion']['type'],
        headline: String(o.headline ?? ''),
        message: String(o.message ?? ''),
        ...(imageUrl ? { imageUrl } : {}),
        ...(o.requested_start_at ? { activeFrom: String(o.requested_start_at) } : {}),
        ...(o.requested_end_at ? { activeUntil: String(o.requested_end_at) } : {}),
      }
    : { ...OCCASION_OFF };
  return {
    reservationId: String(r.id),
    ...(r.external_booking_id ? { externalBookingId: String(r.external_booking_id) } : {}),
    guestId: String(r.guest_id),
    guestName: String(r.greeting_name || r.first_name || 'Guest'),
    ...(r.guest_token ? { guestToken: String(r.guest_token) } : {}),
    checkIn: String(r.check_in_date),
    checkOut: String(r.check_out_date),
    checkoutTime: String(r.checkout_time || '11:00 AM'),
    ...(r.custom_welcome_note ? { customWelcomeNote: String(r.custom_welcome_note) } : {}),
    status: 'active',
    modeOverride: (String(r.mode_override || 'auto') as ScreenMode),
    source: (r.source === 'ical' || r.source === 'pms' ? r.source : 'manual') as Stay['source'],
    occasion,
  };
}

function rowToRoom(r: Row): Room {
  const id = String(r.id);
  const deviceInfo = deviceInfoForRoom(id);
  return {
    id,
    propertyId: String(r.property_id),
    name: String(r.name ?? ''),
    roomNumber: String(r.room_number ?? ''),
    status: (r.status as Room['status']) || 'available',
    ...(r.wifi_ssid_override ? { wifiSsidOverride: String(r.wifi_ssid_override) } : {}),
    ...(r.wifi_password_override ? { wifiPasswordOverride: String(r.wifi_password_override) } : {}),
    ...(r.wifi_security_override ? { wifiSecurityOverride: String(r.wifi_security_override) as WifiSecurity } : {}),
    ...(r.wifi_hidden_override === 0 || r.wifi_hidden_override === 1 ? { wifiHiddenOverride: r.wifi_hidden_override === 1 } : {}),
    ...(r.ical_url ? { icalUrl: String(r.ical_url) } : {}),
    ...(r.pms_room_id ? { pmsRoomId: String(r.pms_room_id) } : {}),
    ...(r.last_ical_sync_at ? { lastIcalSyncAt: String(r.last_ical_sync_at) } : {}),
    ...(r.last_ical_sync_status ? { lastIcalSyncStatus: String(r.last_ical_sync_status) } : {}),
    stay: deriveStay(id),
    ...(deviceInfo ? { deviceInfo } : {}),
  };
}

export function listRooms(propertyId?: string | null): Room[] {
  const db = getDb();
  const rows = propertyId
    ? (db.prepare('SELECT * FROM rooms WHERE property_id = ? ORDER BY rowid').all(propertyId) as Row[])
    : (db.prepare('SELECT * FROM rooms ORDER BY rowid').all() as Row[]);
  return rows.map(rowToRoom);
}

export function getRoomById(roomId: string): Room | null {
  const row = getDb().prepare('SELECT * FROM rooms WHERE id = ?').get(roomId) as Row | undefined;
  return row ? rowToRoom(row) : null;
}

export function getRoomByPmsId(pmsRoomId: string, propertyId: string): Room | null {
  const row = getDb()
    .prepare('SELECT * FROM rooms WHERE lower(pms_room_id) = lower(?) AND property_id = ?')
    .get(pmsRoomId, propertyId) as Row | undefined;
  return row ? rowToRoom(row) : null;
}

// ---------- PER-PROPERTY INTEGRATION SECRETS (AUD-003) ----------

export interface IntegrationSecretInfo {
  propertyId: string;
  kind: 'pms_webhook';
  last4: string;
  createdAt: string;
  createdBy?: string;
}

/** Create or replace the property's PMS webhook secret. Returns the plaintext exactly once. */
export function rotateIntegrationSecret(
  propertyId: string,
  actor: string,
  kind: 'pms_webhook' = 'pms_webhook'
): { secret: string; info: IntegrationSecretInfo } {
  const db = getDb();
  const secret = `whsec_${crypto.randomBytes(32).toString('base64url')}`;
  const now = new Date().toISOString();
  const info: IntegrationSecretInfo = {
    propertyId,
    kind,
    last4: secret.slice(-4),
    createdAt: now,
    createdBy: actor,
  };
  db.prepare('DELETE FROM integration_secrets WHERE property_id = ? AND kind = ?').run(propertyId, kind);
  db.prepare(
    `INSERT INTO integration_secrets (id, property_id, kind, secret_hash, last4, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(`sec-${crypto.randomBytes(6).toString('hex')}`, propertyId, kind, hashToken(secret), info.last4, actor, now);
  return { secret, info };
}

export function getIntegrationSecretInfo(
  propertyId: string,
  kind: 'pms_webhook' = 'pms_webhook'
): IntegrationSecretInfo | null {
  const db = getDb();
  const row = db
    .prepare('SELECT property_id, kind, last4, created_by, created_at FROM integration_secrets WHERE property_id = ? AND kind = ?')
    .get(propertyId, kind) as Record<string, string | null> | undefined;
  if (!row) return null;
  return {
    propertyId: row.property_id!,
    kind: 'pms_webhook',
    last4: row.last4!,
    createdAt: row.created_at!,
    createdBy: row.created_by || undefined,
  };
}

/** Resolve the property that owns a presented webhook secret (constant-time hash comparison). */
export function resolveIntegrationSecret(
  presented: string,
  kind: 'pms_webhook' = 'pms_webhook'
): string | null {
  if (!presented || presented.length < 16 || presented.length > 256) return null;
  const db = getDb();
  const presentedHash = hashToken(presented);
  const row = db
    .prepare('SELECT property_id, secret_hash FROM integration_secrets WHERE secret_hash = ? AND kind = ?')
    .get(presentedHash, kind) as { property_id: string; secret_hash: string } | undefined;
  if (!row) return null;
  const a = Buffer.from(row.secret_hash, 'hex');
  const b = Buffer.from(presentedHash, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return row.property_id;
}

const ROOM_COLUMNS: Array<[column: string, value: (r: Room) => string | number | null]> = [
  ['property_id', (r) => r.propertyId],
  ['room_number', (r) => r.roomNumber],
  ['status', (r) => r.status || (r.stay ? 'occupied' : 'available')],
  ['pms_room_id', (r) => r.pmsRoomId || null],
  ['name', (r) => r.name ?? ''],
  ['wifi_ssid_override', (r) => r.wifiSsidOverride || null],
  ['wifi_password_override', (r) => r.wifiPasswordOverride || null],
  ['wifi_security_override', (r) => r.wifiSecurityOverride || null],
  ['wifi_hidden_override', (r) => (r.wifiHiddenOverride === undefined ? null : r.wifiHiddenOverride ? 1 : 0)],
  ['ical_url', (r) => r.icalUrl || null],
  ['last_ical_sync_at', (r) => r.lastIcalSyncAt || null],
  ['last_ical_sync_status', (r) => r.lastIcalSyncStatus || null],
];

/**
 * Write a live stay onto its reservation (and occasion). A live stay must be backed by
 * this room's checked_in reservation; anything else is a programming error.
 */
function persistStay(room: Room): void {
  const stay = room.stay;
  if (!stay || stay.status !== 'active') return;
  const db = getDb();
  const res = stay.reservationId
    ? (db.prepare('SELECT room_id, status FROM reservations WHERE id = ?').get(stay.reservationId) as Row | undefined)
    : undefined;
  if (!res || res.room_id !== room.id || res.status !== 'checked_in') {
    throw new Error(`Room ${room.id}: a live stay must be backed by this room's checked-in reservation`);
  }
  db.prepare(
    `UPDATE reservations SET check_in_date = ?, check_out_date = ?, checkout_time = ?, custom_welcome_note = ?,
       guest_token = COALESCE(?, guest_token), mode_override = ?, external_booking_id = ?, greeting_name = ?,
       source = ?, updated_at = ? WHERE id = ?`
  ).run(
    stay.checkIn,
    stay.checkOut,
    stay.checkoutTime,
    stay.customWelcomeNote ?? null,
    stay.guestToken ?? null,
    SCREEN_MODES.has(stay.modeOverride) ? stay.modeOverride : 'auto',
    stay.externalBookingId ?? null,
    stay.guestName || null,
    stay.source === 'ical' || stay.source === 'pms' ? stay.source : 'manual',
    new Date().toISOString(),
    stay.reservationId!
  );
  const property = getPropertyById(room.propertyId);
  if (property) syncOccasionRecord(stay, room.id, property);
}

export function insertRoomRecord(room: Room): Room {
  return inTransaction(() => {
    const cols = ROOM_COLUMNS.map(([c]) => c);
    getDb()
      .prepare(`INSERT INTO rooms (id, updated_at, ${cols.join(', ')}) VALUES (?, ?, ${cols.map(() => '?').join(', ')})`)
      .run(room.id, new Date().toISOString(), ...ROOM_COLUMNS.map(([, v]) => v(room)));
    persistStay(room);
    return getRoomById(room.id)!;
  });
}

export function saveRoom(room: Room): Room {
  // Archived properties accept no new stays; clearing a room is still allowed.
  if (room.stay) assertPropertyActive(room.propertyId);
  return inTransaction(() => {
    getDb()
      .prepare(`UPDATE rooms SET updated_at = ?, ${ROOM_COLUMNS.map(([c]) => `${c} = ?`).join(', ')} WHERE id = ?`)
      .run(new Date().toISOString(), ...ROOM_COLUMNS.map(([, v]) => v(room)), room.id);
    persistStay(room);
    return getRoomById(room.id)!;
  });
}

export function isRoomNumberTaken(propertyId: string, roomNumber: string, excludeRoomId?: string): boolean {
  const db = getDb();
  const row = db
    .prepare(
      'SELECT id FROM rooms WHERE property_id = ? AND lower(trim(room_number)) = lower(trim(?)) AND id != ? LIMIT 1'
    )
    .get(propertyId, roomNumber, excludeRoomId || '') as { id: string } | undefined;
  return Boolean(row);
}

function cleanRoomField(value: unknown, label: string, max = 80): string {
  const v = String(value ?? '').trim();
  if (!v) throw new ValidationError(`${label} is required`);
  if (v.length > max) throw new ValidationError(`${label} must be at most ${max} characters`);
  return v;
}

export function addRoom(propertyId: string, name: string, roomNumber: string): Room | null {
  const prop = getPropertyById(propertyId);
  if (!prop) return null;
  assertPropertyActive(propertyId);
  const cleanName = cleanRoomField(name, 'Room name');
  const cleanNumber = cleanRoomField(roomNumber, 'Room number', 20);
  // AUD-017: room numbers are unique per property (also enforced by a unique index).
  if (isRoomNumberTaken(propertyId, cleanNumber)) {
    throw new ConflictError(`Room number ${cleanNumber} already exists in this property`);
  }
  const slug = `${propertyId.replace('prop-', '')}-${cleanNumber
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36).slice(-3)}`;
  const room: Room = {
    id: slug,
    propertyId,
    name: cleanName,
    roomNumber: cleanNumber,
    status: 'available',
    pmsRoomId: `${prop.logoText.toUpperCase()}-${cleanNumber}`,
    stay: null,
  };
  return insertRoomRecord(room);
}

/** Rename a room / change its number (REQ-023). */
export function updateRoomDetails(
  roomId: string,
  patch: { name?: unknown; roomNumber?: unknown }
): Room | null {
  const room = getRoomById(roomId);
  if (!room) return null;
  if (patch.name !== undefined) room.name = cleanRoomField(patch.name, 'Room name');
  if (patch.roomNumber !== undefined) {
    const num = cleanRoomField(patch.roomNumber, 'Room number', 20);
    if (isRoomNumberTaken(room.propertyId, num, room.id)) {
      throw new ConflictError(`Room number ${num} already exists in this property`);
    }
    room.roomNumber = num;
  }
  return saveRoom(room);
}

/**
 * Delete a room (REQ-023). Refused while a guest is in residence or a booking is
 * upcoming. Paired devices are revoked and the room's private media is purged;
 * historical reservations are removed with the room (FK cascade).
 */
export function deleteRoom(roomId: string, actor = 'system'): Room | null {
  const room = getRoomById(roomId);
  if (!room) return null;
  const db = getDb();
  if (room.stay && room.stay.status === 'active') {
    throw new ConflictError('Room has an active guest stay. Check the guest out first.');
  }
  const open = db
    .prepare(`SELECT COUNT(*) AS c FROM reservations WHERE room_id = ? AND status IN ('created', 'checked_in')`)
    .get(roomId) as { c: number };
  if (open.c > 0) {
    throw new ConflictError(`Room has ${open.c} open reservation(s). Cancel or move them first.`);
  }
  const assets = db
    .prepare('SELECT id FROM media_assets WHERE room_id = ? AND deleted_at IS NULL')
    .all(roomId) as Array<{ id: string }>;
  for (const a of assets) deleteMediaAssetFile(a.id);
  db.prepare(`UPDATE devices SET status = 'revoked' WHERE room_id = ?`).run(roomId);
  db.prepare('UPDATE device_sessions SET revoked_at = ? WHERE room_id = ? AND revoked_at IS NULL').run(
    new Date().toISOString(),
    roomId
  );
  db.prepare('DELETE FROM rooms WHERE id = ?').run(roomId);
  logAudit({
    actor,
    action: 'DELETE_ROOM',
    roomId,
    propertyId: room.propertyId,
    details: `Deleted ${room.name} (Room ${room.roomNumber})`,
  });
  return room;
}

export function setRoomMaintenance(roomId: string, enabled: boolean): Room | null {
  const room = getRoomById(roomId);
  if (!room) return null;
  room.status = enabled ? 'maintenance' : room.stay ? 'occupied' : 'available';
  return saveRoom(room);
}

// ---------- GUESTS & RESERVATIONS (WITH CONFLICT PREVENTION) ----------

export function createGuest(input: {
  propertyId: string;
  firstName: string;
  lastName?: string;
  email?: string;
  phone?: string;
  photoAssetId?: string;
}): Guest {
  assertPropertyActive(input.propertyId);
  const db = getDb();
  const now = new Date().toISOString();
  const guest: Guest = {
    id: `gst-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    propertyId: input.propertyId,
    firstName: input.firstName.trim(),
    lastName: (input.lastName || '').trim(),
    email: input.email?.trim() || undefined,
    phone: input.phone?.trim() || undefined,
    photoAssetId: input.photoAssetId,
    createdAt: now,
  };
  db.prepare(
    `INSERT INTO guests (id, property_id, first_name, last_name, email, phone, photo_asset_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    guest.id,
    guest.propertyId,
    guest.firstName,
    guest.lastName,
    guest.email ?? null,
    guest.phone ?? null,
    guest.photoAssetId ?? null,
    now,
    now
  );
  return guest;
}

export function getGuestById(guestId: string): Guest | null {
  const db = getDb();
  const r = db.prepare('SELECT * FROM guests WHERE id = ?').get(guestId) as
    | Record<string, string | null>
    | undefined;
  if (!r) return null;
  return {
    id: r.id!,
    propertyId: r.property_id!,
    firstName: r.first_name!,
    lastName: r.last_name || '',
    email: r.email || undefined,
    phone: r.phone || undefined,
    photoAssetId: r.photo_asset_id || undefined,
    createdAt: r.created_at!,
  };
}

export function listGuests(propertyId?: string | null): Guest[] {
  const db = getDb();
  const rows = propertyId
    ? (db
        .prepare('SELECT * FROM guests WHERE property_id = ? ORDER BY created_at DESC')
        .all(propertyId) as Array<Record<string, string | null>>)
    : (db.prepare('SELECT * FROM guests ORDER BY created_at DESC').all() as Array<
        Record<string, string | null>
      >);
  return rows.map((r) => ({
    id: r.id!,
    propertyId: r.property_id!,
    firstName: r.first_name!,
    lastName: r.last_name || '',
    email: r.email || undefined,
    phone: r.phone || undefined,
    photoAssetId: r.photo_asset_id || undefined,
    createdAt: r.created_at!,
  }));
}

function cleanOptional(value: unknown, max: number, label: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  const v = String(value).trim();
  if (v.length > max) throw new ValidationError(`${label} must be at most ${max} characters`);
  return v || undefined;
}

/** Edit a guest profile (REQ-024). A checked-in guest's TV name follows the change. */
export function updateGuest(
  guestId: string,
  patch: { firstName?: unknown; lastName?: unknown; email?: unknown; phone?: unknown }
): Guest | null {
  const current = getGuestById(guestId);
  if (!current) return null;
  const next: Guest = { ...current };
  if (patch.firstName !== undefined) {
    const f = String(patch.firstName ?? '').trim();
    if (!f) throw new ValidationError('firstName cannot be empty');
    if (f.length > 80) throw new ValidationError('firstName must be at most 80 characters');
    next.firstName = f;
  }
  if (patch.lastName !== undefined) next.lastName = cleanOptional(patch.lastName, 80, 'lastName') || '';
  if (patch.email !== undefined) {
    const e = cleanOptional(patch.email, 200, 'email');
    if (e && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new ValidationError('email is not a valid address');
    next.email = e;
  }
  if (patch.phone !== undefined) next.phone = cleanOptional(patch.phone, 40, 'phone');
  const db = getDb();
  db.prepare(
    'UPDATE guests SET first_name = ?, last_name = ?, email = ?, phone = ?, updated_at = ? WHERE id = ?'
  ).run(next.firstName, next.lastName, next.email ?? null, next.phone ?? null, new Date().toISOString(), guestId);

  if (next.firstName !== current.firstName) {
    for (const room of roomsWithActiveGuest(guestId)) {
      room.stay!.guestName = next.firstName;
      saveRoom(room);
    }
  }
  return next;
}

export function roomsWithActiveGuest(guestId: string): Room[] {
  const db = getDb();
  const rows = db
    .prepare(`SELECT DISTINCT room_id FROM reservations WHERE guest_id = ? AND status = 'checked_in'`)
    .all(guestId) as Array<{ room_id: string }>;
  return rows
    .map((r) => getRoomById(r.room_id))
    .filter((r): r is Room => !!r && !!r.stay && r.stay.status === 'active' && r.stay.guestId === guestId);
}

/**
 * Delete a guest profile (REQ-024). Refused while the guest has an upcoming or current
 * reservation. A guest without reservation history is deleted outright; one with history
 * is anonymised (name replaced, contact details and photo erased) so past reservations
 * remain intact without personal data.
 */
export function deleteGuest(guestId: string, actor = 'system'): { deleted: boolean; anonymized: boolean } | null {
  const guest = getGuestById(guestId);
  if (!guest) return null;
  const db = getDb();
  const open = db
    .prepare(`SELECT COUNT(*) AS c FROM reservations WHERE guest_id = ? AND status IN ('created', 'checked_in')`)
    .get(guestId) as { c: number };
  if (open.c > 0) {
    throw new ConflictError('Guest has an upcoming or current reservation. Cancel or check it out first.');
  }
  if (guest.photoAssetId) deleteMediaAssetFile(guest.photoAssetId);
  const history = db.prepare('SELECT COUNT(*) AS c FROM reservations WHERE guest_id = ?').get(guestId) as { c: number };
  if (history.c === 0) {
    db.prepare('DELETE FROM guests WHERE id = ?').run(guestId);
  } else {
    db.prepare(
      `UPDATE guests SET first_name = 'Erased guest', last_name = '', email = NULL, phone = NULL,
         photo_asset_id = NULL, updated_at = ? WHERE id = ?`
    ).run(new Date().toISOString(), guestId);
  }
  logAudit({
    actor,
    action: history.c === 0 ? 'DELETE_GUEST' : 'ANONYMIZE_GUEST',
    propertyId: guest.propertyId,
    details: history.c === 0 ? `Deleted guest profile ${guestId}` : `Erased personal data of guest ${guestId}`,
  });
  return { deleted: history.c === 0, anonymized: history.c > 0 };
}

/** The guest whose profile photo this asset is, if any. */
export function guestOwningPhoto(assetId: string): string | null {
  const r = getDb().prepare('SELECT id FROM guests WHERE photo_asset_id = ?').get(assetId) as { id: string } | undefined;
  return r ? r.id : null;
}

/** Attach a (private) photo to a guest profile, replacing and purging any previous one (AUD-031). */
export function setGuestPhoto(guestId: string, assetId: string | null): Guest | null {
  const guest = getGuestById(guestId);
  if (!guest) return null;
  if (guest.photoAssetId && guest.photoAssetId !== assetId) deleteMediaAssetFile(guest.photoAssetId);
  getDb()
    .prepare('UPDATE guests SET photo_asset_id = ?, updated_at = ? WHERE id = ?')
    .run(assetId, new Date().toISOString(), guestId);
  return { ...guest, photoAssetId: assetId || undefined };
}

export function hasConflictingReservation(
  roomId: string,
  checkInDate: string,
  checkOutDate: string,
  exclude?: string | Array<string | undefined | null>
): boolean {
  const db = getDb();
  const excluded = (Array.isArray(exclude) ? exclude : [exclude]).filter((x): x is string => !!x);
  // Overlap condition for hotel nights: existing.check_in_date < new.check_out_date AND existing.check_out_date > new.check_in_date
  const placeholders = excluded.map(() => '?').join(', ');
  const row = db
    .prepare(
      `SELECT id FROM reservations
       WHERE room_id = ? AND status IN ('created', 'checked_in')
         ${excluded.length ? `AND id NOT IN (${placeholders})` : ''}
         AND check_in_date < ? AND check_out_date > ?
       LIMIT 1`
    )
    .get(roomId, ...excluded, checkOutDate, checkInDate) as { id: string } | undefined;
  return Boolean(row);
}

export function createReservation(input: {
  propertyId: string;
  roomId: string;
  guestId: string;
  checkInDate: string;
  checkOutDate: string;
  checkoutTime?: string;
  source?: 'manual' | 'ical' | 'pms';
  customWelcomeNote?: string;
  guestToken?: string;
  status?: 'created' | 'checked_in';
}): Reservation {
  assertPropertyActive(input.propertyId);
  assertValidStayDates(input.checkInDate, input.checkOutDate, input.checkoutTime);
  if (hasConflictingReservation(input.roomId, input.checkInDate, input.checkOutDate)) {
    throw new ConflictError(
      `Room already has a conflicting reservation overlapping ${input.checkInDate} → ${input.checkOutDate}`
    );
  }
  const db = getDb();
  const now = new Date().toISOString();
  const res: Reservation = {
    id: `res-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    propertyId: input.propertyId,
    roomId: input.roomId,
    guestId: input.guestId,
    checkInDate: input.checkInDate,
    checkOutDate: input.checkOutDate,
    checkoutTime: input.checkoutTime || '11:00 AM',
    status: input.status || 'created',
    source: input.source || 'manual',
    guestToken: input.guestToken,
    customWelcomeNote: input.customWelcomeNote,
    checkedInAt: input.status === 'checked_in' ? now : undefined,
    createdAt: now,
  };
  db.prepare(
    `INSERT INTO reservations
      (id, property_id, room_id, guest_id, check_in_date, check_out_date, checkout_time, status, source,
       guest_token, custom_welcome_note, checked_in_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    res.id,
    res.propertyId,
    res.roomId,
    res.guestId,
    res.checkInDate,
    res.checkOutDate,
    res.checkoutTime,
    res.status,
    res.source,
    res.guestToken ?? null,
    res.customWelcomeNote ?? null,
    res.checkedInAt ?? null,
    now,
    now
  );
  return res;
}

export function listReservations(propertyId?: string | null): Reservation[] {
  const db = getDb();
  const sql = propertyId
    ? `SELECT r.*, g.first_name, g.last_name FROM reservations r
       JOIN guests g ON g.id = r.guest_id
       WHERE r.property_id = ? ORDER BY r.check_in_date DESC`
    : `SELECT r.*, g.first_name, g.last_name FROM reservations r
       JOIN guests g ON g.id = r.guest_id
       ORDER BY r.check_in_date DESC`;
  const rows = (propertyId ? db.prepare(sql).all(propertyId) : db.prepare(sql).all()) as Array<
    Record<string, string | null>
  >;
  return rows.map(mapReservationRow);
}

function mapReservationRow(r: Record<string, string | null>): Reservation {
  return {
    id: r.id!,
    propertyId: r.property_id!,
    roomId: r.room_id!,
    guestId: r.guest_id!,
    guestName: `${r.first_name || ''} ${r.last_name || ''}`.trim(),
    checkInDate: r.check_in_date!,
    checkOutDate: r.check_out_date!,
    checkoutTime: r.checkout_time!,
    status: r.status as ReservationStatus,
    source: (r.source as 'manual' | 'ical' | 'pms') || 'manual',
    guestToken: r.guest_token || undefined,
    customWelcomeNote: r.custom_welcome_note || undefined,
    checkedInAt: r.checked_in_at || undefined,
    checkedOutAt: r.checked_out_at || undefined,
    createdAt: r.created_at!,
    ...(r.external_booking_id ? { externalBookingId: r.external_booking_id } : {}),
    ...(r.external_updated_at ? { externalUpdatedAt: r.external_updated_at } : {}),
  };
}

export function getReservationDetails(reservationId: string): Reservation | null {
  const row = getDb()
    .prepare(
      `SELECT r.*, g.first_name, g.last_name FROM reservations r
       JOIN guests g ON g.id = r.guest_id WHERE r.id = ?`
    )
    .get(reservationId) as Record<string, string | null> | undefined;
  return row ? mapReservationRow(row) : null;
}

// ---------- CHANNEL-MANAGER BOOKINGS (DEC-046) ----------

/** Tag a reservation with its vendor booking id and the time of the vendor event applied. */
export function setReservationExternal(reservationId: string, externalBookingId: string, externalUpdatedAt?: string): void {
  getDb()
    .prepare('UPDATE reservations SET external_booking_id = ?, external_updated_at = ?, updated_at = ? WHERE id = ?')
    .run(externalBookingId, externalUpdatedAt ?? null, new Date().toISOString(), reservationId);
}

/** The open reservation for a vendor booking, else the most recent closed one. */
export function findReservationByExternalId(propertyId: string, externalBookingId: string): Reservation | null {
  const row = getDb()
    .prepare(
      `SELECT r.*, g.first_name, g.last_name FROM reservations r
       JOIN guests g ON g.id = r.guest_id
       WHERE r.property_id = ? AND r.external_booking_id = ?
       ORDER BY CASE WHEN r.status IN ('created', 'checked_in') THEN 0 ELSE 1 END, r.updated_at DESC, r.rowid DESC
       LIMIT 1`
    )
    .get(propertyId, externalBookingId) as Record<string, string | null> | undefined;
  return row ? mapReservationRow(row) : null;
}

/** Channel-manager bookings that are not checked in yet. */
export function listPendingExternalReservations(): Reservation[] {
  const rows = getDb()
    .prepare(
      `SELECT r.*, g.first_name, g.last_name FROM reservations r
       JOIN guests g ON g.id = r.guest_id
       WHERE r.status = 'created' AND r.external_booking_id IS NOT NULL
       ORDER BY r.check_in_date ASC`
    )
    .all() as Array<Record<string, string | null>>;
  return rows.map(mapReservationRow);
}

export interface ProviderSigningKeyInfo {
  propertyId: string;
  provider: 'guesty';
  last4: string;
  createdAt: string;
  createdBy?: string;
}

export function setProviderSigningKey(propertyId: string, provider: 'guesty', secret: string, actor: string): ProviderSigningKeyInfo {
  const now = new Date().toISOString();
  const db = getDb();
  db.prepare('DELETE FROM provider_signing_keys WHERE property_id = ? AND provider = ?').run(propertyId, provider);
  db.prepare(
    `INSERT INTO provider_signing_keys (property_id, provider, secret, last4, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)`
  ).run(propertyId, provider, secret, secret.slice(-4), actor, now);
  return { propertyId, provider, last4: secret.slice(-4), createdAt: now, createdBy: actor };
}

export function deleteProviderSigningKey(propertyId: string, provider: 'guesty'): boolean {
  const r = getDb().prepare('DELETE FROM provider_signing_keys WHERE property_id = ? AND provider = ?').run(propertyId, provider);
  return Number(r.changes) > 0;
}

/** The plain signing secret: for signature checks only, never returned by any API. */
export function getProviderSigningSecret(propertyId: string, provider: 'guesty'): string | null {
  const row = getDb()
    .prepare('SELECT secret FROM provider_signing_keys WHERE property_id = ? AND provider = ?')
    .get(propertyId, provider) as { secret: string } | undefined;
  return row?.secret ?? null;
}

export function getProviderSigningKeyInfo(propertyId: string, provider: 'guesty'): ProviderSigningKeyInfo | null {
  const row = getDb()
    .prepare('SELECT last4, created_by, created_at FROM provider_signing_keys WHERE property_id = ? AND provider = ?')
    .get(propertyId, provider) as Record<string, string | null> | undefined;
  if (!row) return null;
  return { propertyId, provider, last4: row.last4!, createdAt: row.created_at!, createdBy: row.created_by || undefined };
}

/** Allowed reservation status transitions (plan item 9). */
const RESERVATION_TRANSITIONS: Record<ReservationStatus, ReservationStatus[]> = {
  created: ['checked_in', 'cancelled'],
  checked_in: ['checked_out'],
  checked_out: [],
  cancelled: [],
};

export function assertReservationTransition(from: ReservationStatus, to: ReservationStatus): void {
  if (!RESERVATION_TRANSITIONS[from]?.includes(to)) {
    throw new ConflictError(`Reservation cannot move from "${from}" to "${to}"`);
  }
}

/** The room whose live stay is projected from this reservation, if any. */
function roomLinkedToReservation(reservationId: string, roomId: string): Room | null {
  const room = getRoomById(roomId);
  return room && room.stay && room.stay.status === 'active' && room.stay.reservationId === reservationId
    ? room
    : null;
}

/**
 * Edit / extend / shorten a reservation (plan item 9, AUD-009). Conflicts are
 * re-checked against every other open reservation of the room. For a checked-in
 * reservation the room's live stay is updated in the same step, so the TV, the
 * conflict engine and checkout always agree.
 */
export function updateReservation(
  reservationId: string,
  patch: {
    checkInDate?: unknown;
    checkOutDate?: unknown;
    checkoutTime?: unknown;
    customWelcomeNote?: unknown;
    guestId?: unknown;
  },
  actor = 'system'
): { reservation: Reservation; room: Room | null } {
  const current = getReservationDetails(reservationId);
  if (!current) throw new NotFoundError('Reservation not found');
  if (current.status !== 'created' && current.status !== 'checked_in') {
    throw new ConflictError(`A ${current.status} reservation cannot be edited`);
  }
  const checkInDate = patch.checkInDate !== undefined ? String(patch.checkInDate) : current.checkInDate;
  const checkOutDate = patch.checkOutDate !== undefined ? String(patch.checkOutDate) : current.checkOutDate;
  const checkoutTime =
    patch.checkoutTime !== undefined && patch.checkoutTime !== '' ? String(patch.checkoutTime) : current.checkoutTime;
  if (current.status === 'checked_in' && checkInDate !== current.checkInDate) {
    throw new ConflictError('The check-in date of a guest already in residence cannot be changed');
  }
  assertValidStayDates(checkInDate, checkOutDate, checkoutTime);
  let guestId = current.guestId;
  if (patch.guestId !== undefined && String(patch.guestId) !== current.guestId) {
    if (current.status !== 'created') throw new ConflictError('The guest of a checked-in reservation cannot be swapped');
    const g = getGuestById(String(patch.guestId));
    if (!g || g.propertyId !== current.propertyId) throw new ValidationError('Guest not found in this property');
    guestId = g.id;
  }
  if (hasConflictingReservation(current.roomId, checkInDate, checkOutDate, reservationId)) {
    throw new ConflictError(`Room already has a conflicting reservation overlapping ${checkInDate} → ${checkOutDate}`);
  }
  const note =
    patch.customWelcomeNote !== undefined
      ? cleanOptional(patch.customWelcomeNote, 500, 'customWelcomeNote')
      : current.customWelcomeNote;
  const now = new Date().toISOString();
  getDb()
    .prepare(
      `UPDATE reservations SET check_in_date = ?, check_out_date = ?, checkout_time = ?, custom_welcome_note = ?,
         guest_id = ?, updated_at = ? WHERE id = ?`
    )
    .run(checkInDate, checkOutDate, checkoutTime, note ?? null, guestId, now, reservationId);

  let room: Room | null = null;
  const linked = current.status === 'checked_in' ? roomLinkedToReservation(reservationId, current.roomId) : null;
  if (linked && linked.stay) {
    linked.stay = { ...linked.stay, checkOut: checkOutDate, checkoutTime, customWelcomeNote: note };
    room = saveRoom(linked);
  }
  logAudit({
    actor,
    action: 'UPDATE_RESERVATION',
    roomId: current.roomId,
    propertyId: current.propertyId,
    details: `Reservation ${reservationId}: ${checkInDate} → ${checkOutDate} ${checkoutTime}`,
  });
  return { reservation: getReservationDetails(reservationId)!, room };
}

/** Cancel a reservation that has not been checked in (plan item 9). */
export function cancelReservation(reservationId: string, actor = 'system'): Reservation {
  const current = getReservationDetails(reservationId);
  if (!current) throw new NotFoundError('Reservation not found');
  assertReservationTransition(current.status, 'cancelled');
  const now = new Date().toISOString();
  getDb()
    .prepare(`UPDATE reservations SET status = 'cancelled', guest_token = NULL, updated_at = ? WHERE id = ?`)
    .run(now, reservationId);
  logAudit({
    actor,
    action: 'CANCEL_RESERVATION',
    roomId: current.roomId,
    propertyId: current.propertyId,
    details: `Cancelled reservation ${reservationId} (${current.checkInDate} → ${current.checkOutDate})`,
  });
  // A guest whose only booking is cancelled is erased too (DEC-031).
  eraseGuestAfterStay(current.guestId, actor, [], 'cancellation');
  return getReservationDetails(reservationId)!;
}

/**
 * Check out a reservation (plan item 9). When it backs the room's live stay the full
 * room purge runs (stay, token, photos, occasion PII); otherwise only the reservation
 * is closed and its token revoked.
 */
export function checkOutReservation(reservationId: string, actor = 'system'): { reservation: Reservation; room: Room | null } {
  const current = getReservationDetails(reservationId);
  if (!current) throw new NotFoundError('Reservation not found');
  assertReservationTransition(current.status, 'checked_out');
  let room: Room | null = null;
  if (roomLinkedToReservation(reservationId, current.roomId)) {
    room = checkoutAndPurgeRoom(current.roomId, actor);
  } else {
    const now = new Date().toISOString();
    getDb()
      .prepare(`UPDATE reservations SET status = 'checked_out', guest_token = NULL, greeting_name = NULL, checked_out_at = ?, updated_at = ? WHERE id = ?`)
      .run(now, now, reservationId);
    logAudit({
      actor,
      action: 'CHECKOUT_RESERVATION',
      roomId: current.roomId,
      propertyId: current.propertyId,
      details: `Closed reservation ${reservationId}`,
    });
    eraseGuestAfterStay(current.guestId, actor);
  }
  return { reservation: getReservationDetails(reservationId)!, room };
}

const ERASED_GUEST_NAME = 'Erased guest';

function escapeRegExp(v: string): string {
  return v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Erase a guest's personal data once their stay is over (REQ-020, DEC-031: the owner chose
 * "erase at checkout"). Runs only when the guest has no other upcoming or current
 * reservation, so a returning guest keeps their profile until their last stay ends.
 * Erases: profile name, email, phone and photo; reservation welcome notes and greeting
 * names; the guest's name in service requests and in audit-log details for the rooms
 * they stayed in. Reservation dates, rooms and the audit trail of actions are kept,
 * pointing at the guest id only.
 */
export function eraseGuestAfterStay(
  guestId: string | undefined,
  actor = 'system',
  extraNames: string[] = [],
  reason: 'checkout' | 'cancellation' | 'clean-up' = 'checkout'
): boolean {
  if (!guestId) return false;
  const guest = getGuestById(guestId);
  if (!guest) return false;
  const db = getDb();
  const open = db
    .prepare(`SELECT COUNT(*) AS c FROM reservations WHERE guest_id = ? AND status IN ('created', 'checked_in')`)
    .get(guestId) as { c: number };
  if (open.c > 0) return false;
  if (guest.firstName === ERASED_GUEST_NAME && !guest.lastName && !guest.email && !guest.phone && !guest.photoAssetId) {
    return false; // already erased
  }

  const reservations = db
    .prepare('SELECT room_id, greeting_name FROM reservations WHERE guest_id = ?')
    .all(guestId) as Array<{ room_id: string; greeting_name: string | null }>;
  const roomIds = [...new Set(reservations.map((r) => r.room_id))];
  const names = [
    `${guest.firstName} ${guest.lastName}`.trim(),
    guest.firstName,
    guest.lastName,
    guest.email ?? '',
    guest.phone ?? '',
    ...reservations.map((r) => r.greeting_name ?? ''),
    ...extraNames,
  ]
    .map((n) => n.trim())
    .filter((n) => n.length >= 2 && n !== ERASED_GUEST_NAME && n !== 'Guest');
  const unique = [...new Set(names)].sort((a, b) => b.length - a.length);
  const patterns = unique.map((n) => new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(n)}(?![\\p{L}\\p{N}])`, 'giu'));
  const scrub = (text: string | null): string | null => {
    if (!text) return text;
    let out = text;
    for (const re of patterns) out = out.replace(re, `guest ${guestId}`);
    return out;
  };

  if (guest.photoAssetId) deleteMediaAssetFile(guest.photoAssetId);
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE guests SET first_name = ?, last_name = '', email = NULL, phone = NULL, photo_asset_id = NULL, updated_at = ?
     WHERE id = ?`
  ).run(ERASED_GUEST_NAME, now, guestId);
  db.prepare(
    `UPDATE reservations SET custom_welcome_note = NULL, greeting_name = NULL, updated_at = ? WHERE guest_id = ?`
  ).run(now, guestId);

  if (roomIds.length && patterns.length) {
    const placeholders = roomIds.map(() => '?').join(', ');
    const requests = db
      .prepare(`SELECT id, guest_name, title, notes FROM service_requests WHERE room_id IN (${placeholders})`)
      .all(...roomIds) as Array<{ id: string; guest_name: string; title: string; notes: string | null }>;
    const updReq = db.prepare('UPDATE service_requests SET guest_name = ?, title = ?, notes = ?, updated_at = ? WHERE id = ?');
    for (const r of requests) {
      const nameMatches = unique.some((n) => n.toLowerCase() === r.guest_name.trim().toLowerCase());
      const title = scrub(r.title)!;
      const notes = scrub(r.notes);
      if (nameMatches || title !== r.title || notes !== r.notes) {
        updReq.run(nameMatches ? ERASED_GUEST_NAME : r.guest_name, title, notes, now, r.id);
      }
    }
    const audits = db
      .prepare(`SELECT id, details FROM audit_logs WHERE room_id IN (${placeholders}) AND details IS NOT NULL`)
      .all(...roomIds) as Array<{ id: number; details: string }>;
    const updAudit = db.prepare('UPDATE audit_logs SET details = ? WHERE id = ?');
    for (const a of audits) {
      const next = scrub(a.details);
      if (next !== a.details) updAudit.run(next, a.id);
    }
  }

  logAudit({
    actor,
    action: 'ERASE_GUEST_DATA',
    propertyId: guest.propertyId,
    details: `Erased personal data of guest ${guestId} (${reason === 'clean-up' ? 'clean-up of past guests' : `after ${reason}`})`,
  });
  return true;
}

/**
 * One-off clean-up for guests whose stays ended before erase-at-checkout existed
 * (DEC-031): every guest with at least one reservation, none of them open, and personal
 * data still on file is erased. Idempotent; runs at server start. Profiles without any
 * reservation (created ahead of a booking) are left alone.
 */
export function erasePastGuests(actor = 'system:retention-cleanup'): number {
  const rows = getDb()
    .prepare(
      `SELECT g.id FROM guests g
        WHERE (g.first_name != 'Erased guest' OR g.last_name != '' OR g.email IS NOT NULL
               OR g.phone IS NOT NULL OR g.photo_asset_id IS NOT NULL)
          AND EXISTS (SELECT 1 FROM reservations r WHERE r.guest_id = g.id)
          AND NOT EXISTS (SELECT 1 FROM reservations r WHERE r.guest_id = g.id AND r.status IN ('created', 'checked_in'))`
    )
    .all() as Array<{ id: string }>;
  let erased = 0;
  for (const r of rows) if (eraseGuestAfterStay(r.id, actor, [], 'clean-up')) erased++;
  return erased;
}

/** Minimal lookup used for authorization BEFORE any mutation (AUD-001). */
export function getReservationById(
  reservationId: string
): { id: string; propertyId: string; roomId: string; guestId: string; status: ReservationStatus } | null {
  const db = getDb();
  const r = db
    .prepare('SELECT id, property_id, room_id, guest_id, status FROM reservations WHERE id = ?')
    .get(reservationId) as Record<string, string> | undefined;
  if (!r) return null;
  return {
    id: r.id,
    propertyId: r.property_id,
    roomId: r.room_id,
    guestId: r.guest_id,
    status: r.status as ReservationStatus,
  };
}

export function checkInReservation(reservationId: string, actor = 'system'): {
  reservation: Reservation;
  room: Room;
} {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT r.*, g.first_name, g.last_name FROM reservations r
       JOIN guests g ON g.id = r.guest_id WHERE r.id = ?`
    )
    .get(reservationId) as Record<string, string | null> | undefined;
  if (!row) throw new Error('Reservation not found');
  if (row.status !== 'created') {
    throw new ConflictError(`Reservation cannot be checked in from status "${row.status}"`);
  }
  let room = getRoomById(row.room_id!);
  if (!room) throw new Error('Room not found');
  if (room.stay && room.stay.status === 'active' && room.stay.reservationId !== row.id) {
    const property = getPropertyById(room.propertyId);
    if (property && isStayPastCheckoutDeadline(room.stay, property)) {
      // Previous guest is past their checkout deadline: purge before the new guest arrives.
      room = checkoutAndPurgeRoom(room.id, `${actor}:turnover`) || room;
    } else {
      throw new ConflictError('Room already has an active guest stay. Check that guest out first.');
    }
  }

  const now = new Date().toISOString();
  const guestToken = generateGuestToken();
  db.prepare(
    `UPDATE reservations SET status = 'checked_in', guest_token = ?, checked_in_at = ?, updated_at = ? WHERE id = ?`
  ).run(guestToken, now, now, reservationId);

  const guestDisplayName = row.first_name || 'Guest';
  room.status = 'occupied';
  room.stay = {
    reservationId: row.id!,
    // Keep the vendor booking id (channel bookings, DEC-046); saving the stay writes it back.
    ...(row.external_booking_id ? { externalBookingId: row.external_booking_id } : {}),
    guestId: row.guest_id!,
    guestName: guestDisplayName,
    guestToken,
    checkIn: row.check_in_date!,
    checkOut: row.check_out_date!,
    checkoutTime: row.checkout_time || '11:00 AM',
    customWelcomeNote: row.custom_welcome_note || undefined,
    status: 'active',
    modeOverride: 'auto',
    source: (row.source as 'manual' | 'ical' | 'pms') || 'manual',
    occasion: {
      enabled: false,
      type: 'birthday',
      headline: '',
      message: '',
    },
  };
  saveRoom(room);

  logAudit({
    actor,
    action: 'CHECK_IN',
    roomId: room.id,
    propertyId: room.propertyId,
    details: `Checked in ${guestDisplayName} (${row.check_in_date} → ${row.check_out_date})`,
  });

  return {
    reservation: {
      id: row.id!,
      propertyId: row.property_id!,
      roomId: row.room_id!,
      guestId: row.guest_id!,
      guestName: `${row.first_name || ''} ${row.last_name || ''}`.trim(),
      checkInDate: row.check_in_date!,
      checkOutDate: row.check_out_date!,
      checkoutTime: row.checkout_time!,
      status: 'checked_in',
      source: (row.source as 'manual' | 'ical' | 'pms') || 'manual',
      guestToken,
      checkedInAt: now,
      createdAt: row.created_at!,
    },
    room,
  };
}

// ---------- MEDIA ASSETS (PROTECTED PRIVATE GUEST PHOTOS) ----------

export function createMediaAsset(input: {
  propertyId: string | null;
  roomId: string | null;
  category: MediaAsset['category'];
  filename: string;
  mimeType: string;
  sizeBytes: number;
  isPrivate: boolean;
}): MediaAsset {
  const db = getDb();
  const asset: MediaAsset = {
    id: `med-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    propertyId: input.propertyId,
    roomId: input.roomId,
    category: input.category,
    filename: input.filename,
    mimeType: input.mimeType,
    sizeBytes: input.sizeBytes,
    isPrivate: input.isPrivate,
    createdAt: new Date().toISOString(),
  };
  db.prepare(
    `INSERT INTO media_assets (id, property_id, room_id, category, filename, mime_type, size_bytes, is_private, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    asset.id,
    asset.propertyId,
    asset.roomId,
    asset.category,
    asset.filename,
    asset.mimeType,
    asset.sizeBytes,
    asset.isPrivate ? 1 : 0,
    asset.createdAt
  );
  return asset;
}

export function getMediaAssetById(assetId: string): MediaAsset | null {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM media_assets WHERE id = ? AND deleted_at IS NULL')
    .get(assetId) as Record<string, string | number | null> | undefined;
  if (!row) return null;
  return {
    id: String(row.id),
    propertyId: row.property_id ? String(row.property_id) : null,
    roomId: row.room_id ? String(row.room_id) : null,
    category: row.category as MediaAsset['category'],
    filename: String(row.filename),
    mimeType: String(row.mime_type),
    sizeBytes: Number(row.size_bytes || 0),
    isPrivate: Number(row.is_private) === 1,
    createdAt: String(row.created_at),
  };
}

export function deleteMediaAssetFile(assetIdOrUrl: string): void {
  const db = getDb();
  let filename: string | null = null;
  let assetId: string | null = null;

  if (assetIdOrUrl.startsWith('/api/media/')) {
    assetId = assetIdOrUrl.replace('/api/media/', '').split('?')[0];
    const asset = getMediaAssetById(assetId);
    if (asset) filename = asset.filename;
  } else if (assetIdOrUrl.startsWith('/uploads/')) {
    filename = path.basename(assetIdOrUrl);
  } else {
    const asset = getMediaAssetById(assetIdOrUrl);
    if (asset) {
      assetId = asset.id;
      filename = asset.filename;
    }
  }

  if (filename) {
    const fullPath = path.join(UPLOADS_DIR, filename);
    if (fs.existsSync(fullPath)) {
      try {
        fs.unlinkSync(fullPath);
      } catch {
        // ignore unlink errors
      }
    }
  }

  if (assetId) {
    db.prepare('UPDATE media_assets SET deleted_at = ? WHERE id = ?').run(
      new Date().toISOString(),
      assetId
    );
  }
}

// ---------- DEVICES & REVOCABLE DEVICE SESSIONS ----------

export function registerDeviceSession(input: {
  propertyId: string;
  roomId: string;
  roomName: string;
  platform: 'smart-tv' | 'mini-pc' | 'browser';
  rawToken: string;
}): DeviceRecord {
  assertPropertyActive(input.propertyId);
  const db = getDb();
  const now = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
  const deviceId = `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

  db.prepare(
    `INSERT INTO devices (id, property_id, room_id, platform, name, status, app_version, last_heartbeat_at, created_at)
     VALUES (?, ?, ?, ?, ?, 'online', '2.1.0', ?, ?)`
  ).run(deviceId, input.propertyId, input.roomId, input.platform, `${input.roomName} Display`, now, now);

  db.prepare(
    `INSERT INTO device_sessions (id, device_id, room_id, token_hash, issued_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(`ds-${Date.now().toString(36)}`, deviceId, input.roomId, hashToken(input.rawToken), now, expiresAt);

  return {
    id: deviceId,
    propertyId: input.propertyId,
    roomId: input.roomId,
    platform: input.platform,
    name: `${input.roomName} Display`,
    status: 'online',
    appVersion: '2.1.0',
    lastHeartbeatAt: now,
    createdAt: now,
  };
}

export function isDeviceSessionActive(rawToken: string, roomId: string): boolean {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT ds.id, ds.expires_at, ds.revoked_at, d.status
       FROM device_sessions ds
       JOIN devices d ON d.id = ds.device_id
       WHERE ds.token_hash = ? AND ds.room_id = ?`
    )
    .get(hashToken(rawToken), roomId) as
    | { id: string; expires_at: string; revoked_at: string | null; status: string }
    | undefined;
  if (!row) return false;
  if (row.revoked_at || row.status === 'revoked') return false;
  if (new Date(row.expires_at).getTime() < Date.now()) return false;
  return true;
}

// ---------- DEVICE HEARTBEATS (AUD-030) ----------
/** A paired TV reports in at least this often (HTTP heartbeat, or every SSE keep-alive). */
export const DEVICE_HEARTBEAT_INTERVAL_MS = 60_000;
/** Missed heartbeats before a device is shown offline. */
export const DEVICE_OFFLINE_AFTER_MISSED = 3;

function mapDeviceRow(r: Record<string, string | null>): DeviceRecord {
  return {
    id: r.id!,
    propertyId: r.property_id!,
    roomId: r.room_id!,
    platform: (r.platform as DeviceRecord['platform']) || 'smart-tv',
    name: r.name!,
    status: (r.status as DeviceRecord['status']) || 'offline',
    appVersion: r.app_version || undefined,
    lastHeartbeatAt: r.last_heartbeat_at || undefined,
    createdAt: r.created_at!,
  };
}

/**
 * Records a heartbeat for the device that owns this (active) token. A revoked or
 * maintenance device keeps its status; an offline one comes back online.
 * Returns null when the token belongs to no active session of this room.
 */
export function recordDeviceHeartbeat(
  rawToken: string,
  roomId: string,
  info: { platform?: DeviceRecord['platform']; appVersion?: string } = {},
  now = new Date()
): { device: DeviceRecord; cameOnline: boolean } | null {
  if (!rawToken || !isDeviceSessionActive(rawToken, roomId)) return null;
  const db = getDb();
  const row = db
    .prepare(
      `SELECT d.* FROM device_sessions ds JOIN devices d ON d.id = ds.device_id
       WHERE ds.token_hash = ? AND ds.room_id = ? AND ds.revoked_at IS NULL`
    )
    .get(hashToken(rawToken), roomId) as Record<string, string | null> | undefined;
  if (!row) return null;
  const before = row.status;
  const platform = info.platform && ['smart-tv', 'mini-pc', 'browser'].includes(info.platform) ? info.platform : null;
  const appVersion = typeof info.appVersion === 'string' ? info.appVersion.trim().slice(0, 32) || null : null;
  db.prepare(
    `UPDATE devices SET
       status = CASE WHEN status IN ('revoked', 'maintenance') THEN status ELSE 'online' END,
       last_heartbeat_at = ?,
       platform = COALESCE(?, platform),
       app_version = COALESCE(?, app_version)
     WHERE id = ?`
  ).run(now.toISOString(), platform, appVersion, row.id!);
  const device = getDeviceById(row.id!)!;
  return { device, cameOnline: before === 'offline' && device.status === 'online' };
}

/** Marks online devices offline after DEVICE_OFFLINE_AFTER_MISSED missed heartbeats. */
export function markStaleDevicesOffline(now = new Date()): DeviceRecord[] {
  const db = getDb();
  const cutoff = new Date(now.getTime() - DEVICE_HEARTBEAT_INTERVAL_MS * DEVICE_OFFLINE_AFTER_MISSED).toISOString();
  const stale = db
    .prepare(
      `SELECT * FROM devices WHERE status = 'online' AND (last_heartbeat_at IS NULL OR last_heartbeat_at < ?)`
    )
    .all(cutoff) as Array<Record<string, string | null>>;
  const mark = db.prepare(`UPDATE devices SET status = 'offline' WHERE id = ? AND status = 'online'`);
  for (const r of stale) mark.run(r.id!);
  return stale.map((r) => ({ ...mapDeviceRow(r), status: 'offline' as const }));
}

/** Most recently seen, non-revoked device of a room, as shown on the room card. */
export function deviceInfoForRoom(roomId: string): Room['deviceInfo'] | undefined {
  const row = getDb()
    .prepare(
      `SELECT platform, app_version, last_heartbeat_at, status FROM devices
       WHERE room_id = ? AND status != 'revoked'
       ORDER BY COALESCE(last_heartbeat_at, created_at) DESC LIMIT 1`
    )
    .get(roomId) as Record<string, string | null> | undefined;
  if (!row) return undefined;
  return {
    platform: (row.platform as NonNullable<Room['deviceInfo']>['platform']) || 'smart-tv',
    lastSeenAt: row.last_heartbeat_at || '',
    appVersion: row.app_version || undefined,
    status: (row.status as NonNullable<Room['deviceInfo']>['status']) || 'offline',
  };
}

export function listDevices(propertyId?: string | null): DeviceRecord[] {
  const db = getDb();
  const rows = propertyId
    ? (db
        .prepare('SELECT * FROM devices WHERE property_id = ? ORDER BY created_at DESC')
        .all(propertyId) as Array<Record<string, string | null>>)
    : (db.prepare('SELECT * FROM devices ORDER BY created_at DESC').all() as Array<
        Record<string, string | null>
      >);
  return rows.map(mapDeviceRow);
}

export function getDeviceById(deviceId: string): DeviceRecord | null {
  const db = getDb();
  const r = db.prepare('SELECT * FROM devices WHERE id = ?').get(deviceId) as
    | Record<string, string | null>
    | undefined;
  return r ? mapDeviceRow(r) : null;
}

export function revokeDevice(deviceId: string): DeviceRecord | null {
  const device = getDeviceById(deviceId);
  if (!device) return null;
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`UPDATE devices SET status = 'revoked' WHERE id = ?`).run(deviceId);
  db.prepare(`UPDATE device_sessions SET revoked_at = ? WHERE device_id = ? AND revoked_at IS NULL`).run(
    now,
    deviceId
  );
  return { ...device, status: 'revoked' };
}

// ---------- DISPLAY TEMPLATES & SCREEN OVERRIDES ----------

export function listDisplayTemplates(propertyId?: string | null): DisplayTemplate[] {
  const db = getDb();
  const rows = propertyId
    ? (db
        .prepare(
          'SELECT * FROM display_templates WHERE property_id IS NULL OR property_id = ? ORDER BY created_at DESC'
        )
        .all(propertyId) as Array<Record<string, string | null>>)
    : (db.prepare('SELECT * FROM display_templates ORDER BY created_at DESC').all() as Array<
        Record<string, string | null>
      >);

  return rows.map((r) => ({
    id: r.id!,
    propertyId: r.property_id,
    name: r.name!,
    layoutType: r.layout_type || 'standard_16_9',
    config: JSON.parse(r.config_json || '{}'),
    createdAt: r.created_at!,
  }));
}

export function createDisplayTemplate(input: {
  propertyId: string | null;
  name: string;
  config: DisplayTemplate['config'];
}): DisplayTemplate {
  const db = getDb();
  const tpl: DisplayTemplate = {
    id: `tpl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    propertyId: input.propertyId,
    name: input.name.trim(),
    layoutType: 'standard_16_9',
    config: input.config,
    createdAt: new Date().toISOString(),
  };
  db.prepare(
    'INSERT INTO display_templates (id, property_id, name, layout_type, config_json, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(tpl.id, tpl.propertyId, tpl.name, tpl.layoutType, JSON.stringify(tpl.config), tpl.createdAt);
  return tpl;
}

export function getDisplayTemplateById(templateId: string): DisplayTemplate | null {
  const db = getDb();
  const r = db.prepare('SELECT * FROM display_templates WHERE id = ?').get(templateId) as
    | Record<string, string | null>
    | undefined;
  if (!r) return null;
  return {
    id: r.id!,
    propertyId: r.property_id,
    name: r.name!,
    layoutType: r.layout_type || 'standard_16_9',
    config: JSON.parse(r.config_json || '{}'),
    createdAt: r.created_at!,
  };
}

export function deleteDisplayTemplate(templateId: string): boolean {
  const db = getDb();
  const res = db.prepare('DELETE FROM display_templates WHERE id = ?').run(templateId);
  return Number(res.changes) > 0;
}

export function listScreenOverrides(roomIds?: string[]): ScreenOverrideRecord[] {
  const db = getDb();
  const rows = db.prepare('SELECT * FROM screen_overrides ORDER BY created_at DESC').all() as Array<
    Record<string, string | null>
  >;
  const all: ScreenOverrideRecord[] = rows.map((r) => ({
    id: r.id!,
    roomId: r.room_id!,
    mode: r.mode as ResolvedScreenMode,
    reason: r.reason || undefined,
    expiresAt: r.expires_at || undefined,
    createdBy: r.created_by || undefined,
    createdAt: r.created_at!,
  }));
  return roomIds ? all.filter((o) => roomIds.includes(o.roomId)) : all;
}

export function getActiveScreenOverride(
  roomId: string,
  nowDate = new Date()
): ScreenOverrideRecord | null {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM screen_overrides WHERE room_id = ? ORDER BY created_at DESC')
    .all(roomId) as Array<Record<string, string | null>>;
  const nowMs = nowDate.getTime();
  for (const r of rows) {
    if (!r.expires_at || new Date(r.expires_at).getTime() > nowMs) {
      return {
        id: r.id!,
        roomId: r.room_id!,
        mode: r.mode as ResolvedScreenMode,
        reason: r.reason || undefined,
        expiresAt: r.expires_at || undefined,
        createdBy: r.created_by || undefined,
        createdAt: r.created_at!,
      };
    }
  }
  return null;
}

export function createScreenOverride(input: {
  roomId: string;
  mode: ResolvedScreenMode;
  reason?: string;
  expiresAt?: string;
  createdBy?: string;
}): ScreenOverrideRecord {
  const db = getDb();
  // Replace any prior override for the same room
  db.prepare('DELETE FROM screen_overrides WHERE room_id = ?').run(input.roomId);
  const rec: ScreenOverrideRecord = {
    id: `ovr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    roomId: input.roomId,
    mode: input.mode,
    reason: input.reason?.trim() || undefined,
    expiresAt: input.expiresAt || undefined,
    createdBy: input.createdBy,
    createdAt: new Date().toISOString(),
  };
  db.prepare(
    'INSERT INTO screen_overrides (id, room_id, mode, reason, expires_at, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(
    rec.id,
    rec.roomId,
    rec.mode,
    rec.reason ?? null,
    rec.expiresAt ?? null,
    rec.createdBy ?? null,
    rec.createdAt
  );
  return rec;
}

export function clearScreenOverride(roomId: string): void {
  const db = getDb();
  db.prepare('DELETE FROM screen_overrides WHERE room_id = ?').run(roomId);
}

// ---------- DISPLAY SCHEDULES (REQ-028, AUD-016) ----------

function mapScheduleRow(r: Record<string, string | number | null>): DisplaySchedule {
  return {
    id: String(r.id),
    propertyId: String(r.property_id),
    roomId: r.room_id ? String(r.room_id) : null,
    label: String(r.label || ''),
    targetMode: r.target_mode as ResolvedScreenMode,
    startAt: String(r.start_at),
    endAt: String(r.end_at),
    priority: Number(r.priority ?? 10),
    createdAt: String(r.created_at),
  };
}

export function listDisplaySchedules(propertyId?: string | null): DisplaySchedule[] {
  const db = getDb();
  const rows = (propertyId
    ? db.prepare('SELECT * FROM display_schedules WHERE property_id = ? ORDER BY start_at').all(propertyId)
    : db.prepare('SELECT * FROM display_schedules ORDER BY start_at').all()) as Array<Record<string, string | number | null>>;
  return rows.map(mapScheduleRow);
}

export function getDisplayScheduleById(scheduleId: string): DisplaySchedule | null {
  const r = getDb().prepare('SELECT * FROM display_schedules WHERE id = ?').get(scheduleId) as
    | Record<string, string | number | null>
    | undefined;
  return r ? mapScheduleRow(r) : null;
}

/** Schedules that can apply to this room (room-specific or property-wide). */
function schedulesForRoom(room: Room): DisplaySchedule[] {
  const rows = getDb()
    .prepare('SELECT * FROM display_schedules WHERE property_id = ? AND (room_id IS NULL OR room_id = ?)')
    .all(room.propertyId, room.id) as Array<Record<string, string | number | null>>;
  return rows.map(mapScheduleRow);
}

export function createDisplaySchedule(input: {
  propertyId: string;
  roomId?: string | null;
  label?: unknown;
  targetMode: unknown;
  startAt: unknown;
  endAt: unknown;
  priority?: unknown;
}): DisplaySchedule {
  const property = getPropertyById(input.propertyId);
  if (!property) throw new NotFoundError('Property not found');
  if (input.roomId) {
    const room = getRoomById(input.roomId);
    if (!room || room.propertyId !== property.id) throw new ValidationError('Room not found in this property');
  }
  const targetMode = String(input.targetMode || '') as ResolvedScreenMode;
  if (!RESOLVED_MODES.includes(targetMode)) {
    throw new ValidationError(`targetMode must be one of ${RESOLVED_MODES.join(', ')}`);
  }
  let startAt: string | null;
  let endAt: string | null;
  try {
    startAt = normalizeZonedDateTime(input.startAt, property.timezone);
    endAt = normalizeZonedDateTime(input.endAt, property.timezone);
  } catch (err) {
    throw new ValidationError(err instanceof Error ? err.message : 'Invalid date-time');
  }
  if (!startAt || !endAt) throw new ValidationError('startAt and endAt are required');
  if (endAt <= startAt) throw new ValidationError('endAt must be after startAt');
  const priority = input.priority === undefined || input.priority === '' ? 10 : Number(input.priority);
  if (!Number.isInteger(priority) || priority < 0 || priority > 100) {
    throw new ValidationError('priority must be a whole number between 0 and 100');
  }
  const label = String(input.label ?? '').trim().slice(0, 120);
  const rec: DisplaySchedule = {
    id: `sch-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
    propertyId: property.id,
    roomId: input.roomId || null,
    label,
    targetMode,
    startAt,
    endAt,
    priority,
    createdAt: new Date().toISOString(),
  };
  getDb()
    .prepare(
      `INSERT INTO display_schedules (id, property_id, room_id, label, target_mode, start_at, end_at, priority, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(rec.id, rec.propertyId, rec.roomId, rec.label, rec.targetMode, rec.startAt, rec.endAt, rec.priority, rec.createdAt);
  return rec;
}

export function deleteDisplaySchedule(scheduleId: string): boolean {
  return getDb().prepare('DELETE FROM display_schedules WHERE id = ?').run(scheduleId).changes > 0;
}

const GUEST_MODES = new Set<ResolvedScreenMode>(['welcome', 'occasion', 'checkout']);

/**
 * The schedule in force for a room at `nowDate`: highest priority, then room-specific over
 * property-wide, then most recent. Guest modes (welcome/occasion/checkout) only apply while a
 * guest is in residence, so a schedule can never put an empty guest screen on a vacant room.
 */
export function getActiveDisplaySchedule(
  room: Room,
  property: Property,
  nowDate = new Date()
): DisplaySchedule | null {
  const now = nowDate.toISOString();
  const hasGuest = !!room.stay && room.stay.status === 'active' && !isStayPastCheckoutDeadline(room.stay, property, nowDate);
  const candidates = schedulesForRoom(room).filter(
    (sch) => sch.startAt <= now && now < sch.endAt && (!GUEST_MODES.has(sch.targetMode) || hasGuest)
  );
  candidates.sort(
    (a, b) =>
      b.priority - a.priority ||
      Number(Boolean(b.roomId)) - Number(Boolean(a.roomId)) ||
      b.createdAt.localeCompare(a.createdAt)
  );
  return candidates[0] || null;
}

// ---------- DETERMINISTIC SCREEN PRIORITY ENGINE ----------

export function resolveRoomMode(
  room: Room,
  property: Property,
  nowDate = new Date()
): ResolvedScreenMode {
  // Priority 1: Room Maintenance
  if (room.status === 'maintenance') {
    return 'maintenance';
  }

  // Priority 2: Active non-expired Screen Override from screen_overrides table
  const activeOverride = getActiveScreenOverride(room.id, nowDate);
  if (activeOverride) {
    return activeOverride.mode;
  }

  // Priority 2a: Display schedule in force (REQ-028). Guest modes require a guest in residence.
  const schedule = getActiveDisplaySchedule(room, property, nowDate);
  if (schedule) {
    return schedule.targetMode;
  }

  const stay = room.stay;
  if (!stay || stay.status === 'checked_out') {
    return 'vacant';
  }

  // A stay whose checkout deadline (date + time, property timezone) has passed is over,
  // whatever its manual mode says (AUD-021/022). The scheduler purges it; until then show vacant.
  if (isStayPastCheckoutDeadline(stay, property, nowDate)) {
    return 'vacant';
  }

  // Priority 2b: Explicit stay-level manual mode override
  if (stay.modeOverride && stay.modeOverride !== 'auto') {
    return stay.modeOverride;
  }

  // Priority 3: Checkout Reminder on Checkout Date (property timezone), until the deadline
  const nowStr = localDateInZone(nowDate, property.timezone);

  if (stay.checkOut && nowStr >= stay.checkOut) {
    return 'checkout';
  }

  // Priority 4: Active / Scheduled Special Occasion (respecting activeFrom / activeUntil windows)
  if (stay.occasion?.enabled) {
    const nowMs = nowDate.getTime();
    const fromMs = stay.occasion.activeFrom ? new Date(stay.occasion.activeFrom).getTime() : null;
    const untilMs = stay.occasion.activeUntil ? new Date(stay.occasion.activeUntil).getTime() : null;
    const withinStart = fromMs === null || Number.isNaN(fromMs) || nowMs >= fromMs;
    const withinEnd = untilMs === null || Number.isNaN(untilMs) || nowMs <= untilMs;
    if (withinStart && withinEnd) {
      return 'occasion';
    }
  }

  // Priority 5: Active Stay Welcome
  return 'welcome';
}

export function getStayCheckoutDeadline(stay: Stay, property: Property): Date | null {
  return computeCheckoutDeadline(
    stay.checkOut,
    stay.checkoutTime,
    property.timezone,
    property.defaultCheckoutTime
  );
}

/** True once now >= checkout deadline + optional AUTO_CHECKOUT_GRACE_MINUTES. */
export function isStayPastCheckoutDeadline(
  stay: Stay,
  property: Property,
  nowDate = new Date(),
  graceMs = 0
): boolean {
  if (stay.status !== 'active') return true;
  const deadline = getStayCheckoutDeadline(stay, property);
  if (!deadline) return false;
  return nowDate.getTime() >= deadline.getTime() + graceMs;
}

export { autoCheckoutGraceMs };

/** Instants (ms) at which this room's resolved mode may change. */
function modeBoundaries(room: Room, property: Property): number[] {
  const out: number[] = [];
  const push = (iso: string | undefined | null, deltaMs = 0) => {
    if (!iso) return;
    const ms = new Date(iso).getTime();
    if (!Number.isNaN(ms)) out.push(ms + deltaMs);
  };
  for (const o of listScreenOverrides([room.id])) push(o.expiresAt);
  for (const sch of schedulesForRoom(room)) {
    push(sch.startAt);
    push(sch.endAt);
  }
  const stay = room.stay;
  if (stay && stay.status === 'active') {
    push(stay.occasion?.activeFrom);
    push(stay.occasion?.activeUntil, 1); // window end is inclusive
    push(zonedWallTimeToInstant(stay.checkOut, 0, property.timezone)?.toISOString()); // checkout day starts
    push(getStayCheckoutDeadline(stay, property)?.toISOString());
  }
  return out;
}

/**
 * Upcoming mode transitions for a room within `horizonMs` (AUD-024/027). Each entry
 * is evaluated with the real priority engine, so the TV client can follow the
 * timeline offline without duplicating the rules.
 */
export function getModeTimeline(
  room: Room,
  property: Property,
  nowDate = new Date(),
  horizonMs = 48 * 3600 * 1000
): Array<{ at: string; mode: ResolvedScreenMode }> {
  const nowMs = nowDate.getTime();
  const points = [...new Set(modeBoundaries(room, property))]
    .filter((ms) => ms > nowMs && ms <= nowMs + horizonMs)
    .sort((a, b) => a - b);
  const timeline: Array<{ at: string; mode: ResolvedScreenMode }> = [];
  let previous = resolveRoomMode(room, property, nowDate);
  for (const ms of points) {
    const mode = resolveRoomMode(room, property, new Date(ms));
    if (mode !== previous) {
      timeline.push({ at: new Date(ms).toISOString(), mode });
      previous = mode;
    }
  }
  return timeline;
}

/** Earliest upcoming boundary across all rooms (for the scheduler), or null. */
export function nextModeBoundary(nowDate = new Date(), horizonMs = 48 * 3600 * 1000): Date | null {
  const nowMs = nowDate.getTime();
  let best: number | null = null;
  for (const room of listRooms()) {
    const property = getPropertyById(room.propertyId);
    if (!property) continue;
    for (const ms of modeBoundaries(room, property)) {
      if (ms > nowMs && ms <= nowMs + horizonMs && (best === null || ms < best)) best = ms;
    }
  }
  return best === null ? null : new Date(best);
}

/**
 * Two stays belong to the same booking when they share a reservation id, or (for
 * manual/legacy stays without one) the same guest name and check-in date.
 */
export function isSameBooking(a: Stay | null | undefined, b: Stay | null | undefined): boolean {
  if (!a || !b) return false;
  if (a.status !== 'active') return false;
  if (a.reservationId && b.reservationId) return a.reservationId === b.reservationId;
  if (a.externalBookingId && b.externalBookingId) return a.externalBookingId === b.externalBookingId;
  if (a.externalBookingId || b.externalBookingId) {
    if ((a.source === 'ical' || a.source === 'pms') && a.source === b.source) return false;
  }
  return a.guestName.trim().toLowerCase() === b.guestName.trim().toLowerCase() && a.checkIn === b.checkIn;
}

const SCREEN_MODES = new Set(['auto', 'welcome', 'occasion', 'checkout', 'vacant', 'maintenance']);
const OCCASION_TYPES = new Set(['birthday', 'anniversary', 'honeymoon', 'vip']);

/** Validate and normalise a stay submitted by the dashboard, iCal or a PMS (plan items 9/10). */
export function normalizeStayInput(input: Stay, property: Property): Stay {
  if (!input || typeof input !== 'object') throw new ValidationError('Stay payload must be an object');
  const guestName = String(input.guestName ?? '').trim();
  if (!guestName) throw new ValidationError('guestName is required');
  if (guestName.length > 80) throw new ValidationError('guestName must be at most 80 characters');
  const checkoutTime = input.checkoutTime ? String(input.checkoutTime) : property.defaultCheckoutTime;
  assertValidStayDates(input.checkIn, input.checkOut, checkoutTime);
  const modeOverride = input.modeOverride ?? 'auto';
  if (!SCREEN_MODES.has(modeOverride)) throw new ValidationError(`Unknown screen mode "${String(modeOverride)}"`);
  const status = input.status ?? 'active';
  if (status !== 'active' && status !== 'checked_out') throw new ValidationError('status must be active or checked_out');

  const rawOcc = input.occasion || { enabled: false, type: 'birthday', headline: '', message: '' };
  const type = rawOcc.type || 'birthday';
  if (!OCCASION_TYPES.has(type)) throw new ValidationError(`Unknown occasion type "${String(type)}"`);
  let activeFrom: string | null = null;
  let activeUntil: string | null = null;
  try {
    activeFrom = normalizeZonedDateTime(rawOcc.activeFrom, property.timezone);
    activeUntil = normalizeZonedDateTime(rawOcc.activeUntil, property.timezone);
  } catch (err) {
    throw new ValidationError(`Occasion window: ${err instanceof Error ? err.message : 'invalid date-time'}`);
  }
  if (activeFrom && activeUntil && activeUntil <= activeFrom) {
    throw new ValidationError('Occasion end must be after its start');
  }
  const occasion = {
    ...(rawOcc.id ? { id: String(rawOcc.id) } : {}),
    enabled: Boolean(rawOcc.enabled),
    type,
    headline: String(rawOcc.headline ?? '').slice(0, 120),
    message: String(rawOcc.message ?? '').slice(0, 500),
    ...(rawOcc.imageUrl ? { imageUrl: String(rawOcc.imageUrl) } : {}),
    ...(activeFrom ? { activeFrom } : {}),
    ...(activeUntil ? { activeUntil } : {}),
  } as Stay['occasion'];

  return {
    ...(input.reservationId ? { reservationId: String(input.reservationId) } : {}),
    ...(input.externalBookingId ? { externalBookingId: String(input.externalBookingId) } : {}),
    ...(input.guestId ? { guestId: String(input.guestId) } : {}),
    guestName,
    checkIn: input.checkIn,
    checkOut: input.checkOut,
    checkoutTime,
    ...(input.customWelcomeNote ? { customWelcomeNote: String(input.customWelcomeNote).slice(0, 500) } : {}),
    status,
    modeOverride,
    source: input.source === 'ical' || input.source === 'pms' ? input.source : 'manual',
    occasion,
  };
}

function mediaIdFromUrl(url: string | undefined): string | null {
  const m = /^\/api\/media\/([A-Za-z0-9_-]+)/.exec(url || '');
  return m && getMediaAssetById(m[1]) ? m[1] : null;
}

/** Erase guest-identifying text from an occasion record while keeping that it existed. */
function scrubOccasionRecord(where: string, ...params: string[]): void {
  getDb()
    .prepare(
      `UPDATE special_occasions SET headline = '', message = '', photo_asset_id = NULL, image_url = NULL,
         requested_start_at = NULL, requested_end_at = NULL, is_active = 0 WHERE ${where}`
    )
    .run(...params);
}

/**
 * Mirror the stay's occasion into special_occasions (AUD-016). Mutates `stay.occasion.id`.
 * Disabled occasions are deactivated and scrubbed of guest text.
 */
function syncOccasionRecord(stay: Stay, roomId: string, property: Property): void {
  const occ = stay.occasion;
  if (!stay.reservationId || !occ) return;
  const db = getDb();
  if (!occ.enabled) {
    if (occ.id) scrubOccasionRecord('id = ?', occ.id);
    delete occ.id;
    return;
  }
  // start_at / end_at are the effective window; requested_* keep what staff entered, so an
  // occasion "for the whole stay" follows the stay when it is extended.
  const startAt =
    occ.activeFrom || zonedWallTimeToInstant(stay.checkIn, 0, property.timezone)?.toISOString() || new Date().toISOString();
  const endAt =
    occ.activeUntil || getStayCheckoutDeadline(stay, property)?.toISOString() || new Date(Date.now() + 86400000).toISOString();
  const photo = mediaIdFromUrl(occ.imageUrl);
  const imageUrl = !photo && occ.imageUrl && !occ.imageUrl.startsWith('/api/media/') ? occ.imageUrl : null;
  const existing = occ.id
    ? (db.prepare('SELECT id FROM special_occasions WHERE id = ? AND reservation_id = ?').get(occ.id, stay.reservationId) as
        | { id: string }
        | undefined)
    : undefined;
  if (existing) {
    db.prepare(
      `UPDATE special_occasions SET type = ?, headline = ?, message = ?, photo_asset_id = ?, image_url = ?, start_at = ?, end_at = ?,
         requested_start_at = ?, requested_end_at = ?, is_active = 1 WHERE id = ?`
    ).run(occ.type, occ.headline, occ.message, photo, imageUrl, startAt, endAt, occ.activeFrom ?? null, occ.activeUntil ?? null, existing.id);
  } else {
    // One active occasion per stay: a new one retires (and scrubs) any previous one.
    scrubOccasionRecord('reservation_id = ? AND is_active = 1', stay.reservationId);
    occ.id = `occ-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
    db.prepare(
      `INSERT INTO special_occasions (id, reservation_id, room_id, type, headline, message, photo_asset_id, image_url,
         start_at, end_at, requested_start_at, requested_end_at, is_active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
    ).run(
      occ.id,
      stay.reservationId,
      roomId,
      occ.type,
      occ.headline,
      occ.message,
      photo,
      imageUrl,
      startAt,
      endAt,
      occ.activeFrom ?? null,
      occ.activeUntil ?? null,
      new Date().toISOString()
    );
  }
}

export function listSpecialOccasions(propertyId?: string | null): Array<SpecialOccasionRecord & { propertyId: string }> {
  const db = getDb();
  const sql = `SELECT o.*, r.property_id FROM special_occasions o JOIN rooms r ON r.id = o.room_id
               ${propertyId ? 'WHERE r.property_id = ?' : ''} ORDER BY o.start_at DESC LIMIT 200`;
  const rows = (propertyId ? db.prepare(sql).all(propertyId) : db.prepare(sql).all()) as Array<Record<string, string | number | null>>;
  return rows.map((r) => ({
    id: String(r.id),
    reservationId: String(r.reservation_id),
    roomId: String(r.room_id),
    propertyId: String(r.property_id),
    type: r.type as SpecialOccasionRecord['type'],
    headline: String(r.headline || ''),
    message: String(r.message || ''),
    photoAssetId: r.photo_asset_id ? String(r.photo_asset_id) : undefined,
    startAt: String(r.start_at),
    endAt: String(r.end_at),
    isActive: Number(r.is_active) === 1,
    createdAt: String(r.created_at),
  }));
}

export function getSpecialOccasionById(occasionId: string): { id: string; roomId: string; reservationId: string } | null {
  const r = getDb()
    .prepare('SELECT id, room_id, reservation_id FROM special_occasions WHERE id = ?')
    .get(occasionId) as Record<string, string> | undefined;
  return r ? { id: r.id, roomId: r.room_id, reservationId: r.reservation_id } : null;
}

/**
 * Create or update a room's live stay. Every live stay is backed by a reservation
 * (plan item 9): the stay is the TV projection, the reservation is the occupancy
 * record used by the conflict engine. Therefore:
 *  - dates and times are validated (ValidationError → 400);
 *  - the new window is conflict-checked against every OTHER open reservation of the
 *    room, including extensions of the current stay (AUD-009) and iCal/PMS stays;
 *  - a different booking is a turnover: the previous stay is purged first;
 *  - the guest token is server-controlled and re-issued on turnover.
 * Passing null (or a checked_out stay) checks the room out with the full purge.
 */
export function updateRoomStay(roomId: string, nextStay: Stay | null, actor = 'system'): Room | null {
  let room = getRoomById(roomId);
  if (!room) return null;
  if (!nextStay || nextStay.status === 'checked_out') {
    return room.stay ? checkoutAndPurgeRoom(room.id, actor) : room;
  }
  const property = getPropertyById(room.propertyId);
  if (!property) return null;
  const stay = normalizeStayInput(nextStay, property);

  // The guest token is server-controlled: never accept one from a client payload.
  const sameBooking = isSameBooking(room.stay, stay);
  if (sameBooking) {
    // Client editors may omit linkage fields; keep them so checkout still closes the reservation (AUD-008).
    stay.reservationId = stay.reservationId || room.stay?.reservationId;
    stay.guestId = stay.guestId || room.stay?.guestId;
    if (!stay.occasion.id && room.stay?.occasion?.id) stay.occasion.id = room.stay.occasion.id;
  } else {
    // A client cannot attach a new stay to some other existing reservation or guest.
    delete stay.reservationId;
    delete stay.guestId;
    delete stay.occasion.id;
  }

  // Conflict check BEFORE any mutation. The current stay's reservation is excluded: it is
  // either this same booking (being edited) or about to be purged by the turnover.
  if (hasConflictingReservation(room.id, stay.checkIn, stay.checkOut, [room.stay?.reservationId, stay.reservationId])) {
    throw new ConflictError(
      `Room already has a conflicting reservation overlapping ${stay.checkIn} → ${stay.checkOut}`
    );
  }

  if (room.stay && !sameBooking) {
    room = checkoutAndPurgeRoom(room.id, `${actor}:turnover`) || room;
  }
  stay.guestToken = sameBooking && room.stay?.guestToken ? room.stay.guestToken : generateGuestToken();

  const db = getDb();
  const linked = stay.reservationId ? getReservationById(stay.reservationId) : null;
  if (linked && linked.status === 'checked_in' && linked.roomId === room.id) {
    db.prepare(
      `UPDATE reservations SET check_in_date = ?, check_out_date = ?, checkout_time = ?, custom_welcome_note = ?,
         guest_token = ?, updated_at = ? WHERE id = ?`
    ).run(stay.checkIn, stay.checkOut, stay.checkoutTime, stay.customWelcomeNote ?? null, stay.guestToken, new Date().toISOString(), linked.id);
  } else {
    const guest = createGuest({ propertyId: room.propertyId, firstName: stay.guestName });
    const reservation = createReservation({
      propertyId: room.propertyId,
      roomId: room.id,
      guestId: guest.id,
      checkInDate: stay.checkIn,
      checkOutDate: stay.checkOut,
      checkoutTime: stay.checkoutTime,
      source: stay.source,
      customWelcomeNote: stay.customWelcomeNote,
      guestToken: stay.guestToken,
      status: 'checked_in',
    });
    stay.reservationId = reservation.id;
    stay.guestId = guest.id;
  }

  syncOccasionRecord(stay, room.id, property);
  room.status = room.status === 'maintenance' ? 'maintenance' : 'occupied';
  room.stay = stay;
  return saveRoom(room);
}

/** Attach / replace the special occasion of a room's current guest (REQ-018, AUD-015/016). */
export function setRoomOccasion(
  roomId: string,
  occasion: Partial<Stay['occasion']>,
  actor = 'system'
): Room {
  const room = getRoomById(roomId);
  if (!room) throw new NotFoundError('Room not found');
  if (!room.stay || room.stay.status !== 'active') {
    throw new ConflictError('Occasions can only be scheduled for a room with a guest in residence');
  }
  const next: Stay = {
    ...room.stay,
    occasion: {
      ...room.stay.occasion,
      ...occasion,
      enabled: occasion.enabled ?? true,
      type: occasion.type || room.stay.occasion?.type || 'birthday',
      headline: occasion.headline ?? '',
      message: occasion.message ?? '',
    },
  };
  return updateRoomStay(roomId, next, actor)!;
}

export function updateRoomIntegrations(
  roomId: string,
  patch: {
    icalUrl?: string;
    pmsRoomId?: string;
    wifiSsidOverride?: string;
    wifiPasswordOverride?: string;
    wifiSecurityOverride?: string;
    wifiHiddenOverride?: boolean | null;
  }
): Room | null {
  const room = getRoomById(roomId);
  if (!room) return null;
  if (patch.wifiSecurityOverride !== undefined) {
    const v = String(patch.wifiSecurityOverride || '');
    if (v && !WIFI_SECURITY_VALUES.has(v)) throw new ValidationError('Wi-Fi security must be one of WPA, WPA3, WEP, nopass');
    room.wifiSecurityOverride = (v || undefined) as Room['wifiSecurityOverride'];
  }
  if (patch.wifiHiddenOverride !== undefined) {
    room.wifiHiddenOverride = patch.wifiHiddenOverride === null ? undefined : Boolean(patch.wifiHiddenOverride);
  }
  if (patch.icalUrl !== undefined) {
    const url = String(patch.icalUrl ?? '').trim();
    if (url) {
      // Scheme checked here for immediate feedback; the address is checked at fetch time.
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        throw new ValidationError('iCal URL is not a valid URL');
      }
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        throw new ValidationError('iCal URL must start with https:// (or http://)');
      }
    }
    room.icalUrl = url || undefined;
  }
  if (patch.pmsRoomId !== undefined) room.pmsRoomId = patch.pmsRoomId.trim() || undefined;
  if (patch.wifiSsidOverride !== undefined)
    room.wifiSsidOverride = patch.wifiSsidOverride.trim() || undefined;
  if (patch.wifiPasswordOverride !== undefined)
    room.wifiPasswordOverride = patch.wifiPasswordOverride.trim() || undefined;
  return saveRoom(room);
}

export function checkoutAndPurgeRoom(roomId: string, actor = 'system'): Room | null {
  const room = getRoomById(roomId);
  if (!room) return null;
  const db = getDb();

  const prevGuest = room.stay?.guestName;
  const imgUrl = room.stay?.occasion?.imageUrl;
  if (imgUrl && (imgUrl.startsWith('/uploads/') || imgUrl.startsWith('/api/media/'))) {
    deleteMediaAssetFile(imgUrl);
  }

  // Mark linked reservation checked_out and clear guest_token
  if (room.stay?.reservationId) {
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE reservations SET status = 'checked_out', guest_token = NULL, greeting_name = NULL, mode_override = 'auto',
         checked_out_at = ?, updated_at = ? WHERE id = ? AND status = 'checked_in'`
    ).run(now, now, room.stay.reservationId);
  }
  // Occasion records keep only that an occasion existed; headline / message / photo are erased.
  scrubOccasionRecord(`room_id = ? AND (is_active = 1 OR headline != '' OR message != '')`, room.id);
  const prevGuestId = room.stay?.guestId;

  room.stay = null;
  if (room.status !== 'maintenance') {
    room.status = 'available';
  }
  saveRoom(room);

  logAudit({
    actor,
    action: 'CHECKOUT_PURGE',
    roomId: room.id,
    propertyId: room.propertyId,
    details: prevGuest
      ? `Checked out ${prevGuest}, revoked guest token & purged guest photos`
      : 'Room reset to vacant',
  });
  // Guest personal data is erased at checkout (REQ-020, DEC-031); the audit line above is
  // scrubbed with the rest of the guest's history.
  if (prevGuestId) eraseGuestAfterStay(prevGuestId, actor, prevGuest ? [prevGuest] : []);
  return room;
}

// ---------- SERVICE REQUESTS & ANALYTICS ----------

export function getServiceRequestById(requestId: string): ServiceRequest | null {
  const db = getDb();
  const r = db.prepare('SELECT * FROM service_requests WHERE id = ?').get(requestId) as
    | Record<string, string | null>
    | undefined;
  if (!r) return null;
  return {
    id: r.id!,
    propertyId: r.property_id!,
    roomId: r.room_id!,
    roomName: r.room_name!,
    roomNumber: r.room_number!,
    guestName: r.guest_name!,
    type: r.type as ServiceRequestType,
    title: r.title!,
    notes: r.notes || undefined,
    status: r.status as ServiceRequestStatus,
    createdAt: r.created_at!,
    updatedAt: r.updated_at!,
  };
}

export function createServiceRequest(input: {
  roomId: string;
  type: ServiceRequestType;
  title: string;
  notes?: string;
}): ServiceRequest {
  const room = getRoomById(input.roomId);
  if (!room) throw new Error('Room not found');
  const now = new Date().toISOString();
  const reqItem: ServiceRequest = {
    id: `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    propertyId: room.propertyId,
    roomId: room.id,
    roomName: room.name,
    roomNumber: room.roomNumber,
    guestName: room.stay?.guestName || 'In-Room Guest',
    type: input.type,
    title: input.title.trim(),
    notes: input.notes?.trim() || undefined,
    status: 'pending',
    createdAt: now,
    updatedAt: now,
  };
  const db = getDb();
  db.prepare(
    `INSERT INTO service_requests
      (id, property_id, room_id, room_name, room_number, guest_name, type, title, notes, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    reqItem.id,
    reqItem.propertyId,
    reqItem.roomId,
    reqItem.roomName,
    reqItem.roomNumber,
    reqItem.guestName,
    reqItem.type,
    reqItem.title,
    reqItem.notes ?? null,
    reqItem.status,
    reqItem.createdAt,
    reqItem.updatedAt
  );
  logAudit({
    actor: `guest:${room.roomNumber}`,
    action: 'SERVICE_REQUEST',
    roomId: room.id,
    propertyId: room.propertyId,
    details: `${reqItem.title}${reqItem.notes ? ` — ${reqItem.notes}` : ''}`,
  });
  return reqItem;
}

export function listServiceRequests(propertyId?: string | null, limit = 60): ServiceRequest[] {
  const db = getDb();
  const rows = propertyId
    ? (db
        .prepare('SELECT * FROM service_requests WHERE property_id = ? ORDER BY created_at DESC LIMIT ?')
        .all(propertyId, limit) as Array<Record<string, string | null>>)
    : (db
        .prepare('SELECT * FROM service_requests ORDER BY created_at DESC LIMIT ?')
        .all(limit) as Array<Record<string, string | null>>);

  return rows.map((r) => ({
    id: r.id!,
    propertyId: r.property_id!,
    roomId: r.room_id!,
    roomName: r.room_name!,
    roomNumber: r.room_number!,
    guestName: r.guest_name!,
    type: r.type as ServiceRequestType,
    title: r.title!,
    notes: r.notes || undefined,
    status: r.status as ServiceRequestStatus,
    createdAt: r.created_at!,
    updatedAt: r.updated_at!,
  }));
}

export function listRoomServiceRequests(roomId: string, limit = 15): ServiceRequest[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM service_requests WHERE room_id = ? ORDER BY created_at DESC LIMIT ?')
    .all(roomId, limit) as Array<Record<string, string | null>>;
  return rows.map((r) => ({
    id: r.id!,
    propertyId: r.property_id!,
    roomId: r.room_id!,
    roomName: r.room_name!,
    roomNumber: r.room_number!,
    guestName: r.guest_name!,
    type: r.type as ServiceRequestType,
    title: r.title!,
    notes: r.notes || undefined,
    status: r.status as ServiceRequestStatus,
    createdAt: r.created_at!,
    updatedAt: r.updated_at!,
  }));
}

export function updateServiceRequestStatus(
  requestId: string,
  status: ServiceRequestStatus
): ServiceRequest | null {
  const db = getDb();
  const now = new Date().toISOString();
  const res = db
    .prepare('UPDATE service_requests SET status = ?, updated_at = ? WHERE id = ?')
    .run(status, now, requestId);
  if (Number(res.changes) === 0) return null;
  return getServiceRequestById(requestId);
}

export function recordAnalyticsEvent(
  propertyId: string,
  roomId: string,
  eventType: 'tv_wake' | 'guide_open' | 'concierge_scan'
): void {
  const db = getDb();
  db.prepare(
    'INSERT INTO analytics_events (timestamp, property_id, room_id, event_type) VALUES (?, ?, ?, ?)'
  ).run(new Date().toISOString(), propertyId, roomId, eventType);
}

export function getAnalyticsSummary(propertyIds?: string[]): AnalyticsSummary {
  const db = getDb();
  const allRooms = listRooms();
  const filteredRooms = propertyIds
    ? allRooms.filter((r) => propertyIds.includes(r.propertyId))
    : allRooms;

  const activeOccasions = filteredRooms.filter(
    (r) => r.stay?.status === 'active' && r.stay.occasion?.enabled
  ).length;

  const events = db
    .prepare('SELECT property_id, event_type FROM analytics_events')
    .all() as Array<{ property_id: string; event_type: string }>;
  const scopedEvents = propertyIds
    ? events.filter((e) => propertyIds.includes(e.property_id))
    : events;

  const requests = db
    .prepare('SELECT property_id, status FROM service_requests')
    .all() as Array<{ property_id: string; status: string }>;
  const scopedReqs = propertyIds
    ? requests.filter((r) => propertyIds.includes(r.property_id))
    : requests;

  return {
    totalWakes: scopedEvents.filter((e) => e.event_type === 'tv_wake').length,
    guideOpens: scopedEvents.filter((e) => e.event_type === 'guide_open').length,
    conciergeScans: scopedEvents.filter((e) => e.event_type === 'concierge_scan').length,
    totalRequests: scopedReqs.length,
    pendingRequests: scopedReqs.filter((r) => r.status === 'pending').length,
    activeOccasions,
  };
}
