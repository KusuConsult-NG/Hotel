import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hashPassword } from './auth.js';
import type {
  AnalyticsSummary,
  AuditLogEntry,
  Property,
  ResolvedScreenMode,
  Room,
  ServiceRequest,
  ServiceRequestStatus,
  ServiceRequestType,
  Stay,
  StoreData,
  User,
  UserRole,
} from './types.js';

const DATA_DIR = path.resolve(process.cwd(), 'data');
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const DB_PATH = path.join(DATA_DIR, 'hotel-tv.db');
const LEGACY_JSON_PATH = path.join(DATA_DIR, 'store.json');

let dbInstance: DatabaseSync | null = null;

function ensureDirs() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

function getIsoDateOffset(daysOffset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysOffset);
  return d.toISOString().slice(0, 10);
}

function createSeedData(): StoreData {
  const today = getIsoDateOffset(0);
  const inTwoDays = getIsoDateOffset(2);
  const twoDaysAgo = getIsoDateOffset(-2);

  const smartcribsProperty: Property = {
    id: 'prop-smartcribs',
    name: 'smartcribs apartments',
    subtitle: 'MINI DUPLEX',
    locationLabel: 'Lagos State',
    type: 'shortlet',
    logoText: 'sf',
    latitude: 6.5244,
    longitude: 3.3792,
    timezone: 'Africa/Lagos',
    defaultCheckoutTime: '11:00 AM',
    wifiSsid: 'smartcribs everyday+',
    wifiPassword: 'sweetandsour',
    whatsappContact: '+234 802 603 7662',
    accentColor: '#9f1239',
    defaultWelcomeImage:
      'https://images.unsplash.com/photo-1618773928121-c32242e63f39?auto=format&fit=crop&w=1400&q=85',
    defaultCheckoutImage:
      'https://images.unsplash.com/photo-1590490360182-c33d57733427?auto=format&fit=crop&w=1400&q=85',
    defaultWelcomeNote:
      'Your comfort is all that matters to us. If you do not want to be bothered, please tap the DO NOT DISTURB switch by the door.',
    checkoutChecklist: [
      'Please check the wardrobe and bedside drawers for personal belongings',
      'Kindly drop the room key card at the reception desk upon departure',
      'Switch off AC units and ensure balcony doors are latched',
    ],
    farewellMessage:
      'We are sad to see you leave, but above all we truly appreciate your stay with us.',
    quietHours: '22:00–07:00',
    amenities: [
      { id: 'am-1', icon: 'wifi', title: 'Wi-Fi', subtitle: 'Fast & free' },
      { id: 'am-2', icon: 'tv', title: 'Smart TV', subtitle: 'Apps & streaming' },
      { id: 'am-3', icon: 'gym', title: 'Gym', subtitle: '24/7 Fitness' },
      { id: 'am-4', icon: 'pool', title: 'Pool', subtitle: 'Rooftop Deck' },
      { id: 'am-5', icon: 'kitchen', title: 'Kitchen', subtitle: 'Free Breakfast' },
    ],
    houseRules: [
      { id: 'hr-1', icon: 'no-smoking', label: 'No smoking' },
      { id: 'hr-2', icon: 'no-visitors', label: 'No loud visitors' },
      { id: 'hr-3', icon: 'no-pets', label: 'No pets' },
      { id: 'hr-4', icon: 'quiet', label: 'Keep it quiet at night' },
    ],
    guestGuide: [
      {
        id: 'gg-1',
        category: 'room',
        title: 'Do Not Disturb & Housekeeping',
        description:
          'Press the DND switch beside the entrance door for uninterrupted privacy. Housekeeping runs daily between 10:00 AM and 3:00 PM on request.',
        highlight: 'Switch by main door',
      },
      {
        id: 'gg-2',
        category: 'room',
        title: 'Smart TV & Streaming Apps',
        description:
          'Use the TV remote Home or App button to open Netflix, YouTube, or Prime Video. Your accounts are automatically cleared upon checkout.',
        highlight: 'Auto-wipe on checkout',
      },
      {
        id: 'gg-3',
        category: 'dining',
        title: 'Complimentary Breakfast',
        description:
          'Served fresh daily from 7:30 AM to 10:30 AM in the lounge or delivered directly to your apartment via WhatsApp concierge.',
        highlight: '7:30 AM – 10:30 AM',
      },
      {
        id: 'gg-4',
        category: 'services',
        title: '24/7 WhatsApp Concierge',
        description:
          'Need extra towels, airport pickup, late checkout, or a surprise celebration setup? Message our front desk anytime.',
        highlight: '+234 802 603 7662',
      },
      {
        id: 'gg-5',
        category: 'local',
        title: 'Pool & Fitness Studio',
        description:
          'Located on Level 2. Tap your room key card at the glass door for access. Towels are provided poolside.',
        highlight: 'Open 6:00 AM – 10:00 PM',
      },
    ],
  };

  const grandHotelProperty: Property = {
    id: 'prop-grand-horizon',
    name: 'Grand Horizon Hotel',
    subtitle: 'EXECUTIVE WING',
    locationLabel: 'Victoria Island',
    type: 'hotel',
    logoText: 'GH',
    latitude: 6.4281,
    longitude: 3.4219,
    timezone: 'Africa/Lagos',
    defaultCheckoutTime: '12:00 PM',
    wifiSsid: 'GrandHorizon_Guest_5G',
    wifiPassword: 'horizon2026',
    whatsappContact: '+234 809 555 0140',
    accentColor: '#1e3a5f',
    defaultWelcomeImage:
      'https://images.unsplash.com/photo-1582719478250-c89cae4dc85b?auto=format&fit=crop&w=1400&q=85',
    defaultCheckoutImage:
      'https://images.unsplash.com/photo-1566073771259-6a8506099945?auto=format&fit=crop&w=1400&q=85',
    defaultWelcomeNote:
      'Welcome to Grand Horizon Hotel. Dial 0 on your bedside phone or message our concierge for 24-hour room service and spa bookings.',
    checkoutChecklist: [
      'Review your express folio via reception or WhatsApp concierge',
      'Check the in-room safe and wardrobe for passports and chargers',
      'Leave key cards at the Lobby Concierge desk for express checkout',
    ],
    farewellMessage:
      'Thank you for choosing Grand Horizon Hotel. Safe travels and we look forward to welcoming you back.',
    quietHours: '23:00–07:00',
    amenities: [
      { id: 'gh-1', icon: 'wifi', title: 'Fiber Wi-Fi', subtitle: '1 Gbps free' },
      { id: 'gh-2', icon: 'tv', title: '4K Smart TV', subtitle: 'Netflix & Cast' },
      { id: 'gh-3', icon: 'spa', title: 'Wellness Spa', subtitle: 'Level 4' },
      { id: 'gh-4', icon: 'pool', title: 'Infinity Pool', subtitle: 'Rooftop' },
      { id: 'gh-5', icon: 'concierge', title: 'Room Service', subtitle: '24/7 Dining' },
    ],
    houseRules: [
      { id: 'ghr-1', icon: 'no-smoking', label: 'Non-smoking suite' },
      { id: 'ghr-2', icon: 'no-pets', label: 'No pets' },
      { id: 'ghr-3', icon: 'quiet', label: 'Quiet hours after 23:00' },
    ],
    guestGuide: [
      {
        id: 'ghg-1',
        category: 'dining',
        title: 'In-Room Dining (24/7)',
        description:
          'Continental, West African, and grill specialties delivered within 30 minutes. Dial 201 or message WhatsApp Concierge.',
        highlight: 'Ext. 201',
      },
      {
        id: 'ghg-2',
        category: 'services',
        title: 'Wellness Spa & Sauna',
        description:
          'Book a deep-tissue massage or hammam session on Level 4. In-house guests receive 15% off morning bookings.',
        highlight: 'Level 4 · 8 AM – 9 PM',
      },
      {
        id: 'ghg-3',
        category: 'room',
        title: 'Express Checkout & Airport Transfer',
        description:
          'Chauffeur airport transfers can be scheduled 2 hours prior to departure through our concierge.',
        highlight: 'Dial 0 for Concierge',
      },
    ],
  };

  const rooms: Room[] = [
    {
      id: 'mini-duplex-1',
      propertyId: 'prop-smartcribs',
      name: 'Mini Duplex 101',
      roomNumber: '101',
      pmsRoomId: 'SC-101',
      stay: {
        guestName: 'Olabisi',
        checkIn: today,
        checkOut: inTwoDays,
        checkoutTime: '11:00 AM',
        status: 'active',
        modeOverride: 'auto',
        source: 'manual',
        occasion: {
          enabled: false,
          type: 'birthday',
          headline: 'Happy Birthday, Olabisi',
          message: 'Plans have been made to make today a memorable one. More surprises are coming.',
        },
      },
    },
    {
      id: 'mini-duplex-2',
      propertyId: 'prop-smartcribs',
      name: 'Mini Duplex 102',
      roomNumber: '102',
      pmsRoomId: 'SC-102',
      stay: {
        guestName: 'Sharon',
        checkIn: today,
        checkOut: inTwoDays,
        checkoutTime: '11:00 AM',
        status: 'active',
        modeOverride: 'occasion',
        source: 'manual',
        occasion: {
          enabled: true,
          type: 'birthday',
          headline: 'Happy Birthday, Sharon',
          message:
            'Plans have been made to make today a memorable one. More surprises are coming.',
          imageUrl:
            'https://images.unsplash.com/photo-1531123897727-8f129e1688ce?auto=format&fit=crop&w=1000&q=85',
        },
      },
    },
    {
      id: 'mini-duplex-3',
      propertyId: 'prop-smartcribs',
      name: 'Mini Duplex 103',
      roomNumber: '103',
      pmsRoomId: 'SC-103',
      stay: {
        guestName: 'Olabisi',
        checkIn: twoDaysAgo,
        checkOut: today,
        checkoutTime: '11:00 AM',
        status: 'active',
        modeOverride: 'checkout',
        source: 'manual',
        occasion: {
          enabled: false,
          type: 'birthday',
          headline: '',
          message: '',
        },
      },
    },
    {
      id: 'exec-suite-402',
      propertyId: 'prop-grand-horizon',
      name: 'Executive Suite 402',
      roomNumber: '402',
      pmsRoomId: 'GH-402',
      stay: {
        guestName: 'Dr. Adeyemi',
        checkIn: today,
        checkOut: inTwoDays,
        checkoutTime: '12:00 PM',
        status: 'active',
        modeOverride: 'auto',
        source: 'pms',
        occasion: {
          enabled: false,
          type: 'vip',
          headline: 'Welcome Back, Dr. Adeyemi',
          message:
            'Complimentary lounge access and late checkout have been arranged for your stay.',
        },
      },
    },
  ];

  return {
    properties: [smartcribsProperty, grandHotelProperty],
    rooms,
  };
}

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;
  ensureDirs();
  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      property_id TEXT,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS properties (
      id TEXT PRIMARY KEY,
      data_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS rooms (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL,
      pms_room_id TEXT,
      data_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      timestamp TEXT NOT NULL,
      actor TEXT NOT NULL,
      action TEXT NOT NULL,
      room_id TEXT,
      property_id TEXT,
      details TEXT
    );

    CREATE TABLE IF NOT EXISTS service_requests (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL,
      room_id TEXT NOT NULL,
      room_name TEXT NOT NULL,
      room_number TEXT NOT NULL,
      guest_name TEXT NOT NULL,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      notes TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS analytics_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      timestamp TEXT NOT NULL,
      property_id TEXT NOT NULL,
      room_id TEXT NOT NULL,
      event_type TEXT NOT NULL
    );
  `);

  dbInstance = db;

  // Seed properties & rooms if empty (migrating from legacy JSON if present)
  const propCount = db.prepare('SELECT COUNT(*) as c FROM properties').get() as { c: number };
  if (propCount.c === 0) {
    let initial: StoreData;
    if (fs.existsSync(LEGACY_JSON_PATH)) {
      try {
        initial = JSON.parse(fs.readFileSync(LEGACY_JSON_PATH, 'utf-8')) as StoreData;
      } catch {
        initial = createSeedData();
      }
    } else {
      initial = createSeedData();
    }

    const now = new Date().toISOString();
    const insertProp = db.prepare(
      'INSERT INTO properties (id, data_json, updated_at) VALUES (?, ?, ?)'
    );
    const insertRoom = db.prepare(
      'INSERT INTO rooms (id, property_id, pms_room_id, data_json, updated_at) VALUES (?, ?, ?, ?, ?)'
    );

    for (const p of initial.properties) {
      insertProp.run(p.id, JSON.stringify(p), now);
    }
    for (const r of initial.rooms) {
      const prop = initial.properties.find((p) => p.id === r.propertyId);
      const pmsId = r.pmsRoomId || `${(prop?.logoText || 'RM').toUpperCase()}-${r.roomNumber}`;
      const normalizedRoom = { ...r, pmsRoomId: pmsId };
      insertRoom.run(r.id, r.propertyId, pmsId, JSON.stringify(normalizedRoom), now);
    }
  }

  // Seed default users if empty
  const userCount = db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number };
  if (userCount.c === 0) {
    const now = new Date().toISOString();
    const insertUser = db.prepare(
      'INSERT INTO users (id, email, name, role, property_id, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    insertUser.run(
      'usr-admin',
      'admin@smarthoteltv.com',
      'Platform Super Admin',
      'super_admin',
      null,
      hashPassword(process.env.DEFAULT_ADMIN_PASSWORD || 'admin123'),
      now
    );
    insertUser.run(
      'usr-desk-smartcribs',
      'frontdesk@smartcribs.com',
      'SmartCribs Front Desk',
      'receptionist',
      'prop-smartcribs',
      hashPassword('desk123'),
      now
    );
    insertUser.run(
      'usr-mgr-horizon',
      'manager@grandhorizon.com',
      'Grand Horizon Manager',
      'manager',
      'prop-grand-horizon',
      hashPassword('manager123'),
      now
    );
  }

  return db;
}

// ---------- USERS & AUDIT ----------

export function findUserByEmail(email: string): (User & { passwordHash: string }) | null {
  const db = getDb();
  const row = db
    .prepare(
      'SELECT id, email, name, role, property_id, password_hash, created_at FROM users WHERE lower(email) = lower(?)'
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

export function listUsers(): User[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT id, email, name, role, property_id, created_at FROM users ORDER BY created_at')
    .all() as Array<{
    id: string;
    email: string;
    name: string;
    role: UserRole;
    property_id: string | null;
    created_at: string;
  }>;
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
  const existing = findUserByEmail(input.email);
  if (existing) {
    throw new Error('A user with this email already exists');
  }
  const user: User = {
    id: `usr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    email: input.email.trim().toLowerCase(),
    name: input.name.trim(),
    role: input.role,
    propertyId: input.role === 'super_admin' ? null : input.propertyId,
    createdAt: new Date().toISOString(),
  };
  db.prepare(
    'INSERT INTO users (id, email, name, role, property_id, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(
    user.id,
    user.email,
    user.name,
    user.role,
    user.propertyId,
    hashPassword(input.password),
    user.createdAt
  );
  return user;
}

