import cors from 'cors';
import express, { type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import multer from 'multer';
import {
  issueDeviceToken,
  issueUserToken,
  requireAuth,
  verifyDeviceToken,
  verifyPassword,
  verifyUserToken,
  type AuthedRequest,
} from './auth.js';
import {
  ConflictError,
  UPLOADS_DIR,
  addProperty,
  addRoom,
  checkInReservation,
  checkoutAndPurgeRoom,
  clearScreenOverride,
  createDisplayTemplate,
  createGuest,
  createMediaAsset,
  createReservation,
  createScreenOverride,
  createServiceRequest,
  createUser,
  deleteDisplayTemplate,
  deleteUser,
  findUserByEmail,
  getAnalyticsSummary,
  getDb,
  getDeviceById,
  getMediaAssetById,
  getPropertyById,
  getRecentAuditLogs,
  getRoomById,
  getServiceRequestById,
  getUserById,
  isDeviceSessionActive,
  listDevices,
  listDisplayTemplates,
  listGuests,
  listProperties,
  listReservations,
  listRoomServiceRequests,
  listRooms,
  listScreenOverrides,
  listServiceRequests,
  listUsers,
  logAudit,
  recordAnalyticsEvent,
  registerDeviceSession,
  resolveRoomMode,
  revokeDevice,
  saveRoom,
  setRoomMaintenance,
  updateProperty,
  updateRoomIntegrations,
  updateRoomStay,
  updateServiceRequestStatus,
} from './db.js';
import { processPmsWebhook, syncRoomIcal, type PmsWebhookPayload } from './integrations.js';
import { runMaintenanceCycle, startBackgroundScheduler } from './scheduler.js';
import type {
  MediaAsset,
  PairingSession,
  ServiceRequestStatus,
  ServiceRequestType,
  Stay,
  TvPayload,
  UserRole,
} from './types.js';
import { getWeatherForecast } from './weather.js';

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const PAIRING_TTL_MS = 10 * 60 * 1000; // 10 minutes
const LOGIN_WINDOW_MS = 5 * 60 * 1000; // 5 minutes
const LOGIN_MAX_FAILURES = 10;

export function createApp() {
  const app = express();
  const PMS_WEBHOOK_SECRET = process.env.PMS_WEBHOOK_SECRET || 'demo-pms-secret';
  const REQUIRE_DEVICE_TOKEN = process.env.REQUIRE_DEVICE_TOKEN === 'true';

  app.use(cors());
  app.use(express.json({ limit: '10mb' }));
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });

  // Initialize SQLite database & migrations
  getDb();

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
    fileFilter: (_req, file, cb) => {
      if (!ALLOWED_IMAGE_MIMES.has(file.mimetype)) {
        cb(new Error('Only JPEG, PNG, WebP, and GIF images are allowed'));
        return;
      }
      cb(null, true);
    },
  });

  // Active SSE connections per roomId & per admin client
  const roomClients = new Map<string, Set<Response>>();
  const adminClients = new Set<{ res: Response; propertyId: string | null; role: UserRole }>();
  const pairingSessions = new Map<string, PairingSession & { expiresAt: number }>();
  const loginFailures = new Map<string, { count: number; resetAt: number }>();

  function broadcastAdminEvent(propertyId: string | null, event: string, data: unknown) {
    for (const client of adminClients) {
      if (
        client.role === 'super_admin' ||
        !client.propertyId ||
        !propertyId ||
        client.propertyId === propertyId
      ) {
        sendSseEvent(client.res, event, data);
      }
    }
  }

  function pruneExpiredPairingSessions() {
    const now = Date.now();
    for (const [code, session] of pairingSessions.entries()) {
      if (session.expiresAt < now) {
        pairingSessions.delete(code);
      }
    }
  }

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

  function canAccessProperty(req: AuthedRequest, propertyId: string | null): boolean {
    if (!req.user) return false;
    if (req.user.role === 'super_admin' || !req.user.propertyId) return true;
    if (!propertyId) return false;
    return req.user.propertyId === propertyId;
  }

  function checkDeviceAccess(roomId: string, token?: string): boolean {
    if (token) {
      // If a token is supplied, always verify signature AND non-revoked session
      return Boolean(verifyDeviceToken(token, roomId)) && isDeviceSessionActive(token, roomId);
    }
    return !REQUIRE_DEVICE_TOKEN;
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
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const rec = loginFailures.get(ip);
    if (rec && rec.resetAt > now && rec.count >= LOGIN_MAX_FAILURES) {
      res.status(429).json({ error: 'Too many failed login attempts. Please try again later.' });
      return;
    }

    const email = String(req.body?.email || '').trim();
    const password = String(req.body?.password || '');
    const user = findUserByEmail(email);

    if (!user || !verifyPassword(password, user.passwordHash)) {
      const next = rec && rec.resetAt > now ? { count: rec.count + 1, resetAt: rec.resetAt } : { count: 1, resetAt: now + LOGIN_WINDOW_MS };
      loginFailures.set(ip, next);
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }

    loginFailures.delete(ip);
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

  // ---------- PROTECTED MEDIA ASSET SERVING (DEF-003 FIX) ----------

  app.get('/api/media/:assetId', (req, res) => {
    const asset = getMediaAssetById(req.params.assetId);
    if (!asset) {
      res.status(404).json({ error: 'Media asset not found' });
      return;
    }

    if (asset.isPrivate) {
      const authHeader = req.headers.authorization || '';
      const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const adminToken = bearer || String(req.query.authToken || '');
      const deviceToken = String(req.query.token || req.headers['x-device-token'] || '');
      const guestToken = String(req.query.t || req.headers['x-guest-token'] || '');

      const adminUser = adminToken ? verifyUserToken(adminToken) : null;
      const validAdmin =
        Boolean(adminUser) &&
        (adminUser!.role === 'super_admin' ||
          !adminUser!.propertyId ||
          adminUser!.propertyId === asset.propertyId);

      const validDevice =
        Boolean(asset.roomId) &&
        Boolean(deviceToken) &&
        Boolean(verifyDeviceToken(deviceToken, asset.roomId!)) &&
        isDeviceSessionActive(deviceToken, asset.roomId!);

      const room = asset.roomId ? getRoomById(asset.roomId) : null;
      const validGuest =
        Boolean(guestToken) &&
        Boolean(room?.stay?.guestToken) &&
        room!.stay!.guestToken === guestToken;

      if (!validAdmin && !validDevice && !validGuest) {
        res.status(401).json({ error: 'Authorization required to access private guest media' });
        return;
      }
    }

    const fullPath = path.join(UPLOADS_DIR, path.basename(asset.filename));
    if (!fs.existsSync(fullPath)) {
      res.status(404).json({ error: 'Media file missing on disk' });
      return;
    }
    res.setHeader('Content-Type', asset.mimeType);
    res.setHeader('Cache-Control', asset.isPrivate ? 'private, no-store' : 'public, max-age=86400');
    res.sendFile(fullPath);
  });

  // ---------- TV CLIENT ENDPOINTS ----------

  app.get('/api/tv/:roomId', async (req, res) => {
    const token = String(req.query.token || req.headers['x-device-token'] || '');
    if (!checkDeviceAccess(req.params.roomId, token)) {
      res.status(401).json({ error: 'Valid non-revoked room device token required' });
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
      res.status(401).json({ error: 'Valid non-revoked room device token required' });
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
        appVersion: '2.1.0',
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

  // Device pairing flow with 10-minute TTL
  app.post('/api/pairing/init', (_req, res) => {
    pruneExpiredPairingSessions();
    const code = generatePairingCode();
    const session = {
      code,
      createdAt: new Date().toISOString(),
      expiresAt: Date.now() + PAIRING_TTL_MS,
    };
    pairingSessions.set(code, session);
    res.json({ code: session.code, createdAt: session.createdAt });
  });

  app.get('/api/pairing/:code', (req, res) => {
    pruneExpiredPairingSessions();
    const code = req.params.code.toUpperCase();
    const session = pairingSessions.get(code);
    if (!session) {
      res.status(404).json({ error: 'Pairing code expired or not found' });
      return;
    }
    res.json({
      code: session.code,
      createdAt: session.createdAt,
      roomId: session.roomId,
      deviceToken: session.deviceToken,
    });
  });

  // TV Analytics telemetry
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

  // ---------- MOBILE GUEST CONCIERGE PORTAL (TOKEN-PROTECTED — DEF-004 FIX) ----------

  function verifyGuestStayToken(
    roomId: string,
    providedToken: string
  ): { error: string; status: 401 | 404 } | { room: NonNullable<ReturnType<typeof getRoomById>> } {
    const room = getRoomById(roomId);
    if (!room) return { error: 'Room not found', status: 404 };
    if (!room.stay || room.stay.status !== 'active' || !room.stay.guestToken) {
      return { error: 'No active guest stay for this room', status: 401 };
    }
    if (!providedToken || providedToken !== room.stay.guestToken) {
      return { error: 'Valid in-room QR session token required', status: 401 };
    }
    return { room };
  }

  app.get('/api/guest/:roomId', (req, res) => {
    const guestToken = String(req.query.t || req.headers['x-guest-token'] || '');
    const check = verifyGuestStayToken(req.params.roomId, guestToken);
    if ('error' in check) {
      res.status(check.status).json({ error: check.error });
      return;
    }
    const { room } = check;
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
    const guestToken = String(req.query.t || req.headers['x-guest-token'] || '');
    const check = verifyGuestStayToken(req.params.roomId, guestToken);
    if ('error' in check) {
      res.status(check.status).json({ error: check.error });
      return;
    }
    const { room } = check;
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
    broadcastAdminEvent(room.propertyId, 'request_created', created);
    res.status(201).json(created);
  });

  // ---------- PMS WEBHOOK RECEIVER ----------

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

  // Real-time Admin SSE stream (guest request alerts & live fleet updates)
  app.get('/api/admin/stream', (req, res) => {
    const token = String(req.query.token || '');
    const user = token ? verifyUserToken(token) : null;
    if (!user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const entry = { res, propertyId: user.propertyId, role: user.role };
    adminClients.add(entry);
    sendSseEvent(res, 'connected', { ok: true, timestamp: new Date().toISOString() });

    const ping = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => {
      clearInterval(ping);
      adminClients.delete(entry);
    });
  });

  // Display Templates & Screen Overrides
  app.get('/api/admin/templates', requireAuth(), (req: AuthedRequest, res) => {
    const propFilter = req.user?.role === 'super_admin' ? null : req.user?.propertyId || null;
    res.json({ templates: listDisplayTemplates(propFilter) });
  });

  app.post(
    '/api/admin/templates',
    requireAuth(['super_admin', 'manager']),
    (req: AuthedRequest, res) => {
      const name = String(req.body?.name || '').trim();
      if (!name) {
        res.status(400).json({ error: 'Template name is required' });
        return;
      }
      const propertyId =
        req.user?.role === 'super_admin'
          ? req.body?.propertyId || null
          : req.user?.propertyId || null;
      const tpl = createDisplayTemplate({
        propertyId,
        name,
        config: {
          accentColor: String(req.body?.accentColor || '#9f1239'),
          defaultWelcomeNote: String(req.body?.defaultWelcomeNote || ''),
          farewellMessage: String(req.body?.farewellMessage || ''),
          quietHours: String(req.body?.quietHours || '22:00–07:00'),
        },
      });
      res.status(201).json(tpl);
    }
  );

  app.delete(
    '/api/admin/templates/:templateId',
    requireAuth(['super_admin', 'manager']),
    (req: AuthedRequest, res) => {
      const ok = deleteDisplayTemplate(req.params.templateId);
      if (!ok) {
        res.status(404).json({ error: 'Template not found' });
        return;
      }
      res.json({ ok: true });
    }
  );

  app.get('/api/admin/overrides', requireAuth(), (req: AuthedRequest, res) => {
    const propFilter = req.user?.role === 'super_admin' ? null : req.user?.propertyId || null;
    const roomIds = listRooms(propFilter).map((r) => r.id);
    res.json({ overrides: listScreenOverrides(roomIds) });
  });

  app.post(
    '/api/admin/overrides',
    requireAuth(['super_admin', 'manager']),
    async (req: AuthedRequest, res) => {
      const roomId = String(req.body?.roomId || '');
      const mode = String(req.body?.mode || '');
      const room = getRoomById(roomId);
      if (!room || !canAccessProperty(req, room.propertyId)) {
        res.status(404).json({ error: 'Room not found or unauthorized' });
        return;
      }
      if (!['maintenance', 'welcome', 'occasion', 'checkout', 'vacant'].includes(mode)) {
        res.status(400).json({ error: 'Invalid override mode' });
        return;
      }
      const rec = createScreenOverride({
        roomId: room.id,
        mode: mode as TvPayload['resolvedMode'],
        reason: req.body?.reason,
        expiresAt: req.body?.expiresAt || undefined,
        createdBy: req.user!.email,
      });
      await broadcastRoomUpdate(room.id, 'update');
      logAudit({
        actor: req.user!.email,
        action: 'SCREEN_OVERRIDE',
        roomId: room.id,
        propertyId: room.propertyId,
        details: `Forced ${mode}${rec.expiresAt ? ` until ${rec.expiresAt}` : ''}`,
      });
      res.status(201).json(rec);
    }
  );

  app.delete(
    '/api/admin/overrides/:roomId',
    requireAuth(['super_admin', 'manager']),
    async (req: AuthedRequest, res) => {
      const room = getRoomById(req.params.roomId);
      if (!room || !canAccessProperty(req, room.propertyId)) {
        res.status(404).json({ error: 'Room not found or unauthorized' });
        return;
      }
      clearScreenOverride(room.id);
      await broadcastRoomUpdate(room.id, 'update');
      res.json({ ok: true });
    }
  );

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

  // Strict property-scoped Guest Requests (DEF-002 FIX)
  app.get('/api/admin/requests', requireAuth(), (req: AuthedRequest, res) => {
    const propFilter = req.user?.role === 'super_admin' ? null : req.user?.propertyId || null;
    res.json({ requests: listServiceRequests(propFilter) });
  });

  app.patch('/api/admin/requests/:requestId', requireAuth(), (req: AuthedRequest, res) => {
    const existing = getServiceRequestById(req.params.requestId);
    if (!existing) {
      res.status(404).json({ error: 'Request not found' });
      return;
    }
    if (!canAccessProperty(req, existing.propertyId)) {
      res.status(403).json({ error: 'Not authorized for this property' });
      return;
    }
    const status = String(req.body?.status || '') as ServiceRequestStatus;
    if (!['pending', 'in_progress', 'completed'].includes(status)) {
      res.status(400).json({ error: 'Invalid status' });
      return;
    }
    const updated = updateServiceRequestStatus(req.params.requestId, status)!;
    logAudit({
      actor: req.user!.email,
      action: 'UPDATE_REQUEST',
      roomId: updated.roomId,
      propertyId: updated.propertyId,
      details: `${updated.title} → ${status}`,
    });
    res.json(updated);
  });

  // Strict property-scoped Staff Management (DEF-002 FIX)
  app.get('/api/admin/users', requireAuth(['super_admin', 'manager']), (req: AuthedRequest, res) => {
    const propFilter = req.user?.role === 'super_admin' ? null : req.user?.propertyId || null;
    res.json({ users: listUsers(propFilter) });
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
      const target = getUserById(req.params.userId);
      if (!target) {
        res.status(404).json({ error: 'User not found' });
        return;
      }
      if (req.user?.role === 'manager') {
        if (target.role === 'super_admin' || target.propertyId !== req.user.propertyId) {
          res.status(403).json({ error: 'Not authorized to remove users outside your property' });
          return;
        }
      }
      deleteUser(target.id);
      logAudit({
        actor: req.user!.email,
        action: 'DELETE_USER',
        propertyId: target.propertyId,
        details: `Deleted user ${target.email}`,
      });
      res.json({ ok: true });
    }
  );

  // Strict property-scoped Audit Logs (DEF-002 FIX)
  app.get('/api/admin/audit', requireAuth(), (req: AuthedRequest, res) => {
    const propFilter = req.user?.role === 'super_admin' ? null : req.user?.propertyId || null;
    res.json({ logs: getRecentAuditLogs(40, propFilter) });
  });

  // Guests & Reservations (with conflict prevention)
  app.get('/api/admin/guests', requireAuth(), (req: AuthedRequest, res) => {
    const propFilter = req.user?.role === 'super_admin' ? null : req.user?.propertyId || null;
    res.json({ guests: listGuests(propFilter) });
  });

  app.post('/api/admin/guests', requireAuth(), (req: AuthedRequest, res) => {
    const propertyId = String(req.body?.propertyId || req.user?.propertyId || '');
    const firstName = String(req.body?.firstName || '').trim();
    if (!propertyId || !firstName) {
      res.status(400).json({ error: 'propertyId and firstName are required' });
      return;
    }
    if (!canAccessProperty(req, propertyId)) {
      res.status(403).json({ error: 'Not authorized for this property' });
      return;
    }
    const guest = createGuest({
      propertyId,
      firstName,
      lastName: req.body?.lastName,
      email: req.body?.email,
      phone: req.body?.phone,
    });
    res.status(201).json(guest);
  });

  app.get('/api/admin/reservations', requireAuth(), (req: AuthedRequest, res) => {
    const propFilter = req.user?.role === 'super_admin' ? null : req.user?.propertyId || null;
    res.json({ reservations: listReservations(propFilter) });
  });

  app.post('/api/admin/reservations', requireAuth(), (req: AuthedRequest, res) => {
    const roomId = String(req.body?.roomId || '');
    const guestId = String(req.body?.guestId || '');
    const checkInDate = String(req.body?.checkInDate || '');
    const checkOutDate = String(req.body?.checkOutDate || '');
    const room = getRoomById(roomId);
    if (!room) {
      res.status(404).json({ error: 'Room not found' });
      return;
    }
    if (!canAccessProperty(req, room.propertyId)) {
      res.status(403).json({ error: 'Not authorized for this property' });
      return;
    }
    try {
      const reservation = createReservation({
        propertyId: room.propertyId,
        roomId: room.id,
        guestId,
        checkInDate,
        checkOutDate,
        checkoutTime: req.body?.checkoutTime,
        customWelcomeNote: req.body?.customWelcomeNote,
      });
      res.status(201).json(reservation);
    } catch (err) {
      if (err instanceof ConflictError) {
        res.status(409).json({ error: err.message });
        return;
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid reservation' });
    }
  });

  app.post(
    '/api/admin/reservations/:reservationId/checkin',
    requireAuth(),
    async (req: AuthedRequest, res) => {
      try {
        const result = checkInReservation(req.params.reservationId, req.user!.email);
        if (!canAccessProperty(req, result.room.propertyId)) {
          res.status(403).json({ error: 'Not authorized for this property' });
          return;
        }
        await broadcastRoomUpdate(result.room.id, 'update');
        res.json(result);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Check-in failed' });
      }
    }
  );

  // Device Pairing & Revocation (DEF-008 FIX)
  app.get('/api/admin/devices', requireAuth(), (req: AuthedRequest, res) => {
    const propFilter = req.user?.role === 'super_admin' ? null : req.user?.propertyId || null;
    res.json({ devices: listDevices(propFilter) });
  });

  app.post('/api/admin/pairing/claim', requireAuth(), (req: AuthedRequest, res) => {
    pruneExpiredPairingSessions();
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
    const rawToken = issueDeviceToken(roomId);
    const device = registerDeviceSession({
      propertyId: room.propertyId,
      roomId,
      roomName: room.name,
      platform: req.body?.platform === 'mini-pc' ? 'mini-pc' : 'smart-tv',
      rawToken,
    });
    session.roomId = roomId;
    session.deviceToken = rawToken;
    logAudit({
      actor: req.user!.email,
      action: 'PAIR_DEVICE',
      roomId,
      propertyId: room.propertyId,
      details: `Paired device ${device.id} (code ${code}) to ${room.name}`,
    });
    res.json({ ok: true, device, session: { code: session.code, roomId, deviceToken: rawToken } });
  });

  app.post(
    '/api/admin/devices/:deviceId/revoke',
    requireAuth(['super_admin', 'manager']),
    (req: AuthedRequest, res) => {
      const existing = getDeviceById(req.params.deviceId);
      if (!existing) {
        res.status(404).json({ error: 'Device not found' });
        return;
      }
      if (!canAccessProperty(req, existing.propertyId)) {
        res.status(403).json({ error: 'Not authorized for this property' });
        return;
      }
      const revoked = revokeDevice(existing.id)!;
      const clients = roomClients.get(existing.roomId);
      if (clients) {
        for (const client of clients) {
          sendSseEvent(client, 'revoke', { deviceId: existing.id, roomId: existing.roomId });
        }
      }
      logAudit({
        actor: req.user!.email,
        action: 'REVOKE_DEVICE',
        roomId: existing.roomId,
        propertyId: existing.propertyId,
        details: `Revoked device session for ${existing.name}`,
      });
      res.json({ ok: true, device: revoked });
    }
  );

  // Properties & Rooms
  app.post('/api/admin/properties', requireAuth(['super_admin']), (req: AuthedRequest, res) => {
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
  });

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

  app.post('/api/admin/rooms', requireAuth(['super_admin', 'manager']), (req: AuthedRequest, res) => {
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
  });

  app.post(
    '/api/admin/rooms/:roomId/maintenance',
    requireAuth(['super_admin', 'manager']),
    async (req: AuthedRequest, res) => {
      const existing = getRoomById(req.params.roomId);
      if (!existing || !canAccessProperty(req, existing.propertyId)) {
        res.status(404).json({ error: 'Room not found or unauthorized' });
        return;
      }
      const enabled = Boolean(req.body?.enabled);
      const updated = setRoomMaintenance(existing.id, enabled)!;
      await broadcastRoomUpdate(updated.id, 'update');
      logAudit({
        actor: req.user!.email,
        action: enabled ? 'ROOM_MAINTENANCE_ON' : 'ROOM_MAINTENANCE_OFF',
        roomId: updated.id,
        propertyId: updated.propertyId,
      });
      res.json(updated);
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

  app.post('/api/admin/rooms/:roomId/sync-ical', requireAuth(), async (req: AuthedRequest, res) => {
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
  });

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

  app.post('/api/admin/upload', requireAuth(), (req: AuthedRequest, res) => {
    upload.single('file')(req, res, (err) => {
      if (err) {
        res.status(400).json({ error: err.message || 'Invalid image upload' });
        return;
      }
      if (!req.file) {
        res.status(400).json({ error: 'No image file uploaded' });
        return;
      }
      const category = (String(req.body?.category || 'occasion_photo') as MediaAsset['category']);
      const roomId = req.body?.roomId ? String(req.body.roomId) : null;
      const room = roomId ? getRoomById(roomId) : null;
      const propertyId = room?.propertyId || req.user?.propertyId || null;
      const isPrivate = category === 'guest_photo' || category === 'occasion_photo';

      const asset = createMediaAsset({
        propertyId,
        roomId,
        category,
        filename: req.file.filename,
        mimeType: req.file.mimetype,
        sizeBytes: req.file.size,
        isPrivate,
      });

      res.json({
        assetId: asset.id,
        url: `/api/media/${asset.id}`,
        filename: req.file.filename,
        isPrivate,
      });
    });
  });

  // Serve built frontend in production
  const DIST_DIR = path.resolve(process.cwd(), 'dist');
  if (fs.existsSync(DIST_DIR)) {
    app.use(express.static(DIST_DIR));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api')) {
        next();
        return;
      }
      res.sendFile(path.join(DIST_DIR, 'index.html'));
    });
  }

  return { app, broadcastRoomUpdate };
}

const isMainModule =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  const PORT = Number(process.env.PORT || 3001);
  const { app, broadcastRoomUpdate } = createApp();
  startBackgroundScheduler(broadcastRoomUpdate);
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Smart Hotel TV API listening on http://localhost:${PORT}`);
  });
}
