import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import type { User, UserRole } from './types.js';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const SECRET_FILE = path.join(DATA_DIR, '.jwt_secret');

/** Values that have been published in this repository's configs/docs. */
const PLACEHOLDER_SECRET_PATTERNS = [/change[-_ ]?me/i, /replace[-_ ]?with/i, /^secret$/i, /example/i, /placeholder/i];

export function validateJwtSecret(secret: string, production: boolean): string | null {
  if (PLACEHOLDER_SECRET_PATTERNS.some((re) => re.test(secret))) return 'is a published placeholder value';
  const minLength = production ? 32 : 16;
  if (secret.length < minLength) return `must be at least ${minLength} characters`;
  if (new Set(secret).size < 8) return 'has too little variety to be random';
  return null;
}

function getJwtSecret(): string {
  const production = process.env.NODE_ENV === 'production';
  const fromEnv = process.env.JWT_SECRET;
  if (fromEnv) {
    const problem = validateJwtSecret(fromEnv, production);
    if (!problem) return fromEnv;
    if (production) {
      // AUD-028: a known or weak secret lets anyone forge super-admin tokens. Refuse to start.
      throw new Error(`Refusing to start: JWT_SECRET ${problem}. Generate one with: openssl rand -hex 32`);
    }
    console.warn(`[auth] Ignoring JWT_SECRET (${problem}); using a generated local secret instead.`);
  }
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (fs.existsSync(SECRET_FILE)) {
    return fs.readFileSync(SECRET_FILE, 'utf-8').trim();
  }
  const generated = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(SECRET_FILE, generated, { mode: 0o600 });
  return generated;
}

const JWT_SECRET = getJwtSecret();

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

function base64UrlEncode(data: string | Buffer): string {
  return Buffer.from(data)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(str: string): string {
  const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4));
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/') + pad;
  return Buffer.from(b64, 'base64').toString('utf-8');
}

export interface AuthTokenPayload {
  sub: string;
  email: string;
  name: string;
  role: UserRole;
  propertyId: string | null;
  type: 'user';
  exp: number;
}

export interface DeviceTokenPayload {
  roomId: string;
  type: 'device';
  exp: number;
  /** Random id so two pairings of one room in the same second never share a token. */
  jti?: string;
}

/** Short-lived, read-only token that lets an authorized admin preview one room's TV screen. */
export interface PreviewTokenPayload {
  roomId: string;
  sub: string;
  type: 'preview';
  exp: number;
}

export const PREVIEW_TOKEN_TTL_SECONDS = 15 * 60;

function signJwt(payload: object): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64UrlEncode(JSON.stringify(payload));
  const sig = crypto
    .createHmac('sha256', JWT_SECRET)
    .update(`${header}.${body}`)
    .digest();
  return `${header}.${body}.${base64UrlEncode(sig)}`;
}

function verifyJwt<T>(token: string): T | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, body, sig] = parts;
    const expected = base64UrlEncode(
      crypto.createHmac('sha256', JWT_SECRET).update(`${header}.${body}`).digest()
    );
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

    const parsed = JSON.parse(base64UrlDecode(body)) as { exp?: number };
    if (parsed.exp && Date.now() / 1000 > parsed.exp) return null;
    return parsed as T;
  } catch {
    return null;
  }
}

export function issueUserToken(user: User): string {
  const payload: AuthTokenPayload = {
    sub: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    propertyId: user.propertyId,
    type: 'user',
    exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 7, // 7 days
  };
  return signJwt(payload);
}

export function issueDeviceToken(roomId: string): string {
  const payload: DeviceTokenPayload = {
    roomId,
    type: 'device',
    exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 365, // 1 year
    jti: crypto.randomBytes(12).toString('base64url'),
  };
  return signJwt(payload);
}