export function deleteUser(userId: string): boolean {
  const db = getDb();
  const res = db.prepare('DELETE FROM users WHERE id = ?').run(userId);
  return Number(res.changes) > 0;
}

// ---------- GUEST SERVICE REQUESTS & ANALYTICS ----------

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
  const row = db
    .prepare('SELECT * FROM service_requests WHERE id = ?')
    .get(requestId) as Record<string, string | null> | undefined;
  if (!row) return null;
  return {
    id: row.id!,
    propertyId: row.property_id!,
    roomId: row.room_id!,
    roomName: row.room_name!,
    roomNumber: row.room_number!,
    guestName: row.guest_name!,
    type: row.type as ServiceRequestType,
    title: row.title!,
    notes: row.notes || undefined,
    status: row.status as ServiceRequestStatus,
    createdAt: row.created_at!,
    updatedAt: row.updated_at!,
  };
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

export function getRecentAuditLogs(limit = 40): AuditLogEntry[] {
  const db = getDb();
  const rows = db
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
  }>;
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

export function getRoomByPmsId(pmsRoomId: string): Room | null {
  const db = getDb();
  const row = db
    .prepare('SELECT data_json FROM rooms WHERE lower(pms_room_id) = lower(?)')
    .get(pmsRoomId) as { data_json: string } | undefined;
  return row ? (JSON.parse(row.data_json) as Room) : null;
}

