import crypto from 'node:crypto';
import {buildRfc8288LinkHeader, RFC8288_LINK_HEADER} from '../../shared/discovery.ts';
import type {Env} from '../types.ts';

let ephemeralSecret: string | null = null;

function getSessionSecret(env: Env): string {
  const configured = env.SESSION_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return configured;
  }
  const fallbackSource =
    env.GOOGLE_CLIENT_SECRET?.trim() ||
    env.PAYSTACK_SECRET_KEY?.trim() ||
    env.ADMIN_PASSCODE?.trim();
  if (fallbackSource) {
    return sha256Hex(`nexaday_hmac_fallback:${fallbackSource}`);
  }
  if (!ephemeralSecret) {
    ephemeralSecret = crypto.randomBytes(32).toString('hex');
  }
  return ephemeralSecret;
}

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

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

const PBKDF2_ITERATIONS = 100_000;

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return `pbkdf2:${PBKDF2_ITERATIONS}:${bytesToHex(salt)}:${bytesToHex(new Uint8Array(derivedBits))}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split(':');
  if (parts[0] === 'pbkdf2' && parts.length === 4) {
    const iterations = Number.parseInt(parts[1], 10);
    const saltHex = parts[2];
    const hashHex = parts[3];
    if (!Number.isFinite(iterations) || iterations < 1000 || iterations > 100_000) {
      return false;
    }
    const salt = hexToBytes(saltHex);
    const expected = hexToBytes(hashHex);
    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(password),
      'PBKDF2',
      false,
      ['deriveBits']
    );
    const derivedBits = await crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt,
        iterations,
        hash: 'SHA-256',
      },
      keyMaterial,
      expected.length * 8
    );
    const derived = new Uint8Array(derivedBits);
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  }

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

export function signOfflineEntitlement(payload: Record<string, unknown>, env: Env): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret(env))
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function createSignedOAuthState(env: Env, ttlMs = 1_800_000): string {
  const payload = Buffer.from(
    JSON.stringify({nonce: generateToken(16), exp: Date.now() + ttlMs}),
    'utf8'
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret(env))
    .update(`oauth_state:${payload}`)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifySignedOAuthState(state: string, env: Env): boolean {
  if (!state) return false;
  const parts = state.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  const expected = crypto
    .createHmac('sha256', getSessionSecret(env))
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

  const fallbackHref = result.ok
    ? result.redirectPath || '/app'
    : `/auth?error=${encodeURIComponent(result.error || 'oauth_failed')}&reason=${encodeURIComponent(result.message || '')}`;

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>NexaDay Sign-In</title>
    <style>
      body { font-family: system-ui, -apple-system, sans-serif; display: flex; flex-direction: column; gap: 12px; align-items: center; justify-content: center; min-height: 100vh; margin: 0; background: #F8FAFC; color: #101828; }
      p { font-size: 14px; font-weight: 500; margin: 0; }
      a { font-size: 13px; font-weight: 600; color: #2563EB; text-decoration: none; }
    </style>
  </head>
  <body>
    <p>${statusText}</p>
    <a href="${fallbackHref}">Continue to NexaDay</a>
    <script>
      (function () {
        var result = ${safeJson};
        var msg = result.ok
          ? { type: 'NEXADAY_OAUTH_SUCCESS', payload: result }
          : { type: 'NEXADAY_OAUTH_ERROR', error: result.error, message: result.message };
        if (window.opener && !window.opener.closed) {
          try {
            window.opener.postMessage(msg, window.location.origin);
          } catch (e) {
            window.opener.postMessage(msg, '*');
          }
          window.close();
          setTimeout(function () {
            if (!window.closed) {
              window.location.replace(${JSON.stringify(fallbackHref)});
            }
          }, 500);
        } else {
          window.location.replace(${JSON.stringify(fallbackHref)});
        }
      })();
    </script>
  </body>
</html>`;
}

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

const rateBuckets = new Map<string, {count: number; resetAt: number}>();

export function checkRateLimit(request: Request, pathname: string, maxRequests: number, windowMs: number): boolean {
  const ip = request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || 'unknown';
  const key = `${ip}:${pathname}`;
  const now = Date.now();
  const bucket = rateBuckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    rateBuckets.set(key, {count: 1, resetAt: now + windowMs});
    return true;
  }
  if (bucket.count >= maxRequests) {
    return false;
  }
  bucket.count += 1;
  return true;
}

export function getCookieValue(request: Request, name: string): string | null {
  const cookieHeader = request.headers.get('cookie');
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) {
      return decodeURIComponent(rest.join('='));
    }
  }
  return null;
}

export function extractSessionToken(request: Request): string | null {
  const auth = request.headers.get('authorization');
  if (auth && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  return getCookieValue(request, 'nexaday_session');
}

export function buildCookieHeader(
  name: string,
  value: string,
  maxAgeSeconds: number,
  request?: Request
): string {
  const isCrossSiteIframe =
    request?.headers.get('sec-fetch-site') === 'cross-site' &&
    request?.headers.get('sec-fetch-dest') !== 'document';
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    `Max-Age=${maxAgeSeconds}`,
    'HttpOnly',
    'Secure',
    isCrossSiteIframe ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (isCrossSiteIframe) {
    parts.push('Partitioned');
  }
  return parts.join('; ');
}

export function verifySameOriginMutation(request: Request, pathname: string): boolean {
  if (request.method === 'GET' || request.method === 'HEAD' || request.method === 'OPTIONS') {
    return true;
  }
  if (pathname.startsWith('/api/webhooks/')) {
    return true;
  }
  if (request.headers.get('authorization')?.startsWith('Bearer ')) {
    return true;
  }
  const origin = request.headers.get('origin');
  const headerHost = request.headers.get('x-forwarded-host') || request.headers.get('host');
  let urlHost = '';
  try {
    urlHost = new URL(request.url).host;
  } catch {
    urlHost = '';
  }
  if (!origin) {
    return request.headers.get('x-requested-with') === 'NexaDay-SPA';
  }
  if (!headerHost && !urlHost) return false;
  try {
    const originHost = new URL(origin).host;
    return originHost === headerHost || originHost === urlHost;
  } catch {
    return false;
  }
}

export function jsonResponse(
  data: unknown,
  status = 200,
  extraHeaders: Record<string, string | string[]> = {}
): Response {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), geolocation=(), payment=(), microphone=(self)',
    Link: RFC8288_LINK_HEADER,
  });
  for (const [key, val] of Object.entries(extraHeaders)) {
    if (Array.isArray(val)) {
      for (const item of val) headers.append(key, item);
    } else {
      headers.set(key, val);
    }
  }
  return new Response(JSON.stringify(data), {status, headers});
}

export function withSecurityHeaders(
  response: Response,
  pathname = '/',
  origin = ''
): Response {
  const next = new Response(response.body, response);
  next.headers.set('X-Content-Type-Options', 'nosniff');
  next.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  next.headers.set(
    'Permissions-Policy',
    'camera=(), geolocation=(), payment=(), microphone=(self)'
  );
  if (!next.headers.has('Link')) {
    next.headers.set('Link', buildRfc8288LinkHeader(pathname, origin));
  }
  return next;
}
