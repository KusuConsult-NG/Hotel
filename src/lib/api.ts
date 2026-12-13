import type {
  AnalyticsSummary,
  AuditLogEntry,
  DeviceRecord,
  DisplaySchedule,
  DisplayTemplate,
  Guest,
  PairingSession,
  Property,
  Reservation,
  ResolvedScreenMode,
  Room,
  ScreenOverrideRecord,
  ServiceRequest,
  ServiceRequestStatus,
  Stay,
  TvPayload,
  User,
  UserRole,
  WifiSecurity,
} from '../../server/types';

export interface AdminRoom extends Room {
  online: boolean;
  connectedDisplays: number;
  resolvedMode: ResolvedScreenMode;
}

export interface AdminState {
  properties: Property[];
  rooms: AdminRoom[];
  analytics?: AnalyticsSummary;
  /** Per-property PMS secret metadata (never the secret itself). */
  integrationSecrets?: Record<string, PmsSecretInfo | null>;
}

export interface PmsSecretInfo {
  propertyId: string;
  kind: 'pms_webhook';
  last4: string;
  createdAt: string;
  createdBy?: string;
}

export class TvAccessError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = 'TvAccessError';
  }
}

const AUTH_TOKEN_KEY = 'smart_hotel_tv_auth_token';
const AUTH_USER_KEY = 'smart_hotel_tv_auth_user';
const DEVICE_TOKEN_PREFIX = 'smart_hotel_tv_device_token_';
const TV_CACHE_PREFIX = 'smart_hotel_tv_cache_v2_';
const LEGACY_TV_CACHE_PREFIX = 'smart_hotel_tv_cache_v1_';
/** Whole offline cache is discarded after this (AUD-034). */
export const TV_CACHE_MAX_AGE_MS = 7 * 24 * 3600 * 1000;
/** Guest name, note, occasion and concierge link are dropped from a cache older than this (AUD-034). */
export const TV_CACHE_GUEST_MAX_AGE_MS = 24 * 3600 * 1000;

