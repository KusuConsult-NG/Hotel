import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import type { User, UserRole } from './types.js';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const SECRET_FILE = path.join(DATA_DIR, '.jwt_secret');

function getJwtSecret(): string {
  if (process.env.JWT_SECRET && process.env.JWT_SECRET.length >= 16) {
    return process.env.JWT_SECRET;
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
}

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
  };
  return signJwt(payload);
}

export function verifyUserToken(token: string): AuthTokenPayload | null {
  const parsed = verifyJwt<AuthTokenPayload>(token);
  if (!parsed || parsed.type !== 'user') return null;
  return parsed;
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
