import crypto from 'node:crypto';
import type {Request, Response, NextFunction} from 'express';
import {buildRfc8288LinkHeader} from '../shared/discovery.ts';

// Ephemeral fallback only when SESSION_SECRET env var is unset (never committed to files)
const RUNTIME_SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
    ? process.env.SESSION_SECRET
    : crypto.randomBytes(32).toString('hex');

export function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function cleanSecretValue(val?: string | null): string {
  if (!val) return '';
  let trimmed = val.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function timingSafeStringEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export function generateId(prefix = ''): string {
  const uuid = crypto.randomUUID();
  return prefix ? `${prefix}_${uuid.replace(/-/g, '')}` : uuid;
}

export function generateToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
  return `scrypt:${salt}:${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hexKey] = parts;
  const derived = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
  const expected = Buffer.from(hexKey, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

/**
 * Sign and verify short-lived offline entitlement tokens (HMAC-SHA256).
 */
export function signOfflineEntitlement(payload: Record<string, unknown>): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', RUNTIME_SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyOfflineEntitlement(token: string): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expected = crypto
    .createHmac('sha256', RUNTIME_SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    return JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

export function createSignedOAuthState(ttlMs = 1_800_000): string {
  const payload = Buffer.from(
    JSON.stringify({nonce: generateToken(16), exp: Date.now() + ttlMs}),
    'utf8'
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', RUNTIME_SESSION_SECRET)
    .update(`oauth_state:${payload}`)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifySignedOAuthState(state: string): boolean {
  if (!state) return false;
  const parts = state.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  const expected = crypto
    .createHmac('sha256', RUNTIME_SESSION_SECRET)
    .update(`oauth_state:${payload}`)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      exp?: number;
    };
    return typeof parsed.exp === 'number' && parsed.exp > Date.now();
  } catch {
    return false;
  }
}

export function renderOAuthCallbackHtml(
  result:
    | {
        ok: true;
        token: string;
        user: unknown;
        entitlement: unknown;
        redirectPath: string;
      }
    | {
        ok: false;
        error: string;
        message: string;
      }
): string {
  const safeJson = JSON.stringify(result)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');

  const statusText = result.ok
    ? 'Sign-in successful. Returning to NexaDay...'
    : 'Google sign-in could not be completed. Returning to NexaDay...';

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>NexaDay Sign-In</title>
    <style>
      body { font-family: system-ui, -apple-system, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; background: #F8FAFC; color: #101828; }
      p { font-size: 14px; font-weight: 500; }
    </style>
  </head>
  <body>
    <p>${statusText}</p>
    <script>
      (function () {
        var result = ${safeJson};
        var msg = result.ok
          ? { type: 'NEXADAY_OAUTH_SUCCESS', payload: result }
          : { type: 'NEXADAY_OAUTH_ERROR', error: result.error, message: result.message };
        if (window.opener) {
          try {
            window.opener.postMessage(msg, window.location.origin);
          } catch (e) {
            window.opener.postMessage(msg, '*');
          }
          window.close();
        } else if (result.ok) {
          window.location.replace(result.redirectPath || '/app');
        } else {
          window.location.replace(
            '/auth?error=' +
              encodeURIComponent(result.error || 'oauth_failed') +
              '&reason=' +
              encodeURIComponent(result.message || '')
          );
        }
      })();
    </script>
  </body>
</html>`;
}

