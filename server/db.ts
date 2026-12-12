import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hashPassword, verifyPassword } from './auth.js';
import { autoCheckoutGraceMs, computeCheckoutDeadline, localDateInZone } from './time.js';
import type {
  AnalyticsSummary,
  AuditLogEntry,
  DeviceRecord,
  DisplayTemplate,
  Guest,
  MediaAsset,
  Property,
  Reservation,
  ReservationStatus,
  ResolvedScreenMode,
  Room,
  ScreenOverrideRecord,
  ServiceRequest,
  ServiceRequestStatus,
  ServiceRequestType,
  Stay,
  User,
  UserRole,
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
    db.exec(sql);
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
      file,
      new Date().toISOString()
    );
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

export function listProperties(): Property[] {
  const db = getDb();
  const rows = db.prepare('SELECT data_json FROM properties ORDER BY rowid').all() as Array<{
    data_json: string;
  }>;
  return rows.map((r) => JSON.parse(r.data_json) as Property);
}

export function getPropertyById(propertyId: string): Property | null {
  const db = getDb();
  const row = db.prepare('SELECT data_json FROM properties WHERE id = ?').get(propertyId) as
    | { data_json: string }
    | undefined;
  return row ? (JSON.parse(row.data_json) as Property) : null;
}

function syncNormalizedPropertyTables(property: Property) {
  const db = getDb();
  // Sync amenities
  db.prepare('DELETE FROM amenities WHERE property_id = ?').run(property.id);
  const insAm = db.prepare(
    'INSERT INTO amenities (id, property_id, icon, title, subtitle, sort_order) VALUES (?, ?, ?, ?, ?, ?)'
  );
  property.amenities.forEach((a, i) =>
    insAm.run(`${property.id}-${a.id}`, property.id, a.icon, a.title, a.subtitle, i)
  );

  // Sync house_rules
  db.prepare('DELETE FROM house_rules WHERE property_id = ?').run(property.id);
  const insHr = db.prepare(
    'INSERT INTO house_rules (id, property_id, icon, label, sort_order) VALUES (?, ?, ?, ?, ?)'
  );
  property.houseRules.forEach((h, i) =>
    insHr.run(`${property.id}-${h.id}`, property.id, h.icon, h.label, i)
  );

  // Sync guest_guide_content
  db.prepare('DELETE FROM guest_guide_content WHERE property_id = ?').run(property.id);
  const insGg = db.prepare(
    'INSERT INTO guest_guide_content (id, property_id, category, title, description, highlight, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  property.guestGuide.forEach((g, i) =>
    insGg.run(
      `${property.id}-${g.id}`,
      property.id,
      g.category,
      g.title,
      g.description,
      g.highlight ?? null,
      i
    )
  );

  // Sync default wifi_configurations
  db.prepare('DELETE FROM wifi_configurations WHERE property_id = ? AND room_id IS NULL').run(
    property.id
  );
  db.prepare(
    'INSERT INTO wifi_configurations (id, property_id, room_id, ssid, password, security_type, updated_at) VALUES (?, ?, NULL, ?, ?, ?, ?)'
  ).run(
    `wifi-${property.id}`,
    property.id,
    property.wifiSsid,
    property.wifiPassword,
    property.wifiPassword ? 'WPA' : 'nopass',
    new Date().toISOString()
  );
}

export function insertPropertyRecord(property: Property): Property {
  const db = getDb();
  db.prepare('INSERT INTO properties (id, slug, data_json, updated_at) VALUES (?, ?, ?, ?)').run(
    property.id,
    property.id,
    JSON.stringify(property),
    new Date().toISOString()
  );
  syncNormalizedPropertyTables(property);
  return property;
}

