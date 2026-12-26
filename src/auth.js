import crypto from 'node:crypto';
import { config } from './config.js';
import { findUserByEmail, findUserById, insertUser, updateUser } from './store.js';

const COOKIE_NAME = 'ls_sid';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // idle timeout; the cookie itself is a session cookie

// Sessions live in memory only. Restarting the server or logging out destroys them.
const sessions = new Map();

export function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i === -1) continue;
    const key = part.slice(0, i).trim();
    try {
      out[key] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      out[key] = part.slice(i + 1).trim();
    }
  }
  return out;
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password, stored) {
  const [salt, hash] = String(stored || '').split(':');
  if (!salt || !hash) return false;
  const expected = Buffer.from(hash, 'hex');
  const actual = crypto.scryptSync(String(password), salt, 64);
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

export function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    name: user.name || '',
    email: user.email,
    plan: user.plan === 'premium' ? 'premium' : 'free',
    createdAt: user.createdAt,
  };
}

export function createSession(res, userId) {
  const sid = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  sessions.set(sid, { userId, createdAt: now, lastSeen: now });
  const parts = [`${COOKIE_NAME}=${sid}`, 'HttpOnly', 'Path=/', 'SameSite=Lax'];
  if (config.cookieSecure) parts.push('Secure');
  // No Max-Age or Expires: this is a browser session cookie.
  res.setHeader('Set-Cookie', parts.join('; '));
  return sid;
}

export function getAuth(req) {
  const sid = parseCookies(req)[COOKIE_NAME];
  if (!sid) return null;
  const sess = sessions.get(sid);
  if (!sess) return null;
  if (Date.now() - sess.lastSeen > SESSION_TTL_MS) {
    sessions.delete(sid);
    return null;
  }
  const user = findUserById(sess.userId);
  if (!user) {
    sessions.delete(sid);
    return null;
  }
  sess.lastSeen = Date.now();
  return { sid, user };
}

export function destroySession(req, res) {
  const sid = parseCookies(req)[COOKIE_NAME];
  if (sid) sessions.delete(sid);
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`);
}

export function sessionCount() {
  return sessions.size;
}

/** Attach req.user and disable caching for everything dynamic. */
export function attachUser(req, res, next) {
  res.setHeader('Cache-Control', 'no-store');
  const auth = getAuth(req);
  req.user = auth ? auth.user : null;
  req.sid = auth ? auth.sid : null;
  next();
}

export function wantsJson(req) {
  return req.get('x-partial') === '1' || req.path.startsWith('/api/');
}

export function requireAuth(req, res, next) {
  if (req.user) return next();
  if (wantsJson(req)) return res.status(401).json({ ok: false, error: 'auth' });
  return res.redirect(302, `/login?next=${encodeURIComponent(req.originalUrl || '/home')}`);
}

export function safeNext(next) {
  if (typeof next !== 'string') return '';
  if (!next.startsWith('/') || next.startsWith('//')) return '';
  return next;
}

/** Validate registration input. Returns { error, code } or { user }. */
export function registerUser({ name, email, password }) {
  const cleanName = String(name || '').trim().slice(0, 80);
  const cleanEmail = String(email || '').trim().toLowerCase();
  const pw = String(password || '');

  if (!cleanEmail || !pw) return { code: 'missing', error: 'Fill in every field.' };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || cleanEmail.length > 190) {
    return { code: 'email', error: 'Enter a valid email address.' };
  }
  if (pw.length < 6) return { code: 'short', error: 'Password must be at least 6 characters.' };
  if (pw.length > 200) return { code: 'long', error: 'Password is too long.' };
  if (findUserByEmail(cleanEmail)) {
    return { code: 'exists', error: 'An account with this email already exists. Log in instead.' };
  }

  const user = insertUser({
    id: crypto.randomUUID(),
    name: cleanName,
    email: cleanEmail,
    password: hashPassword(pw),
    plan: 'free',
    createdAt: new Date().toISOString(),
  });
  return { user };
}

export function setPlan(userId, plan) {
  return updateUser(userId, { plan: plan === 'premium' ? 'premium' : 'free' });
}