/**
 * RFC 6238 TOTP MFA (Base32 secret + 6-digit 30-second window with +-1 step drift).
 */
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function generateTotpSecret(): string {
  const bytes = crypto.randomBytes(20);
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function decodeBase32(base32: string): Buffer {
  const clean = base32.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of clean) {
    const idx = BASE32_ALPHABET.indexOf(char);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpCode(secret: string, counterOffset = 0): string {
  const key = decodeBase32(secret);
  const counter = Math.floor(Date.now() / 1000 / 30) + counterOffset;
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 1_000_000).padStart(6, '0');
}

export function verifyTotpCode(secret: string, code: string): boolean {
  const clean = code.trim();
  if (!/^\d{6}$/.test(clean)) return false;
  for (const offset of [-1, 0, 1]) {
    const expected = generateTotpCode(secret, offset);
    if (crypto.timingSafeEqual(Buffer.from(clean), Buffer.from(expected))) {
      return true;
    }
  }
  return false;
}

/**
 * Sanitize user-entered rich text HTML strictly (allowlist safe tags, strip scripts/events/javascript: URLs).
 */
export function sanitizeRichHtml(input: string): string {
  if (!input) return '';
  let cleaned = input
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?>[\s\S]*?<\/style>/gi, '')
    .replace(/<iframe[\s\S]*?>[\s\S]*?<\/iframe>/gi, '')
    .replace(/\son\w+\s*=\s*(['"]).*?\1/gi, '')
    .replace(/\son\w+\s*=\s*[^\s>]+/gi, '')
    .replace(/javascript:/gi, 'blocked:')
    .replace(/data:text\/html/gi, 'blocked:');

  const allowedTags = new Set([
    'p', 'br', 'b', 'strong', 'i', 'em', 'u', 's', 'h1', 'h2', 'h3', 'h4',
    'ul', 'ol', 'li', 'blockquote', 'pre', 'code', 'a', 'input', 'label', 'span', 'div',
  ]);

  cleaned = cleaned.replace(/<\/?([a-zA-Z0-9-]+)([^>]*)>/g, (match, tagName, attrs) => {
    const tag = tagName.toLowerCase();
    if (!allowedTags.has(tag)) return '';
    if (match.startsWith('</')) return `</${tag}>`;
    if (tag === 'a') {
      const hrefMatch = attrs.match(/href\s*=\s*(['"])(.*?)\1/i);
      const href = hrefMatch ? hrefMatch[2].trim() : '';
      if (!/^https?:\/\//i.test(href) && !href.startsWith('/')) {
        return '<a>';
      }
      const safeHref = href.replace(/"/g, '&quot;');
      return `<a href="${safeHref}" target="_blank" rel="noopener noreferrer">`;
    }
    if (tag === 'input') {
      const checked = /\bchecked\b/i.test(attrs) ? ' checked' : '';
      return `<input type="checkbox"${checked} disabled />`;
    }
    return `<${tag}>`;
  });

  return cleaned;
}

export function sanitizeUrl(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Simple sliding-window in-memory rate limiter.
 */
const rateBuckets = new Map<string, {count: number; resetAt: number}>();

export function rateLimit(maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const key = `${req.ip || 'unknown'}:${req.baseUrl}${req.path}`;
    const now = Date.now();
    const bucket = rateBuckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      rateBuckets.set(key, {count: 1, resetAt: now + windowMs});
      return next();
    }
    if (bucket.count >= maxRequests) {
      return res.status(429).json({
        error: 'RATE_LIMITED',
        message: 'Too many requests. Please pause briefly and try again.',
      });
    }
    bucket.count += 1;
    return next();
  };
}

export function setSessionCookie(res: Response, token: string, maxAgeSeconds: number) {
  res.cookie('nexaday_session', token, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    path: '/',
    maxAge: maxAgeSeconds * 1000,
  });
}

export function clearSessionCookie(res: Response) {
  res.clearCookie('nexaday_session', {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    path: '/',
  });
}

export function verifySameOriginMutation(req: Request): boolean {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    return true;
  }
  // Webhook routes authenticate via cryptographic provider signature
  if (req.path.startsWith('/api/webhooks/')) {
    return true;
  }
  // Bearer token auth is not vulnerable to ambient cookie CSRF
  if (req.headers.authorization?.startsWith('Bearer ')) {
    return true;
  }
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] as string) || req.headers.host;
  if (!origin) {
    // Allow explicit X-Requested-With header from SPA fetch calls when Origin omitted
    return req.headers['x-requested-with'] === 'NexaDay-SPA';
  }
  if (!host) return false;
  try {
    const originHost = new URL(origin).host;
    return originHost === host;
  } catch {
    return false;
  }
}

export function securityHeadersMiddleware(req: Request, res: Response, next: NextFunction) {
  const protoHeader = req.headers['x-forwarded-proto'];
  const rawProto = (
    (Array.isArray(protoHeader) ? protoHeader[0] : protoHeader) ||
    req.protocol ||
    'https'
  )
    .split(',')[0]
    .trim()
    .toLowerCase();
  const hostHeader = req.headers['x-forwarded-host'] || req.get('host') || '';
  const host = (Array.isArray(hostHeader) ? hostHeader[0] : hostHeader).split(',')[0].trim();
  const proto = rawProto === 'http' || rawProto === 'https' ? rawProto : 'https';
  const origin = host ? `${proto}://${host}` : '';

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader(
    'Permissions-Policy',
    'camera=(), geolocation=(), payment=(), microphone=(self)'
  );
  res.setHeader('Link', buildRfc8288LinkHeader(req.path, origin));
  next();
}