export function getAuthToken(): string | null {
  try {
    return localStorage.getItem(AUTH_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function getStoredUser(): User | null {
  try {
    const raw = localStorage.getItem(AUTH_USER_KEY);
    return raw ? (JSON.parse(raw) as User) : null;
  } catch {
    return null;
  }
}

export function setAuthSession(token: string, user: User): void {
  localStorage.setItem(AUTH_TOKEN_KEY, token);
  localStorage.setItem(AUTH_USER_KEY, JSON.stringify(user));
}

export function clearAuthSession(): void {
  localStorage.removeItem(AUTH_TOKEN_KEY);
  localStorage.removeItem(AUTH_USER_KEY);
}

export function saveDeviceToken(roomId: string, token: string): void {
  try {
    localStorage.setItem(`${DEVICE_TOKEN_PREFIX}${roomId}`, token);
  } catch {
    // ignore
  }
}

export function getDeviceToken(roomId: string): string | null {
  try {
    return localStorage.getItem(`${DEVICE_TOKEN_PREFIX}${roomId}`);
  } catch {
    return null;
  }
}

function authHeaders(extra?: Record<string, string>): Record<string, string> {
  const token = getAuthToken();
  return {
    ...(extra || {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function authedFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(url, {
    ...init,
    headers: authHeaders(init.headers as Record<string, string> | undefined),
  });
  if (res.status === 401) {
    clearAuthSession();
  }
  return res;
}

/**
 * Wi-Fi network QR payload (`WIFI:` URI scheme as read by iOS/Android camera apps).
 * security: WPA (WPA/WPA2 personal) → T:WPA, WPA3 (SAE-only) → T:SAE, WEP → T:WEP,
 * nopass → open network. Undefined security infers WPA when a password exists (AUD-020).
 * Hidden networks add `H:true`.
 */
export function formatWifiQrString(
  ssid: string,
  password: string,
  security: WifiSecurity | undefined,
  hidden = false
): string {
  const esc = (v: string) => v.replace(/([\\;,:"])/g, '\\$1');
  const sec: WifiSecurity = security || (password ? 'WPA' : 'nopass');
  const hiddenPart = hidden ? 'H:true;' : '';
  if (sec === 'nopass' || !password) {
    return `WIFI:T:nopass;S:${esc(ssid)};${hiddenPart};`;
  }
  const t = sec === 'WPA3' ? 'SAE' : sec;
  return `WIFI:T:${t};S:${esc(ssid)};P:${esc(password)};${hiddenPart};`;
}

interface TvCacheEntry {
  savedAt: number;
  payload: TvPayload;
}

/** The cached payload without anything that identifies the guest. */
function withoutGuestData(payload: TvPayload): TvPayload {
  return { ...payload, room: { ...payload.room, stay: null }, conciergePath: null, checkoutDeadline: null };
}

/**
 * Offline cache of the last payload (AUD-034). Discarded entirely after TV_CACHE_MAX_AGE_MS;
 * guest data is stripped once the checkout deadline has passed or the cache is older than
 * TV_CACHE_GUEST_MAX_AGE_MS, and the stripped copy is written back.
 */
export function getCachedTvPayload(roomId: string, now = Date.now()): TvPayload | null {
  try {
    localStorage.removeItem(`${LEGACY_TV_CACHE_PREFIX}${roomId}`);
    const raw = localStorage.getItem(`${TV_CACHE_PREFIX}${roomId}`);
    if (!raw) return null;
    const entry = JSON.parse(raw) as Partial<TvCacheEntry>;
    if (!entry || typeof entry.savedAt !== 'number' || !entry.payload || now - entry.savedAt > TV_CACHE_MAX_AGE_MS) {
      localStorage.removeItem(`${TV_CACHE_PREFIX}${roomId}`);
      return null;
    }
    const deadline = entry.payload.checkoutDeadline ? Date.parse(entry.payload.checkoutDeadline) : NaN;
    const guestExpired =
      Boolean(entry.payload.room?.stay || entry.payload.conciergePath) &&
      (now - entry.savedAt > TV_CACHE_GUEST_MAX_AGE_MS || (Number.isFinite(deadline) && now >= deadline));
    if (guestExpired) {
      const stripped = withoutGuestData(entry.payload);
      localStorage.setItem(`${TV_CACHE_PREFIX}${roomId}`, JSON.stringify({ savedAt: entry.savedAt, payload: stripped }));
      return stripped;
    }
    return entry.payload;
  } catch {
    return null;
  }
}

export function setCachedTvPayload(roomId: string, payload: TvPayload, now = Date.now()): void {
  try {
    const entry: TvCacheEntry = { savedAt: now, payload };
    localStorage.setItem(`${TV_CACHE_PREFIX}${roomId}`, JSON.stringify(entry));
  } catch {
    // ignore quota errors
  }
}

/** Credentials for TV endpoints, sent as headers only (AUD-033). */
export function tvAuthHeaders(roomId: string, previewToken?: string | null): Record<string, string> {
  if (previewToken) return { 'X-Preview-Token': previewToken };
  const devToken = getDeviceToken(roomId);
  return devToken ? { 'X-Device-Token': devToken } : {};
}

export interface TicketedStream {
  close(): void;
}

/**
 * EventSource opened with a single-use ticket (AUD-033). EventSource cannot send headers and
 * its built-in reconnect would replay a used ticket, so reconnection is done here: every
 * attempt fetches a fresh ticket. `onAuthFailure` fires when the ticket request is refused.
 */
export function openTicketedStream(options: {
  ticketUrl: string;
  ticketHeaders: () => Record<string, string>;
  streamUrl: (ticket: string) => string;
  setup: (es: EventSource) => void;
  onOpen?: () => void;
  onDisconnect?: () => void;
  onAuthFailure?: (status: number) => void;
}): TicketedStream {
  let closed = false;
  let es: EventSource | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let attempt = 0;

  const scheduleReconnect = () => {
    if (closed) return;
    const delay = Math.min(30_000, 1000 * 2 ** Math.min(attempt, 5));
    attempt += 1;
    timer = setTimeout(connect, delay);
  };

  const connect = async () => {
    if (closed) return;
    try {
      const res = await fetch(options.ticketUrl, { method: 'POST', headers: options.ticketHeaders(), cache: 'no-store' });
      if (closed) return;
      if (res.status === 401 || res.status === 403) {
        options.onAuthFailure?.(res.status);
        return;
      }
      if (!res.ok) throw new Error(`ticket ${res.status}`);
      const { ticket } = (await res.json()) as { ticket: string };
      if (closed) return;
      const source = new EventSource(options.streamUrl(ticket));
      es = source;
      source.onopen = () => {
        attempt = 0;
        options.onOpen?.();
      };
      source.onerror = () => {
        // The ticket is spent: drop this source and reconnect with a new ticket.
        source.close();
        if (es === source) es = null;
        options.onDisconnect?.();
        scheduleReconnect();
      };
      options.setup(source);
    } catch {
      options.onDisconnect?.();
      scheduleReconnect();
    }
  };

  void connect();
  return {
    close() {
      closed = true;
      if (timer) clearTimeout(timer);
      es?.close();
    },
  };
}

// ---------- AUTH ----------

export async function loginApi(email: string, password: string): Promise<{ token: string; user: User }> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Login failed');
  }
  const data = (await res.json()) as { token: string; user: User };
  setAuthSession(data.token, data.user);
  return data;
}

// ---------- TV CLIENT ----------

/**
 * Fetch the TV payload. Access requires a paired device token or, for the admin
 * preview, a short-lived preview token (never stored, never cached).
 */
export async function fetchTvPayload(roomId: string, previewToken?: string | null): Promise<TvPayload> {
  const res = await fetch(`/api/tv/${encodeURIComponent(roomId)}`, {
    cache: 'no-store',
    headers: tvAuthHeaders(roomId, previewToken),
  });
  if (res.status === 401 || res.status === 403) {
    throw new TvAccessError(res.status, 'This screen is not paired (or its pairing was revoked)');
  }
  if (!res.ok) throw new TvAccessError(res.status, 'Room not found');
  const data = (await res.json()) as TvPayload;
  if (!previewToken) setCachedTvPayload(roomId, data);
  return data;
}

export async function fetchPreviewToken(roomId: string): Promise<{ token: string; expiresAt: string }> {
  const res = await authedFetch(`/api/admin/rooms/${encodeURIComponent(roomId)}/preview-token`, {
    method: 'POST',
  });
  if (!res.ok) throw new Error('Could not create a preview session for this room');
  return res.json();
}

export async function rotatePmsSecretApi(
  propertyId: string
): Promise<{ secret: string; info: PmsSecretInfo }> {
  const res = await authedFetch(`/api/admin/properties/${encodeURIComponent(propertyId)}/pms-secret`, {
    method: 'POST',
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to rotate PMS secret');
  }
  return res.json();
}

export function clearCachedTvPayload(roomId: string): void {
  try {
    localStorage.removeItem(`${TV_CACHE_PREFIX}${roomId}`);
  } catch {
    // ignore
  }
}

// ---------- ADMIN ----------

export async function fetchAdminState(): Promise<AdminState> {
  const res = await authedFetch('/api/state');
  if (!res.ok) throw new Error(res.status === 401 ? 'UNAUTHORIZED' : 'Failed to load admin state');
  return (await res.json()) as AdminState;
}

export async function fetchAuditLogsApi(): Promise<AuditLogEntry[]> {
  const res = await authedFetch('/api/admin/audit');
  if (!res.ok) throw new Error('Failed to load audit logs');
  const data = (await res.json()) as { logs: AuditLogEntry[] };
  return data.logs;
}

export async function saveRoomStay(roomId: string, stay: Stay | null): Promise<Room> {
  const res = await authedFetch(`/api/admin/rooms/${encodeURIComponent(roomId)}/stay`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(stay),
  });
  if (!res.ok) throw new Error('Failed to update stay');
  return (await res.json()) as Room;
}

export async function saveRoomIntegrationsApi(
  roomId: string,
  patch: { icalUrl?: string; pmsRoomId?: string; wifiSsidOverride?: string; wifiPasswordOverride?: string }
): Promise<Room> {
  const res = await authedFetch(`/api/admin/rooms/${encodeURIComponent(roomId)}/integrations`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to update integrations');
  }
  return (await res.json()) as Room;
}

export async function syncRoomIcalApi(
  roomId: string,
  sampleIcs?: string
): Promise<{ updated: boolean; totalEvents: number; statusMessage: string }> {
  const res = await authedFetch(`/api/admin/rooms/${encodeURIComponent(roomId)}/sync-ical`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(sampleIcs ? { sampleIcs } : {}),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'iCal sync failed');
  }
  return (await res.json()) as { updated: boolean; totalEvents: number; statusMessage: string };
}

export async function checkoutRoom(roomId: string): Promise<void> {
  const res = await authedFetch(`/api/admin/rooms/${encodeURIComponent(roomId)}/checkout`, {
    method: 'POST',
  });
  if (!res.ok) throw new Error('Failed to checkout room');
}

export async function triggerKeycardWake(roomId: string): Promise<{ notifiedDisplays: number }> {
  const res = await authedFetch(`/api/admin/rooms/${encodeURIComponent(roomId)}/wake`, {
    method: 'POST',
  });
  if (!res.ok) throw new Error('Failed to send wake signal');
  return (await res.json()) as { notifiedDisplays: number };
}

export async function remoteReloadRoomApi(roomId: string): Promise<{ notifiedDisplays: number }> {
  const res = await authedFetch(`/api/admin/rooms/${encodeURIComponent(roomId)}/reload`, {
    method: 'POST',
  });
  if (!res.ok) throw new Error('Failed to reload TV');
  return (await res.json()) as { notifiedDisplays: number };
}

export async function runMaintenanceApi(): Promise<{
  purgedRooms: string[];
  refreshedCheckoutRooms: string[];
  syncedIcalRooms: string[];
  errors: string[];
}> {
  const res = await authedFetch('/api/admin/maintenance/run', { method: 'POST' });
  if (!res.ok) throw new Error('Maintenance run failed');
  return res.json();
}

export async function uploadImage(
  file: File,
  opts?: { roomId?: string; propertyId?: string; category?: string }
): Promise<{ url: string; assetId?: string }> {
  const form = new FormData();
  if (opts?.roomId) form.append('roomId', opts.roomId);
  if (opts?.propertyId) form.append('propertyId', opts.propertyId);
  if (opts?.category) form.append('category', opts.category);
  form.append('file', file);
  const res = await authedFetch('/api/admin/upload', {
    method: 'POST',
    body: form,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to upload image');
  }
  return (await res.json()) as { url: string; assetId?: string };
}

/**
 * Short-lived signed URL for a private /api/media/ asset, obtained with the admin's Bearer
 * header, so the admin JWT never appears in an image URL (AUD-033). Other URLs pass through.
 */
export async function signedAdminMediaUrl(url?: string): Promise<string> {
  if (!url) return '';
  const id = url.match(/^\/api\/media\/([^/?#]+)/)?.[1];
  if (!id) return url;
  const res = await authedFetch(`/api/admin/media/${id}/signed-url`);
  if (!res.ok) return '';
  const data = (await res.json()) as { url: string };
  return data.url;
}

/** Rooms this screen holds a device token for. */
export function savedDeviceTokenRooms(): string[] {
  try {
    const rooms: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key?.startsWith(DEVICE_TOKEN_PREFIX)) rooms.push(key.slice(DEVICE_TOKEN_PREFIX.length));
    }
    return rooms;
  } catch {
    return [];
  }
}

/**
 * The room this screen is still paired to, so a TV that restarts on the pairing page goes
 * back to its room instead of asking to be paired again. A token the server refuses
 * (revoked, room deleted) is removed. When the server cannot be reached, the room is
 * returned so the TV shows its cached, expiry-checked display rather than a pairing code.
 */
export async function findPairedRoom(): Promise<string | null> {
  for (const roomId of savedDeviceTokenRooms()) {
    try {
      const res = await fetch(`/api/tv/${encodeURIComponent(roomId)}`, { headers: tvAuthHeaders(roomId), cache: 'no-store' });
      if (res.ok) return roomId;
      if (res.status === 401 || res.status === 403 || res.status === 404) clearDeviceToken(roomId);
    } catch {
      return roomId;
    }
  }
  return null;
}

export function clearDeviceToken(roomId: string): void {
  try {
    localStorage.removeItem(`${DEVICE_TOKEN_PREFIX}${roomId}`);
  } catch {
    // ignore
  }
}

export async function updatePropertyApi(propertyId: string, patch: Partial<Property>): Promise<Property> {
  const res = await authedFetch(`/api/admin/properties/${encodeURIComponent(propertyId)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to update property');
  }
  return (await res.json()) as Property;
}

export async function createPropertyApi(input: {
  name: string;
  subtitle: string;
  locationLabel: string;
  type: 'hotel' | 'shortlet';
  wifiSsid: string;
  wifiPassword: string;
  whatsappContact: string;
}): Promise<Property> {
  const res = await authedFetch('/api/admin/properties', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to create property');
  }
  return (await res.json()) as Property;
}

async function propertyLifecycle(url: string, init: RequestInit, fallback: string): Promise<unknown> {
  const res = await authedFetch(url, init);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || fallback);
  }
  return res.json();
}

export async function archivePropertyApi(propertyId: string): Promise<Property> {
  return (await propertyLifecycle(
    `/api/admin/properties/${encodeURIComponent(propertyId)}/archive`,
    { method: 'POST' },
    'Failed to archive property'
  )) as Property;
}

export async function restorePropertyApi(propertyId: string): Promise<Property> {
  return (await propertyLifecycle(
    `/api/admin/properties/${encodeURIComponent(propertyId)}/restore`,
    { method: 'POST' },
    'Failed to restore property'
  )) as Property;
}

export async function deletePropertyApi(
  propertyId: string,
  confirmName: string
): Promise<{ ok: true; deletedRooms: number; deactivatedUsers: number }> {
  return (await propertyLifecycle(
    `/api/admin/properties/${encodeURIComponent(propertyId)}`,
    { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirmName }) },
    'Failed to delete property'
  )) as { ok: true; deletedRooms: number; deactivatedUsers: number };
}

export async function createRoomApi(input: {
  propertyId: string;
  name: string;
  roomNumber: string;
}): Promise<Room> {
  const res = await authedFetch('/api/admin/rooms', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to create room');
  }
  return (await res.json()) as Room;
}

export async function initPairingApi(): Promise<PairingSession> {
  const res = await fetch('/api/pairing/init', { method: 'POST' });
  if (!res.ok) throw new Error('Failed to initialize pairing');
  return (await res.json()) as PairingSession;
}

export async function checkPairingApi(code: string): Promise<PairingSession> {
  const res = await fetch(`/api/pairing/${encodeURIComponent(code)}`);
  if (!res.ok) throw new Error('Pairing code not found');
  return (await res.json()) as PairingSession;
}

export async function claimPairingApi(code: string, roomId: string): Promise<void> {
  const res = await authedFetch('/api/admin/pairing/claim', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, roomId }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to pair device');
  }
}

export function sendTvEventApi(
  roomId: string,
  eventType: 'tv_wake' | 'guide_open',
  previewToken?: string | null
): void {
  // Previews never record guest analytics; unpaired screens cannot post events.
  if (previewToken) return;
  const devToken = getDeviceToken(roomId);
  if (!devToken) return;
  fetch(`/api/tv/${encodeURIComponent(roomId)}/event`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-device-token': devToken },
    body: JSON.stringify({ eventType }),
  }).catch(() => {
    // non-critical telemetry
  });
}

/** Device heartbeat (AUD-030). Returns false when the server refused the token. */
export async function sendHeartbeatApi(
  roomId: string,
  info: { platform: 'smart-tv' | 'mini-pc' | 'browser'; appVersion?: string }
): Promise<boolean> {
  const headers = tvAuthHeaders(roomId);
  if (!headers['X-Device-Token']) return false;
  try {
    const res = await fetch(`/api/tv/${encodeURIComponent(roomId)}/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(info),
    });
    return res.ok;
  } catch {
    return true; // offline: nothing to conclude
  }
}

export async function fetchServiceRequestsApi(): Promise<ServiceRequest[]> {
  const res = await authedFetch('/api/admin/requests');
  if (!res.ok) throw new Error('Failed to load guest requests');
  const data = (await res.json()) as { requests: ServiceRequest[] };
  return data.requests;
}

export async function updateServiceRequestStatusApi(
  requestId: string,
  status: ServiceRequestStatus
): Promise<ServiceRequest> {
  const res = await authedFetch(`/api/admin/requests/${encodeURIComponent(requestId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status }),
  });
  if (!res.ok) throw new Error('Failed to update request status');
  return (await res.json()) as ServiceRequest;
}

export async function fetchUsersApi(): Promise<User[]> {
  const res = await authedFetch('/api/admin/users');
  if (!res.ok) throw new Error('Failed to load staff users');
  const data = (await res.json()) as { users: User[] };
  return data.users;
}

export async function createUserApi(input: {
  name: string;
  email: string;
  password: string;
  role: UserRole;
  propertyId: string | null;
}): Promise<User> {
  const res = await authedFetch('/api/admin/users', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to create user');
  }
  return (await res.json()) as User;
}

export async function deleteUserApi(userId: string): Promise<void> {
  const res = await authedFetch(`/api/admin/users/${encodeURIComponent(userId)}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to delete user');
  }
}

export async function fetchGuestsApi(): Promise<Guest[]> {
  const res = await authedFetch('/api/admin/guests');
  if (!res.ok) throw new Error('Failed to load guests');
  const data = (await res.json()) as { guests: Guest[] };
  return data.guests;
}

export async function createGuestApi(input: {
  propertyId: string;
  firstName: string;
  lastName?: string;
  email?: string;
  phone?: string;
}): Promise<Guest> {
  const res = await authedFetch('/api/admin/guests', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to create guest');
  }
  return (await res.json()) as Guest;
}

export async function fetchReservationsApi(): Promise<Reservation[]> {
  const res = await authedFetch('/api/admin/reservations');
  if (!res.ok) throw new Error('Failed to load reservations');
  const data = (await res.json()) as { reservations: Reservation[] };
  return data.reservations;
}

export async function createReservationApi(input: {
  roomId: string;
  guestId: string;
  checkInDate: string;
  checkOutDate: string;
  checkoutTime?: string;
  customWelcomeNote?: string;
}): Promise<Reservation> {
  const res = await authedFetch('/api/admin/reservations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to create reservation');
  }
  return (await res.json()) as Reservation;
}

export async function checkInReservationApi(reservationId: string): Promise<void> {
  const res = await authedFetch(
    `/api/admin/reservations/${encodeURIComponent(reservationId)}/checkin`,
    { method: 'POST' }
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to check in reservation');
  }
}

export async function setRoomMaintenanceApi(roomId: string, enabled: boolean): Promise<void> {
  const res = await authedFetch(`/api/admin/rooms/${encodeURIComponent(roomId)}/maintenance`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to toggle maintenance mode');
  }
}

export async function fetchDevicesApi(): Promise<DeviceRecord[]> {
  const res = await authedFetch('/api/admin/devices');
  if (!res.ok) throw new Error('Failed to load devices');
  const data = (await res.json()) as { devices: DeviceRecord[] };
  return data.devices;
}

export async function revokeDeviceApi(deviceId: string): Promise<void> {
  const res = await authedFetch(`/api/admin/devices/${encodeURIComponent(deviceId)}/revoke`, {
    method: 'POST',
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to revoke device');
  }
}

export async function fetchDisplayTemplatesApi(): Promise<DisplayTemplate[]> {
  const res = await authedFetch('/api/admin/templates');
  if (!res.ok) throw new Error('Failed to load templates');
  const data = (await res.json()) as { templates: DisplayTemplate[] };
  return data.templates;
}

export async function createDisplayTemplateApi(input: {
  propertyId: string | null;
  name: string;
  accentColor: string;
  defaultWelcomeNote: string;
  farewellMessage: string;
  quietHours: string;
}): Promise<DisplayTemplate> {
  const res = await authedFetch('/api/admin/templates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new Error('Failed to create template');
  return (await res.json()) as DisplayTemplate;
}

export async function deleteDisplayTemplateApi(templateId: string): Promise<void> {
  await authedFetch(`/api/admin/templates/${encodeURIComponent(templateId)}`, {
    method: 'DELETE',
  });
}

export async function fetchScreenOverridesApi(): Promise<ScreenOverrideRecord[]> {
  const res = await authedFetch('/api/admin/overrides');
  if (!res.ok) throw new Error('Failed to load overrides');
  const data = (await res.json()) as { overrides: ScreenOverrideRecord[] };
  return data.overrides;
}

export async function createScreenOverrideApi(input: {
  roomId: string;
  mode: ResolvedScreenMode;
  reason?: string;
  expiresAt?: string;
}): Promise<ScreenOverrideRecord> {
  const res = await authedFetch('/api/admin/overrides', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new Error('Failed to create override');
  return (await res.json()) as ScreenOverrideRecord;
}

export async function clearScreenOverrideApi(roomId: string): Promise<void> {
  await authedFetch(`/api/admin/overrides/${encodeURIComponent(roomId)}`, {
    method: 'DELETE',
  });
}

// ---------- P1 lifecycle endpoints ----------

async function jsonOrThrow<T>(res: Response, fallback: string): Promise<T> {
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || fallback);
  }
  return (await res.json()) as T;
}

function jsonInit(method: string, body?: unknown): RequestInit {
  return body === undefined
    ? { method }
    : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

export async function updateReservationApi(
  reservationId: string,
  patch: { checkInDate?: string; checkOutDate?: string; checkoutTime?: string; customWelcomeNote?: string }
): Promise<Reservation> {
  const res = await authedFetch(`/api/admin/reservations/${encodeURIComponent(reservationId)}`, jsonInit('PUT', patch));
  return (await jsonOrThrow<{ reservation: Reservation }>(res, 'Failed to update reservation')).reservation;
}

export async function cancelReservationApi(reservationId: string): Promise<void> {
  const res = await authedFetch(`/api/admin/reservations/${encodeURIComponent(reservationId)}/cancel`, jsonInit('POST'));
  await jsonOrThrow(res, 'Failed to cancel reservation');
}

export async function checkOutReservationApi(reservationId: string): Promise<void> {
  const res = await authedFetch(`/api/admin/reservations/${encodeURIComponent(reservationId)}/checkout`, jsonInit('POST'));
  await jsonOrThrow(res, 'Failed to check out reservation');
}

export async function updateGuestApi(
  guestId: string,
  patch: { firstName?: string; lastName?: string; email?: string; phone?: string }
): Promise<Guest> {
  const res = await authedFetch(`/api/admin/guests/${encodeURIComponent(guestId)}`, jsonInit('PUT', patch));
  return jsonOrThrow<Guest>(res, 'Failed to update guest');
}

export async function deleteGuestApi(guestId: string): Promise<{ deleted: boolean; anonymized: boolean }> {
  const res = await authedFetch(`/api/admin/guests/${encodeURIComponent(guestId)}`, jsonInit('DELETE'));
  return jsonOrThrow(res, 'Failed to delete guest');
}

export async function uploadGuestPhotoApi(guestId: string, file: File): Promise<{ url: string }> {
  const fd = new FormData();
  fd.append('file', file);
  const res = await authedFetch(`/api/admin/guests/${encodeURIComponent(guestId)}/photo`, { method: 'POST', body: fd });
  return jsonOrThrow(res, 'Failed to upload guest photo');
}

export async function removeGuestPhotoApi(guestId: string): Promise<void> {
  const res = await authedFetch(`/api/admin/guests/${encodeURIComponent(guestId)}/photo`, jsonInit('DELETE'));
  await jsonOrThrow(res, 'Failed to remove guest photo');
}

export async function updateRoomDetailsApi(roomId: string, patch: { name?: string; roomNumber?: string }): Promise<Room> {
  const res = await authedFetch(`/api/admin/rooms/${encodeURIComponent(roomId)}`, jsonInit('PATCH', patch));
  return jsonOrThrow<Room>(res, 'Failed to update room');
}

export async function deleteRoomApi(roomId: string): Promise<void> {
  const res = await authedFetch(`/api/admin/rooms/${encodeURIComponent(roomId)}`, jsonInit('DELETE'));
  await jsonOrThrow(res, 'Failed to delete room');
}

export async function fetchDisplaySchedulesApi(): Promise<DisplaySchedule[]> {
  const res = await authedFetch('/api/admin/schedules');
  return (await jsonOrThrow<{ schedules: DisplaySchedule[] }>(res, 'Failed to load schedules')).schedules;
}

export async function createDisplayScheduleApi(input: {
  propertyId: string;
  roomId?: string | null;
  label?: string;
  targetMode: ResolvedScreenMode;
  /** `YYYY-MM-DDTHH:mm` wall time in the property timezone */
  startAt: string;
  endAt: string;
  priority?: number;
}): Promise<DisplaySchedule> {
  const res = await authedFetch('/api/admin/schedules', jsonInit('POST', input));
  return jsonOrThrow<DisplaySchedule>(res, 'Failed to create schedule');
}

export async function deleteDisplayScheduleApi(scheduleId: string): Promise<void> {
  const res = await authedFetch(`/api/admin/schedules/${encodeURIComponent(scheduleId)}`, jsonInit('DELETE'));
  await jsonOrThrow(res, 'Failed to delete schedule');
}

/**
 * Screen mode the TV should show at `now`: the latest timeline entry that has started,
 * else the server's resolved mode (AUD-024/027). Lets an offline TV keep switching.
 */
export function effectiveTvMode(payload: TvPayload, now: Date = new Date()): ResolvedScreenMode {
  let mode = payload.resolvedMode;
  const t = now.getTime();
  for (const entry of payload.modeTimeline ?? []) {
    if (new Date(entry.at).getTime() <= t) mode = entry.mode;
    else break;
  }
  return mode;
}