export function issuePreviewToken(roomId: string, userId: string): { token: string; expiresAt: string } {
  const exp = Math.floor(Date.now() / 1000) + PREVIEW_TOKEN_TTL_SECONDS;
  const payload: PreviewTokenPayload = { roomId, sub: userId, type: 'preview', exp };
  return { token: signJwt(payload), expiresAt: new Date(exp * 1000).toISOString() };
}

export function verifyPreviewToken(token: string, expectedRoomId: string): PreviewTokenPayload | null {
  const parsed = verifyJwt<PreviewTokenPayload>(token);
  if (!parsed || parsed.type !== 'preview' || parsed.roomId !== expectedRoomId) return null;
  return parsed;
}

/** Current state of an account, used to honour deactivation before a token expires. */
export interface LiveUserState {
  role: UserRole;
  propertyId: string | null;
  isActive: boolean;
}
let liveUserResolver: ((userId: string) => LiveUserState | null) | null = null;

/** Registered by the database layer so every token check sees the account as it is now. */
export function setLiveUserResolver(fn: ((userId: string) => LiveUserState | null) | null): void {
  liveUserResolver = fn;
}

/**
 * A signed, unexpired user token whose account still exists and is active. Role and
 * property come from the account, not the token, so a deactivation, role change or
 * property move takes effect on the next request rather than when the token expires.
 */
export function verifyUserToken(token: string): AuthTokenPayload | null {
  const parsed = verifyJwt<AuthTokenPayload>(token);
  if (!parsed || parsed.type !== 'user') return null;
  if (!liveUserResolver) return parsed;
  const live = liveUserResolver(parsed.sub);
  if (!live || !live.isActive) return null;
  return { ...parsed, role: live.role, propertyId: live.role === 'super_admin' ? null : live.propertyId };
}

export function verifyDeviceToken(token: string, expectedRoomId?: string): DeviceTokenPayload | null {
  const parsed = verifyJwt<DeviceTokenPayload>(token);
  if (!parsed || parsed.type !== 'device') return null;
  if (expectedRoomId && parsed.roomId !== expectedRoomId) return null;
  return parsed;
}

export interface AuthedRequest extends Request<Record<string, string>> {
  user?: AuthTokenPayload;
}

export function requireAuth(roles?: UserRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const user = token ? verifyUserToken(token) : null;

    if (!user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (roles && roles.length > 0 && !roles.includes(user.role)) {
      res.status(403).json({ error: 'Insufficient permissions for this action' });
      return;
    }
    req.user = user;
    next();
  };
}

// ---------- SIGNED MEDIA URLS (AUD-033) ----------
// Private media is fetched by <img> tags, which cannot send headers. Instead of putting a
// bearer token in the URL, the server hands out a URL signed for one asset with an expiry.

const MEDIA_URL_KEY = crypto.createHmac('sha256', JWT_SECRET).update('media-url-v1').digest();
export const MEDIA_URL_TTL_SECONDS = 12 * 60 * 60;

function mediaSignature(assetId: string, exp: number): string {
  return base64UrlEncode(crypto.createHmac('sha256', MEDIA_URL_KEY).update(`${assetId}.${exp}`).digest());
}

/** `/api/media/<id>?exp=<unix seconds>&sig=<hmac>`; valid for one asset until exp. */
export function signMediaUrl(assetId: string, ttlSeconds = MEDIA_URL_TTL_SECONDS, nowMs = Date.now()): string {
  const exp = Math.floor(nowMs / 1000) + Math.max(1, Math.floor(ttlSeconds));
  return `/api/media/${encodeURIComponent(assetId)}?exp=${exp}&sig=${mediaSignature(assetId, exp)}`;
}

export function verifyMediaSignature(assetId: string, exp: unknown, sig: unknown, nowMs = Date.now()): boolean {
  const expNum = Number(exp);
  if (!Number.isInteger(expNum) || typeof sig !== 'string' || !sig) return false;
  if (nowMs / 1000 > expNum) return false;
  const a = Buffer.from(sig);
  const b = Buffer.from(mediaSignature(assetId, expNum));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