export function saveRoom(room: Room): Room {
  const db = getDb();
  db.prepare(
    'UPDATE rooms SET property_id = ?, pms_room_id = ?, data_json = ?, updated_at = ? WHERE id = ?'
  ).run(
    room.propertyId,
    room.pmsRoomId || null,
    JSON.stringify(room),
    new Date().toISOString(),
    room.id
  );
  return room;
}

export function resolveRoomMode(room: Room, property: Property): ResolvedScreenMode {
  const stay = room.stay;
  if (!stay || stay.status === 'checked_out') {
    return 'vacant';
  }
  if (stay.modeOverride && stay.modeOverride !== 'auto') {
    return stay.modeOverride;
  }
  if (stay.occasion?.enabled) {
    return 'occasion';
  }
  const nowStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: property.timezone || 'UTC',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

  if (stay.checkOut && nowStr >= stay.checkOut) {
    return 'checkout';
  }
  return 'welcome';
}

export function updateRoomStay(roomId: string, nextStay: Stay | null): Room | null {
  const room = getRoomById(roomId);
  if (!room) return null;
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

  const prevGuest = room.stay?.guestName;
  const imgUrl = room.stay?.occasion?.imageUrl;
  if (imgUrl && imgUrl.startsWith('/uploads/')) {
    const filename = path.basename(imgUrl);
    const fullPath = path.join(UPLOADS_DIR, filename);
    if (fs.existsSync(fullPath)) {
      try {
        fs.unlinkSync(fullPath);
      } catch {
        // ignore unlink errors
      }
    }
  }

  room.stay = null;
  saveRoom(room);
  logAudit({
    actor,
    action: 'CHECKOUT_PURGE',
    roomId: room.id,
    propertyId: room.propertyId,
    details: prevGuest ? `Checked out ${prevGuest} & purged guest PII/photos` : 'Room reset to vacant',
  });
  return room;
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
  return updated;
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
    pmsRoomId: `${prop.logoText.toUpperCase()}-${roomNumber}`,
    stay: null,
  };
  const db = getDb();
  db.prepare(
    'INSERT INTO rooms (id, property_id, pms_room_id, data_json, updated_at) VALUES (?, ?, ?, ?, ?)'
  ).run(room.id, room.propertyId, room.pmsRoomId || null, JSON.stringify(room), new Date().toISOString());
  return room;
}

