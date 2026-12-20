import cors from 'cors';
import express, { type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import multer from 'multer';
import { productionConfigWarnings, trustProxySetting } from './config-check.js';
import { reencodeUploadedImage } from './images.js';
import crypto from 'node:crypto';
import {
  issueDeviceToken,
  issuePreviewToken,
  issueUserToken,
  requireAuth,
  verifyDeviceToken,
  verifyPassword,
  verifyPreviewToken,
  verifyUserToken,
  type AuthedRequest,
  signMediaUrl,
  verifyMediaSignature,
} from './auth.js';
import {
  ConflictError,
  NotFoundError,
  UPLOADS_DIR,
  ValidationError,
  cancelReservation,
  checkOutReservation,
  createDisplaySchedule,
  deleteDisplaySchedule,
  deleteGuest,
  erasePastGuests,
  deleteRoom,
  archiveProperty,
  restoreProperty,
  deletePropertyPermanently,
  isPropertyArchived,
  effectiveWifiSecurity,
  getDisplayScheduleById,
  getModeTimeline,
  getSpecialOccasionById,
  guestOwningPhoto,
  listDisplaySchedules,
  listSpecialOccasions,
  roomsWithActiveGuest,
  recordDeviceHeartbeat,
  DEVICE_HEARTBEAT_INTERVAL_MS,
  setGuestPhoto,
  setRoomOccasion,
  updateGuest,
  updateReservation,
  updateRoomDetails,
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
  getDisplayTemplateById,
  getGuestById,
  getIntegrationSecretInfo,
  getReservationById,
  getStayCheckoutDeadline,
  isStayPastCheckoutDeadline,
  getMediaAssetById,
  getPropertyById,
  getRecentAuditLogs,
  getRoomById,
  getRoomByPmsId,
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
  resolveIntegrationSecret,
  revokeDevice,
  rotateIntegrationSecret,
  setProviderSigningKey,
  deleteProviderSigningKey,
  getProviderSigningSecret,
  getProviderSigningKeyInfo,
  saveRoom,
  setRoomMaintenance,
  updateProperty,
  updateRoomIntegrations,
  updateRoomStay,
  updateServiceRequestStatus,
} from './db.js';
import { processPmsWebhook, syncRoomIcal, type PmsWebhookPayload } from './integrations.js';
import {
  applyChannelBooking,
  basicAuthPassword,
  isValidSvixSecret,
  parseGuestyWebhook,
  parseHostawayWebhook,
  verifySvixSignature,
  type ParsedWebhook,
} from './channel-adapters.js';
import {
  noteRoomModePushed,
  notifyScheduleChanged,
  runMaintenanceCycle,
  startBackgroundScheduler,
} from './scheduler.js';
import { normalizeZonedDateTime } from './time.js';
import type {
  MediaAsset,
  PairingSession,
  Room,
  ServiceRequestStatus,
  ServiceRequestType,
  Stay,
  TvPayload,
  UserRole,
  DeviceRecord,
} from './types.js';
import { getWeatherForecast } from './weather.js';

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const ALLOWED_UPLOAD_CATEGORIES = new Set<MediaAsset['category']>([
  'logo',
  'background',
  'guest_photo',
  'occasion_photo',
  'other',
]);
const PAIRING_TTL_MS = 10 * 60 * 1000; // 10 minutes

/** Map domain errors to HTTP statuses. */
function sendError(res: Response, err: unknown, fallback = 'Request failed', fallbackStatus = 400): void {
  const status =
    err instanceof ValidationError
      ? 400
      : err instanceof ConflictError
        ? 409
        : err instanceof NotFoundError
          ? 404
          : fallbackStatus;
  res.status(status).json({ error: err instanceof Error ? err.message : fallback });
}

/**
 * Verify the stored bytes really are the declared image type (AUD-019): the browser-supplied
 * MIME header is not trusted. Returns the sniffed MIME type, or null when the content is not an
 * allowed image.
 */
function sniffImageMime(filePath: string): string | null {
  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(16);
    const n = fs.readSync(fd, buf, 0, 16, 0);
    const b = buf.subarray(0, n);
    if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
    if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png';
    if (b.length >= 6 && /^GIF8[79]a$/.test(b.subarray(0, 6).toString('latin1'))) return 'image/gif';
    if (b.length >= 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') {
      return 'image/webp';
    }
    return null;
  } catch {
    return null;
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
}
const LOGIN_WINDOW_MS = 5 * 60 * 1000; // 5 minutes
const LOGIN_MAX_FAILURES = 10;

export function createApp() {
  const app = express();
  // Behind a proxy, req.ip must be the visitor's address or the login lockout is shared (config-check.ts).
  const trustProxy = trustProxySetting(process.env);
  app.set('trust proxy', trustProxy);
  if (trustProxy === false) {
    let warned = false;
    app.use((req, _res, next) => {
      if (!warned && req.headers['x-forwarded-for']) {
        warned = true;
        console.warn('[config] Requests carry X-Forwarded-For but TRUST_PROXY is not set: if a proxy is in front of this server, set TRUST_PROXY=1 so failed logins are counted per visitor.');
      }
      next();
    });
  }
  // Device tokens are always required for TV endpoints (AUD-004/005); there is no opt-out flag.
  // PMS webhook secrets are per property and stored hashed (AUD-003); there is no global secret.

  app.use(cors());
  app.use(
    express.json({
      limit: '10mb',
      // Guesty signs the exact bytes it sends (Svix), so its webhook keeps the raw body.
      verify: (req, _res, buf) => {
        if (req.url?.startsWith('/api/integrations/guesty/')) (req as unknown as { rawBody?: Buffer }).rawBody = Buffer.from(buf);
      },
    })
  );
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });

  // Initialize SQLite database & migrations
  getDb();

  // REQ-023: archived properties are read-only. Applies to authenticated admin writes that
  // name a property or room (path or JSON body); archive/restore/delete themselves are exempt.
  // Unauthenticated or out-of-scope callers fall through to the route's own 401/403/404.
  function archivedWriteTarget(req: express.Request): string | null {
    if (!['POST', 'PUT', 'PATCH'].includes(req.method)) return null;
    if (!req.path.startsWith('/api/admin/')) return null;
    if (/\/(archive|restore)$/.test(req.path)) return null;
    const user = verifyUserToken(bearerToken(req));
    if (!user) return null;
    const propertyIds = new Set<string>();
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const params = req.params as Record<string, string | undefined>;
    for (const pid of [params.propertyId, typeof body.propertyId === 'string' ? body.propertyId : undefined]) {
      if (pid) propertyIds.add(pid);
    }
    for (const rid of [params.roomId, typeof body.roomId === 'string' ? body.roomId : undefined]) {
      const room = rid ? getRoomById(rid) : null;
      if (room) propertyIds.add(room.propertyId);
    }
    const guest = params.guestId ? getGuestById(params.guestId) : null;
    if (guest) propertyIds.add(guest.propertyId);
    const reservation = params.reservationId ? getReservationById(params.reservationId) : null;
    if (reservation) propertyIds.add(reservation.propertyId);
    for (const pid of propertyIds) {
      if (canAccessProperty({ user } as AuthedRequest, pid) && isPropertyArchived(pid)) return pid;
    }
    return null;
  }
  const rejectArchivedWrites = (req: express.Request, res: Response, next: express.NextFunction) => {
    if (archivedWriteTarget(req)) {
      res.status(409).json({ error: 'This property is archived and read-only. Restore it first.', code: 'PROPERTY_ARCHIVED' });
      return;
    }
    next();
  };
  app.use(rejectArchivedWrites);
  app.param('propertyId', (req, res, next) => rejectArchivedWrites(req, res, next));
  app.param('roomId', (req, res, next) => rejectArchivedWrites(req, res, next));
  app.param('guestId', (req, res, next) => rejectArchivedWrites(req, res, next));
  app.param('reservationId', (req, res, next) => rejectArchivedWrites(req, res, next));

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
  /** Admin preview streams: receive updates but are not physical displays. */
  const previewResponses = new WeakSet<Response>();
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

  const GUEST_FACING_MODES = new Set(['welcome', 'occasion', 'checkout']);

  /**
   * Build the TV payload. Guest data is minimised (AUD-004): the stay is removed in
   * vacant/maintenance modes or after the checkout deadline, the guest token and
   * internal ids are never included, and integration settings (iCal URLs carry
   * secrets) are stripped. The concierge QR target is provided as a path instead.
   */
  async function buildTvPayload(roomId: string): Promise<TvPayload | null> {
    const fullRoom = getRoomById(roomId);
    if (!fullRoom) return null;
    const property = getPropertyById(fullRoom.propertyId);
    if (!property) return null;

    const weather = await getWeatherForecast(
      property.latitude,
      property.longitude,
      property.locationLabel,
      property.timezone
    );

    const now = new Date();
    const resolvedMode = resolveRoomMode(fullRoom, property, now);
    const modeTimeline = getModeTimeline(fullRoom, property, now);
    const stay = fullRoom.stay;
    // The stay is sent only while a guest-facing mode is current or upcoming in the timeline
    // (e.g. an override expiring back to welcome), so an offline TV can follow the timeline.
    const showStay =
      !!stay &&
      stay.status === 'active' &&
      (GUEST_FACING_MODES.has(resolvedMode) || modeTimeline.some((t) => GUEST_FACING_MODES.has(t.mode))) &&
      !isStayPastCheckoutDeadline(stay, property, now);

    let conciergePath: string | null = null;
    let publicStay: Room['stay'] = null;
    if (showStay && stay) {
      const { guestToken, guestId, reservationId: _r, externalBookingId: _e, ...rest } = stay;
      const { id: _occId, ...occasion } = rest.occasion || { enabled: false, type: 'birthday', headline: '', message: '' };
      // Guest profile photo (AUD-031) is the occasion portrait unless one was set explicitly.
      if (!occasion.imageUrl && guestId) {
        const guest = getGuestById(guestId);
        if (guest?.photoAssetId && getMediaAssetById(guest.photoAssetId)) {
          occasion.imageUrl = `/api/media/${guest.photoAssetId}`;
        }
      }
      // Private media reaches the TV as a short-lived signed URL, never with a token (AUD-033).
      const occasionAssetId = occasion.imageUrl?.match(/^\/api\/media\/([^/?#]+)/)?.[1];
      if (occasionAssetId) occasion.imageUrl = signMediaUrl(decodeURIComponent(occasionAssetId));
      publicStay = { ...rest, occasion };
      if (guestToken) {
        conciergePath = `/guest/${encodeURIComponent(fullRoom.id)}?t=${encodeURIComponent(guestToken)}`;
      }
    }
    const {
      icalUrl: _ical,
      pmsRoomId: _pms,
      lastIcalSyncAt: _ls,
      lastIcalSyncStatus: _lss,
      wifiSsidOverride: _ws,
      wifiPasswordOverride: _wp,
      wifiSecurityOverride: _wsec,
      wifiHiddenOverride: _wh,
      ...roomRest
    } = fullRoom;
    const wifiPassword = fullRoom.wifiPasswordOverride || property.wifiPassword;
    const wifiSecurity = effectiveWifiSecurity(fullRoom.wifiSecurityOverride || property.wifiSecurity, wifiPassword);
    const deadline = showStay && stay ? getStayCheckoutDeadline(stay, property) : null;

    return {
      property,
      room: { ...roomRest, stay: publicStay },
      resolvedMode,
      effectiveWifi: {
        ssid: fullRoom.wifiSsidOverride || property.wifiSsid,
        password: wifiSecurity === 'nopass' ? '' : wifiPassword,
        security: wifiSecurity,
        hidden: fullRoom.wifiHiddenOverride ?? Boolean(property.wifiHidden),
      },
      modeTimeline,
      weather,
      serverTime: now.toISOString(),
      conciergePath,
      checkoutDeadline: deadline ? deadline.toISOString() : null,
    };
  }

  function sendSseEvent(res: Response, event: string, data: unknown) {
    res.write(`event: ${event}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  }

  async function broadcastRoomUpdate(roomId: string, event = 'update') {
    // Every mutation broadcasts, so this is also where the scheduler learns that
    // schedules may have changed and what mode the room was last pushed with.
    notifyScheduleChanged();
    const room = getRoomById(roomId);
    const property = room ? getPropertyById(room.propertyId) : null;
    if (room && property) noteRoomModePushed(roomId, resolveRoomMode(room, property));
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
    if (req.user.role === 'super_admin') return true;
    // Managers and receptionists are always bound to one property. An account without
    // one has access to nothing (it never means "all properties").
    if (!req.user.propertyId || !propertyId) return false;
    return req.user.propertyId === propertyId;
  }

  /** Property filter for list endpoints: null = all (super admin only). */
  function scopeFilter(req: AuthedRequest): string | null {
    if (req.user?.role === 'super_admin') return null;
    return req.user?.propertyId || '__no_property__';
  }

  function bearerToken(req: express.Request): string {
    const authHeader = req.headers.authorization || '';
    return authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  }

  function safeEqual(a: string, b: string): boolean {
    const ab = Buffer.from(a);
    const bb = Buffer.from(b);
    return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
  }

  /** A paired, non-revoked device token for exactly this room. */
  function hasValidDeviceToken(roomId: string, token: string): boolean {
    return Boolean(token) && Boolean(verifyDeviceToken(token, roomId)) && isDeviceSessionActive(token, roomId);
  }

  /** A preview token minted for this room by a user who still has access to its property. */
  function hasValidPreviewToken(roomId: string, token: string): boolean {
    if (!token) return false;
    const preview = verifyPreviewToken(token, roomId);
    if (!preview) return false;
    const user = getUserById(preview.sub);
    const room = getRoomById(roomId);
    if (!user || !room) return false;
    return user.role === 'super_admin' || !user.propertyId || user.propertyId === room.propertyId;
  }

  type TvAccess = 'device' | 'preview' | 'admin';

  /** TV read access: paired device token, admin preview token, or an admin Bearer header. */
  function resolveTvAccess(req: express.Request, roomId: string): TvAccess | null {
    // Tokens travel in headers only, never in URLs (AUD-033).
    const deviceToken = String(req.headers['x-device-token'] || '');
    if (hasValidDeviceToken(roomId, deviceToken)) return 'device';
    const previewToken = String(req.headers['x-preview-token'] || '');
    if (hasValidPreviewToken(roomId, previewToken)) return 'preview';
    const bearer = bearerToken(req);
    const user = bearer ? verifyUserToken(bearer) : null;
    const room = getRoomById(roomId);
    if (user && room && canAccessProperty({ user } as AuthedRequest, room.propertyId)) return 'admin';
    return null;
  }

  function physicalDisplays(roomId: string): Response[] {
    return Array.from(roomClients.get(roomId) ?? []).filter((r) => !previewResponses.has(r));
  }

  // ---------- HEALTH & AUTH ENDPOINTS ----------

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      uptimeSeconds: Math.round(process.uptime()),
      activeDisplays: Array.from(roomClients.keys()).reduce((sum, id) => sum + physicalDisplays(id).length, 0),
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
      // Header credentials, or a short-lived URL signed for this asset (AUD-033). No tokens in query strings.
      const validSignature = verifyMediaSignature(asset.id, req.query.exp, req.query.sig);
      const adminToken = bearerToken(req);
      const deviceToken = String(req.headers['x-device-token'] || '');
      const guestToken = String(req.headers['x-guest-token'] || '');

      const adminUser = adminToken ? verifyUserToken(adminToken) : null;
      const validAdmin =
        Boolean(adminUser) &&
        (adminUser!.role === 'super_admin' ||
          !adminUser!.propertyId ||
          adminUser!.propertyId === asset.propertyId);

      const previewToken = String(req.headers['x-preview-token'] || '');
      // Rooms whose display may show this asset: its own room, or, for a guest profile photo,
      // the room where that guest is currently checked in (AUD-031).
      const owner = asset.roomId ? null : guestOwningPhoto(asset.id);
      const roomIds = asset.roomId ? [asset.roomId] : owner ? roomsWithActiveGuest(owner).map((r) => r.id) : [];
      const validDevice = roomIds.some((id) => hasValidDeviceToken(id, deviceToken));
      const validPreview = roomIds.some((id) => hasValidPreviewToken(id, previewToken));
      const validGuest =
        Boolean(guestToken) && roomIds.some((id) => !('error' in verifyGuestStayToken(id, guestToken)));

      if (!validSignature && !validAdmin && !validDevice && !validPreview && !validGuest) {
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
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.sendFile(fullPath);
  });

  // Signed, expiring URL for an admin to display a private asset in an <img> (AUD-033).
  app.get('/api/admin/media/:assetId/signed-url', requireAuth(), (req: AuthedRequest, res) => {
    const asset = getMediaAssetById(req.params.assetId);
    if (!asset || (asset.propertyId && !canAccessProperty(req, asset.propertyId)) || (!asset.propertyId && req.user?.role !== 'super_admin')) {
      res.status(404).json({ error: 'Media asset not found' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ url: signMediaUrl(asset.id, 10 * 60) });
  });

  // ---------- TV CLIENT ENDPOINTS ----------

  app.get('/api/tv/:roomId', async (req, res) => {
    if (!resolveTvAccess(req, req.params.roomId)) {
      res.status(401).json({ error: 'Valid non-revoked room device token required', code: 'DEVICE_TOKEN_REQUIRED' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    const payload = await buildTvPayload(req.params.roomId);
    if (!payload) {
      res.status(404).json({ error: 'Room not found' });
      return;
    }
    res.json(payload);
  });

  // ---------- ONE-TIME STREAM TICKETS (AUD-033) ----------
  // EventSource cannot send headers, so a client exchanges its header credential for a
  // single-use ticket valid for 60 s and opens the stream with ?ticket=. A ticket proves
  // nothing after use, so a logged or leaked stream URL is worthless.
  const STREAM_TICKET_TTL_MS = 60_000;
  type StreamTicket =
    | { kind: 'tv'; roomId: string; access: TvAccess; deviceToken?: string; stillValid: () => boolean; expiresAt: number }
    | { kind: 'admin'; userId: string; expiresAt: number };
  const streamTickets = new Map<string, StreamTicket>();

  function issueStreamTicket(ticket: StreamTicket): { ticket: string; expiresAt: string } {
    const now = Date.now();
    for (const [key, t] of streamTickets) if (t.expiresAt <= now) streamTickets.delete(key);
    const raw = crypto.randomBytes(24).toString('base64url');
    streamTickets.set(raw, ticket);
    return { ticket: raw, expiresAt: new Date(ticket.expiresAt).toISOString() };
  }

  function consumeStreamTicket(raw: unknown): StreamTicket | null {
    if (typeof raw !== 'string' || !raw) return null;
    const ticket = streamTickets.get(raw);
    if (!ticket) return null;
    streamTickets.delete(raw);
    return ticket.expiresAt > Date.now() ? ticket : null;
  }

  app.post('/api/tv/:roomId/stream-ticket', (req, res) => {
    const { roomId } = req.params;
    const access = resolveTvAccess(req, roomId);
    if (!access) {
      res.status(401).json({ error: 'Valid non-revoked room device token required', code: 'DEVICE_TOKEN_REQUIRED' });
      return;
    }
    const deviceToken = String(req.headers['x-device-token'] || '');
    const previewToken = String(req.headers['x-preview-token'] || '');
    const bearer = bearerToken(req);
    const stillValid =
      access === 'device'
        ? () => hasValidDeviceToken(roomId, deviceToken)
        : access === 'preview'
          ? () => hasValidPreviewToken(roomId, previewToken)
          : () => Boolean(verifyUserToken(bearer));
    res.setHeader('Cache-Control', 'no-store');
    res.json(
      issueStreamTicket({
        kind: 'tv',
        roomId,
        access,
        deviceToken: access === 'device' ? deviceToken : undefined,
        stillValid,
        expiresAt: Date.now() + STREAM_TICKET_TTL_MS,
      })
    );
  });

  app.post('/api/admin/stream-ticket', requireAuth(), (req: AuthedRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(issueStreamTicket({ kind: 'admin', userId: req.user!.sub, expiresAt: Date.now() + STREAM_TICKET_TTL_MS }));
  });

  app.get('/api/tv/:roomId/stream', async (req, res) => {
    const { roomId } = req.params;
    const ticket = consumeStreamTicket(req.query.ticket);
    const access = ticket && ticket.kind === 'tv' && ticket.roomId === roomId && ticket.stillValid() ? ticket.access : null;
    if (!access) {
      res.status(401).json({ error: 'A fresh stream ticket is required', code: 'STREAM_TICKET_REQUIRED' });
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
    if (access !== 'device') previewResponses.add(res);

    // An open stream from a paired device is a heartbeat, renewed with every keep-alive (AUD-030).
    const streamDeviceToken = ticket && ticket.kind === 'tv' ? ticket.deviceToken : undefined;
    const platform =
      req.query.platform === 'mini-pc' ? 'mini-pc' : req.query.platform === 'smart-tv' ? 'smart-tv' : 'browser';
    const beat = () => {
      if (!streamDeviceToken) return;
      const result = recordDeviceHeartbeat(streamDeviceToken, roomId, { platform });
      if (result?.cameOnline) announceDeviceStatus(result.device);
    };
    beat();

    sendSseEvent(res, 'update', payload);

    const heartbeat = setInterval(() => {
      res.write(': ping\n\n');
      beat();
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

  function announceDeviceStatus(device: DeviceRecord) {
    broadcastAdminEvent(device.propertyId, 'device_status', {
      id: device.id,
      roomId: device.roomId,
      status: device.status,
      lastHeartbeatAt: device.lastHeartbeatAt,
    });
  }

  // Device heartbeat (AUD-030): paired TVs report every DEVICE_HEARTBEAT_INTERVAL_MS.
  app.post('/api/tv/:roomId/heartbeat', (req, res) => {
    const token = String(req.headers['x-device-token'] || '');
    const body = (req.body || {}) as { platform?: DeviceRecord['platform']; appVersion?: string };
    const result = recordDeviceHeartbeat(token, req.params.roomId, {
      platform: body.platform,
      appVersion: body.appVersion,
    });
    if (!result) {
      res.status(401).json({ error: 'Valid non-revoked room device token required', code: 'DEVICE_TOKEN_REQUIRED' });
      return;
    }
    if (result.cameOnline) announceDeviceStatus(result.device);
    res.json({ ok: true, status: result.device.status, nextHeartbeatMs: DEVICE_HEARTBEAT_INTERVAL_MS });
  });

  // TV Analytics telemetry
  app.post('/api/tv/:roomId/event', (req, res) => {
    const room = getRoomById(req.params.roomId);
    if (!room) {
      res.status(404).json({ error: 'Room not found' });
      return;
    }
    const access = resolveTvAccess(req, room.id);
    if (!access) {
      res.status(401).json({ error: 'Valid non-revoked room device token required' });
      return;
    }
    if (access !== 'device') {
      // Admin previews must not inflate guest analytics.
      res.json({ ok: true, recorded: false });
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
    if (!providedToken || !safeEqual(providedToken, room.stay.guestToken)) {
      return { error: 'Valid in-room QR session token required', status: 401 };
    }
    const property = getPropertyById(room.propertyId);
    if (property && isStayPastCheckoutDeadline(room.stay, property)) {
      return { error: 'This stay has ended', status: 401 };
    }
    return { room };
  }

  app.get('/api/guest/:roomId', (req, res) => {
    const guestToken = String(req.headers['x-guest-token'] || '');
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
    const guestToken = String(req.headers['x-guest-token'] || '');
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
    const propertyId = resolveIntegrationSecret(secret, 'pms_webhook');
    if (!propertyId) {
      res.status(401).json({ error: 'Invalid X-PMS-Webhook-Secret header' });
      return;
    }
    try {
      const result = processPmsWebhook(req.body as PmsWebhookPayload, propertyId);
      await broadcastRoomUpdate(result.room.id, 'update');
      res.json({ ok: true, roomId: result.room.id, action: result.action });
    } catch (err) {
      sendError(res, err, 'Webhook failed');
    }
  });

  // ---------- CLIENT CHANNEL MANAGERS: HOSTAWAY, GUESTY (DEC-046) ----------

  const channelResponse = async (res: express.Response, propertyId: string, parsed: ParsedWebhook) => {
    if ('ignored' in parsed) {
      logAudit({ actor: 'channel', action: 'CHANNEL_WEBHOOK_IGNORED', propertyId, details: parsed.ignored });
      // 200 for anything not handled: both vendors expect it, and disable failing endpoints.
      res.json({ ok: true, action: 'ignored', reason: parsed.ignored });
      return;
    }
    const result = applyChannelBooking(propertyId, parsed.booking);
    for (const roomId of result.changedRoomIds) await broadcastRoomUpdate(roomId, 'update');
    res.json({
      ok: true,
      action: result.action,
      ...(result.reason ? { reason: result.reason } : {}),
      ...(result.reservationId ? { reservationId: result.reservationId } : {}),
      ...(result.roomId ? { roomId: result.roomId } : {}),
    });
  };

  // Hostaway unified webhook. Hostaway sends the login/password set on the webhook as HTTP
  // Basic auth; the password is the property's PMS webhook secret (the login is not checked).
  app.post('/api/integrations/hostaway/webhook', async (req, res) => {
    const propertyId = resolveIntegrationSecret(basicAuthPassword(req.headers.authorization), 'pms_webhook');
    if (!propertyId) {
      res.status(401).json({ error: 'Basic auth password must be the property PMS webhook secret' });
      return;
    }
    try {
      await channelResponse(res, propertyId, parseHostawayWebhook(req.body));
    } catch (err) {
      sendError(res, err, 'Hostaway webhook failed');
    }
  });

  // Guesty webhook, one URL per property, signed by Guesty (Svix). The signing secret
  // comes from Guesty and is saved with PUT /api/admin/properties/:id/guesty-signing-secret.
  app.post('/api/integrations/guesty/webhook/:propertyId', async (req, res) => {
    const propertyId = req.params.propertyId;
    const secret = getPropertyById(propertyId) ? getProviderSigningSecret(propertyId, 'guesty') : null;
    const raw = (req as unknown as { rawBody?: Buffer }).rawBody;
    const valid =
      !!secret &&
      !!raw &&
      verifySvixSignature(
        secret,
        {
          id: String(req.headers['svix-id'] || ''),
          timestamp: String(req.headers['svix-timestamp'] || ''),
          signature: String(req.headers['svix-signature'] || ''),
        },
        raw
      );
    if (!valid) {
      res.status(401).json({ error: 'Invalid or missing Guesty (Svix) signature' });
      return;
    }
    try {
      await channelResponse(res, propertyId, parseGuestyWebhook(req.body));
    } catch (err) {
      sendError(res, err, 'Guesty webhook failed');
    }
  });

  // ---------- SMART KEY-CARD / HOME ASSISTANT / ZIGBEE AUTOMATION WEBHOOK ----------

  app.post('/api/integrations/keycard/event', async (req, res) => {
    const secret = String(
      req.headers['x-hardware-secret'] || req.headers['x-pms-webhook-secret'] || ''
    );
    const propertyId = resolveIntegrationSecret(secret, 'pms_webhook');
    if (!propertyId) {
      res.status(401).json({ error: 'Invalid hardware webhook secret' });
      return;
    }

    const roomId = typeof req.body?.roomId === 'string' ? req.body.roomId.trim() : '';
    const pmsRoomId = typeof req.body?.pmsRoomId === 'string' ? req.body.pmsRoomId.trim() : '';
    const event = String(req.body?.event || '');
    if (event !== 'card_inserted' && event !== 'card_removed') {
      res.status(400).json({ error: 'event must be "card_inserted" or "card_removed"' });
      return;
    }

    const room = roomId
      ? getRoomById(roomId)
      : pmsRoomId
        ? getRoomByPmsId(pmsRoomId, propertyId)
        : null;
    if (!room || room.propertyId !== propertyId) {
      res.status(404).json({ error: 'Room not found for this property' });
      return;
    }

    // Paired room screens only: admin previews must not wake or dim (same rule as the admin
    // wake endpoint). The TV records the tv_wake analytics event itself when it receives
    // 'wake', so recording it here as well would count every key-card insertion twice.
    const clients = physicalDisplays(room.id);
    if (event === 'card_inserted') {
      logAudit({
        actor: 'hardware:keycard',
        action: 'KEYCARD_INSERTED',
        roomId: room.id,
        propertyId: room.propertyId,
        details: `Room ${room.roomNumber} key card inserted — waking TV`,
      });
      for (const client of clients) {
        sendSseEvent(client, 'wake', {
          source: 'keycard',
          hdmiInput: 'HDMI3',
          resolution: '1920*1080P @ 60Hz',
          timestamp: new Date().toISOString(),
        });
      }
      await broadcastRoomUpdate(room.id, 'update');
    } else {
      logAudit({
        actor: 'hardware:keycard',
        action: 'KEYCARD_REMOVED',
        roomId: room.id,
        propertyId: room.propertyId,
        details: `Room ${room.roomNumber} key card removed — entering standby dim`,
      });
      for (const client of clients) {
        sendSseEvent(client, 'standby', { timestamp: new Date().toISOString() });
      }
    }

    res.json({ ok: true, roomId: room.id, event, notifiedDisplays: clients.length });
  });

  // ---------- PROTECTED ADMIN DASHBOARD ENDPOINTS ----------

  // Real-time Admin SSE stream (guest request alerts & live fleet updates)
  app.get('/api/admin/stream', (req, res) => {
    const ticket = consumeStreamTicket(req.query.ticket);
    const user = ticket && ticket.kind === 'admin' ? getUserById(ticket.userId) : null;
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
    const propFilter = scopeFilter(req);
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
      if (!propertyId && req.user?.role !== 'super_admin') {
        res.status(403).json({ error: 'Your account is not assigned to a property' });
        return;
      }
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
      const tpl = getDisplayTemplateById(req.params.templateId);
      if (!tpl) {
        res.status(404).json({ error: 'Template not found' });
        return;
      }
      // Global templates (no property) belong to the platform: super admins only (AUD-002).
      const allowed = tpl.propertyId
        ? canAccessProperty(req, tpl.propertyId)
        : req.user?.role === 'super_admin';
      if (!allowed) {
        res.status(403).json({ error: 'Not authorized for this template' });
        return;
      }
      deleteDisplayTemplate(tpl.id);
      logAudit({
        actor: req.user!.email,
        action: 'DELETE_TEMPLATE',
        propertyId: tpl.propertyId,
        details: `Deleted template ${tpl.name}`,
      });
      res.json({ ok: true });
    }
  );

  app.get('/api/admin/overrides', requireAuth(), (req: AuthedRequest, res) => {
    const propFilter = scopeFilter(req);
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
      // A zoneless datetime-local value means wall time in the PROPERTY timezone (AUD-036).
      let expiresAt: string | undefined;
      try {
        expiresAt = normalizeZonedDateTime(req.body?.expiresAt, getPropertyById(room.propertyId)?.timezone || 'UTC') || undefined;
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid expiresAt' });
        return;
      }
      if (expiresAt && new Date(expiresAt).getTime() <= Date.now()) {
        res.status(400).json({ error: 'expiresAt must be in the future' });
        return;
      }
      const rec = createScreenOverride({
        roomId: room.id,
        mode: mode as TvPayload['resolvedMode'],
        reason: req.body?.reason,
        expiresAt,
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
      req.user?.role === 'super_admin'
        ? allProps
        : allProps.filter((p) => p.id === req.user?.propertyId);

    const visiblePropIds = new Set(visibleProps.map((p) => p.id));
    const rooms = listRooms().filter((r) => visiblePropIds.has(r.propertyId));

    const roomsWithStatus = rooms.map((room) => {
      const property = visibleProps.find((p) => p.id === room.propertyId)!;
      const onlineCount = physicalDisplays(room.id).length;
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
      // Only metadata (last 4 chars, rotation time); the secret itself is never returned here.
      integrationSecrets:
        req.user?.role === 'super_admin' || req.user?.role === 'manager'
          ? Object.fromEntries(
              visibleProps.map((p) => [p.id, getIntegrationSecretInfo(p.id, 'pms_webhook')])
            )
          : undefined,
      guestySigningKeys:
        req.user?.role === 'super_admin' || req.user?.role === 'manager'
          ? Object.fromEntries(visibleProps.map((p) => [p.id, getProviderSigningKeyInfo(p.id, 'guesty')]))
          : undefined,
    });
  });

  // Strict property-scoped Guest Requests (DEF-002 FIX)
  app.get('/api/admin/requests', requireAuth(), (req: AuthedRequest, res) => {
    const propFilter = scopeFilter(req);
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
    const propFilter = scopeFilter(req);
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
    if (!['super_admin', 'manager', 'receptionist'].includes(role)) {
      res.status(400).json({ error: 'Role must be super_admin, manager or receptionist' });
      return;
    }
    if (req.user?.role === 'manager') {
      if (role === 'super_admin') {
        res.status(403).json({ error: 'Managers cannot create Super Admin accounts' });
        return;
      }
      propertyId = req.user.propertyId;
    }
    if (role === 'super_admin') {
      propertyId = null;
    } else if (!propertyId || !getPropertyById(propertyId)) {
      // Managers and receptionists must belong to exactly one existing property.
      res.status(400).json({ error: 'Managers and receptionists must be assigned to an existing property' });
      return;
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
    const propFilter = scopeFilter(req);
    res.json({ logs: getRecentAuditLogs(40, propFilter) });
  });

  // Guests & Reservations (with conflict prevention)
  app.get('/api/admin/guests', requireAuth(), (req: AuthedRequest, res) => {
    const propFilter = scopeFilter(req);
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
    const propFilter = scopeFilter(req);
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
    const guest = guestId ? getGuestById(guestId) : null;
    if (!guest || guest.propertyId !== room.propertyId) {
      // AUD-010: a reservation may only reference a guest profile of the same property.
      res.status(400).json({ error: 'Guest not found in this property' });
      return;
    }
    if (guest.firstName === 'Erased guest' && !guest.lastName && !guest.email && !guest.phone) {
      // DEC-031: an erased profile has no identity left to welcome; register the guest again.
      res.status(400).json({ error: 'This guest profile was erased. Register the guest again.' });
      return;
    }
    const isoDate = /^\d{4}-\d{2}-\d{2}$/;
    if (!isoDate.test(checkInDate) || !isoDate.test(checkOutDate) ||
        Number.isNaN(Date.parse(`${checkInDate}T00:00:00Z`)) || Number.isNaN(Date.parse(`${checkOutDate}T00:00:00Z`))) {
      res.status(400).json({ error: 'checkInDate and checkOutDate must be valid YYYY-MM-DD dates' });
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
      sendError(res, err, 'Invalid reservation');
    }
  });

  app.post(
    '/api/admin/reservations/:reservationId/checkin',
    requireAuth(),
    async (req: AuthedRequest, res) => {
      // AUD-001: authorize against the reservation's property BEFORE any mutation.
      const reservation = getReservationById(req.params.reservationId);
      if (!reservation) {
        res.status(404).json({ error: 'Reservation not found' });
        return;
      }
      if (!canAccessProperty(req, reservation.propertyId)) {
        res.status(403).json({ error: 'Not authorized for this property' });
        return;
      }
      try {
        const result = checkInReservation(reservation.id, req.user!.email);
        await broadcastRoomUpdate(result.room.id, 'update');
        res.json(result);
      } catch (err) {
        const status = err instanceof ConflictError ? 409 : 400;
        res.status(status).json({ error: err instanceof Error ? err.message : 'Check-in failed' });
      }
    }
  );

  /** Load a reservation and enforce property scope BEFORE any mutation (AUD-001 pattern). */
  function scopedReservation(req: AuthedRequest, res: Response) {
    const reservation = getReservationById(String(req.params.reservationId));
    if (!reservation) {
      res.status(404).json({ error: 'Reservation not found' });
      return null;
    }
    if (!canAccessProperty(req, reservation.propertyId)) {
      res.status(403).json({ error: 'Not authorized for this property' });
      return null;
    }
    return reservation;
  }

  // Edit / extend / shorten a reservation (plan item 9, AUD-009/015)
  app.put('/api/admin/reservations/:reservationId', requireAuth(), async (req: AuthedRequest, res) => {
    const reservation = scopedReservation(req, res);
    if (!reservation) return;
    try {
      const result = updateReservation(reservation.id, req.body || {}, req.user!.email);
      if (result.room) await broadcastRoomUpdate(result.room.id, 'update');
      res.json(result);
    } catch (err) {
      sendError(res, err, 'Reservation update failed');
    }
  });

  app.post('/api/admin/reservations/:reservationId/cancel', requireAuth(), async (req: AuthedRequest, res) => {
    const reservation = scopedReservation(req, res);
    if (!reservation) return;
    try {
      res.json({ reservation: cancelReservation(reservation.id, req.user!.email) });
    } catch (err) {
      sendError(res, err, 'Cancellation failed');
    }
  });

  app.post('/api/admin/reservations/:reservationId/checkout', requireAuth(), async (req: AuthedRequest, res) => {
    const reservation = scopedReservation(req, res);
    if (!reservation) return;
    try {
      const result = checkOutReservation(reservation.id, req.user!.email);
      await broadcastRoomUpdate(reservation.roomId, 'update');
      res.json(result);
    } catch (err) {
      sendError(res, err, 'Checkout failed');
    }
  });

  // Guest profile edit / delete / photo (REQ-024, AUD-015/031)
  function scopedGuest(req: AuthedRequest, res: Response) {
    const guest = getGuestById(String(req.params.guestId));
    if (!guest) {
      res.status(404).json({ error: 'Guest not found' });
      return null;
    }
    if (!canAccessProperty(req, guest.propertyId)) {
      res.status(403).json({ error: 'Not authorized for this property' });
      return null;
    }
    return guest;
  }

  app.put('/api/admin/guests/:guestId', requireAuth(), async (req: AuthedRequest, res) => {
    const guest = scopedGuest(req, res);
    if (!guest) return;
    try {
      const updated = updateGuest(guest.id, req.body || {});
      for (const room of roomsWithActiveGuest(guest.id)) await broadcastRoomUpdate(room.id, 'update');
      logAudit({ actor: req.user!.email, action: 'UPDATE_GUEST', propertyId: guest.propertyId, details: `Updated guest ${guest.id}` });
      res.json(updated);
    } catch (err) {
      sendError(res, err, 'Guest update failed');
    }
  });

  app.delete('/api/admin/guests/:guestId', requireAuth(['super_admin', 'manager']), (req: AuthedRequest, res) => {
    const guest = scopedGuest(req, res);
    if (!guest) return;
    try {
      res.json({ ok: true, ...deleteGuest(guest.id, req.user!.email) });
    } catch (err) {
      sendError(res, err, 'Guest deletion failed');
    }
  });

  app.post('/api/admin/guests/:guestId/photo', requireAuth(), (req: AuthedRequest, res) => {
    const guest = scopedGuest(req, res);
    if (!guest) return;
    upload.single('file')(req, res, async (err) => {
      if (err) {
        res.status(400).json({ error: err.message || 'Invalid image upload' });
        return;
      }
      if (!req.file) {
        res.status(400).json({ error: 'No image file uploaded' });
        return;
      }
      const sniffed = sniffImageMime(req.file.path);
      const image = sniffed ? await reencodeUploadedImage(req.file.path, sniffed) : null;
      if (!image) {
        fs.rmSync(req.file.path, { force: true });
        res.status(400).json({ error: 'File content is not a JPEG, PNG, WebP or GIF image' });
        return;
      }
      const asset = createMediaAsset({
        propertyId: guest.propertyId,
        roomId: null,
        category: 'guest_photo',
        filename: image.filename,
        mimeType: image.mimeType,
        sizeBytes: image.sizeBytes,
        isPrivate: true,
      });
      const updated = setGuestPhoto(guest.id, asset.id);
      for (const room of roomsWithActiveGuest(guest.id)) await broadcastRoomUpdate(room.id, 'update');
      logAudit({ actor: req.user!.email, action: 'GUEST_PHOTO_SET', propertyId: guest.propertyId, details: `Photo set for guest ${guest.id}` });
      res.status(201).json({ guest: updated, url: `/api/media/${asset.id}` });
    });
  });

  app.delete('/api/admin/guests/:guestId/photo', requireAuth(), async (req: AuthedRequest, res) => {
    const guest = scopedGuest(req, res);
    if (!guest) return;
    const updated = setGuestPhoto(guest.id, null);
    for (const room of roomsWithActiveGuest(guest.id)) await broadcastRoomUpdate(room.id, 'update');
    logAudit({ actor: req.user!.email, action: 'GUEST_PHOTO_REMOVED', propertyId: guest.propertyId, details: `Photo removed for guest ${guest.id}` });
    res.json({ guest: updated });
  });

  // Special occasions (REQ-018, AUD-015/016)
  app.get('/api/admin/occasions', requireAuth(), (req: AuthedRequest, res) => {
    const propFilter = scopeFilter(req);
    res.json({ occasions: listSpecialOccasions(propFilter) });
  });

  app.post('/api/admin/occasions', requireAuth(), async (req: AuthedRequest, res) => {
    const room = getRoomById(String(req.body?.roomId || ''));
    if (!room || !canAccessProperty(req, room.propertyId)) {
      res.status(404).json({ error: 'Room not found or unauthorized' });
      return;
    }
    try {
      const updated = setRoomOccasion(
        room.id,
        {
          enabled: true,
          type: req.body?.type,
          headline: String(req.body?.headline || '').trim(),
          message: String(req.body?.message || ''),
          imageUrl: req.body?.imageUrl || undefined,
          activeFrom: req.body?.activeFrom || undefined,
          activeUntil: req.body?.activeUntil || undefined,
        },
        req.user!.email
      );
      await broadcastRoomUpdate(room.id, 'update');
      logAudit({
        actor: req.user!.email,
        action: 'SCHEDULE_OCCASION',
        roomId: room.id,
        propertyId: room.propertyId,
        details: `${updated.stay?.occasion.type} ${updated.stay?.occasion.activeFrom || 'now'} → ${updated.stay?.occasion.activeUntil || 'checkout'}`,
      });
      res.status(201).json({ occasion: updated.stay?.occasion, room: updated });
    } catch (err) {
      sendError(res, err, 'Occasion could not be scheduled');
    }
  });

  app.delete('/api/admin/occasions/:occasionId', requireAuth(), async (req: AuthedRequest, res) => {
    const occ = getSpecialOccasionById(req.params.occasionId);
    const room = occ ? getRoomById(occ.roomId) : null;
    if (!occ || !room || !canAccessProperty(req, room.propertyId)) {
      res.status(404).json({ error: 'Occasion not found or unauthorized' });
      return;
    }
    try {
      if (room.stay?.occasion?.id === occ.id) {
        setRoomOccasion(room.id, { ...room.stay.occasion, enabled: false }, req.user!.email);
      } else {
        getDb()
          .prepare(`UPDATE special_occasions SET headline = '', message = '', photo_asset_id = NULL, is_active = 0 WHERE id = ?`)
          .run(occ.id);
      }
      await broadcastRoomUpdate(room.id, 'update');
      res.json({ ok: true });
    } catch (err) {
      sendError(res, err, 'Occasion could not be removed');
    }
  });

  // Display schedules (REQ-028, AUD-015/016)
  app.get('/api/admin/schedules', requireAuth(), (req: AuthedRequest, res) => {
    const propFilter = scopeFilter(req);
    res.json({ schedules: listDisplaySchedules(propFilter) });
  });

  app.post('/api/admin/schedules', requireAuth(['super_admin', 'manager']), async (req: AuthedRequest, res) => {
    const roomId = req.body?.roomId ? String(req.body.roomId) : null;
    const room = roomId ? getRoomById(roomId) : null;
    const propertyId = room?.propertyId || String(req.body?.propertyId || req.user?.propertyId || '');
    if ((roomId && !room) || !propertyId || !getPropertyById(propertyId) || !canAccessProperty(req, propertyId)) {
      res.status(404).json({ error: 'Property or room not found or unauthorized' });
      return;
    }
    try {
      const rec = createDisplaySchedule({
        propertyId,
        roomId,
        label: req.body?.label,
        targetMode: req.body?.targetMode,
        startAt: req.body?.startAt,
        endAt: req.body?.endAt,
        priority: req.body?.priority,
      });
      if (roomId) await broadcastRoomUpdate(roomId, 'update');
      else await broadcastPropertyUpdate(propertyId);
      logAudit({
        actor: req.user!.email,
        action: 'CREATE_SCHEDULE',
        roomId,
        propertyId,
        details: `${rec.targetMode} ${rec.startAt} → ${rec.endAt}${rec.label ? ` (${rec.label})` : ''}`,
      });
      res.status(201).json(rec);
    } catch (err) {
      sendError(res, err, 'Invalid schedule');
    }
  });

  app.delete('/api/admin/schedules/:scheduleId', requireAuth(['super_admin', 'manager']), async (req: AuthedRequest, res) => {
    const rec = getDisplayScheduleById(req.params.scheduleId);
    if (!rec || !canAccessProperty(req, rec.propertyId)) {
      res.status(404).json({ error: 'Schedule not found or unauthorized' });
      return;
    }
    deleteDisplaySchedule(rec.id);
    if (rec.roomId) await broadcastRoomUpdate(rec.roomId, 'update');
    else await broadcastPropertyUpdate(rec.propertyId);
    logAudit({ actor: req.user!.email, action: 'DELETE_SCHEDULE', propertyId: rec.propertyId, details: `Deleted schedule ${rec.id}` });
    res.json({ ok: true });
  });

  // Room rename / delete (REQ-023, AUD-015)
  app.patch('/api/admin/rooms/:roomId', requireAuth(['super_admin', 'manager']), async (req: AuthedRequest, res) => {
    const existing = getRoomById(req.params.roomId);
    if (!existing || !canAccessProperty(req, existing.propertyId)) {
      res.status(404).json({ error: 'Room not found or unauthorized' });
      return;
    }
    try {
      const updated = updateRoomDetails(existing.id, { name: req.body?.name, roomNumber: req.body?.roomNumber })!;
      await broadcastRoomUpdate(updated.id, 'update');
      logAudit({
        actor: req.user!.email,
        action: 'UPDATE_ROOM',
        roomId: updated.id,
        propertyId: updated.propertyId,
        details: `${existing.name} (${existing.roomNumber}) → ${updated.name} (${updated.roomNumber})`,
      });
      res.json(updated);
    } catch (err) {
      sendError(res, err, 'Room update failed');
    }
  });

  app.delete('/api/admin/rooms/:roomId', requireAuth(['super_admin', 'manager']), (req: AuthedRequest, res) => {
    const existing = getRoomById(req.params.roomId);
    if (!existing || !canAccessProperty(req, existing.propertyId)) {
      res.status(404).json({ error: 'Room not found or unauthorized' });
      return;
    }
    try {
      deleteRoom(existing.id, req.user!.email);
      // Connected displays go back to pairing: the room and its device sessions no longer exist.
      for (const client of roomClients.get(existing.id) ?? []) {
        sendSseEvent(client, 'revoke', { reason: 'room_deleted', roomId: existing.id });
        client.end();
      }
      roomClients.delete(existing.id);
      res.json({ ok: true });
    } catch (err) {
      sendError(res, err, 'Room deletion failed');
    }
  });

  // Device Pairing & Revocation (DEF-008 FIX)
  app.get('/api/admin/devices', requireAuth(), (req: AuthedRequest, res) => {
    const propFilter = scopeFilter(req);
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
      const clients = physicalDisplays(existing.roomId);
      if (clients.length) {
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

  // Per-property PMS webhook secret rotation. The plaintext is returned once, here only.
  app.post(
    '/api/admin/properties/:propertyId/pms-secret',
    requireAuth(['super_admin', 'manager']),
    (req: AuthedRequest, res) => {
      const property = getPropertyById(req.params.propertyId);
      if (!property || !canAccessProperty(req, property.id)) {
        res.status(404).json({ error: 'Property not found or unauthorized' });
        return;
      }
      const { secret, info } = rotateIntegrationSecret(property.id, req.user!.email, 'pms_webhook');
      logAudit({
        actor: req.user!.email,
        action: 'ROTATE_PMS_SECRET',
        propertyId: property.id,
        details: `Rotated PMS webhook secret (…${info.last4})`,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.status(201).json({ secret, info });
    }
  );

  // Guesty webhook signing secret (DEC-046). Guesty issues it; it is stored to check
  // signatures and never returned (only its last 4 characters).
  app.put(
    '/api/admin/properties/:propertyId/guesty-signing-secret',
    requireAuth(['super_admin', 'manager']),
    (req: AuthedRequest, res) => {
      const property = getPropertyById(req.params.propertyId);
      if (!property || !canAccessProperty(req, property.id)) {
        res.status(404).json({ error: 'Property not found or unauthorized' });
        return;
      }
      const secret = req.body?.secret;
      if (!isValidSvixSecret(secret)) {
        res.status(400).json({ error: 'secret must be the Guesty webhook secret, starting with "whsec_"' });
        return;
      }
      const info = setProviderSigningKey(property.id, 'guesty', secret.trim(), req.user!.email);
      logAudit({
        actor: req.user!.email,
        action: 'SET_GUESTY_SIGNING_SECRET',
        propertyId: property.id,
        details: `Saved Guesty webhook signing secret (…${info.last4})`,
      });
      res.json({ info, webhookPath: `/api/integrations/guesty/webhook/${property.id}` });
    }
  );

  app.delete(
    '/api/admin/properties/:propertyId/guesty-signing-secret',
    requireAuth(['super_admin', 'manager']),
    (req: AuthedRequest, res) => {
      const property = getPropertyById(req.params.propertyId);
      if (!property || !canAccessProperty(req, property.id)) {
        res.status(404).json({ error: 'Property not found or unauthorized' });
        return;
      }
      const removed = deleteProviderSigningKey(property.id, 'guesty');
      if (removed) {
        logAudit({
          actor: req.user!.email,
          action: 'DELETE_GUESTY_SIGNING_SECRET',
          propertyId: property.id,
          details: 'Removed Guesty webhook signing secret',
        });
      }
      res.json({ ok: true, removed });
    }
  );

  // Short-lived read-only preview token for the admin TV preview iframe.
  app.post('/api/admin/rooms/:roomId/preview-token', requireAuth(), (req: AuthedRequest, res) => {
    const room = getRoomById(req.params.roomId);
    if (!room || !canAccessProperty(req, room.propertyId)) {
      res.status(404).json({ error: 'Room not found or unauthorized' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json(issuePreviewToken(room.id, req.user!.sub));
  });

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
      let updated;
      try {
        updated = updateProperty(req.params.propertyId, req.body || {});
      } catch (err) {
        sendError(res, err, 'Invalid property settings');
        return;
      }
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

  // REQ-023: property lifecycle — super admins only.
  function closeRoomStreams(roomIds: string[], reason: string) {
    for (const roomId of roomIds) {
      for (const client of roomClients.get(roomId) ?? []) {
        sendSseEvent(client, 'revoke', { reason, roomId });
        client.end();
      }
      roomClients.delete(roomId);
    }
  }

  app.post('/api/admin/properties/:propertyId/archive', requireAuth(['super_admin']), (req: AuthedRequest, res) => {
    try {
      const result = archiveProperty(req.params.propertyId, req.user!.email);
      if (!result) {
        res.status(404).json({ error: 'Property not found' });
        return;
      }
      closeRoomStreams(result.roomIds, 'property_archived');
      res.json(result.property);
    } catch (err) {
      sendError(res, err, 'Property archive failed');
    }
  });

  app.post('/api/admin/properties/:propertyId/restore', requireAuth(['super_admin']), (req: AuthedRequest, res) => {
    try {
      const restored = restoreProperty(req.params.propertyId, req.user!.email);
      if (!restored) {
        res.status(404).json({ error: 'Property not found' });
        return;
      }
      res.json(restored);
    } catch (err) {
      sendError(res, err, 'Property restore failed');
    }
  });

  app.delete('/api/admin/properties/:propertyId', requireAuth(['super_admin']), (req: AuthedRequest, res) => {
    try {
      const result = deletePropertyPermanently(
        req.params.propertyId,
        String(req.body?.confirmName ?? ''),
        req.user!.email
      );
      if (!result) {
        res.status(404).json({ error: 'Property not found' });
        return;
      }
      closeRoomStreams(result.roomIds, 'property_deleted');
      res.json({ ok: true, deletedRooms: result.roomIds.length, deactivatedUsers: result.deactivatedUsers });
    } catch (err) {
      sendError(res, err, 'Property deletion failed');
    }
  });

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
    let room;
    try {
      room = addRoom(propertyId, String(name), String(roomNumber));
    } catch (err) {
      sendError(res, err, 'Invalid room');
      return;
    }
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
    const stay = req.body && Object.keys(req.body).length ? (req.body as Stay) : null;
    if (stay) delete (stay as Partial<Stay>).guestToken; // server-controlled
    let updated;
    try {
      updated = updateRoomStay(req.params.roomId, stay, req.user!.email);
    } catch (err) {
      sendError(res, err, 'Invalid stay');
      return;
    }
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
      let updated;
      try {
        updated = updateRoomIntegrations(req.params.roomId, req.body || {});
      } catch (err) {
        sendError(res, err, 'Invalid room settings');
        return;
      }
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
      sendError(res, err, 'iCal sync failed');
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
    const clients = physicalDisplays(req.params.roomId);
    if (clients.length) {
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
    res.json({ ok: true, notifiedDisplays: clients.length });
  });

  app.post('/api/admin/rooms/:roomId/reload', requireAuth(), (req: AuthedRequest, res) => {
    const existing = getRoomById(req.params.roomId);
    if (!existing || !canAccessProperty(req, existing.propertyId)) {
      res.status(404).json({ error: 'Room not found or unauthorized' });
      return;
    }
    const clients = physicalDisplays(req.params.roomId);
    if (clients.length) {
      for (const client of clients) {
        sendSseEvent(client, 'reload', { timestamp: new Date().toISOString() });
      }
    }
    logAudit({
      actor: req.user!.email,
      action: 'REMOTE_RELOAD',
      roomId: existing.id,
      propertyId: existing.propertyId,
      details: `Sent remote reload to ${clients.length} display(s)`,
    });
    res.json({ ok: true, notifiedDisplays: clients.length });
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
    upload.single('file')(req, res, async (err) => {
      if (err) {
        res.status(400).json({ error: err.message || 'Invalid image upload' });
        return;
      }
      if (!req.file) {
        res.status(400).json({ error: 'No image file uploaded' });
        return;
      }
      const rejectUpload = (status: number, error: string) => {
        fs.rmSync(req.file!.path, { force: true });
        res.status(status).json({ error });
      };
      const category = String(req.body?.category || 'occasion_photo') as MediaAsset['category'];
      if (!ALLOWED_UPLOAD_CATEGORIES.has(category)) {
        rejectUpload(400, 'Invalid upload category');
        return;
      }
      const roomId = req.body?.roomId ? String(req.body.roomId) : null;
      const room = roomId ? getRoomById(roomId) : null;
      // AUD-018: the room (or property) must exist and be inside the caller's scope.
      if (roomId && (!room || !canAccessProperty(req, room.propertyId))) {
        rejectUpload(404, 'Room not found or unauthorized');
        return;
      }
      const isPrivate = category === 'guest_photo' || category === 'occasion_photo';
      if (isPrivate && !room) {
        rejectUpload(400, 'Guest and occasion photos must be uploaded for a specific room');
        return;
      }
      const requestedPropertyId = req.body?.propertyId ? String(req.body.propertyId) : null;
      const propertyId = room?.propertyId || requestedPropertyId || req.user?.propertyId || null;
      if (!propertyId && req.user?.role !== 'super_admin') {
        rejectUpload(403, 'Your account is not assigned to a property');
        return;
      }
      if (propertyId && (!getPropertyById(propertyId) || !canAccessProperty(req, propertyId))) {
        rejectUpload(404, 'Property not found or unauthorized');
        return;
      }
      if (propertyId && isPropertyArchived(propertyId)) {
        rejectUpload(409, 'This property is archived and read-only. Restore it first.');
        return;
      }

      const sniffed = sniffImageMime(req.file.path);
      // Re-encode (AUD-019): the stored file is a fresh image without metadata or hidden payload.
      const image = sniffed ? await reencodeUploadedImage(req.file.path, sniffed) : null;
      if (!image) {
        rejectUpload(400, 'File content is not a JPEG, PNG, WebP or GIF image');
        return;
      }

      const asset = createMediaAsset({
        propertyId,
        roomId,
        category,
        filename: image.filename,
        mimeType: image.mimeType,
        sizeBytes: image.sizeBytes,
        isPrivate,
      });

      res.json({
        assetId: asset.id,
        url: `/api/media/${asset.id}`,
        filename: image.filename,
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

  return { app, broadcastRoomUpdate, announceDeviceStatus };
}

const isMainModule =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  const PORT = Number(process.env.PORT || 3001);
  for (const warning of productionConfigWarnings(process.env)) console.warn(`[config] ${warning}`);
  const { app, broadcastRoomUpdate, announceDeviceStatus } = createApp();
  // Erase personal data of guests whose stays ended before erase-at-checkout (DEC-031).
  const erasedPastGuests = erasePastGuests();
  if (erasedPastGuests > 0) console.log(`Erased personal data of ${erasedPastGuests} past guest(s)`);
  startBackgroundScheduler(broadcastRoomUpdate, { onDeviceOffline: announceDeviceStatus });
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Smart Hotel TV API listening on http://localhost:${PORT}`);
  });
}
