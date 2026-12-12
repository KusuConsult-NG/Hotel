import cors from 'cors';
import express, { type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import {
  issueDeviceToken,
  issueUserToken,
  requireAuth,
  verifyDeviceToken,
  verifyPassword,
  type AuthedRequest,
} from './auth.js';
import {
  UPLOADS_DIR,
  addProperty,
  addRoom,
  checkoutAndPurgeRoom,
  createServiceRequest,
  createUser,
  deleteUser,
  findUserByEmail,
  getAnalyticsSummary,
  getDb,
  getPropertyById,
  getRecentAuditLogs,
  getRoomById,
  listProperties,
  listRoomServiceRequests,
  listRooms,
  listServiceRequests,
  listUsers,
  logAudit,
  recordAnalyticsEvent,
  resolveRoomMode,
  saveRoom,
  updateProperty,
  updateRoomIntegrations,
  updateRoomStay,
  updateServiceRequestStatus,
} from './db.js';
import { processPmsWebhook, syncRoomIcal, type PmsWebhookPayload } from './integrations.js';
import { runMaintenanceCycle, startBackgroundScheduler } from './scheduler.js';
import type {
  PairingSession,
  ServiceRequestStatus,
  ServiceRequestType,
  Stay,
  TvPayload,
  UserRole,
} from './types.js';
import { getWeatherForecast } from './weather.js';

const app = express();
const PORT = Number(process.env.PORT || 3001);
const PMS_WEBHOOK_SECRET = process.env.PMS_WEBHOOK_SECRET || 'demo-pms-secret';
const REQUIRE_DEVICE_TOKEN = process.env.REQUIRE_DEVICE_TOKEN === 'true';

app.use(cors());
app.use(express.json({ limit: '10mb' }));

// Initialize SQLite database & seed default data
getDb();
app.use('/uploads', express.static(UPLOADS_DIR));

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '.jpg').toLowerCase() || '.jpg';
    const safeExt = ['.jpg', '.jpeg', '.png', '.webp', '.gif'].includes(ext) ? ext : '.jpg';
    cb(null, `img-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${safeExt}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 12 * 1024 * 1024 },
});

// Active SSE connections per roomId
const roomClients = new Map<string, Set<Response>>();
const pairingSessions = new Map<string, PairingSession>();

function generatePairingCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const part = (n: number) =>
    Array.from({ length: n }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  return `${part(3)}-${part(3)}`;
}

async function buildTvPayload(roomId: string): Promise<TvPayload | null> {
  const room = getRoomById(roomId);
  if (!room) return null;
  const property = getPropertyById(room.propertyId);
  if (!property) return null;

  const weather = await getWeatherForecast(
    property.latitude,
    property.longitude,
    property.locationLabel
  );

  return {
    property,
    room,
    resolvedMode: resolveRoomMode(room, property),
    effectiveWifi: {
      ssid: room.wifiSsidOverride || property.wifiSsid,
      password: room.wifiPasswordOverride || property.wifiPassword,
    },
    weather,
    serverTime: new Date().toISOString(),
  };
}

function sendSseEvent(res: Response, event: string, data: unknown) {
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

async function broadcastRoomUpdate(roomId: string, event = 'update') {
  const clients = roomClients.get(roomId);
  if (!clients || clients.size === 0) return;
  const payload = await buildTvPayload(roomId);
  if (!payload) return;
  for (const res of clients) {
    sendSseEvent(res, event, payload);
  }
}

async function broadcastPropertyUpdate(propertyId: string) {
  const rooms = listRooms(propertyId);
  await Promise.all(rooms.map((r) => broadcastRoomUpdate(r.id, 'update')));
}

function canAccessProperty(req: AuthedRequest, propertyId: string): boolean {
  if (!req.user) return false;
  if (req.user.role === 'super_admin' || !req.user.propertyId) return true;
  return req.user.propertyId === propertyId;
}

// ---------- HEALTH & AUTH ENDPOINTS ----------

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    uptimeSeconds: Math.round(process.uptime()),
    activeDisplays: Array.from(roomClients.values()).reduce((sum, s) => sum + s.size, 0),
    timestamp: new Date().toISOString(),
  });
});

app.post('/api/auth/login', (req, res) => {
  const email = String(req.body?.email || '').trim();
  const password = String(req.body?.password || '');
  const user = findUserByEmail(email);

  if (!user || !verifyPassword(password, user.passwordHash)) {
    res.status(401).json({ error: 'Invalid email or password' });
    return;
  }

  const token = issueUserToken(user);
  logAudit({ actor: user.email, action: 'LOGIN', propertyId: user.propertyId });

  res.json({
    token,
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      propertyId: user.propertyId,
      createdAt: user.createdAt,
    },
  });
});

app.get('/api/auth/me', requireAuth(), (req: AuthedRequest, res) => {
  res.json({ user: req.user });
});

// ---------- TV CLIENT ENDPOINTS ----------

function checkDeviceAccess(roomId: string, token?: string): boolean {
  if (!REQUIRE_DEVICE_TOKEN) return true;
  if (!token) return false;
  return Boolean(verifyDeviceToken(token, roomId));
}

app.get('/api/tv/:roomId', async (req, res) => {
  const token = String(req.query.token || req.headers['x-device-token'] || '');
  if (!checkDeviceAccess(req.params.roomId, token)) {
    res.status(401).json({ error: 'Valid room device token required' });
    return;
  }
  const payload = await buildTvPayload(req.params.roomId);
  if (!payload) {
    res.status(404).json({ error: 'Room not found' });
    return;
  }
  res.json(payload);
});

app.get('/api/tv/:roomId/stream', async (req, res) => {
  const { roomId } = req.params;
  const token = String(req.query.token || '');
  if (!checkDeviceAccess(roomId, token)) {
    res.status(401).json({ error: 'Valid room device token required' });
    return;
  }

  const payload = await buildTvPayload(roomId);
  if (!payload) {
    res.status(404).json({ error: 'Room not found' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  if (!roomClients.has(roomId)) {
    roomClients.set(roomId, new Set());
  }
  roomClients.get(roomId)!.add(res);

  const room = getRoomById(roomId);
  if (room) {
    const platform =
      req.query.platform === 'mini-pc'
        ? 'mini-pc'
        : req.query.platform === 'smart-tv'
          ? 'smart-tv'
          : 'browser';
    room.deviceInfo = {
      platform,
      lastSeenAt: new Date().toISOString(),
      appVersion: '2.0.0',
    };
    saveRoom(room);
  }

  sendSseEvent(res, 'update', payload);

  const heartbeat = setInterval(() => {
    res.write(': ping\n\n');
    const r = getRoomById(roomId);
    if (r?.deviceInfo) {
      r.deviceInfo.lastSeenAt = new Date().toISOString();
      saveRoom(r);
    }
  }, 25000);

  req.on('close', () => {
    clearInterval(heartbeat);
    const set = roomClients.get(roomId);
    if (set) {
      set.delete(res);
      if (set.size === 0) roomClients.delete(roomId);
    }
  });
});

// Device pairing flow for fresh Smart TVs & Mini PCs
app.post('/api/pairing/init', (_req, res) => {
  const code = generatePairingCode();
  const session: PairingSession = {
    code,
    createdAt: new Date().toISOString(),
  };
  pairingSessions.set(code, session);
  res.json(session);
});

app.get('/api/pairing/:code', (req, res) => {
  const code = req.params.code.toUpperCase();
  const session = pairingSessions.get(code);
  if (!session) {
    res.status(404).json({ error: 'Pairing code expired or not found' });
    return;
  }
  res.json(session);
});

// TV Analytics telemetry (wake & guide opens)
app.post('/api/tv/:roomId/event', (req, res) => {
  const room = getRoomById(req.params.roomId);
  if (!room) {
    res.status(404).json({ error: 'Room not found' });
    return;
  }
  const type = req.body?.eventType;
  if (type === 'tv_wake' || type === 'guide_open') {
    recordAnalyticsEvent(room.propertyId, room.id, type);
  }
  res.json({ ok: true });
});

// ---------- MOBILE GUEST CONCIERGE PORTAL ENDPOINTS (QR-to-Phone) ----------

app.get('/api/guest/:roomId', (req, res) => {
  const room = getRoomById(req.params.roomId);
  if (!room) {
    res.status(404).json({ error: 'Room not found' });
    return;
  }
  const property = getPropertyById(room.propertyId);
  if (!property) {
    res.status(404).json({ error: 'Property not found' });
    return;
  }
  if (req.query.track === '1') {
    recordAnalyticsEvent(property.id, room.id, 'concierge_scan');
  }
  res.json({
    property: {
      id: property.id,
      name: property.name,
      subtitle: property.subtitle,
      locationLabel: property.locationLabel,
      logoText: property.logoText,
      accentColor: property.accentColor,
      whatsappContact: property.whatsappContact,
      wifiSsid: room.wifiSsidOverride || property.wifiSsid,
      wifiPassword: room.wifiPasswordOverride || property.wifiPassword,
      guestGuide: property.guestGuide,
      amenities: property.amenities,
    },
    room: {
      id: room.id,
      name: room.name,
      roomNumber: room.roomNumber,
      guestName: room.stay?.guestName || 'Guest',
      checkOut: room.stay?.checkOut || null,
      checkoutTime: room.stay?.checkoutTime || property.defaultCheckoutTime,
    },
    requests: listRoomServiceRequests(room.id),
  });
});

app.post('/api/guest/:roomId/requests', (req, res) => {
  const room = getRoomById(req.params.roomId);
  if (!room) {
    res.status(404).json({ error: 'Room not found' });
    return;
  }
  const type = String(req.body?.type || 'other') as ServiceRequestType;
  const title = String(req.body?.title || '').trim();
  const notes = typeof req.body?.notes === 'string' ? req.body.notes : undefined;
  if (!title) {
    res.status(400).json({ error: 'Request title is required' });
    return;
  }
  const created = createServiceRequest({
    roomId: room.id,
    type,
    title,
    notes,
  });
  res.status(201).json(created);
});

// ---------- PMS WEBHOOK RECEIVER (Cloudbeds / Mews / Opera / Generic) ----------

app.post('/api/integrations/pms/webhook', async (req, res) => {
  const secret = String(req.headers['x-pms-webhook-secret'] || '');
  if (secret !== PMS_WEBHOOK_SECRET) {
    res.status(401).json({ error: 'Invalid X-PMS-Webhook-Secret header' });
    return;
  }
  try {
    const result = processPmsWebhook(req.body as PmsWebhookPayload);
    await broadcastRoomUpdate(result.room.id, 'update');
    res.json({ ok: true, roomId: result.room.id, action: result.action });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Webhook failed' });
  }
});

// ---------- PROTECTED ADMIN DASHBOARD ENDPOINTS ----------

app.get('/api/state', requireAuth(), (req: AuthedRequest, res) => {
  const allProps = listProperties();
  const visibleProps =
    req.user?.role === 'super_admin' || !req.user?.propertyId
      ? allProps
      : allProps.filter((p) => p.id === req.user?.propertyId);

  const visiblePropIds = new Set(visibleProps.map((p) => p.id));
  const rooms = listRooms().filter((r) => visiblePropIds.has(r.propertyId));

  const roomsWithStatus = rooms.map((room) => {
    const property = visibleProps.find((p) => p.id === room.propertyId)!;
    const onlineCount = roomClients.get(room.id)?.size ?? 0;
    return {
      ...room,
      online: onlineCount > 0,
      connectedDisplays: onlineCount,
      resolvedMode: resolveRoomMode(room, property),
    };
  });

  const visibleIdsArray = Array.from(visiblePropIds);
  res.json({
    properties: visibleProps,
    rooms: roomsWithStatus,
    analytics: getAnalyticsSummary(visibleIdsArray),
    pmsWebhookSecret:
      req.user?.role === 'super_admin' || req.user?.role === 'manager'
        ? PMS_WEBHOOK_SECRET
        : undefined,
  });
});

app.get('/api/admin/requests', requireAuth(), (req: AuthedRequest, res) => {
  const propFilter = req.user?.role === 'super_admin' ? null : req.user?.propertyId || null;
  res.json({ requests: listServiceRequests(propFilter) });
});

app.patch('/api/admin/requests/:requestId', requireAuth(), (req: AuthedRequest, res) => {
  const status = String(req.body?.status || '') as ServiceRequestStatus;
  if (!['pending', 'in_progress', 'completed'].includes(status)) {
    res.status(400).json({ error: 'Invalid status' });
    return;
  }
  const updated = updateServiceRequestStatus(req.params.requestId, status);
  if (!updated) {
    res.status(404).json({ error: 'Request not found' });
    return;
  }
  logAudit({
    actor: req.user!.email,
    action: 'UPDATE_REQUEST',
    roomId: updated.roomId,
    propertyId: updated.propertyId,
    details: `${updated.title} → ${status}`,
  });
  res.json(updated);
});

app.get('/api/admin/users', requireAuth(['super_admin', 'manager']), (req: AuthedRequest, res) => {
  const all = listUsers();
  const visible =
    req.user?.role === 'super_admin'
      ? all
      : all.filter((u) => u.propertyId === req.user?.propertyId);
  res.json({ users: visible });
});

app.post('/api/admin/users', requireAuth(['super_admin', 'manager']), (req: AuthedRequest, res) => {
  const email = String(req.body?.email || '').trim();
  const name = String(req.body?.name || '').trim();
  const password = String(req.body?.password || '');
  const role = String(req.body?.role || 'receptionist') as UserRole;
  let propertyId: string | null = req.body?.propertyId ? String(req.body.propertyId) : null;

  if (!email || !name || password.length < 6) {
    res.status(400).json({ error: 'Name, valid email, and password (6+ chars) are required' });
    return;
  }
  if (req.user?.role === 'manager') {
    if (role === 'super_admin') {
      res.status(403).json({ error: 'Managers cannot create Super Admin accounts' });
      return;
    }
    propertyId = req.user.propertyId;
  }

  try {
    const created = createUser({ email, name, password, role, propertyId });
    logAudit({
      actor: req.user!.email,
      action: 'CREATE_USER',
      propertyId: created.propertyId,
      details: `Created ${created.role}: ${created.email}`,
    });
    res.status(201).json(created);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create user' });
  }
});

app.delete(
  '/api/admin/users/:userId',
  requireAuth(['super_admin', 'manager']),
  (req: AuthedRequest, res) => {
    if (req.params.userId === req.user?.sub) {
      res.status(400).json({ error: 'You cannot delete your own account' });
      return;
    }
    const ok = deleteUser(req.params.userId);
    if (!ok) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    logAudit({
      actor: req.user!.email,
      action: 'DELETE_USER',
      details: `Deleted user ID ${req.params.userId}`,
    });
    res.json({ ok: true });
  }
);

app.get('/api/admin/audit', requireAuth(), (_req, res) => {
  res.json({ logs: getRecentAuditLogs(40) });
});

app.post('/api/admin/pairing/claim', requireAuth(), (req: AuthedRequest, res) => {
  const code = String(req.body?.code || '').trim().toUpperCase();
  const roomId = String(req.body?.roomId || '').trim();
  const session = pairingSessions.get(code);
  if (!session) {
    res.status(404).json({ error: 'Invalid or expired pairing code' });
    return;
  }
  const room = getRoomById(roomId);
  if (!room || !canAccessProperty(req, room.propertyId)) {
    res.status(404).json({ error: 'Target room not found or unauthorized' });
    return;
  }
  session.roomId = roomId;
  session.deviceToken = issueDeviceToken(roomId);
  logAudit({
    actor: req.user!.email,
    action: 'PAIR_DEVICE',
    roomId,
    propertyId: room.propertyId,
    details: `Paired device code ${code} to ${room.name}`,
  });
  res.json({ ok: true, session });
});

app.post(
  '/api/admin/properties',
  requireAuth(['super_admin']),
  (req: AuthedRequest, res) => {
    const { name, subtitle, locationLabel, type, wifiSsid, wifiPassword, whatsappContact } =
      req.body || {};
    if (!name) {
      res.status(400).json({ error: 'Property name is required' });
      return;
    }
    const property = addProperty({
      name,
      subtitle,
      locationLabel,
      type: type === 'hotel' ? 'hotel' : 'shortlet',
      wifiSsid,
      wifiPassword,
      whatsappContact,
    });
    logAudit({
      actor: req.user!.email,
      action: 'CREATE_PROPERTY',
      propertyId: property.id,
      details: `Created ${property.type}: ${property.name}`,
    });
    res.status(201).json(property);
  }
);

app.put(
  '/api/admin/properties/:propertyId',
  requireAuth(['super_admin', 'manager']),
  async (req: AuthedRequest, res) => {
    if (!canAccessProperty(req, req.params.propertyId)) {
      res.status(403).json({ error: 'Not authorized for this property' });
      return;
    }
    const updated = updateProperty(req.params.propertyId, req.body || {});
    if (!updated) {
      res.status(404).json({ error: 'Property not found' });
      return;
    }
    await broadcastPropertyUpdate(updated.id);
    logAudit({
      actor: req.user!.email,
      action: 'UPDATE_PROPERTY',
      propertyId: updated.id,
      details: `Updated branding/settings for ${updated.name}`,
    });
    res.json(updated);
  }
);

app.post(
  '/api/admin/rooms',
  requireAuth(['super_admin', 'manager']),
  (req: AuthedRequest, res) => {
    const { propertyId, name, roomNumber } = req.body || {};
    if (!propertyId || !name || !roomNumber) {
      res.status(400).json({ error: 'propertyId, name, and roomNumber are required' });
      return;
    }
    if (!canAccessProperty(req, propertyId)) {
      res.status(403).json({ error: 'Not authorized for this property' });
      return;
    }
    const room = addRoom(propertyId, name, roomNumber);
    if (!room) {
      res.status(404).json({ error: 'Property not found' });
      return;
    }
    logAudit({
      actor: req.user!.email,
      action: 'CREATE_ROOM',
      roomId: room.id,
      propertyId: room.propertyId,
      details: `Added ${room.name} (Room ${room.roomNumber})`,
    });
    res.status(201).json(room);
  }
);

app.put('/api/admin/rooms/:roomId/stay', requireAuth(), async (req: AuthedRequest, res) => {
  const existing = getRoomById(req.params.roomId);
  if (!existing || !canAccessProperty(req, existing.propertyId)) {
    res.status(404).json({ error: 'Room not found or unauthorized' });
    return;
  }
  const stay = req.body as Stay | null;
  const updated = updateRoomStay(req.params.roomId, stay);
  if (!updated) {
    res.status(404).json({ error: 'Room not found' });
    return;
  }
  await broadcastRoomUpdate(updated.id, 'update');
  logAudit({
    actor: req.user!.email,
    action: stay?.occasion?.enabled ? 'UPDATE_OCCASION' : 'UPDATE_STAY',
    roomId: updated.id,
    propertyId: updated.propertyId,
    details: stay
      ? `Guest: ${stay.guestName} (${stay.checkIn} → ${stay.checkOut}) · Mode: ${stay.modeOverride}`
      : 'Cleared stay',
  });
  res.json(updated);
});

app.put(
  '/api/admin/rooms/:roomId/integrations',
  requireAuth(['super_admin', 'manager']),
  async (req: AuthedRequest, res) => {
    const existing = getRoomById(req.params.roomId);
    if (!existing || !canAccessProperty(req, existing.propertyId)) {
      res.status(404).json({ error: 'Room not found or unauthorized' });
      return;
    }
    const updated = updateRoomIntegrations(req.params.roomId, req.body || {});
    if (!updated) {
      res.status(404).json({ error: 'Room not found' });
      return;
    }
    await broadcastRoomUpdate(updated.id, 'update');
    logAudit({
      actor: req.user!.email,
      action: 'UPDATE_INTEGRATIONS',
      roomId: updated.id,
      propertyId: updated.propertyId,
      details: `PMS ID: ${updated.pmsRoomId || 'none'} · iCal: ${updated.icalUrl ? 'configured' : 'none'}`,
    });
    res.json(updated);
  }
);

app.post(
  '/api/admin/rooms/:roomId/sync-ical',
  requireAuth(),
  async (req: AuthedRequest, res) => {
    const existing = getRoomById(req.params.roomId);
    if (!existing || !canAccessProperty(req, existing.propertyId)) {
      res.status(404).json({ error: 'Room not found or unauthorized' });
      return;
    }
    try {
      const sampleIcs =
        typeof req.body?.sampleIcs === 'string' && req.body.sampleIcs.trim()
          ? req.body.sampleIcs
          : undefined;
      const result = await syncRoomIcal(req.params.roomId, req.user!.email, sampleIcs);
      await broadcastRoomUpdate(result.room.id, 'update');
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'iCal sync failed' });
    }
  }
);

app.post('/api/admin/rooms/:roomId/checkout', requireAuth(), async (req: AuthedRequest, res) => {
  const existing = getRoomById(req.params.roomId);
  if (!existing || !canAccessProperty(req, existing.propertyId)) {
    res.status(404).json({ error: 'Room not found or unauthorized' });
    return;
  }
  const updated = checkoutAndPurgeRoom(req.params.roomId, req.user!.email);
  if (!updated) {
    res.status(404).json({ error: 'Room not found' });
    return;
  }
  await broadcastRoomUpdate(updated.id, 'update');
  res.json({ ok: true, room: updated });
});

app.post('/api/admin/rooms/:roomId/wake', requireAuth(), async (req: AuthedRequest, res) => {
  const existing = getRoomById(req.params.roomId);
  if (!existing || !canAccessProperty(req, existing.propertyId)) {
    res.status(404).json({ error: 'Room not found or unauthorized' });
    return;
  }
  const clients = roomClients.get(req.params.roomId);
  if (clients) {
    for (const client of clients) {
      sendSseEvent(client, 'wake', {
        source: 'keycard',
        hdmiInput: 'HDMI3',
        resolution: '1920*1080P @ 60Hz',
        timestamp: new Date().toISOString(),
      });
    }
  }
  await broadcastRoomUpdate(req.params.roomId, 'update');
  res.json({ ok: true, notifiedDisplays: clients?.size ?? 0 });
});

app.post('/api/admin/rooms/:roomId/reload', requireAuth(), (req: AuthedRequest, res) => {
  const existing = getRoomById(req.params.roomId);
  if (!existing || !canAccessProperty(req, existing.propertyId)) {
    res.status(404).json({ error: 'Room not found or unauthorized' });
    return;
  }
  const clients = roomClients.get(req.params.roomId);
  if (clients) {
    for (const client of clients) {
      sendSseEvent(client, 'reload', { timestamp: new Date().toISOString() });
    }
  }
  logAudit({
    actor: req.user!.email,
    action: 'REMOTE_RELOAD',
    roomId: existing.id,
    propertyId: existing.propertyId,
    details: `Sent remote reload to ${clients?.size ?? 0} display(s)`,
  });
  res.json({ ok: true, notifiedDisplays: clients?.size ?? 0 });
});

app.post(
  '/api/admin/maintenance/run',
  requireAuth(['super_admin', 'manager']),
  async (req: AuthedRequest, res) => {
    const summary = await runMaintenanceCycle(broadcastRoomUpdate, req.user!.email);
    res.json(summary);
  }
);

app.post('/api/admin/upload', requireAuth(), upload.single('file'), (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'No image file uploaded' });
    return;
  }
  res.json({
    url: `/uploads/${req.file.filename}`,
    filename: req.file.filename,
  });
});

// Serve built frontend in production
const DIST_DIR = path.resolve(process.cwd(), 'dist');
if (fs.existsSync(DIST_DIR)) {
  app.use(express.static(DIST_DIR));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/uploads')) {
      next();
      return;
    }
    res.sendFile(path.join(DIST_DIR, 'index.html'));
  });
}

startBackgroundScheduler(broadcastRoomUpdate);

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Smart Hotel TV API listening on http://localhost:${PORT}`);
});
