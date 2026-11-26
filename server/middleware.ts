import type {NextFunction, Request, Response} from 'express';
import {getDb} from './db.ts';
import {resolveUserEntitlement, type UserRow} from './entitlements.ts';
import {sha256Hex, verifySameOriginMutation} from './security.ts';

export interface AuthedRequest extends Request {
  user?: UserRow;
  sessionId?: string;
  entitlement?: ReturnType<typeof resolveUserEntitlement>;
}

export function extractSessionToken(req: Request): string | null {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  const cookieHeader = req.headers.cookie;
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === 'nexaday_session') {
      return decodeURIComponent(rest.join('='));
    }
  }
  return null;
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!verifySameOriginMutation(req)) {
    return res.status(403).json({error: 'CSRF_REJECTED', message: 'Invalid request origin.'});
  }

  const token = extractSessionToken(req);
  if (!token) {
    return res.status(401).json({error: 'UNAUTHORIZED', message: 'Authentication required.'});
  }

  const db = getDb();
  const tokenHash = sha256Hex(token);
  const session = db
    .prepare(
      `SELECT * FROM sessions
       WHERE token_hash = ? AND revoked_at IS NULL AND expires_at > ? LIMIT 1`
    )
    .get(tokenHash, new Date().toISOString()) as
    | {id: string; user_id: string}
    | undefined;

  if (!session) {
    return res.status(401).json({error: 'SESSION_EXPIRED', message: 'Session expired or revoked.'});
  }

  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(session.user_id) as
    | UserRow
    | undefined;
  if (!user) {
    return res.status(401).json({error: 'USER_NOT_FOUND', message: 'Account not found.'});
  }

  req.user = user;
  req.sessionId = session.id;
  req.entitlement = resolveUserEntitlement(user);
  return next();
}

export function requireProductivityAccess(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
) {
  if (!req.user || !req.entitlement) {
    return res.status(401).json({error: 'UNAUTHORIZED', message: 'Authentication required.'});
  }
  if (!req.entitlement.hasProductivityAccess) {
    return res.status(403).json({
      error: 'SUBSCRIPTION_REQUIRED',
      accessState: req.entitlement.accessState,
      message:
        req.entitlement.accessState === 'suspended'
          ? 'Your account has been suspended. Please contact support.'
          : 'Your 7-day free trial or subscription has ended. Upgrade to Plus or Pro to restore access.',
    });
  }
  return next();
}

export function requireAdminRole(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!req.user) {
    return res.status(401).json({error: 'UNAUTHORIZED', message: 'Admin authentication required.'});
  }
  const allowed = new Set([
    'super_admin',
    'billing_admin',
    'content_admin',
    'support_admin',
  ]);
  if (!allowed.has(req.user.role)) {
    return res.status(403).json({error: 'FORBIDDEN', message: 'Administrator role required.'});
  }
  return next();
}