export function updateProperty(propertyId: string, patch: Partial<Property>): Property | null {
  const current = getPropertyById(propertyId);
  if (!current) return null;
  const updated: Property = { ...current, ...patch, id: propertyId };
  const db = getDb();
  db.prepare('UPDATE properties SET data_json = ?, updated_at = ? WHERE id = ?').run(
    JSON.stringify(updated),
    new Date().toISOString(),
    propertyId
  );
  syncNormalizedPropertyTables(updated);
  return updated;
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
    whatsappContact: input.whatsappContact || '',
    accentColor: input.type === 'hotel' ? '#1e3a5f' : '#9f1239',
    defaultWelcomeImage:
      'https://images.unsplash.com/photo-1618773928121-c32242e63f39?auto=format&fit=crop&w=1400&q=85',
    defaultCheckoutImage:
      'https://images.unsplash.com/photo-1590490360182-c33d57733427?auto=format&fit=crop&w=1400&q=85',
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

export function listRooms(propertyId?: string | null): Room[] {
  const db = getDb();
  const rows = propertyId
    ? (db
        .prepare('SELECT data_json FROM rooms WHERE property_id = ? ORDER BY rowid')
        .all(propertyId) as Array<{ data_json: string }>)
    : (db.prepare('SELECT data_json FROM rooms ORDER BY rowid').all() as Array<{
        data_json: string;
      }>);
  return rows.map((r) => JSON.parse(r.data_json) as Room);
}

export function getRoomById(roomId: string): Room | null {
  const db = getDb();
  const row = db.prepare('SELECT data_json FROM rooms WHERE id = ?').get(roomId) as
    | { data_json: string }
    | undefined;
  return row ? (JSON.parse(row.data_json) as Room) : null;
}

export function getRoomByPmsId(pmsRoomId: string, propertyId: string): Room | null {
  const db = getDb();
  const row = db
    .prepare('SELECT data_json FROM rooms WHERE lower(pms_room_id) = lower(?) AND property_id = ?')
    .get(pmsRoomId, propertyId) as { data_json: string } | undefined;
  return row ? (JSON.parse(row.data_json) as Room) : null;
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

export function insertRoomRecord(room: Room): Room {
  const db = getDb();
  db.prepare(
    'INSERT INTO rooms (id, property_id, room_number, status, pms_room_id, data_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(
    room.id,
    room.propertyId,
    room.roomNumber,
    room.status || (room.stay ? 'occupied' : 'available'),
    room.pmsRoomId || null,
    JSON.stringify(room),
    new Date().toISOString()
  );
  return room;
}

export function saveRoom(room: Room): Room {
  const db = getDb();
  const status = room.status || (room.stay ? 'occupied' : 'available');
  db.prepare(
    'UPDATE rooms SET property_id = ?, room_number = ?, status = ?, pms_room_id = ?, data_json = ?, updated_at = ? WHERE id = ?'
  ).run(
    room.propertyId,
    room.roomNumber,
    status,
    room.pmsRoomId || null,
    JSON.stringify({ ...room, status }),
    new Date().toISOString(),
    room.id
  );
  return { ...room, status };
}

export function addRoom(propertyId: string, name: string, roomNumber: string): Room | null {
  const prop = getPropertyById(propertyId);
  if (!prop) return null;
  const slug = `${propertyId.replace('prop-', '')}-${roomNumber
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36).slice(-3)}`;
  const room: Room = {
    id: slug,
    propertyId,
    name,
    roomNumber,
    status: 'available',
    pmsRoomId: `${prop.logoText.toUpperCase()}-${roomNumber}`,
    stay: null,
  };
  return insertRoomRecord(room);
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

export function hasConflictingReservation(
  roomId: string,
  checkInDate: string,
  checkOutDate: string,
  excludeReservationId?: string
): boolean {
  const db = getDb();
  // Overlap condition for hotel nights: existing.check_in_date < new.check_out_date AND existing.check_out_date > new.check_in_date
  const row = excludeReservationId
    ? (db
        .prepare(
          `SELECT id FROM reservations
           WHERE room_id = ? AND status IN ('created', 'checked_in')
             AND id != ?
             AND check_in_date < ? AND check_out_date > ?
           LIMIT 1`
        )
        .get(roomId, excludeReservationId, checkOutDate, checkInDate) as { id: string } | undefined)
    : (db
        .prepare(
          `SELECT id FROM reservations
           WHERE room_id = ? AND status IN ('created', 'checked_in')
             AND check_in_date < ? AND check_out_date > ?
           LIMIT 1`
        )
        .get(roomId, checkOutDate, checkInDate) as { id: string } | undefined);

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
}): Reservation {
  if (input.checkOutDate <= input.checkInDate) {
    throw new Error('Checkout date must be after check-in date');
  }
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
    status: 'created',
    source: input.source || 'manual',
    customWelcomeNote: input.customWelcomeNote,
    createdAt: now,
  };
  db.prepare(
    `INSERT INTO reservations
      (id, property_id, room_id, guest_id, check_in_date, check_out_date, checkout_time, status, source, custom_welcome_note, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
    res.customWelcomeNote ?? null,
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
  return rows.map((r) => ({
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
  }));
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

export function listDevices(propertyId?: string | null): DeviceRecord[] {
  const db = getDb();
  const rows = propertyId
    ? (db
        .prepare('SELECT * FROM devices WHERE property_id = ? ORDER BY created_at DESC')
        .all(propertyId) as Array<Record<string, string | null>>)
    : (db.prepare('SELECT * FROM devices ORDER BY created_at DESC').all() as Array<
        Record<string, string | null>
      >);
  return rows.map((r) => ({
    id: r.id!,
    propertyId: r.property_id!,
    roomId: r.room_id!,
    platform: (r.platform as DeviceRecord['platform']) || 'smart-tv',
    name: r.name!,
    status: (r.status as DeviceRecord['status']) || 'offline',
    appVersion: r.app_version || undefined,
    lastHeartbeatAt: r.last_heartbeat_at || undefined,
    createdAt: r.created_at!,
  }));
}

export function getDeviceById(deviceId: string): DeviceRecord | null {
  const db = getDb();
  const r = db.prepare('SELECT * FROM devices WHERE id = ?').get(deviceId) as
    | Record<string, string | null>
    | undefined;
  if (!r) return null;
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

export function updateRoomStay(roomId: string, nextStay: Stay | null, actor = 'system'): Room | null {
  let room = getRoomById(roomId);
  if (!room) return null;
  if (nextStay) {
    // The guest token is server-controlled: never accept one from a client payload.
    // It is kept only when the stay is the same booking; a different guest is a turnover:
    // the previous stay is purged first (photos, reservation token) and a fresh token issued.
    const sameBooking = isSameBooking(room.stay, nextStay);
    if (room.stay && !sameBooking) {
      room = checkoutAndPurgeRoom(room.id, `${actor}:turnover`) || room;
    }
    nextStay.guestToken = sameBooking && room.stay?.guestToken ? room.stay.guestToken : generateGuestToken();
    if (sameBooking) {
      // Client editors may omit linkage fields; keep them so checkout still closes the reservation (AUD-008).
      nextStay.reservationId = nextStay.reservationId || room.stay?.reservationId;
      nextStay.guestId = nextStay.guestId || room.stay?.guestId;
    }
    room.status = room.status === 'maintenance' ? 'maintenance' : 'occupied';
  } else {
    room.status = room.status === 'maintenance' ? 'maintenance' : 'available';
  }
  room.stay = nextStay;
  return saveRoom(room);
}

export function updateRoomIntegrations(
  roomId: string,
  patch: { icalUrl?: string; pmsRoomId?: string; wifiSsidOverride?: string; wifiPasswordOverride?: string }
): Room | null {
  const room = getRoomById(roomId);
  if (!room) return null;
  if (patch.icalUrl !== undefined) room.icalUrl = patch.icalUrl.trim() || undefined;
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
      `UPDATE reservations SET status = 'checked_out', guest_token = NULL, checked_out_at = ?, updated_at = ? WHERE id = ?`
    ).run(now, now, room.stay.reservationId);
  }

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