export function addProperty(input: {
  name: string;
  subtitle: string;
  locationLabel: string;
  type: 'hotel' | 'shortlet';
  wifiSsid: string;
  wifiPassword: string;
  whatsappContact: string;
}): Property {
  const existing = listProperties();
  const template = existing[0] || createSeedData().properties[0];
  const id = `prop-${input.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36).slice(-3)}`;
  const property: Property = {
    ...template,
    id,
    name: input.name,
    subtitle: input.subtitle || (input.type === 'hotel' ? 'LUXURY SUITE' : 'SERVICED APARTMENT'),
    locationLabel: input.locationLabel || 'Lagos State',
    type: input.type,
    logoText:
      input.name
        .split(/\s+/)
        .slice(0, 2)
        .map((w) => w[0]?.toUpperCase() || '')
        .join('') || 'HT',
    wifiSsid: input.wifiSsid || 'Guest_WiFi',
    wifiPassword: input.wifiPassword || 'welcome123',
    whatsappContact: input.whatsappContact || '',
    accentColor: input.type === 'hotel' ? '#1e3a5f' : '#9f1239',
  };
  const db = getDb();
  db.prepare('INSERT INTO properties (id, data_json, updated_at) VALUES (?, ?, ?)').run(
    property.id,
    JSON.stringify(property),
    new Date().toISOString()
  );
  return property;
}
